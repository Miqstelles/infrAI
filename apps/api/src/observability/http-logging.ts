import { randomUUID } from "node:crypto";
import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import { BaseExceptionFilter } from "@nestjs/core";
import { errorFields, logEvent, withLogContext } from "./logging.js";

export function requestLogging(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const requestId = randomUUID(); // Never trust/echo caller-controlled correlation headers.
  response.setHeader("X-Request-Id", requestId);
  const started = performance.now();
  withLogContext({ requestId, method: request.method }, () => {
    logEvent("debug", "http.started");
    let logged = false;
    const finish = (aborted: boolean) => {
      if (logged) return;
      logged = true;
      const status = aborted ? 499 : response.statusCode;
      logEvent(
        status >= 500 ? "error" : status >= 400 ? "warn" : "info",
        aborted ? "http.aborted" : "http.completed",
        {
          requestId,
          method: request.method,
          status,
          // Route template only: no OAuth query, parameters, repository paths or request bodies.
          route:
            typeof request.route?.path === "string"
              ? request.route.path
              : "unmatched",
          durationMs: Math.round(performance.now() - started),
        },
      );
    };
    response.once("finish", () => finish(false));
    response.once("close", () => finish(!response.writableFinished));
    next();
  });
}

@Catch()
export class LoggingExceptionFilter implements ExceptionFilter {
  private readonly base = new BaseExceptionFilter();
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const httpError = this.base.isHttpError(error) ? error : undefined;
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : (httpError?.statusCode ?? 500);
    logEvent(status >= 500 ? "error" : "warn", "http.failed", {
      ...errorFields(error),
      status,
    });
    if (response.headersSent) {
      response.end();
      return;
    }
    const body =
      error instanceof HttpException
        ? error.getResponse()
        : {
            statusCode: status,
            message: httpError?.message ?? "Internal server error",
          };
    response.status(status).json(
      typeof body === "string"
        ? {
            statusCode: status,
            message: body,
            ...(error instanceof HttpException && error.errorCode !== undefined
              ? { errorCode: error.errorCode }
              : {}),
          }
        : body,
    );
  }
}
