export interface Config {
  host: string;
  port: number;
  printerUrl: string;
  scannerUrl: string;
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
  return {
    host: process.env.HOST || '0.0.0.0',
    port: int('PORT', 3000),
    printerUrl: url('PRINTER_URL', 'ipp://192.168.20.133:631/ipp/print', ['ipp:', 'http:']),
    scannerUrl: url('SCANNER_URL', 'http://192.168.20.133/eSCL', ['http:']),
    maxUploadBytes: int('MAX_UPLOAD_MB', 50) * 1024 * 1024,
    deviceTimeoutMs: int('DEVICE_TIMEOUT_S', 10) * 1000,
    scanTimeoutMs: int('SCAN_TIMEOUT_S', 300) * 1000,
    defaultLang: process.env.DEFAULT_LANG || 'fr',
    logLevel: process.env.LOG_LEVEL || 'info',
    logBufferSize: int('LOG_BUFFER_SIZE', 200),
  };
}
