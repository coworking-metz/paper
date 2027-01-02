import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { detectType } from '../src/core/convert.ts';
import { EventLog } from '../src/core/events.ts';
import { KeptDocuments } from '../src/core/kept-documents.ts';
import { PrinterService } from '../src/core/printer.ts';
import { JPEG, PNG, makePdf, startFakeDevice, type FakeDevice } from './fake-device.ts';

const hasGs = (() => {
  try {
    execFileSync('gs', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

let device: FakeDevice | undefined;
afterEach(() => device?.close());

async function setup(options = {}, dryRun?: KeptDocuments) {
  device = await startFakeDevice(options);
  const events = new EventLog(50);
  return { events, printer: new PrinterService({ url: device.ippUrl, timeoutMs: 2000, events, dryRun }) };
}

const opts = { copies: 2, color: 'monochrome', sides: 'two-sided-long-edge' } as const;

describe('PrinterService', () => {
  it('sends a PDF as-is with copies, color mode and sides, under a neutral job name', async () => {
    const { printer, events } = await setup();
    const pdf = await makePdf(2);
    const result = await printer.print(pdf, opts);
    expect(result).toEqual({ jobId: 100, format: 'application/pdf', converted: false });
    const job = device!.printed[0];
    expect(job.data.equals(pdf)).toBe(true);
    expect(job.attrs).toEqual({ copies: [2], 'print-color-mode': ['monochrome'], sides: ['two-sided-long-edge'], media: ['iso_a4_210x297mm'] });
    expect(events.list()[0]).toMatchObject({ event: 'print.submitted', params: { jobId: 100, copies: 2 } });
  });

  it('keeps the document in memory instead of printing it in dry run', async () => {
    const kept = new KeptDocuments();
    const { printer, events } = await setup({}, kept);
    const pdf = await makePdf(2);
    expect(await printer.print(pdf, opts)).toEqual({ jobId: 1, format: 'application/pdf', converted: false });
    expect(await printer.print(PNG, opts)).toMatchObject({ jobId: 2, format: 'application/pdf', converted: true });
    expect(device!.printed).toHaveLength(0);
    expect(kept.list()).toEqual([
      expect.objectContaining({ id: 2, jobId: 2, format: 'application/pdf' }),
      { id: 1, jobId: 1, time: expect.any(String), format: 'application/pdf', bytes: pdf.length, copies: 2, sides: 'two-sided-long-edge', color: 'monochrome', media: 'iso_a4_210x297mm' },
    ]);
    expect(kept.data(1)!.equals(pdf)).toBe(true);
    expect(detectType(kept.last()!)).toBe('application/pdf');
    expect(events.list()[1]).toMatchObject({ event: 'print.dryRun', params: { jobId: 1, from: 'application/pdf', format: 'application/pdf', bytes: pdf.length } });
  });

  it('keeps the document as uploaded in dry run when the printer is unreachable', async () => {
    const kept = new KeptDocuments();
    const events = new EventLog(50);
    const printer = new PrinterService({ url: 'ipp://127.0.0.1:9/ipp/print', timeoutMs: 500, events, dryRun: kept });
    expect(await printer.print(PNG, opts)).toEqual({ jobId: 1, format: 'image/png', converted: false });
    expect(kept.last()!.equals(PNG)).toBe(true);
    expect(kept.list()[0]).toMatchObject({ format: 'image/png', copies: 2, media: undefined });
    await expect(new PrinterService({ url: 'ipp://127.0.0.1:9/ipp/print', timeoutMs: 500, events }).print(PNG, opts)).rejects.toMatchObject({ code: 'PRINTER_UNREACHABLE' });
  });

  it('converts PNG (not supported by the printer) to PDF', async () => {
    const { printer } = await setup();
    const result = await printer.print(PNG, { copies: 1, color: 'color', sides: 'one-sided' });
    expect(result).toMatchObject({ format: 'application/pdf', converted: true });
    expect(detectType(device!.printed[0].data)).toBe('application/pdf');
  });

  it('prints on the chosen paper size: media attribute and image page size', async () => {
    const { printer } = await setup();
    await printer.print(PNG, { copies: 1, color: 'color', sides: 'one-sided', media: 'iso_a5_148x210mm' });
    const job = device!.printed[0];
    expect(job.attrs.media).toEqual(['iso_a5_148x210mm']);
    const { width, height } = (await PDFDocument.load(new Uint8Array(job.data))).getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([595, 420]);
  });

  it('refuses a paper size the printer does not list (custom bounds included)', async () => {
    const { printer } = await setup();
    for (const media of ['iso_a3_297x420mm', 'custom_min_76.2x127mm'])
      await expect(printer.print(PNG, { copies: 1, color: 'color', sides: 'one-sided', media })).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option: 'media' } });
    expect(device!.printed).toHaveLength(0);
  });

  it('sends every other setting the printer supports', async () => {
    const { printer } = await setup();
    await printer.print(await makePdf(1), {
      ...opts, orientation: 'landscape', numberUp: 2, scaling: 'fit', quality: 'normal', collate: false,
    });
    expect(device!.printed[0].attrs).toMatchObject({
      'orientation-requested': [4],
      'number-up': [2],
      'print-scaling': ['fit'],
      'print-quality': [4],
      'multiple-document-handling': ['separate-documents-uncollated-copies'],
    });
  });

  it('uses media-col (size + tray + type) when a tray or paper type is chosen', async () => {
    const { printer } = await setup();
    await printer.print(await makePdf(1), { ...opts, media: 'na_letter_8.5x11in', source: 'manual', mediaType: 'labels' });
    const { attrs } = device!.printed[0];
    expect(attrs.media).toBeUndefined();
    expect(attrs['media-col']).toEqual([
      { 'media-size': [{ 'x-dimension': [21590], 'y-dimension': [27940] }], 'media-source': ['manual'], 'media-type': ['labels'] },
    ]);
  });

  it('prints only the requested pages of a PDF', async () => {
    const { printer } = await setup();
    await printer.print(await makePdf(5), { ...opts, pages: '2-3, 5' });
    expect((await PDFDocument.load(new Uint8Array(device!.printed[0].data))).getPageCount()).toBe(3);
    expect(device!.printed[0].attrs['page-ranges']).toBeUndefined();
  });

  it('refuses settings outside what the printer lists, and bad page ranges', async () => {
    const { printer } = await setup();
    const bad = [
      { orientation: 'sideways' }, { numberUp: 3 }, { scaling: 'stretch' }, { quality: 'high' },
      { source: 'tray-9' }, { mediaType: 'transparency' }, { pages: '2-9' }, { pages: 'x' },
    ] as const;
    for (const b of bad) {
      const option = Object.keys(b)[0];
      await expect(printer.print(await makePdf(2), { ...opts, ...b } as never), option).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option } });
    }
    expect(device!.printed).toHaveLength(0);
  });

  it('wraps JPEG in PDF too, for consistent fit-to-page and EXIF rotation', async () => {
    const { printer } = await setup();
    expect(await printer.print(JPEG, { copies: 1, color: 'color', sides: 'one-sided' })).toMatchObject({ format: 'application/pdf', converted: true });
  });

  it('sends JPEG natively to a printer without PDF support', async () => {
    const { printer } = await setup({ formats: ['image/jpeg'] });
    expect(await printer.print(JPEG, { copies: 1, color: 'color', sides: 'one-sided' })).toMatchObject({ format: 'image/jpeg', converted: false });
  });

  it('refuses a PDF when the printer takes neither PDF nor PWG raster', async () => {
    const { printer } = await setup({ formats: ['image/jpeg'] });
    await expect(printer.print(await makePdf(), opts)).rejects.toMatchObject({ code: 'FORMAT_NOT_SUPPORTED_BY_PRINTER' });
    expect((await printer.status()).capabilities?.acceptedUploads).toEqual(['image/jpeg']);
  });

  it.skipIf(!hasGs)('rasterizes PDF with Ghostscript for a PWG-only printer', async () => {
    const { printer } = await setup({ formats: ['image/pwg-raster'] });
    const result = await printer.print(await makePdf(1), { copies: 1, color: 'monochrome', sides: 'one-sided' });
    expect(result).toMatchObject({ format: 'image/pwg-raster', converted: true });
    expect(device!.printed[0].data.subarray(0, 4).toString()).toBe('RaS2');
  });

  it('rejects unknown file types and invalid options', async () => {
    const { printer } = await setup();
    await expect(printer.print(Buffer.from('hello'), opts)).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
    const pdf = await makePdf();
    await expect(printer.print(pdf, { ...opts, copies: 0 })).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option: 'copies' } });
    await expect(printer.print(pdf, { ...opts, copies: 1000 })).rejects.toMatchObject({ code: 'INVALID_OPTION' });
    await expect(printer.print(pdf, { ...opts, color: 'sepia' as never })).rejects.toMatchObject({ code: 'INVALID_OPTION', params: { option: 'color' } });
    expect(device!.printed).toHaveLength(0);
  });

  it('reports a printer that does not accept jobs', async () => {
    const { printer } = await setup({ acceptingJobs: false });
    await expect(printer.print(await makePdf(), opts)).rejects.toMatchObject({ code: 'PRINTER_NOT_ACCEPTING' });
  });

  it('reports an unreachable printer', async () => {
    const events = new EventLog(10);
    const printer = new PrinterService({ url: 'ipp://127.0.0.1:9/ipp/print', timeoutMs: 500, events });
    await expect(printer.print(await makePdf(), opts)).rejects.toMatchObject({ code: 'PRINTER_UNREACHABLE' });
    expect(await printer.status()).toMatchObject({ enabled: true, reachable: false });
  });

  it('is disabled with an empty URL', async () => {
    const printer = new PrinterService({ url: '', timeoutMs: 500, events: new EventLog(1) });
    expect(await printer.status()).toMatchObject({ enabled: false });
    await expect(printer.print(await makePdf(), opts)).rejects.toMatchObject({ code: 'PRINTER_DISABLED' });
  });

  it('reads status, toner and capabilities from the device', async () => {
    const { printer } = await setup();
    const s = await printer.status();
    expect(s).toMatchObject({ reachable: true, model: 'Fake Printer 3000', state: 'idle', acceptingJobs: true, reasons: [] });
    expect(s.markers[1]).toEqual({ name: 'Y', color: '#FFFF00', type: 'toner', level: 5, low: 10 });
    expect(s.capabilities).toMatchObject({ copiesMax: 999, colorModes: ['color', 'monochrome'], media: ['iso_a4_210x297mm', 'iso_a5_148x210mm', 'na_letter_8.5x11in'], mediaDefault: 'iso_a4_210x297mm', mediaReady: ['iso_a4_210x297mm'] });
    expect(s.capabilities).toMatchObject({
      sources: ['auto', 'manual', 'main'],
      mediaTypeDefault: 'stationery',
      orientations: ['portrait', 'landscape', 'reverse-landscape', 'reverse-portrait', 'auto'],
      numberUp: [1, 2, 4],
      qualities: ['normal'],
      collate: true,
    });
  });

  it('lists jobs without their names', async () => {
    const { printer } = await setup();
    await printer.print(await makePdf(), opts);
    const jobs = await printer.jobs();
    expect(jobs).toEqual([{ id: 100, state: 'completed', reasons: [], createdAt: undefined, completedAt: undefined, pages: undefined }]);
    expect(JSON.stringify(jobs)).not.toContain('secret');
  });

  it('reads one job without its name, and cancels it until it is over', async () => {
    const { printer, events } = await setup();
    const { jobId } = await printer.print(await makePdf(), opts);
    const job = await printer.job(jobId);
    expect(job).toMatchObject({ id: jobId, state: 'pending', reasons: [] });
    expect(JSON.stringify(job)).not.toContain('secret');

    expect(await printer.cancel(jobId, '10.0.0.5')).toMatchObject({ id: jobId, state: 'canceled' });
    expect(device!.printed[0].operation['requesting-user-name']).toEqual(['paper']);
    expect(events.list()[0]).toMatchObject({ event: 'print.canceled', params: { jobId, client: '10.0.0.5' } });
    await expect(printer.cancel(jobId)).rejects.toMatchObject({ code: 'JOB_NOT_CANCELABLE' });
    await expect(printer.job(999)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    await expect(printer.cancel(999)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
  });

  it('shows a dry run\'s kept documents as printed, never cancelable', async () => {
    const kept = new KeptDocuments();
    const { printer } = await setup({}, kept);
    const { jobId } = await printer.print(await makePdf(), opts);
    expect(await printer.job(jobId)).toEqual({ id: jobId, state: 'completed', reasons: [] });
    await expect(printer.cancel(jobId)).rejects.toMatchObject({ code: 'JOB_NOT_CANCELABLE' });
    await expect(printer.job(jobId + 1)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
  });
});
