export interface Config {
  host: string;
  port: number;
  printerUrl: string;
  scannerUrl: string;
  sharedPrinter: boolean;
  sharedPrinterName: string;
  printerDryRun: boolean;
  scannerDryRun: boolean;
  sharedScanner: boolean;
  sharedScannerName: string;
  maxUploadBytes: number;
  deviceTimeoutMs: number;
  scanTimeoutMs: number;
  defaultLang: string;
  logLevel: string;
  logBufferSize: number;
}

function int(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min} (got "${raw}")`);
  return n;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase();
  if (raw === '') return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`${name} must be true or false (got "${raw}")`);
}

function url(name: string, fallback: string, protocols: string[]): string {
  const raw = (process.env[name] ?? fallback).trim();
  if (raw === '') return '';
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`${name} is not a valid URL (got "${raw}")`);
  }
  if (!protocols.includes(u.protocol)) throw new Error(`${name} must use ${protocols.join(' / ')} (got "${raw}")`);
  return raw.replace(/\/+$/, '');
}

export function loadConfig(): Config {
  const cfg: Config = {
    host: process.env.HOST || '0.0.0.0',
    port: int('PORT', 3000),
    printerUrl: url('PRINTER_URL', 'ipp://192.168.20.133:631/ipp/print', ['ipp:', 'http:']),
    scannerUrl: url('SCANNER_URL', 'http://192.168.20.133/eSCL', ['http:']),
    sharedPrinter: bool('SHARED_PRINTER', false),
    sharedPrinterName: process.env.SHARED_PRINTER_NAME?.trim() || 'paper',
    printerDryRun: bool('PRINTER_DRY_RUN', false),
    scannerDryRun: bool('SCANNER_DRY_RUN', false),
    sharedScanner: bool('SHARED_SCANNER', false),
    sharedScannerName: process.env.SHARED_SCANNER_NAME?.trim() || 'paper',
    maxUploadBytes: int('MAX_UPLOAD_MB', 50) * 1024 * 1024,
    deviceTimeoutMs: int('DEVICE_TIMEOUT_S', 10) * 1000,
    scanTimeoutMs: int('SCAN_TIMEOUT_S', 300) * 1000,
    defaultLang: process.env.DEFAULT_LANG || 'fr',
    logLevel: process.env.LOG_LEVEL || 'info',
    logBufferSize: int('LOG_BUFFER_SIZE', 200),
  };
  for (const [name, value] of [['SHARED_PRINTER_NAME', cfg.sharedPrinterName], ['SHARED_SCANNER_NAME', cfg.sharedScannerName]])
    if (Buffer.byteLength(value) > 63) throw new Error(`${name} must fit in 63 bytes (got "${value}")`);
  if (cfg.sharedPrinter && !cfg.printerUrl) throw new Error('SHARED_PRINTER needs PRINTER_URL');
  if (cfg.scannerDryRun && !cfg.printerDryRun) throw new Error('SCANNER_DRY_RUN needs PRINTER_DRY_RUN');
  if (cfg.sharedScanner && !cfg.scannerUrl) throw new Error('SHARED_SCANNER needs SCANNER_URL');
  return cfg;
}
