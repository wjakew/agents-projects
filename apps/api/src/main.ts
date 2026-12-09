import './telemetry';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { configureApp } from './setup';

async function bootstrap() {
  const cfg = loadConfig();
  const app = configureApp(await NestFactory.create(AppModule, { bufferLogs: false }));
  await app.listen(cfg.API_PORT);
  new Logger('Bootstrap').log(`API działa na http://localhost:${cfg.API_PORT}/api/v1`);
}
void bootstrap();
