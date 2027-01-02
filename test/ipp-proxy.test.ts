import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { EventLog } from '../src/core/events.ts';
import { IppProxy, dnsSdTxt, stableUuid } from '../src/core/ipp-proxy.ts';
import { KEPT_BYTES, KEPT_DOCUMENTS, KeptDocuments } from '../src/core/kept-documents.ts';
import { GROUP, OP, TAG, attr, collection, decode, decodeRaw, encode, encodeRaw, groupOf } from '../src/core/ipp.ts';
import { PrinterService } from '../src/core/printer.ts';
import { ScannerService } from '../src/core/scanner.ts';
import { buildApp } from '../src/http/app.ts';
import { fixture, makePdf, startFakeDevice, type FakeDevice } from './fake-device.ts';

let device: FakeDevice | undefined;
afterEach(() => device?.close());

const PUBLIC = 'ipp://paper.test:3000';

async function setup({ shared = true, dryRun = false, scanDryRun = false, keptBytes = undefined as number | undefined, device: deviceOptions = {} } = {}) {
  device = await startFakeDevice(deviceOptions);
  const cfg: Config = {
    host: '127.0.0.1', port: 0, printerUrl: device.ippUrl, scannerUrl: '', sharedPrinter: shared, sharedPrinterName: 'paper', printerDryRun: dryRun, scannerDryRun: scanDryRun, sharedScanner: false, sharedScannerName: 'paper',
    maxUploadBytes: 1024 * 1024, deviceTimeoutMs: 2000, scanTimeoutMs: 5000, defaultLang: 'en', logLevel: 'silent', logBufferSize: 50,
  };
  const events = new EventLog(cfg.logBufferSize);
  const common = { timeoutMs: cfg.deviceTimeoutMs, events };
  const kept = dryRun ? new KeptDocuments(keptBytes) : undefined;
  const ipp = new IppProxy({ ...common, deviceUrl: cfg.printerUrl, name: cfg.sharedPrinterName, dryRun: kept, documentTimeoutMs: 500 });
  const app = buildApp(cfg, {
    events,
    printer: new PrinterService({ ...common, url: cfg.printerUrl, dryRun: kept }),
    scanner: new ScannerService({ ...common, url: scanDryRun ? device.esclUrl : '', scanTimeoutMs: cfg.scanTimeoutMs, lastPrinted: scanDryRun ? () => kept?.last() : undefined }),
    ipp: shared ? ipp : undefined,
    dryRun: kept,
  });
  const send = async (code: number, operation: ReturnType<typeof attr>[], job: ReturnType<typeof attr>[] = [], data?: Buffer) => {
    const groups: { tag: number; attrs: ReturnType<typeof attr>[] }[] = [{
      tag: GROUP.operation,
      attrs: [attr('attributes-charset', TAG.charset, 'utf-8'), attr('attributes-natural-language', TAG.naturalLanguage, 'en'), attr('printer-uri', TAG.uri, `${PUBLIC}/ipp/print`), ...operation],
    }];
    if (job.length) groups.push({ tag: GROUP.job, attrs: job });
    const res = await app.inject({
      method: 'POST', url: '/ipp/print', remoteAddress: '::ffff:192.168.1.42', headers: { 'content-type': 'application/ipp', host: 'paper.test:3000' },
      payload: encode({ code, requestId: 7, groups, data }),
    });
    return { http: res.statusCode, type: res.headers['content-type'], msg: res.statusCode === 200 ? decode(res.rawPayload) : undefined };
  };
  return { app, events, ipp, send };
}

describe('IPP codec, raw form', () => {
  it('re-encodes a real Get-Printer-Attributes response byte for byte, collections included', () => {
    const bytes = fixture('brother-get-printer-attributes.bin');
    expect(encodeRaw(decodeRaw(bytes)).equals(bytes)).toBe(true);
  });

  it('rejects a truncated message', () => {
    const bytes = fixture('brother-get-printer-attributes.bin');
    expect(() => decodeRaw(bytes.subarray(0, 200))).toThrow(/truncated/);
  });
});

