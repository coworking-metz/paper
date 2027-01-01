import pino, { type Logger } from 'pino';
import type { LogEvent } from './core/events.ts';
import { t } from './http/i18n.ts';

export function createLogger(level: string): Logger {
  return pino({ level, base: undefined, timestamp: pino.stdTimeFunctions.isoTime });
}

export function logEvent(logger: Logger, e: LogEvent): void {
  logger[e.level]({ event: e.event, ...e.params }, t('en', `log.${e.event}`, e.params));
}
