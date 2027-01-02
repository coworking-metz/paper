import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { EsclProxy, uscanTxt } from '../src/core/escl-proxy.ts';
import { buildScanSettings, parseCapabilities } from '../src/core/escl.ts';
import { EventLog } from '../src/core/events.ts';
import { stableUuid } from '../src/core/ipp-proxy.ts';
import { PrinterService } from '../src/core/printer.ts';
import { ScannerService } from '../src/core/scanner.ts';
import { buildApp } from '../src/http/app.ts';
import { fixture, startFakeDevice, type FakeDevice } from './fake-device.ts';

let device: FakeDevice | undefined;
afterEach(() => device?.close());

const HOST = 'paper.test:3000';
const SETTINGS = buildScanSettings({ source: 'Platen', colorMode: 'RGB24', format: 'application/pdf', resolution: 300, width: 2480, height: 3508 });

async function setup({ shared = true } = {}) {
  device = await startFakeDevice();
  const cfg: Config = {
    host: '127.0.0.1', port: 0, printerUrl: '', scannerUrl: device.esclUrl,
    sharedPrinter: false, sharedPrinterName: 'paper', printerDryRun: false, scannerDryRun: false, sharedScanner: shared, sharedScannerName: 'paper',
    maxUploadBytes: 1024 * 1024, deviceTimeoutMs: 2000, scanTimeoutMs: 5000, defaultLang: 'en', logLevel: 'silent', logBufferSize: 50,
  };
  const events = new EventLog(cfg.logBufferSize);
  const common = { timeoutMs: cfg.deviceTimeoutMs, events };
  const app = buildApp(cfg, {
    events,
    printer: new PrinterService({ ...common, url: '' }),
    scanner: new ScannerService({ ...common, url: cfg.scannerUrl, scanTimeoutMs: cfg.scanTimeoutMs }),
    escl: shared ? new EsclProxy({ ...common, deviceUrl: cfg.scannerUrl, name: cfg.sharedScannerName, scanTimeoutMs: cfg.scanTimeoutMs }) : undefined,
  });
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: string) =>
    app.inject({ method, url, payload, remoteAddress: '192.168.1.43', headers: { host: HOST, ...(payload ? { 'content-type': 'text/xml' } : {}) } });
  return { app, events, call };
}

describe('eSCL proxy', () => {
  it('relays the capabilities under the shared identity', async () => {
    const { app, call } = await setup();
    const res = await call('GET', '/eSCL/ScannerCapabilities');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/xml/);
    expect(res.body).toContain(`<scan:UUID>${stableUuid('paper')}</scan:UUID>`);
    expect(res.body).toContain('Brother DCP-L3560CDW series');
    expect((await app.inject({ url: '/api/status' })).json().sharedScanner).toEqual({ enabled: true, name: 'paper' });
  });

  it('relays a whole scan: job creation with its location rewritten, pages until 404, deletion', async () => {
    const { call, events } = await setup();
    const created = await call('POST', '/eSCL/ScanJobs', SETTINGS);
    expect(created.statusCode).toBe(201);
    expect(created.headers.location).toBe(`http://${HOST}/eSCL/ScanJobs/job-1`);
    expect(device!.scanJobs[0].requested).toEqual({ format: 'application/pdf', color: 'RGB24', resolution: '300', source: 'Platen' });

    const status = await call('GET', '/eSCL/ScannerStatus');
    expect(status.body).toContain('<pwg:State>Processing</pwg:State>');
    const page = await call('GET', '/eSCL/ScanJobs/job-1/NextDocument');
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('application/pdf');
    expect(page.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await call('GET', '/eSCL/ScanJobs/job-1/NextDocument')).statusCode).toBe(404);
    expect(device!.scannerState()).toBe('Idle');
    expect(events.list()[0]).toMatchObject({ event: 'escl.submitted', params: { client: '192.168.1.43' } });

    await call('POST', '/eSCL/ScanJobs', SETTINGS);
    expect((await call('DELETE', '/eSCL/ScanJobs/job-2')).statusCode).toBe(200);
    expect(device!.scanJobs[1].state).toBe('Canceled');
  });

  it('passes the scanner refusals through, and logs them', async () => {
    const { call, events } = await setup();
    await call('POST', '/eSCL/ScanJobs', SETTINGS);
    expect((await call('POST', '/eSCL/ScanJobs', SETTINGS)).statusCode).toBe(503);
    expect(events.list()[0]).toMatchObject({ event: 'escl.rejected', params: { status: 503, client: '192.168.1.43' } });
  });

  it('answers 503 when the scanner is unreachable', async () => {
    const events = new EventLog(10);
    const proxy = new EsclProxy({ deviceUrl: 'http://127.0.0.1:1/eSCL', name: 'paper', timeoutMs: 500, scanTimeoutMs: 500, events });
    expect((await proxy.handle({ method: 'GET', path: '/ScannerStatus' }, `http://${HOST}`)).status).toBe(503);
    expect(events.list()[0].event).toBe('escl.unreachable');
  });

  it('is not served when no shared scanner is configured', async () => {
    const { app, call } = await setup({ shared: false });
    expect((await call('POST', '/eSCL/ScanJobs', SETTINGS)).statusCode).toBe(404);
    expect(device!.scanJobs).toHaveLength(0);
    expect((await app.inject({ url: '/api/status' })).json().sharedScanner).toEqual({ enabled: false });
  });

  it('builds the DNS-SD TXT record from the scanner capabilities', () => {
    const txt = uscanTxt(parseCapabilities(fixture('brother-escl-capabilities.xml').toString()), { uuid: stableUuid('paper'), path: '/eSCL' });
    expect(txt).toEqual({
      txtvers: '1', vers: '2.93', rs: 'eSCL', ty: 'Brother DCP-L3560CDW series', UUID: stableUuid('paper'),
      pdl: 'application/pdf,image/jpeg', cs: 'color,grayscale,binary', is: 'platen,adf', duplex: 'F',
    });
  });
});
