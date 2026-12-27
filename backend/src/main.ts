import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadConfig, setAppConfig } from './config/configuration';
import { maskForLog } from './safety/pii-masker';
import { Logger, LogLevel } from '@nestjs/common';

/**
 * Dellivery NDR rescue platform - backend API.
 *
 * Boot order matters: env validation happens BEFORE Nest starts so a bad
 * config fails fast and loudly.
 */
async function bootstrap() {
  const config = loadConfig();
  setAppConfig(config);

  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, {
    logger: process.env.NODE_ENV === 'production' ? (['error', 'warn', 'log'] as LogLevel[]) : undefined,
  });

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    methods: ['GET', 'POST', 'PUT'],
  });
  app.enableShutdownHooks();

  await app.listen(config.PORT, '0.0.0.0');
  logger.log(
    `Backend up on :${config.PORT} | eval endpoints ${
      config.ENABLE_EVAL_ENDPOINTS ? 'ENABLED' : 'disabled'
    } | LLM ${config.LLM_API_KEY ? 'configured' : 'off (deterministic engine)'} | TMS ${maskForLog(config.TMS_BASE_URL)}`,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Fatal boot error:', err);
  process.exit(1);
});
