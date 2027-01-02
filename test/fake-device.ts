import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PDFDocument } from 'pdf-lib';
import { GROUP, OP, TAG, attr, collection, decode, encode, groupOf, type IppAttribute } from '../src/core/ipp.ts';

export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
export const JPEG = fixture('4x2.jpg');
export const PNG = fixture('4x2.png');

export async function makePdf(pages = 1): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i++) pdf.addPage([200, 300]);
  return Buffer.from(await pdf.save());
}

export interface PrintedJob {
  id: number;
  format: string;
  operation: Record<string, unknown[]>;
  attrs: Record<string, unknown[]>;
  data: Buffer;
  // IPP job-state: 3 pending, 7 canceled, 9 completed
  state: number;
}

export interface FakeDeviceOptions {
  formats?: string[];
  printerState?: number;
  acceptingJobs?: boolean;
  adfPages?: number;
  adfLoaded?: boolean;
  notReadyCount?: number;
  hangNextDocument?: boolean;
  hangPrintJob?: boolean;
  rejectSettings?: boolean;
  alwaysJpeg?: boolean;
}

interface ScanJob {
  id: string;
  pages: Buffer[];
  state: 'Processing' | 'Completed' | 'Canceled';
  requested: Record<string, string>;
  xml?: string;
}

export interface FakeDevice {
  ippUrl: string;
  esclUrl: string;
  printed: PrintedJob[];
  scanJobs: ScanJob[];
  options: FakeDeviceOptions;
  scannerState(): string;
  close(): Promise<void>;
}

const range = (lower: number, upper: number) => {
  const b = Buffer.alloc(8);
  b.writeInt32BE(lower, 0);
  b.writeInt32BE(upper, 4);
  return b;
};

const tagValue = (xml: string, tag: string) => xml.match(new RegExp(`<[\\w]+:${tag}>([^<]*)<`))?.[1] ?? '';

