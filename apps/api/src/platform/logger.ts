import type { FastifyServerOptions } from 'fastify';
import type { AppConfig } from '../config.ts';

/** Logs estruturados (pino). Em desenvolvimento, legíveis; nos outros ambientes, JSON. */
export function loggerOptions(config: AppConfig): FastifyServerOptions['logger'] {
  if (config.NODE_ENV === 'test') return false;
  if (config.NODE_ENV === 'development') {
    return {
      level: config.LOG_LEVEL,
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
    };
  }
  return { level: config.LOG_LEVEL };
}
