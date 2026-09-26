import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = app.get(ConfigService);
  const webAppUrl =
    config.get<string>("WEB_APP_URL") ?? "http://localhost:3000";

  app.setGlobalPrefix("v1");
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: webAppUrl,
    credentials: true,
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
}

await bootstrap();