export async function startFakeDevice(options: FakeDeviceOptions = {}): Promise<FakeDevice> {
  const o: FakeDeviceOptions = { formats: ['application/pdf', 'image/jpeg', 'image/pwg-raster'], adfPages: 3, adfLoaded: true, ...options };
  const printed: PrintedJob[] = [];
  const scanJobs: ScanJob[] = [];
  let nextJobId = 100;
  let notReady = 0;
  const capabilities = fixture('brother-escl-capabilities.xml').toString();
  const active = () => scanJobs.find((j) => j.state === 'Processing');

  function ipp(body: Buffer, host: string): Buffer {
    const req = decode(body);
    const op = groupOf(req, GROUP.operation);
    const reply = (status: number, groups: { tag: number; attrs: IppAttribute[] }[] = []) =>
      encode({
        code: status,
        requestId: req.requestId,
        groups: [{ tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8'), attr('attributes-natural-language', TAG.naturalLanguage, 'en')] }, ...groups],
      });

    if (req.code === OP.getPrinterAttributes) {
      return reply(0, [{
        tag: GROUP.printer,
        attrs: [
          attr('printer-uri-supported', TAG.uri, `ipp://${host}/ipp/print`, 'ipps://fake-printer.local:443/ipp/print'),
          attr('uri-security-supported', TAG.keyword, 'none', 'tls'),
          attr('uri-authentication-supported', TAG.keyword, 'none', 'none'),
          attr('printer-uuid', TAG.uri, 'urn:uuid:00000000-0000-4000-8000-000000000001'),
          attr('printer-name', TAG.name, 'FAKE-3000'),
          attr('printer-more-info', TAG.uri, `http://${host}/`),
          attr('urf-supported', TAG.keyword, 'V1.4', 'W8', 'SRGB24', 'RS300'),
          attr('printer-kind', TAG.keyword, 'document', 'envelope'),
          attr('printer-make-and-model', TAG.text, 'Fake Printer 3000'),
          attr('printer-state', TAG.enum, o.printerState ?? 3),
          attr('printer-state-reasons', TAG.keyword, 'none'),
          attr('printer-is-accepting-jobs', TAG.boolean, o.acceptingJobs ?? true),
          attr('queued-job-count', TAG.integer, 0),
          attr('document-format-supported', TAG.mimeMediaType, 'application/octet-stream', ...o.formats!),
          attr('sides-supported', TAG.keyword, 'one-sided', 'two-sided-long-edge', 'two-sided-short-edge'),
          attr('print-color-mode-supported', TAG.keyword, 'auto', 'color', 'monochrome'),
          attr('copies-supported', TAG.rangeOfInteger, range(1, 999)),
          attr('media-default', TAG.keyword, 'iso_a4_210x297mm'),
          attr('media-supported', TAG.keyword, 'iso_a4_210x297mm', 'iso_a5_148x210mm', 'na_letter_8.5x11in', 'custom_min_76.2x127mm'),
          attr('media-ready', TAG.keyword, 'iso_a4_210x297mm'),
          attr('media-source-supported', TAG.keyword, 'auto', 'manual', 'main'),
          attr('media-type-supported', TAG.keyword, 'stationery', 'stationery-heavyweight', 'labels'),
          collection('media-col-default', attr('media-type', TAG.keyword, 'stationery')),
          attr('orientation-requested-supported', TAG.enum, 3, 4, 5, 6, 7),
          attr('number-up-supported', TAG.integer, 1, 2, 4),
          attr('print-scaling-supported', TAG.keyword, 'auto', 'fit', 'fill', 'none'),
          attr('print-scaling-default', TAG.keyword, 'auto'),
          attr('print-quality-supported', TAG.enum, 4),
          attr('multiple-document-handling-supported', TAG.keyword, 'separate-documents-collated-copies', 'separate-documents-uncollated-copies'),
          attr('marker-names', TAG.name, 'BK', 'Y'),
          attr('marker-colors', TAG.name, '#000000', '#FFFF00'),
          attr('marker-types', TAG.keyword, 'toner', 'toner'),
          attr('marker-levels', TAG.integer, 40, 5),
          attr('marker-low-levels', TAG.integer, 10, 10),
          attr('pwg-raster-document-resolution-supported', TAG.resolution, Buffer.from([0, 0, 1, 44, 0, 0, 1, 44, 3])),
          attr('pwg-raster-document-type-supported', TAG.keyword, 'sgray_8', 'srgb_8'),
        ],
      }]);
    }
    if (req.code === OP.printJob) {
      const format = String(op['document-format']?.[0] ?? 'application/octet-stream');
      if (!o.formats!.includes(format)) return reply(0x040a);
      if (o.acceptingJobs === false) return reply(0x0506);
      const id = nextJobId++;
      printed.push({ id, format, operation: op, attrs: groupOf(req, GROUP.job), data: req.data, state: 3 });
      return reply(0, [{ tag: GROUP.job, attrs: [attr('job-id', TAG.integer, id), attr('job-uri', TAG.uri, `ipp://${host}/ipp/print/job-${id}`), attr('job-state', TAG.enum, 3)] }]);
    }
    if (req.code === OP.getJobAttributes || req.code === OP.cancelJob) {
      const job = printed.find((j) => j.id === op['job-id']?.[0]);
      if (!job) return reply(0x0406);
      if (req.code === OP.cancelJob) {
        if (job.state >= 7) return reply(0x0404);
        job.state = 7;
        return reply(0);
      }
      return reply(0, [{ tag: GROUP.job, attrs: [attr('job-id', TAG.integer, job.id), attr('job-state', TAG.enum, job.state), attr('job-name', TAG.name, 'secret.pdf')] }]);
    }
    if (req.code === OP.getJobs) {
      if (op['which-jobs']?.[0] !== 'completed') return reply(0);
      return reply(0, printed.map((j) => ({ tag: GROUP.job, attrs: [attr('job-id', TAG.integer, j.id), attr('job-state', TAG.enum, 9), attr('job-name', TAG.name, 'secret.pdf')] })));
    }
    return reply(0x0501);
  }

  async function createScanJob(xml: string): Promise<{ status: number; location?: string }> {
    if (active()) return { status: 503 };
    const source = tagValue(xml, 'InputSource');
    if (source === 'Feeder' && !o.adfLoaded) return { status: 500 };
    if (o.rejectSettings) return { status: 409 };
    if (tagValue(xml, 'DocumentFormat') === 'image/jpeg' && tagValue(xml, 'ColorMode') === 'BlackAndWhite1') return { status: 409 };
    const inOrder = xml.indexOf('DocumentFormat') < xml.indexOf('InputSource') && xml.indexOf('InputSource') < xml.indexOf('XResolution');
    const requested = inOrder
      ? { format: tagValue(xml, 'DocumentFormat'), color: tagValue(xml, 'ColorMode'), resolution: tagValue(xml, 'XResolution'), source }
      : { format: 'image/jpeg', color: 'RGB24', resolution: '200', source: 'Platen' };
    const count = source === 'Feeder' ? o.adfPages! : 1;
    const pages: Buffer[] = [];
    for (let i = 0; i < count; i++) pages.push(requested.format === 'application/pdf' && !o.alwaysJpeg ? await makePdf(1) : JPEG);
    const id = `job-${scanJobs.length + 1}`;
    scanJobs.push({ id, pages, state: 'Processing', requested, xml });
    notReady = o.notReadyCount ?? 0;
    return { status: 201, location: `/eSCL/ScanJobs/${id}` };
  }

  function scannerStatus(): string {
    const jobs = scanJobs
      .map((j) => `<scan:JobInfo><pwg:JobUri>/eSCL/ScanJobs/${j.id}</pwg:JobUri><pwg:JobState>${j.state}</pwg:JobState></scan:JobInfo>`)
      .join('');
    return (
      '<?xml version="1.0" encoding="UTF-8"?><scan:ScannerStatus xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">' +
      `<pwg:Version>2.93</pwg:Version><pwg:State>${active() ? 'Processing' : 'Idle'}</pwg:State>` +
      `<scan:AdfState>${o.adfLoaded ? 'ScannerAdfLoaded' : 'ScannerAdfEmpty'}</scan:AdfState>` +
      (jobs ? `<scan:Jobs>${jobs}</scan:Jobs>` : '') +
      '</scan:ScannerStatus>'
    );
  }

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = req.url ?? '';
    const send = (status: number, data: Buffer | string = '', type = 'text/xml', headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': type, ...headers });
      res.end(data);
    };

    if (url === '/ipp/print' && req.method === 'POST' && o.hangPrintJob && decode(body).code === OP.printJob) return;
    if (url === '/ipp/print' && req.method === 'POST') return send(200, ipp(body, req.headers.host ?? ''), 'application/ipp');
    if (url === '/eSCL/ScannerCapabilities') return send(200, capabilities);
    if (url === '/eSCL/ScannerStatus') return send(200, scannerStatus());
    if (url === '/eSCL/ScanJobs' && req.method === 'POST') {
      const r = await createScanJob(body.toString());
      return send(r.status, '', 'text/html', r.location ? { Location: `http://${req.headers.host}${r.location}` } : {});
    }
    const m = url.match(/^\/eSCL\/ScanJobs\/([\w-]+)(\/NextDocument)?$/);
    const job = m && scanJobs.find((j) => j.id === m[1]);
    if (job && m[2] && req.method === 'GET') {
      if (o.hangNextDocument) return;
      if (job.state !== 'Processing') return send(404);
      if (notReady > 0) {
        notReady--;
        return send(503);
      }
      const page = job.pages.shift();
      if (!page) {
        job.state = 'Completed';
        return send(404);
      }
      return send(200, page, page[0] === 0xff ? 'image/jpeg' : 'application/pdf');
    }
    if (job && !m[2] && req.method === 'DELETE') {
      if (job.state !== 'Processing') return send(404);
      job.state = 'Canceled';
      return send(200);
    }
    send(404);
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    ippUrl: `ipp://127.0.0.1:${port}/ipp/print`,
    esclUrl: `http://127.0.0.1:${port}/eSCL`,
    printed,
    scanJobs,
    options: o,
    scannerState: () => (active() ? 'Processing' : 'Idle'),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