describe('IPP proxy', () => {
  it('relays Print-Job to the device: document and job attributes unchanged, names hidden, URIs rewritten both ways', async () => {
    const { send, events } = await setup();
    const pdf = await makePdf(2);
    const { http, type, msg } = await send(
      OP.printJob,
      [attr('requesting-user-name', TAG.name, 'alice'), attr('job-name', TAG.name, 'salaries-2027.pdf'), attr('document-format', TAG.mimeMediaType, 'application/pdf')],
      [attr('copies', TAG.integer, 2), collection('media-col', collection('media-size', attr('x-dimension', TAG.integer, 21000), attr('y-dimension', TAG.integer, 29700)), attr('media-source', TAG.keyword, 'main'))],
      pdf,
    );
    expect(http).toBe(200);
    expect(type).toBe('application/ipp');
    expect(msg!.code).toBe(0);
    expect(msg!.requestId).toBe(7);
    expect(msg!.version).toBe('2.0');

    const job = device!.printed[0];
    expect(job.data.equals(pdf)).toBe(true);
    expect(job.format).toBe('application/pdf');
    expect(job.operation['printer-uri']).toEqual([device!.ippUrl]);
    expect(job.operation['job-name']).toEqual(['paper']);
    expect(job.operation['requesting-user-name']).toEqual(['paper']);
    expect(job.attrs['copies']).toEqual([2]);
    expect(job.attrs['media-col']).toEqual([{ 'media-size': [{ 'x-dimension': [21000], 'y-dimension': [29700] }], 'media-source': ['main'] }]);

    const jobAttrs = groupOf(msg!, GROUP.job);
    expect(jobAttrs['job-uri']).toEqual([`${PUBLIC}/ipp/print/job-${job.id}`]);
    const logged = events.list().find((e) => e.event === 'ipp.submitted');
    expect(logged?.params).toEqual({ jobId: job.id, format: 'application/pdf', bytes: pdf.length, client: '192.168.1.42' });
    expect(JSON.stringify(events.list())).not.toContain('salaries');
  });

  it('announces an explicit port: a Host header without one means 80, not the IPP default 631', async () => {
    const { app } = await setup();
    const request = encode({ code: OP.getPrinterAttributes, requestId: 1, groups: [{ tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8')] }] });
    const res = await app.inject({ method: 'POST', url: '/ipp/print', headers: { 'content-type': 'application/ipp', host: 'paper.test' }, payload: request });
    expect(groupOf(decode(res.rawPayload), GROUP.printer)['printer-uri-supported']).toEqual(['ipp://paper.test:80/ipp/print']);
  });

  it('presents itself as the shared printer in Get-Printer-Attributes, capabilities passed through', async () => {
    const { send } = await setup();
    const { msg } = await send(OP.getPrinterAttributes, []);
    const p = groupOf(msg!, GROUP.printer);
    expect(p['printer-uri-supported']).toEqual([`${PUBLIC}/ipp/print`]);
    expect(p['uri-security-supported']).toEqual(['none']);
    expect(p['uri-authentication-supported']).toEqual(['none']);
    expect(p['printer-uuid']).toEqual([`urn:uuid:${stableUuid('paper')}`]);
    expect(p['printer-name']).toEqual(['paper']);
    expect(p['printer-more-info']).toEqual([`http://${new URL(PUBLIC).host}/`]);
    expect(p['printer-make-and-model']).toEqual(['Fake Printer 3000']);
    expect(p['copies-supported']).toEqual([{ lower: 1, upper: 999 }]);
    expect(p['media-col-default']).toEqual([{ 'media-type': ['stationery'] }]);
  });

  it('hides job names of every job listed by the device', async () => {
    const { send } = await setup();
    await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'application/pdf')], [], await makePdf());
    const { msg } = await send(OP.getJobs, [attr('which-jobs', TAG.keyword, 'completed')]);
    const jobs = msg!.groups.filter((g) => g.tag === GROUP.job);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].attrs['job-name']).toEqual(['paper']);
  });

  it('passes device errors through, and logs a rejected print', async () => {
    const { send, events } = await setup();
    const { msg } = await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'image/png')], [], Buffer.from('png'));
    expect(msg!.code).toBe(0x040a);
    expect(events.list()[0]).toMatchObject({ event: 'ipp.rejected', params: { status: 'client-error-document-format-not-supported' } });
  });

  it('answers in the IPP version of the request', async () => {
    const { app } = await setup();
    const request = encode({ code: OP.getPrinterAttributes, requestId: 1, groups: [{ tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8')] }] });
    request[1] = 1;
    request[0] = 1;
    const res = await app.inject({ method: 'POST', url: '/ipp/print', headers: { 'content-type': 'application/ipp' }, payload: request });
    expect(decode(res.rawPayload).version).toBe('1.1');
  });

  it('does not let a print be retried when the device got it but did not answer: no double print', async () => {
    const { send, events } = await setup({ device: { hangPrintJob: true } });
    const { msg } = await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'application/pdf')], [], await makePdf());
    expect(msg!.code).toBe(0x0500);
    expect(events.list()[0].event).toBe('ipp.uncertain');
  });

  it('lets a print be retried when it never reached the device', async () => {
    const server = createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    await new Promise((r) => server.close(r));
    const events = new EventLog(10);
    const proxy = new IppProxy({ deviceUrl: `ipp://127.0.0.1:${port}/ipp/print`, name: 'paper', timeoutMs: 500, events });
    const request = encode({ code: OP.printJob, requestId: 4, groups: [{ tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8')] }], data: Buffer.from('%PDF-') });
    expect(decode(await proxy.handle(request, `${PUBLIC}/ipp/print`)).code).toBe(0x0502);
    expect(events.list()[0].event).toBe('ipp.unreachable');
  });

  it('answers service-unavailable when the device is unreachable, bad-request on garbage', async () => {
    const events = new EventLog(10);
    const proxy = new IppProxy({ deviceUrl: 'ipp://127.0.0.1:1/ipp/print', name: 'paper', timeoutMs: 500, events });
    const request = encode({ code: OP.getPrinterAttributes, requestId: 3, groups: [{ tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8')] }] });
    const down = decode(await proxy.handle(request, `${PUBLIC}/ipp/print`));
    expect(down).toMatchObject({ code: 0x0502, requestId: 3 });
    expect(events.list()[0].event).toBe('ipp.unreachable');
    expect(decode(await proxy.handle(Buffer.from('nope'), `${PUBLIC}/ipp/print`)).code).toBe(0x0400);
  });

  it('is not served when no shared printer is configured', async () => {
    const { app } = await setup({ shared: false });
    const res = await app.inject({ method: 'POST', url: '/ipp/print', headers: { 'content-type': 'application/ipp' }, payload: Buffer.alloc(9) });
    expect(res.statusCode).toBe(404);
  });

  it('builds the DNS-SD TXT record from the device capabilities', async () => {
    const { ipp } = await setup();
    const txt = dnsSdTxt(await ipp.printerAttributes(), { uuid: ipp.uuid, path: ipp.path });
    expect(txt).toMatchObject({
      txtvers: '1', qtotal: '1', rp: 'ipp/print', ty: 'Fake Printer 3000', UUID: stableUuid('paper'),
      URF: 'V1.4,W8,SRGB24,RS300', Color: 'T', Duplex: 'T', kind: 'document,envelope',
    });
    expect(txt.pdl.split(',')).toContain('application/pdf');
    expect(stableUuid('paper')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('keeps and serves no document outside dry run', async () => {
    const { app, send } = await setup();
    await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'application/pdf')], [], await makePdf());
    expect(device!.printed).toHaveLength(1);
    expect((await app.inject({ url: '/api/status' })).json().dryRun).toEqual({ enabled: false });
    expect((await app.inject({ url: '/api/dry-run/documents' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/dry-run/documents/1' })).statusCode).toBe(404);
  });

  it('is not announced in the status, nor its documents served, when disabled', async () => {
    const { app } = await setup({ shared: false });
    expect((await app.inject({ url: '/api/status' })).json().sharedPrinter).toEqual({ enabled: false });
    expect((await app.inject({ url: '/api/dry-run/documents' })).statusCode).toBe(404);
  });
});

describe('IPP proxy, dry run', () => {
  it('keeps Print-Job documents in memory instead of printing them, and serves them back', async () => {
    const { app, send, events } = await setup({ dryRun: true });
    const status = (await app.inject({ url: '/api/status' })).json();
    expect(status.sharedPrinter).toEqual({ enabled: true, name: 'paper', dryRun: true });
    expect(status.dryRun).toEqual({ enabled: true, kept: KEPT_DOCUMENTS, keptBytes: KEPT_BYTES });
    const pdf = await makePdf();
    const { msg } = await send(
      OP.printJob,
      [attr('job-name', TAG.name, 'salaries-2027.pdf'), attr('document-format', TAG.mimeMediaType, 'application/pdf')],
      [attr('copies', TAG.integer, 3), attr('sides', TAG.keyword, 'two-sided-long-edge'), attr('print-color-mode', TAG.keyword, 'monochrome'), attr('media', TAG.keyword, 'iso_a4_210x297mm')],
      pdf,
    );
    expect(msg!.code).toBe(0);
    expect(groupOf(msg!, GROUP.job)).toMatchObject({ 'job-id': [1], 'job-uri': [`${PUBLIC}/ipp/print/1`], 'job-state': [9] });
    expect(device!.printed).toHaveLength(0);

    const list = (await app.inject({ url: '/api/dry-run/documents' })).json();
    expect(list).toEqual([{
      id: 1, jobId: 1, time: expect.any(String), format: 'application/pdf', bytes: pdf.length,
      copies: 3, sides: 'two-sided-long-edge', color: 'monochrome', media: 'iso_a4_210x297mm',
    }]);
    const doc = await app.inject({ url: '/api/dry-run/documents/1' });
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect(doc.headers['content-disposition']).toBe('inline; filename="paper-1.pdf"');
    expect(doc.rawPayload.equals(pdf)).toBe(true);
    expect((await app.inject({ url: '/api/dry-run/documents/9' })).statusCode).toBe(404);
    expect(events.list()[0]).toMatchObject({ event: 'ipp.dryRun', params: { jobId: 1, format: 'application/pdf', bytes: pdf.length, client: '192.168.1.42' } });
    expect(JSON.stringify(events.list())).not.toContain('salaries');
  });

  it('answers a scan with the last document printed when the scan is a dry run too', async () => {
    const { app, send, events } = await setup({ dryRun: true, scanDryRun: true });
    const scan = () => app.inject({ method: 'POST', url: '/api/scan', payload: { source: 'platen', format: 'jpeg', color: 'color', resolution: 300 } });
    expect((await scan()).json().error.code).toBe('NOTHING_PRINTED');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0]);
    const pdf = await makePdf();
    await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'image/jpeg')], [], jpeg);
    await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'application/pdf')], [], pdf);
    const res = await scan();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="scan-[\d-]+\.pdf"$/);
    expect(res.headers['x-scan-pages']).toBe('1');
    expect(res.rawPayload.equals(pdf)).toBe(true);
    expect(events.list()[0]).toMatchObject({ event: 'scan.dryRun', params: { pages: 1, bytes: pdf.length } });
  });

  it('serves a document of unknown type as a download only', async () => {
    const { app, send } = await setup({ dryRun: true });
    await send(OP.printJob, [attr('document-format', TAG.mimeMediaType, 'text/html')], [], Buffer.from('<script>alert(1)</script>'));
    const doc = await app.inject({ url: '/api/dry-run/documents/1' });
    expect(doc.headers['content-type']).toBe('application/octet-stream');
    expect(doc.headers['content-disposition']).toBe('attachment; filename="paper-1.bin"');
  });

  it('answers Create-Job, Send-Document and the job queries the way a printer does', async () => {
    const { app, send } = await setup({ dryRun: true });
    const created = await send(OP.createJob, []);
    const id = groupOf(created.msg!, GROUP.job)['job-id'][0];
    const sent = await send(OP.sendDocument, [attr('job-id', TAG.integer, Number(id)), attr('last-document', TAG.boolean, true), attr('document-format', TAG.mimeMediaType, 'image/jpeg')], [], Buffer.from([0xff, 0xd8, 0xff, 0]));
    expect(sent.msg!.code).toBe(0);
    expect((await send(OP.getJobAttributes, [attr('job-uri', TAG.uri, `${PUBLIC}/ipp/print/${id}`)])).msg!.code).toBe(0);
    expect((await send(OP.getJobAttributes, [attr('job-id', TAG.integer, 99)])).msg!.code).toBe(0x0406);
    const completed = (await send(OP.getJobs, [attr('which-jobs', TAG.keyword, 'completed')])).msg!;
    expect(completed.groups.filter((g) => g.tag === GROUP.job).map((g) => g.attrs['job-id'][0])).toEqual([id]);
    expect((await send(OP.getJobs, [])).msg!.groups.filter((g) => g.tag === GROUP.job)).toHaveLength(0);
    expect((await send(OP.validateJob, [])).msg!.code).toBe(0);
    expect((await send(0x003c, [])).msg!.code).toBe(0x0501);
    expect((await app.inject({ url: '/api/dry-run/documents' })).json()).toMatchObject([{ id: 1, jobId: id, format: 'image/jpeg' }]);
    expect(device!.printed).toHaveLength(0);
  });

  it('still reads the capabilities from the device', async () => {
    const { send } = await setup({ dryRun: true });
    const p = groupOf((await send(OP.getPrinterAttributes, [])).msg!, GROUP.printer);
    expect(p['printer-make-and-model']).toEqual(['Fake Printer 3000']);
    expect(p['printer-uri-supported']).toEqual([`${PUBLIC}/ipp/print`]);
  });

  it(`keeps the last ${KEPT_DOCUMENTS} documents only`, async () => {
    const { app, send } = await setup({ dryRun: true });
    for (let i = 0; i <= KEPT_DOCUMENTS; i++) await send(OP.printJob, [], [], Buffer.from([i]));
    const list = (await app.inject({ url: '/api/dry-run/documents' })).json();
    expect(list).toHaveLength(KEPT_DOCUMENTS);
    expect(list[0].id).toBe(KEPT_DOCUMENTS + 1);
    expect(list.at(-1).id).toBe(2);
  });

  it('keeps the documents within a total size, the newest one always', async () => {
    const { app, send } = await setup({ dryRun: true, keptBytes: 10 });
    for (let i = 0; i < 3; i++) await send(OP.printJob, [], [], Buffer.alloc(4, i));
    expect((await app.inject({ url: '/api/dry-run/documents' })).json().map((d: { id: number }) => d.id)).toEqual([3, 2]);
    await send(OP.printJob, [], [], Buffer.alloc(20));
    expect((await app.inject({ url: '/api/dry-run/documents' })).json().map((d: { id: number }) => d.id)).toEqual([4]);
    expect((await app.inject({ url: '/api/status' })).json().dryRun.keptBytes).toBe(10);
  });
});
