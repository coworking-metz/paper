import { loadConfig } from './config.ts';
import { EsclProxy, uscanTxt } from './core/escl-proxy.ts';
import { EventLog } from './core/events.ts';
import { IppProxy, dnsSdTxt } from './core/ipp-proxy.ts';
import { KeptDocuments } from './core/kept-documents.ts';
import { PrinterService } from './core/printer.ts';
import { ScannerService } from './core/scanner.ts';
import { announce } from './dns-sd.ts';
import { buildApp } from './http/app.ts';
import { createLogger, logEvent } from './log.ts';

const cfg = loadConfig();
const logger = createLogger(cfg.logLevel);
const events = new EventLog(cfg.logBufferSize, (e) => logEvent(logger, e));
const common = { timeoutMs: cfg.deviceTimeoutMs, events };
const dryRun = cfg.printerDryRun ? new KeptDocuments() : undefined;
const ipp = cfg.sharedPrinter
  ? new IppProxy({ ...common, deviceUrl: cfg.printerUrl, name: cfg.sharedPrinterName, dryRun })
  : undefined;
const escl = cfg.sharedScanner
  ? new EsclProxy({ ...common, deviceUrl: cfg.scannerUrl, name: cfg.sharedScannerName, scanTimeoutMs: cfg.scanTimeoutMs })
  : undefined;
const app = buildApp(
  cfg,
  {
    events,
    printer: new PrinterService({ ...common, url: cfg.printerUrl, dryRun }),
    scanner: new ScannerService({ ...common, url: cfg.scannerUrl, scanTimeoutMs: cfg.scanTimeoutMs, lastPrinted: cfg.scannerDryRun ? () => dryRun?.last() : undefined }),
    ipp,
    escl,
    dryRun,
  },
  logger,
);

await app.listen({ host: cfg.host, port: cfg.port });
const stops: (() => Promise<void>)[] = [];
if (ipp) {
  const txt = async () => dnsSdTxt(await ipp.printerAttributes(), { uuid: ipp.uuid, path: ipp.path });
  stops.push(announce({ event: 'ipp', type: 'ipp', subtypes: ['universal', 'print'], name: cfg.sharedPrinterName, port: cfg.port, txt }, events));
}
if (escl) {
  const txt = async () => uscanTxt(await escl.capabilities(), { uuid: escl.uuid, path: escl.path });
  stops.push(announce({ event: 'escl', type: 'uscan', name: cfg.sharedScannerName, port: cfg.port, txt }, events));
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void Promise.all([...stops.map((stop) => stop()), app.close()]).then(() => process.exit(0)));
}
events.add('info', 'service.started', {
  printer: cfg.printerUrl || 'disabled',
  scanner: cfg.scannerUrl || 'disabled',
  sharedPrinter: ipp ? cfg.sharedPrinterName : 'disabled',
  sharedScanner: escl ? cfg.sharedScannerName : 'disabled',
  printerDryRun: cfg.printerDryRun,
  scannerDryRun: cfg.scannerDryRun,
});
