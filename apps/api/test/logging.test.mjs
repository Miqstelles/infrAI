import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { BadRequestException, HttpException } from "@nestjs/common";
import {
  safeLogFields,
  errorFields,
  logEvent,
  withLogContext,
  observeOperation,
  SafeNestLogger,
} from "../dist/observability/logging.js";
import {
  instrumentProvider,
  OperationInstrumentation,
} from "../dist/observability/observability.module.js";
import {
  requestLogging,
  LoggingExceptionFilter,
} from "../dist/observability/http-logging.js";
import { validateEnvironment } from "../dist/config/environment.js";

function capture(t, level = "debug") {
  const records = [];
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  t.after(() => {
    if (previous === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previous;
  });
  const original = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk, ...args) => {
    if (typeof chunk === "string" && chunk.startsWith('{"timestamp":')) {
      records.push(JSON.parse(chunk));
      return true;
    }
    return original(chunk, ...args);
  });
  return records;
}

test("should discard payloads and secrets even at debug level", (t) => {
  // Arrange
  const records = capture(t);
  const cyclic = {};
  cyclic.self = cyclic;
  // Act
  logEvent("error", "test.failure", {
    requestId: "req-safe",
    code: "P1001",
    durationMs: 3,
    body: cyclic,
    headers: { Authorization: "Bearer SECRET" },
    password: "SECRET",
    content: "PRIVATE_SOURCE",
    prompt: "PRIVATE_PROMPT",
    response: "PRIVATE_RESPONSE",
    route: "https://user:SECRET@example.com?code=SECRET",
    model: "Bearer SECRET",
  });
  // Assert
  assert.equal(records.length, 1);
  assert.deepEqual(
    Object.keys(records[0]).sort(),
    [
      "timestamp",
      "level",
      "service",
      "event",
      "requestId",
      "code",
      "durationMs",
    ].sort(),
  );
  assert.equal(records[0].code, "P1001");
  assert.doesNotMatch(
    JSON.stringify(records),
    /SECRET|PRIVATE_SOURCE|PRIVATE_PROMPT|PRIVATE_RESPONSE/,
  );
});

test("should extract safe error codes and locations without exception prose", () => {
  // Arrange
  const error = Object.assign(
    new Error("password=SECRET and SQL SELECT private"),
    { code: "P1001", cause: { code: "ECONNREFUSED" } },
  );
  error.stack =
    "Error: password=SECRET\n at PrismaService.find (file:///private/user/app/repository.js:10:20)";
  // Act
  const actual = errorFields(error);
  // Assert
  assert.deepEqual(actual, {
    code: "P1001",
    errorType: "Error",
    errorLocation: "repository.js:10:20",
    causeCode: "ECONNREFUSED",
  });
});

test("should honor log levels", (t) => {
  // Arrange
  const records = capture(t, "warn");
  // Act
  logEvent("debug", "test.debug");
  logEvent("info", "test.info");
  logEvent("warn", "test.warn");
  logEvent("error", "test.error");
  // Assert
  assert.deepEqual(
    records.map((record) => record.event),
    ["test.warn", "test.error"],
  );
  assert.throws(
    () => validateEnvironment({ LOG_LEVEL: "everything" }),
    /LOG_LEVEL/,
  );
});

test("should isolate concurrent request and job contexts", async (t) => {
  // Arrange
  const records = capture(t);
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  // Act
  const first = withLogContext(
    { requestId: "request-a", jobId: "job-a" },
    async () => {
      await blocked;
      logEvent("info", "test.first");
    },
  );
  await withLogContext({ requestId: "request-b" }, async () => {
    await Promise.resolve();
    logEvent("info", "test.second");
    release();
  });
  await first;
  logEvent("info", "test.outside");
  // Assert
  assert.deepEqual(
    records.map(({ event, requestId, jobId }) => ({ event, requestId, jobId })),
    [
      { event: "test.second", requestId: "request-b", jobId: undefined },
      { event: "test.first", requestId: "request-a", jobId: "job-a" },
      { event: "test.outside", requestId: undefined, jobId: undefined },
    ],
  );
});

test("should preserve synchronous values, this binding, promises and lazy Prisma-like thenables", async (t) => {
  // Arrange
  const records = capture(t);
  let consumed = false;
  const lazy = {
    then() {
      consumed = true;
      throw new Error("Do not consume transaction input");
    },
  };
  const promise = Promise.resolve(42);
  class ExampleRepository {
    value = 7;
    sync() {
      return this.value;
    }
    native() {
      return promise;
    }
    transactionInput() {
      return lazy;
    }
    get prop() {
      return 9;
    }
  }
  const target = new ExampleRepository();
  // Act
  assert.equal(instrumentProvider(target), 3);
  assert.equal(instrumentProvider(target), 0);
  const actual = target.sync();
  const actualPromise = target.native();
  const actualLazy = target.transactionInput();
  await promise;
  // Assert
  assert.equal(actual, 7);
  assert.equal(target.prop, 9);
  assert.equal(actualPromise, promise);
  assert.equal(actualLazy, lazy);
  assert.equal(consumed, false);
  assert.equal(
    records.filter((record) => record.event === "operation.started").length,
    3,
  );
  assert.equal(
    records.filter((record) => record.event === "operation.completed").length,
    1,
  );
});

