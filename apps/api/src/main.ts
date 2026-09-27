import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module.js";
import {
  errorFields,
  logEvent,
  SafeNestLogger,
} from "./observability/logging.js";
import {
  LoggingExceptionFilter,
  requestLogging,
} from "./observability/http-logging.js";

async function bootstrap(): Promise<void> {
  logEvent("info", "application.starting");
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    abortOnError: false,
    logger: new SafeNestLogger(),
  });
  const config = app.get(ConfigService);
  const webAppUrl =
    config.get<string>("WEB_APP_URL") ?? "http://localhost:3000";

  app.setGlobalPrefix("v1");
  app.use(requestLogging);
  app.useGlobalFilters(new LoggingExceptionFilter());
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: webAppUrl,
    credentials: true,
    exposedHeaders: ["X-Request-Id"],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.enableShutdownHooks();

  const port = config.get<number>("API_PORT") ?? 3001;
  await app.listen(port, "0.0.0.0");
  logEvent("info", "application.ready", { port: Number(port) });
}

try {
  await bootstrap();
} catch (error) {
  logEvent("error", "application.startup_failed", errorFields(error));
  process.exit(1);
}
