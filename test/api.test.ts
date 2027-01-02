import { existsSync, readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import pino from 'pino';
import { logEvent } from '../src/log.ts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { EventLog } from '../src/core/events.ts';
import { PrinterService } from '../src/core/printer.ts';
import { ScannerService } from '../src/core/scanner.ts';
import { buildApp } from '../src/http/app.ts';
import { pickLang, t } from '../src/http/i18n.ts';
import { makePdf, startFakeDevice, type FakeDevice } from './fake-device.ts';

let device: FakeDevice | undefined;
afterEach(() => device?.close());

async function setup(overrides: Partial<Config> = {}, deviceOptions = {}) {
  device = await startFakeDevice(deviceOptions);
  const cfg: Config = {
    host: '127.0.0.1', port: 0, printerUrl: device.ippUrl, scannerUrl: device.esclUrl,
    sharedPrinter: false, sharedPrinterName: 'paper', printerDryRun: false, scannerDryRun: false, sharedScanner: false, sharedScannerName: 'paper',
    maxUploadBytes: 1024 * 1024, deviceTimeoutMs: 2000, scanTimeoutMs: 5000, defaultLang: 'fr', logLevel: 'silent', logBufferSize: 50,
    ...overrides,
  };
  const events = new EventLog(cfg.logBufferSize);
  const common = { timeoutMs: cfg.deviceTimeoutMs, events };
  return buildApp(cfg, {
    events,
    printer: new PrinterService({ ...common, url: cfg.printerUrl }),
    scanner: new ScannerService({ ...common, url: cfg.scannerUrl, scanTimeoutMs: cfg.scanTimeoutMs, retryDelayMs: 10 }),
  });
}

function multipart(fields: Record<string, string>, file?: { name: string; data: Buffer }) {
  const boundary = '----paper-test';
  const parts: Buffer[] = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  if (file) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
    parts.push(file.data, Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('HTTP API', () => {
  it('GET /api/status reports both devices and limits', async () => {
    const app = await setup();
    const res = await app.inject('/api/status');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.printer).toMatchObject({ reachable: true, state: 'idle' });
    expect(body.scanner).toMatchObject({ reachable: true, state: 'Idle' });
    expect(body.limits.maxUploadBytes).toBe(1024 * 1024);
    expect(body.languages).toEqual(['fr', 'en']);
  });

  it('POST /api/print prints a PDF with the given options', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/print', ...multipart({ copies: '3', color: 'monochrome', sides: 'one-sided', media: 'iso_a5_148x210mm', orientation: 'landscape', numberUp: '2', collate: 'false', pages: '1' }, { name: 'a.pdf', data: await makePdf() }) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ jobId: 100, format: 'application/pdf', message: t('fr', 'print.success', { jobId: 100 }) });
    expect(device!.printed[0].attrs).toMatchObject({
      copies: [3], media: ['iso_a5_148x210mm'], 'orientation-requested': [4], 'number-up': [2],
      'multiple-document-handling': ['separate-documents-uncollated-copies'],
    });
  });

  it('validates uploads: type by content, size, presence', async () => {
    const app = await setup();
    const fake = await app.inject({ method: 'POST', url: '/api/print', ...multipart({}, { name: 'evil.pdf', data: Buffer.from('MZ not a pdf') }) });
    expect(fake.statusCode).toBe(415);
    expect(fake.json().error.code).toBe('UNSUPPORTED_FILE_TYPE');

    const big = await app.inject({ method: 'POST', url: '/api/print', ...multipart({}, { name: 'big.pdf', data: Buffer.alloc(2 * 1024 * 1024, 0x25) }) });
    expect(big.statusCode).toBe(413);
    expect(big.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', message: t('fr', 'error.FILE_TOO_LARGE', { max: 1 }) });

    const none = await app.inject({ method: 'POST', url: '/api/print', ...multipart({ copies: '1' }) });
    expect(none.json().error.code).toBe('FILE_MISSING');
    expect(device!.printed).toHaveLength(0);
  });

  it('translates errors from Accept-Language or ?lang=', async () => {
    const app = await setup();
    const body = multipart({ copies: '0' }, { name: 'a.pdf', data: await makePdf() });
    const en = await app.inject({ method: 'POST', url: '/api/print', ...body, headers: { ...body.headers, 'accept-language': 'en-US,en;q=0.9,fr;q=0.5' } });
    expect(en.statusCode).toBe(400);
    expect(en.json().error).toMatchObject({ code: 'INVALID_OPTION', message: t('en', 'error.INVALID_OPTION', { option: 'copies', value: 0 }) });
    const fr = await app.inject({ method: 'POST', url: '/api/print?lang=fr', ...body, headers: { ...body.headers, 'accept-language': 'en' } });
    expect(fr.json().error.message).toBe(t('fr', 'error.INVALID_OPTION', { option: 'copies', value: 0 }));
    expect(fr.json().error.message).not.toBe(en.json().error.message);
  });

  it('POST /api/scan streams the document as an attachment', async () => {
    const app = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/scan', payload: { source: 'platen', format: 'pdf', color: 'color', resolution: 300 } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="scan-\d{8}-\d{6}\.pdf"$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-scan-pages']).toBe('1');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('POST /api/scan validates the body and maps device errors', async () => {
    const app = await setup({}, { adfLoaded: false });
    const bad = await app.inject({ method: 'POST', url: '/api/scan', payload: { source: 'drum' }, headers: { 'accept-language': 'en' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_REQUEST');
    const empty = await app.inject({ method: 'POST', url: '/api/scan', payload: { source: 'adf' } });
    expect(empty.statusCode).toBe(409);
    expect(empty.json().error.code).toBe('ADF_EMPTY');
  });

  it('logs the address of the client who printed, scanned or unblocked the scanner', async () => {
    const app = await setup();
    const remoteAddress = '::ffff:192.168.1.42';
    await app.inject({ method: 'POST', url: '/api/print', remoteAddress, ...multipart({}, { name: 'a.pdf', data: await makePdf() }) });
    await app.inject({ method: 'POST', url: '/api/scan', remoteAddress, payload: { resolution: 100 } });
    await app.inject({ method: 'POST', url: '/api/scanner/reset', remoteAddress: 'fe80::1' });
    const logs = (await app.inject('/api/logs')).json() as { event: string; params: { client?: string } }[];
    expect(logs.map((l) => [l.event, l.params.client])).toEqual([
      ['scan.reset', 'fe80::1'],
      ['scan.completed', '192.168.1.42'],
      ['print.submitted', '192.168.1.42'],
    ]);
  });

  it('GET and DELETE /api/print/jobs/:id read and cancel a job', async () => {
    const app = await setup();
    await app.inject({ method: 'POST', url: '/api/print', ...multipart({}, { name: 'a.pdf', data: await makePdf() }) });
    const job = await app.inject('/api/print/jobs/100');
    expect(job.statusCode).toBe(200);
    expect(job.headers['cache-control']).toBe('no-store');
    expect(job.json()).toMatchObject({ id: 100, state: 'pending' });
    expect((await app.inject({ method: 'DELETE', url: '/api/print/jobs/100' })).json()).toMatchObject({ id: 100, state: 'canceled' });
    const again = await app.inject({ method: 'DELETE', url: '/api/print/jobs/100' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('JOB_NOT_CANCELABLE');
    expect((await app.inject('/api/print/jobs/101')).json().error.code).toBe('JOB_NOT_FOUND');
    expect((await app.inject('/api/print/jobs/abc')).statusCode).toBe(400);
  });

  it('GET /api/logs returns translated events, GET /api/jobs lists jobs', async () => {
    const app = await setup();
    await app.inject({ method: 'POST', url: '/api/scan', payload: { resolution: 100 } });
    const logs = (await app.inject({ url: '/api/logs', headers: { 'accept-language': 'en' } })).json();
    expect(logs[0]).toMatchObject({ level: 'info', event: 'scan.completed', params: { client: '127.0.0.1' } });
    expect(logs[0].message).toBe(t('en', 'log.scan.completed', logs[0].params));
    expect(logs[0].message).toMatch(/\(from 127\.0\.0\.1\)$/);
    const jobs = (await app.inject('/api/jobs')).json();
    expect(jobs.scan).toEqual([{ uri: '/eSCL/ScanJobs/job-1', state: 'Completed' }]);
  });

  it('works with the scanner disabled', async () => {
    const app = await setup({ scannerUrl: '' });
    expect((await app.inject('/api/status')).json().scanner).toMatchObject({ enabled: false });
    const res = await app.inject({ method: 'POST', url: '/api/scan', payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('SCANNER_DISABLED');
  });

  it.skipIf(!existsSync(new URL('../web/dist/index.html', import.meta.url)))('serves the page for front routes (vue-router)', async () => {
    const app = await setup();
    for (const url of ['/', '/scan', '/anything?lang=en']) expect((await app.inject(url)).headers['content-type'], url).toMatch(/text\/html/);
    expect((await app.inject('/missing.js')).statusCode).toBe(404);
  });

  it('answers unknown routes with a JSON 404', async () => {
    const app = await setup();
    const nf = await app.inject('/api/nope');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
  });
});

describe('i18n', () => {
  const flatKeys = (o: object, prefix = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`])).sort();
  const load = (dir: string, l: string) => flatKeys(JSON.parse(readFileSync(new URL(`../${dir}/${l}.json`, import.meta.url), 'utf8')));

  it('has the same keys in every locale (API and front)', () => {
    for (const dir of ['src/locales', 'web/src/locales']) expect(load(dir, 'en'), dir).toEqual(load(dir, 'fr'));
  });

  it('keeps front and API translations apart', () => {
    expect(load('src/locales', 'fr').every((k) => k.startsWith('error.') || k.startsWith('log.') || k === 'print.success')).toBe(true);
    expect(load('web/src/locales', 'fr').some((k) => k.startsWith('log.'))).toBe(false);
  });

  it('picks the language from query, then Accept-Language q-values, then default', () => {
    expect(pickLang('en', 'fr', 'fr')).toBe('en');
    expect(pickLang(undefined, 'de-DE,en;q=0.8,fr;q=0.9', 'fr')).toBe('fr');
    expect(pickLang(undefined, 'de', 'en')).toBe('en');
    expect(pickLang('xx', undefined, 'fr')).toBe('fr');
  });
});

describe('pino log', () => {
  it('writes one JSON line per event, in English, with technical params only', () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (chunk, _enc, done) => (lines.push(String(chunk)), done()) });
    const events = new EventLog(10, (e) => logEvent(pino({ base: undefined }, sink), e));
    events.add('info', 'scan.completed', { source: 'adf', format: 'pdf', color: 'grayscale', resolution: 300, pages: 3, bytes: 1234, ms: 900 });
    const line = JSON.parse(lines[0]);
    expect(line).toMatchObject({ level: 30, event: 'scan.completed', pages: 3, msg: expect.stringMatching(/^Scan: 3 page\(s\)/) });
  });
});
