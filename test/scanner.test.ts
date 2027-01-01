import { PDFDocument } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { EventLog } from '../src/core/events.ts';
import { ScannerService, type ScanOptions } from '../src/core/scanner.ts';
import { startFakeDevice, type FakeDevice } from './fake-device.ts';

let device: FakeDevice | undefined;
afterEach(() => device?.close());

async function setup(options = {}, scanTimeoutMs = 5000) {
  device = await startFakeDevice(options);
  const events = new EventLog(50);
  const scanner = new ScannerService({ url: device.esclUrl, timeoutMs: 2000, scanTimeoutMs, events, retryDelayMs: 10 });
  return { scanner, events };
}

const platenPdf: ScanOptions = { source: 'platen', format: 'pdf', color: 'grayscale', resolution: 300 };
const pages = async (pdf: Buffer) => (await PDFDocument.load(pdf)).getPageCount();

describe('ScannerService', () => {
  it('scans the platen to PDF with the requested settings, then frees the scanner', async () => {
    const { scanner, events } = await setup();
    const r = await scanner.scan(platenPdf);
    expect(r).toMatchObject({ contentType: 'application/pdf', extension: 'pdf', pages: 1 });
    expect(device!.scanJobs[0].requested).toEqual({ format: 'application/pdf', color: 'Grayscale8', resolution: '300', source: 'Platen' });
    expect(device!.scannerState()).toBe('Idle');
    expect(events.list()[0]).toMatchObject({ event: 'scan.completed', params: { pages: 1 } });
  });

  it('merges feeder pages into one PDF', async () => {
    const { scanner } = await setup({ adfPages: 3 });
    const r = await scanner.scan({ ...platenPdf, source: 'adf' });
    expect(r.pages).toBe(3);
    expect(await pages(r.data)).toBe(3);
    expect(device!.scanJobs[0].requested.source).toBe('Feeder');
  });

  it('returns a single JPEG, or a ZIP of JPEGs for several pages', async () => {
    const { scanner } = await setup({ adfPages: 2 });
    expect(await scanner.scan({ ...platenPdf, format: 'jpeg' })).toMatchObject({ contentType: 'image/jpeg', extension: 'jpg' });
    const zip = await scanner.scan({ ...platenPdf, source: 'adf', format: 'jpeg' });
    expect(zip).toMatchObject({ contentType: 'application/zip', extension: 'zip', pages: 2 });
    expect(Object.keys(unzipSync(new Uint8Array(zip.data)))).toEqual(['scan-01.jpg', 'scan-02.jpg']);
  });

  it('wraps JPEG pages in a PDF when the scanner ignores the PDF request', async () => {
    const { scanner } = await setup({ alwaysJpeg: true, adfPages: 2 });
    const r = await scanner.scan({ ...platenPdf, source: 'adf' });
    expect(r.contentType).toBe('application/pdf');
    expect(await pages(r.data)).toBe(2);
  });

  it('waits while the scanner answers 503 on NextDocument', async () => {
    const { scanner } = await setup({ notReadyCount: 3 });
    expect((await scanner.scan(platenPdf)).pages).toBe(1);
  });

  it('maps eSCL 409 Conflict to SCAN_SETTINGS_REJECTED, not "busy"', async () => {
    const { scanner } = await setup({ rejectSettings: true });
    await expect(scanner.scan(platenPdf)).rejects.toMatchObject({ code: 'SCAN_SETTINGS_REJECTED' });
  });

  it('reports an empty feeder', async () => {
    const { scanner, events } = await setup({ adfLoaded: false });
    await expect(scanner.scan({ ...platenPdf, source: 'adf' })).rejects.toMatchObject({ code: 'ADF_EMPTY' });
    expect(device!.scanJobs).toHaveLength(0);
    expect(events.list()[0]).toMatchObject({ level: 'warn', event: 'scan.failed', params: { code: 'ADF_EMPTY' } });
  });

  it('reports a scanner kept busy by another client', async () => {
    const { scanner } = await setup();
    device!.scanJobs.push({ id: 'stuck', pages: [], state: 'Processing', requested: {} });
    await expect(scanner.scan(platenPdf)).rejects.toMatchObject({ code: 'SCANNER_BUSY' });
  });

  it('runs one scan at a time', async () => {
    const { scanner } = await setup({ notReadyCount: 5 });
    const first = scanner.scan(platenPdf);
    await expect(scanner.scan(platenPdf)).rejects.toMatchObject({ code: 'SCAN_IN_PROGRESS' });
    await first;
    await expect(scanner.scan(platenPdf)).resolves.toBeTruthy();
  });

  it('rejects options the scanner does not offer', async () => {
    const { scanner } = await setup();
    await expect(scanner.scan({ ...platenPdf, resolution: 1200 })).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option: 'resolution' } });
    await expect(scanner.scan({ ...platenPdf, color: 'sepia' as never })).rejects.toMatchObject({ code: 'INVALID_OPTION' });
    await expect(scanner.scan({ ...platenPdf, format: 'jpeg', color: 'bw' })).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option: 'color' } });
    expect(device!.scanJobs).toHaveLength(0);
    expect((await scanner.scan({ ...platenPdf, color: 'bw' })).pages).toBe(1);
  });

  it('cancels the job on timeout so the scanner is not left blocked', async () => {
    const { scanner } = await setup({ hangNextDocument: true }, 300);
    await expect(scanner.scan(platenPdf)).rejects.toMatchObject({ code: 'SCAN_FAILED' });
    expect(device!.scanJobs[0].state).toBe('Canceled');
    expect(device!.scannerState()).toBe('Idle');
  });

  it('unblocks jobs abandoned by other clients', async () => {
    const { scanner } = await setup();
    device!.scanJobs.push({ id: 'stuck', pages: [Buffer.from('x')], state: 'Processing', requested: {} });
    expect(await scanner.reset()).toBe(1);
    expect(device!.scannerState()).toBe('Idle');
    expect((await scanner.scan(platenPdf)).pages).toBe(1);
  });

  it('exposes simplified capabilities in status', async () => {
    const { scanner } = await setup();
    const s = await scanner.status();
    expect(s).toMatchObject({ reachable: true, state: 'Idle', adfState: 'ScannerAdfLoaded', scanning: false });
    expect(s.sources.adf).toEqual({
      formats: ['pdf', 'jpeg'], colors: ['color', 'grayscale', 'bw'], resolutions: [100, 200, 300, 600], capacity: 50,
      sizes: ['iso_a4_210x297mm', 'na_letter_8.5x11in', 'na_legal_8.5x14in', 'iso_a5_148x210mm', 'iso_a6_105x148mm', 'iso_b5_176x250mm', 'jis_b5_182x257mm', 'na_executive_7.25x10.5in'],
      intents: ['document', 'text-and-graphic', 'photo', 'preview'],
      binaryRenderings: ['halftone', 'threshold'],
      duplex: false,
      blankPageRemoval: true,
    });
    expect(s.sources.platen?.sizes).not.toContain('na_legal_8.5x14in');
    expect(s.adjustments).toEqual({
      brightness: { min: -5, max: 5, normal: 0, step: 1 },
      contrast: { min: -5, max: 5, normal: 0, step: 1 },
      compression: { min: 1, max: 3, normal: 2, step: 1 },
    });
  });

  it('sends the scan area, intent, adjustments and feeder options', async () => {
    const { scanner } = await setup();
    await scanner.scan({
      source: 'adf', format: 'pdf', color: 'bw', resolution: 300, size: 'iso_a5_148x210mm', intent: 'text-and-graphic',
      adjustments: { brightness: 2, compression: 1 }, binaryRendering: 'threshold', blankPageRemoval: true,
    });
    const xml = device!.scanJobs[0].xml!;
    for (const part of ['<pwg:Width>1748</pwg:Width>', '<pwg:Height>2480</pwg:Height>', 'Intent>TextAndGraphic<', 'BinaryRendering>Threshold<', 'Brightness>2<', 'CompressionFactor>1<', 'BlankPageDetectionAndRemoval>true<'])
      expect(xml).toContain(part);
    expect(xml, 'no duplex feeder').not.toContain('Duplex');
  });

  it('defaults to A4, clamped to the glass (3507 high, A4 is 3508)', async () => {
    const { scanner } = await setup();
    await scanner.scan({ source: 'platen', format: 'pdf', color: 'color', resolution: 300 });
    const xml = device!.scanJobs[0].xml!;
    expect(xml).toContain('<pwg:Width>2480</pwg:Width>');
    expect(xml).toContain('<pwg:Height>3507</pwg:Height>');
    expect(xml).not.toContain('Duplex');
    expect(xml).not.toContain('BlankPage');
  });

  it('refuses settings the scanner does not offer', async () => {
    const { scanner } = await setup();
    const base = { source: 'platen', format: 'pdf', color: 'color', resolution: 300 } as const;
    const bad = [
      { size: 'na_legal_8.5x14in' }, { intent: 'object' }, { adjustments: { brightness: 6 } }, { adjustments: { sharpen: 1 } },
      { binaryRendering: 'threshold' }, { blankPageRemoval: true }, { duplex: true },
    ];
    for (const b of bad) await expect(scanner.scan({ ...base, ...b } as never), JSON.stringify(b)).rejects.toMatchObject({ code: 'INVALID_OPTION' });
    expect(device!.scanJobs).toHaveLength(0);
  });
});