test("should rethrow identical errors and connect nested operation IDs", async (t) => {
  // Arrange
  const records = capture(t);
  const error = Object.assign(new Error("PRIVATE_ERROR"), {
    code: "VALIDATION_FAILED: private diagnostic",
  });
  // Act / Assert
  await assert.rejects(
    withLogContext({ requestId: "request-a" }, () =>
      observeOperation("Service.outer", async () =>
        observeOperation("Repository.inner", () => {
          throw error;
        }),
      ),
    ),
    (actual) => actual === error,
  );
  const started = records.filter(
    (record) => record.event === "operation.started",
  );
  assert.equal(started[1].parentOperationId, started[0].operationId);
  assert.equal(started[1].requestId, "request-a");
  assert.equal(
    records.filter((record) => record.event === "operation.failed").length,
    2,
  );
  assert.doesNotMatch(
    JSON.stringify(records),
    /PRIVATE_ERROR|private diagnostic/,
  );
});

test("should ignore framework and database internals during discovery", (t) => {
  // Arrange
  capture(t);
  class DomainService {
    work() {
      return 1;
    }
  }
  const domain = new DomainService();
  const framework = new DomainService();
  class ApplicationConfig {
    getGlobalPrefix() {
      return "v1";
    }
  }
  const nestConfig = new ApplicationConfig();
  const mockDiscovery = {
    getProviders: () => [
      { host: { metatype: { name: "AgentModule" } }, instance: domain },
      { host: { metatype: { name: "DatabaseModule" } }, instance: framework },
      { host: { metatype: { name: "AgentModule" } }, instance: nestConfig },
    ],
  };
  const target = new OperationInstrumentation(mockDiscovery);
  // Act
  target.onModuleInit();
  // Assert
  assert.equal(Object.hasOwn(domain, "work"), true);
  assert.equal(Object.hasOwn(framework, "work"), false);
  assert.equal(Object.hasOwn(nestConfig, "getGlobalPrefix"), false);
});

function responseFixture() {
  return Object.assign(new EventEmitter(), {
    headers: {},
    statusCode: 200,
    writableFinished: false,
    setHeader(key, value) {
      this.headers[key] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      this.writableFinished = true;
      this.emit("finish");
    },
  });
}

test("should correlate HTTP success and log only the route template once", (t) => {
  // Arrange
  const records = capture(t);
  const request = {
    method: "GET",
    originalUrl: "/callback?code=SECRET",
    headers: { "x-request-id": "SECRET" },
    route: { path: "/callback" },
  };
  const response = responseFixture();
  // Act
  requestLogging(request, response, () => {
    logEvent("info", "handler.done");
    response.json({ secret: "SECRET" });
    response.emit("close");
  });
  // Assert
  const completed = records.filter(
    (record) => record.event === "http.completed",
  );
  assert.equal(completed.length, 1);
  assert.equal(completed[0].requestId, response.headers["X-Request-Id"]);
  assert.match(completed[0].requestId, /^[a-f0-9-]{36}$/);
  assert.equal(completed[0].route, "/callback");
  assert.equal(completed[0].status, 200);
  assert.doesNotMatch(JSON.stringify(records), /SECRET|originalUrl|headers/);
});

test("should log client disconnect without logging a second completion", (t) => {
  // Arrange
  const records = capture(t);
  const response = responseFixture();
  // Act
  requestLogging({ method: "POST" }, response, () => {
    response.emit("close");
    response.emit("finish");
  });
  // Assert
  const terminal = records.filter(
    (record) =>
      record.event.startsWith("http.") && record.event !== "http.started",
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0].event, "http.aborted");
  assert.equal(terminal[0].status, 499);
});

for (const [error, status, body] of [
  [
    new HttpException("Request invalid", 400, { errorCode: "BAD_INPUT" }),
    400,
    { statusCode: 400, message: "Request invalid", errorCode: "BAD_INPUT" },
  ],
  [
    { statusCode: 413, message: "Too large" },
    413,
    { statusCode: 413, message: "Too large" },
  ],
  [
    new BadRequestException({
      code: "INVALID_INPUT",
      message: ["field required"],
    }),
    400,
    { code: "INVALID_INPUT", message: ["field required"] },
  ],
  [
    new Error("SECRET"),
    500,
    { statusCode: 500, message: "Internal server error" },
  ],
]) {
  test(`should preserve HTTP ${status} response contracts and suppress exception payloads`, (t) => {
    // Arrange
    const records = capture(t);
    const response = responseFixture();
    const target = new LoggingExceptionFilter();
    // Act
    target.catch(error, {
      switchToHttp: () => ({ getResponse: () => response }),
    });
    // Assert
    assert.equal(response.statusCode, status);
    assert.deepEqual(response.body, body);
    assert.equal(records[0].event, "http.failed");
    assert.equal(records[0].status, status);
    assert.doesNotMatch(JSON.stringify(records), /SECRET|field required/);
  });
}

test("should omit raw Nest messages and keep logging failure non-fatal", (t) => {
  // Arrange
  const records = capture(t);
  const target = new SafeNestLogger();
  // Act
  target.error("SECRET", "PRIVATE_STACK", "ExceptionHandler");
  // Assert
  assert.equal(records[0].event, "nest.runtime");
  assert.doesNotMatch(JSON.stringify(records), /SECRET|PRIVATE_STACK/);
  t.mock.method(process.stdout, "write", () => {
    throw new Error("Sink failed");
  });
  assert.doesNotThrow(() => logEvent("error", "test.failure"));
});
