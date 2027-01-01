import { loadConfig } from './config.ts';
import { EventLog } from './core/events.ts';
import { PrinterService } from './core/printer.ts';
import { ScannerService } from './core/scanner.ts';
import { buildApp } from './http/app.ts';
import { createLogger, logEvent } from './log.ts';

const cfg = loadConfig();
const logger = createLogger(cfg.logLevel);
const events = new EventLog(cfg.logBufferSize, (e) => logEvent(logger, e));
const common = { timeoutMs: cfg.deviceTimeoutMs, events };
const app = buildApp(
  cfg,
  {
    events,
    printer: new PrinterService({ ...common, url: cfg.printerUrl }),
    scanner: new ScannerService({ ...common, url: cfg.scannerUrl, scanTimeoutMs: cfg.scanTimeoutMs }),
  },
  logger,
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}

await app.listen({ host: cfg.host, port: cfg.port });
events.add('info', 'service.started', { printer: cfg.printerUrl || 'disabled', scanner: cfg.scannerUrl || 'disabled' });
