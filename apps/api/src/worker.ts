import './telemetry';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/** Osobny proces workera (produkcja): ten sam kod co API, bez serwera HTTP. */
async function bootstrap() {
  // Konfiguracja czytana jest przy tworzeniu providerów, więc wystarczy ustawić ją przed startem.
  process.env.RUN_WORKER = 'true';
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  new Logger('Bootstrap').log('Worker działa');
}
void bootstrap();
