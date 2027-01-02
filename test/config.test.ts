import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

const load = (env: Record<string, string>) => {
  process.env = { ...saved, ...env };
  return loadConfig();
};

describe('configuration', () => {
  it('leaves the shared printer and scanner off by default', () => {
    for (const k of ['SHARED_PRINTER', 'SHARED_PRINTER_NAME', 'PRINTER_DRY_RUN', 'SCANNER_DRY_RUN', 'SHARED_SCANNER', 'SHARED_SCANNER_NAME']) delete process.env[k];
    expect(loadConfig()).toMatchObject({ sharedPrinter: false, sharedPrinterName: 'paper', printerDryRun: false, scannerDryRun: false, sharedScanner: false, sharedScannerName: 'paper' });
  });

  it('reads the switches', () => {
    expect(load({ SHARED_PRINTER: 'true', PRINTER_DRY_RUN: '1', SHARED_SCANNER: 'TRUE' })).toMatchObject({ sharedPrinter: true, printerDryRun: true, sharedScanner: true });
    expect(() => load({ SHARED_SCANNER: 'yes' })).toThrow('SHARED_SCANNER must be true or false');
  });

  it('refuses a share without its device', () => {
    expect(() => load({ SHARED_PRINTER: 'true', PRINTER_URL: '' })).toThrow('SHARED_PRINTER needs PRINTER_URL');
    expect(() => load({ SHARED_SCANNER: 'true', SCANNER_URL: '' })).toThrow('SHARED_SCANNER needs SCANNER_URL');
    expect(() => load({ SCANNER_DRY_RUN: 'true', PRINTER_DRY_RUN: 'false' })).toThrow('SCANNER_DRY_RUN needs PRINTER_DRY_RUN');
    expect(load({ SCANNER_DRY_RUN: 'true', SHARED_PRINTER: 'false', PRINTER_DRY_RUN: 'true' }).scannerDryRun).toBe(true);
  });

  it('refuses a name that does not fit in a DNS-SD label', () => {
    expect(load({ SHARED_PRINTER_NAME: 'é'.repeat(31) }).sharedPrinterName).toHaveLength(31);
    expect(() => load({ SHARED_PRINTER_NAME: 'é'.repeat(32) })).toThrow('SHARED_PRINTER_NAME must fit in 63 bytes');
    expect(() => load({ SHARED_SCANNER_NAME: 'x'.repeat(64) })).toThrow('SHARED_SCANNER_NAME must fit in 63 bytes');
  });
});
