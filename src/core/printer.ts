import { detectType, imageToPdf, mediaSizeMm, parsePageRanges, pdfPageCount, pdfToPwgRaster, selectPages } from './convert.ts';
import { ServiceError } from './errors.ts';
import type { EventLog } from './events.ts';
import { GROUP, IppClient, OP, TAG, attr, collection, groupOf, isSuccess, statusName, type IppAttribute, type IppCollection, type IppValue } from './ipp.ts';
import type { KeptDocuments } from './kept-documents.ts';

export const COLOR_MODES = ['color', 'monochrome'] as const;
export const SIDES = ['one-sided', 'two-sided-long-edge', 'two-sided-short-edge'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export type Sides = (typeof SIDES)[number];
export const ORIENTATIONS = { portrait: 3, landscape: 4, 'reverse-landscape': 5, 'reverse-portrait': 6, auto: 7 } as const;
export type Orientation = keyof typeof ORIENTATIONS;
export const QUALITIES = { draft: 3, normal: 4, high: 5 } as const;
export type Quality = keyof typeof QUALITIES;

export interface PrintOptions {
  copies: number;
  color: ColorMode;
  sides: Sides;
  media?: string;
  source?: string;
  mediaType?: string;
  orientation?: Orientation;
  numberUp?: number;
  scaling?: string;
  quality?: Quality;
  collate?: boolean;
  pages?: string;
}

export interface PrinterCapabilities {
  formats: string[];
  acceptedUploads: string[];
  colorModes: ColorMode[];
  sides: Sides[];
  copiesMax: number;
  media: string[];
  mediaDefault: string;
  mediaReady: string[];
  sources: string[];
  mediaTypes: string[];
  mediaTypeDefault?: string;
  orientations: Orientation[];
  numberUp: number[];
  scalings: string[];
  scalingDefault?: string;
  qualities: Quality[];
  collate: boolean;
}

export interface Marker {
  name: string;
  color: string;
  type: string;
  level: number;
  low: number;
}

export interface PrinterStatus {
  enabled: boolean;
  reachable: boolean;
  url?: string;
  model?: string;
  firmware?: string;
  state?: 'idle' | 'processing' | 'stopped';
  reasons: string[];
  message?: string;
  acceptingJobs?: boolean;
  queuedJobs?: number;
  markers: Marker[];
  capabilities?: PrinterCapabilities;
  error?: string;
}

export interface PrintJob {
  id: number;
  state: string;
  reasons: string[];
  createdAt?: string;
  completedAt?: string;
  pages?: number;
}

export interface PrintResult {
  jobId: number;
  format: string;
  converted: boolean;
}

const REQUESTED = [
  'printer-make-and-model', 'printer-state', 'printer-state-reasons', 'printer-state-message',
  'printer-is-accepting-jobs', 'queued-job-count', 'printer-firmware-string-version',
  'document-format-supported', 'sides-supported', 'print-color-mode-supported', 'copies-supported', 'media-default', 'media-supported', 'media-ready',
  'media-source-supported', 'media-type-supported', 'media-col-default', 'orientation-requested-supported', 'number-up-supported',
  'print-scaling-supported', 'print-scaling-default', 'print-quality-supported', 'multiple-document-handling-supported',
  'marker-names', 'marker-colors', 'marker-types', 'marker-levels', 'marker-low-levels',
  'pwg-raster-document-resolution-supported', 'pwg-raster-document-type-supported',
];

const PRINTER_STATES: Record<number, PrinterStatus['state']> = { 3: 'idle', 4: 'processing', 5: 'stopped' };
const JOB_ATTRIBUTES = attr(
  'requested-attributes', TAG.keyword,
  'job-id', 'job-state', 'job-state-reasons', 'date-time-at-creation', 'date-time-at-completed', 'job-impressions-completed',
);

const JOB_STATES: Record<number, string> = {
  3: 'pending', 4: 'pending-held', 5: 'processing', 6: 'processing-stopped', 7: 'canceled', 8: 'aborted', 9: 'completed',
};

export const str = (v: IppValue[] | undefined) => (v?.[0] == null ? undefined : String(v[0]));
export const strs = (v: IppValue[] | undefined) => (v ?? []).filter((x) => x != null).map(String);
const num = (v: IppValue[] | undefined) => (typeof v?.[0] === 'number' ? v[0] : undefined);
const enumKeys = <K extends string>(map: Record<K, number>, v: IppValue[] | undefined): K[] =>
  (Object.keys(map) as K[]).filter((k) => (v ?? []).includes(map[k]));
function check(option: string, value: unknown, allowed: readonly unknown[]): void {
  if (value !== undefined && !allowed.includes(value)) throw new ServiceError('INVALID_OPTION', { option, value: String(value) });
}

export interface PrinterServiceOptions {
  url: string;
  timeoutMs: number;
  events: EventLog;
  gs?: string;
  dryRun?: KeptDocuments;
}

export class PrinterService {
  private readonly o: PrinterServiceOptions;
  private readonly ipp: IppClient;

  constructor(o: PrinterServiceOptions) {
    this.o = o;
    this.ipp = new IppClient({ url: o.url, timeoutMs: Math.max(o.timeoutMs, 60_000) });
  }

  get enabled(): boolean {
    return this.o.url !== '';
  }

  private assertEnabled(): void {
    if (!this.enabled) throw new ServiceError('PRINTER_DISABLED');
  }

  private async attributes(): Promise<Record<string, IppValue[]>> {
    let res;
    try {
      res = await this.ipp.send(OP.getPrinterAttributes, [attr('requested-attributes', TAG.keyword, ...REQUESTED)]);
    } catch (cause) {
      throw new ServiceError('PRINTER_UNREACHABLE', { detail: String((cause as Error).message) }, { cause });
    }
    if (!isSuccess(res.code)) throw new ServiceError('PRINTER_REJECTED', { status: statusName(res.code) });
    return groupOf(res, GROUP.printer);
  }

  private static capabilities(a: Record<string, IppValue[]>): PrinterCapabilities {
    const formats = strs(a['document-format-supported']);
    const pdf = formats.includes('application/pdf') || formats.includes('image/pwg-raster');
    const acceptedUploads = ['application/pdf', 'image/jpeg', 'image/png'].filter((t) => pdf || formats.includes(t));
    const range = a['copies-supported']?.[0];
    const mediaDefault = str(a['media-default']) ?? 'iso_a4_210x297mm';
    const media = strs(a['media-supported']).filter((m) => !m.startsWith('custom_'));
    return {
      formats,
      acceptedUploads,
      colorModes: COLOR_MODES.filter((m) => strs(a['print-color-mode-supported']).includes(m)),
      sides: SIDES.filter((s) => s === 'one-sided' || strs(a['sides-supported']).includes(s)),
      copiesMax: range && typeof range === 'object' && 'upper' in range ? Number(range.upper) : 1,
      media: media.length ? media : [mediaDefault],
      mediaDefault,
      mediaReady: strs(a['media-ready']),
      sources: strs(a['media-source-supported']),
      mediaTypes: strs(a['media-type-supported']),
      mediaTypeDefault: str((a['media-col-default']?.[0] as IppCollection | undefined)?.['media-type']),
      orientations: enumKeys(ORIENTATIONS, a['orientation-requested-supported']),
      numberUp: (a['number-up-supported'] ?? []).filter((v): v is number => typeof v === 'number'),
      scalings: strs(a['print-scaling-supported']),
      scalingDefault: str(a['print-scaling-default']),
      qualities: enumKeys(QUALITIES, a['print-quality-supported']),
      collate: ['separate-documents-collated-copies', 'separate-documents-uncollated-copies'].every((k) => strs(a['multiple-document-handling-supported']).includes(k)),
    };
  }

  async status(): Promise<PrinterStatus> {
    if (!this.enabled) return { enabled: false, reachable: false, reasons: [], markers: [] };
    try {
      const a = await this.attributes();
      const names = strs(a['marker-names']);
      return {
        enabled: true,
        reachable: true,
        url: this.o.url,
        model: str(a['printer-make-and-model']),
        firmware: str(a['printer-firmware-string-version']),
        state: PRINTER_STATES[num(a['printer-state']) ?? 0],
        reasons: strs(a['printer-state-reasons']).filter((r) => r !== 'none'),
        message: str(a['printer-state-message']) || undefined,
        acceptingJobs: a['printer-is-accepting-jobs']?.[0] === true,
        queuedJobs: num(a['queued-job-count']),
        markers: names.map((name, i) => ({
          name,
          color: strs(a['marker-colors'])[i] ?? '',
          type: strs(a['marker-types'])[i] ?? '',
          level: Number(a['marker-levels']?.[i] ?? -1),
          low: Number(a['marker-low-levels']?.[i] ?? 0),
        })),
        capabilities: PrinterService.capabilities(a),
      };
    } catch (e) {
      return { enabled: true, reachable: false, url: this.o.url, reasons: [], markers: [], error: (e as Error).message };
    }
  }

  async print(doc: Buffer, opts: PrintOptions, client = 'unknown'): Promise<PrintResult> {
    this.assertEnabled();
    const type = detectType(doc);
    if (!type) throw new ServiceError('UNSUPPORTED_FILE_TYPE');

    const a = await this.attributes().catch((e: unknown) => {
      if (this.o.dryRun && e instanceof ServiceError && e.code === 'PRINTER_UNREACHABLE') return undefined;
      throw e;
    });
    if (!a) return this.keepInsteadOfPrinting(this.o.dryRun!, doc, type, type, opts, opts.media, client);
    const caps = PrinterService.capabilities(a);
    if (!Number.isInteger(opts.copies) || opts.copies < 1 || opts.copies > caps.copiesMax)
      throw new ServiceError('INVALID_OPTION', { option: 'copies', value: opts.copies });
    if (!caps.colorModes.includes(opts.color)) throw new ServiceError('INVALID_OPTION', { option: 'color', value: opts.color });
    if (!caps.sides.includes(opts.sides)) throw new ServiceError('INVALID_OPTION', { option: 'sides', value: opts.sides });
    const media = opts.media ?? caps.mediaDefault;
    check('media', media, caps.media);
    check('source', opts.source, caps.sources);
    check('mediaType', opts.mediaType, caps.mediaTypes);
    check('orientation', opts.orientation, caps.orientations);
    check('numberUp', opts.numberUp, caps.numberUp);
    check('scaling', opts.scaling, caps.scalings);
    check('quality', opts.quality, caps.qualities);
    if (opts.collate !== undefined && !caps.collate) throw new ServiceError('INVALID_OPTION', { option: 'collate', value: String(opts.collate) });
    if (a['printer-is-accepting-jobs']?.[0] === false) throw new ServiceError('PRINTER_NOT_ACCEPTING');

    let data = doc;
    let format: string = type;
    const page = mediaSizeMm(media);
    try {
      if (opts.pages?.trim()) {
        const count = type === 'application/pdf' ? await pdfPageCount(doc) : 1;
        const indices = parsePageRanges(opts.pages, count);
        if (!indices) throw new ServiceError('INVALID_OPTION', { option: 'pages', value: opts.pages });
        if (type === 'application/pdf' && indices.length !== count) data = await selectPages(doc, indices);
      }
      if (type !== 'application/pdf' && (caps.formats.includes('application/pdf') || !caps.formats.includes(type))) {
        const o = opts.orientation;
        data = await imageToPdf(doc, type, page, o === 'landscape' || o === 'reverse-landscape' ? true : o === 'auto' || !o ? undefined : false);
        format = 'application/pdf';
      }
      if (format === 'application/pdf' && !caps.formats.includes('application/pdf')) {
        if (!caps.formats.includes('image/pwg-raster')) throw new ServiceError('FORMAT_NOT_SUPPORTED_BY_PRINTER', { format: type });
        const dpi = a['pwg-raster-document-resolution-supported']?.[0];
        const color = opts.color === 'color' && strs(a['pwg-raster-document-type-supported']).includes('srgb_8');
        data = await pdfToPwgRaster(
          data,
          { color, dpi: dpi && typeof dpi === 'object' && 'x' in dpi ? Number(dpi.x) : 300, page },
          this.o.gs,
        );
        format = 'image/pwg-raster';
      }
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      this.o.events.add('error', 'print.conversionFailed', { from: type, detail: (e as Error).message, client });
      throw new ServiceError('CONVERSION_FAILED', {}, { cause: e });
    }

    const jobAttrs: IppAttribute[] = [attr('copies', TAG.integer, opts.copies), attr('print-color-mode', TAG.keyword, opts.color)];
    if (strs(a['sides-supported']).includes(opts.sides)) jobAttrs.push(attr('sides', TAG.keyword, opts.sides));
    if ((opts.source && opts.source !== 'auto') || opts.mediaType) {
      const size = mediaSizeMm(media);
      const members = [collection('media-size', attr('x-dimension', TAG.integer, Math.round(size.w * 100)), attr('y-dimension', TAG.integer, Math.round(size.h * 100)))];
      if (opts.source) members.push(attr('media-source', TAG.keyword, opts.source));
      if (opts.mediaType) members.push(attr('media-type', TAG.keyword, opts.mediaType));
      jobAttrs.push(collection('media-col', ...members));
    } else if (strs(a['media-supported']).includes(media)) jobAttrs.push(attr('media', TAG.keyword, media));
    if (opts.orientation && opts.orientation !== 'auto') jobAttrs.push(attr('orientation-requested', TAG.enum, ORIENTATIONS[opts.orientation]));
    if (opts.numberUp && opts.numberUp > 1) jobAttrs.push(attr('number-up', TAG.integer, opts.numberUp));
    if (opts.scaling) jobAttrs.push(attr('print-scaling', TAG.keyword, opts.scaling));
    if (opts.quality) jobAttrs.push(attr('print-quality', TAG.enum, QUALITIES[opts.quality]));
    if (opts.collate !== undefined)
      jobAttrs.push(attr('multiple-document-handling', TAG.keyword, `separate-documents-${opts.collate ? '' : 'un'}collated-copies`));

    if (this.o.dryRun) return this.keepInsteadOfPrinting(this.o.dryRun, data, type, format, opts, media, client);

    let res;
    try {
      res = await this.ipp.send(
        OP.printJob,
        [
          attr('requesting-user-name', TAG.name, 'paper'),
          attr('job-name', TAG.name, 'paper'),
          attr('document-format', TAG.mimeMediaType, format),
        ],
        jobAttrs,
        data,
      );
    } catch (cause) {
      throw new ServiceError('PRINTER_UNREACHABLE', { detail: String((cause as Error).message) }, { cause });
    }
    if (!isSuccess(res.code)) {
      const status = statusName(res.code);
      this.o.events.add('error', 'print.rejected', { status, client });
      if (res.code === 0x040a) throw new ServiceError('FORMAT_NOT_SUPPORTED_BY_PRINTER', { format });
      if (res.code === 0x0506) throw new ServiceError('PRINTER_NOT_ACCEPTING');
      throw new ServiceError('PRINTER_REJECTED', { status });
    }
    const jobId = num(groupOf(res, GROUP.job)['job-id']) ?? 0;
    const result = { jobId, format, converted: format !== type };
    this.o.events.add('info', 'print.submitted', {
      jobId, from: type, format, bytes: doc.length, copies: opts.copies, color: opts.color, sides: opts.sides, client,
    });
    return result;
  }

  private keepInsteadOfPrinting(kept: KeptDocuments, data: Buffer, type: string, format: string, opts: PrintOptions, media: string | undefined, client: string): PrintResult {
    const jobId = kept.newJobId();
    kept.keep(data, { jobId, format, copies: opts.copies, sides: opts.sides, color: opts.color, media });
    this.o.events.add('info', 'print.dryRun', { jobId, from: type, format, bytes: data.length, client });
    return { jobId, format, converted: format !== type };
  }

  private static job(attrs: Record<string, IppValue[]>): PrintJob {
    return {
      id: num(attrs['job-id']) ?? 0,
      state: JOB_STATES[num(attrs['job-state']) ?? 0] ?? 'unknown',
      reasons: strs(attrs['job-state-reasons']).filter((r) => r !== 'none'),
      createdAt: str(attrs['date-time-at-creation']),
      completedAt: str(attrs['date-time-at-completed']),
      pages: num(attrs['job-impressions-completed']),
    };
  }

  private async send(operation: number, operationAttrs: IppAttribute[]) {
    try {
      return await this.ipp.send(operation, operationAttrs);
    } catch (cause) {
      throw new ServiceError('PRINTER_UNREACHABLE', { detail: String((cause as Error).message) }, { cause });
    }
  }

  /** One job, whoever sent it: jobs carry no name nor owner. A dry run's kept documents count as printed. */
  async job(id: number): Promise<PrintJob> {
    this.assertEnabled();
    if (this.o.dryRun) {
      if (!this.o.dryRun.data(id)) throw new ServiceError('JOB_NOT_FOUND', { id });
      return { id, state: 'completed', reasons: [] };
    }
    const res = await this.send(OP.getJobAttributes, [attr('job-id', TAG.integer, id), JOB_ATTRIBUTES]);
    if (res.code === 0x0406) throw new ServiceError('JOB_NOT_FOUND', { id });
    if (!isSuccess(res.code)) throw new ServiceError('PRINTER_REJECTED', { status: statusName(res.code) });
    return PrinterService.job(groupOf(res, GROUP.job));
  }

  /** Jobs are all sent as the same user, so that any of them can be canceled until it is done. */
  async cancel(id: number, client = 'unknown'): Promise<PrintJob> {
    this.assertEnabled();
    if (this.o.dryRun) {
      if (!this.o.dryRun.data(id)) throw new ServiceError('JOB_NOT_FOUND', { id });
      throw new ServiceError('JOB_NOT_CANCELABLE', { id });
    }
    const res = await this.send(OP.cancelJob, [attr('job-id', TAG.integer, id), attr('requesting-user-name', TAG.name, 'paper')]);
    if (res.code === 0x0406) throw new ServiceError('JOB_NOT_FOUND', { id });
    if (res.code === 0x0404) throw new ServiceError('JOB_NOT_CANCELABLE', { id });
    if (!isSuccess(res.code)) throw new ServiceError('PRINTER_REJECTED', { status: statusName(res.code) });
    this.o.events.add('info', 'print.canceled', { jobId: id, client });
    return this.job(id);
  }

  async jobs(): Promise<PrintJob[]> {
    this.assertEnabled();
    const out: PrintJob[] = [];
    for (const which of ['not-completed', 'completed']) {
      let res;
      try {
        res = await this.ipp.send(OP.getJobs, [attr('which-jobs', TAG.keyword, which), attr('limit', TAG.integer, 20), JOB_ATTRIBUTES]);
      } catch (cause) {
        throw new ServiceError('PRINTER_UNREACHABLE', { detail: String((cause as Error).message) }, { cause });
      }
      if (!isSuccess(res.code)) continue;
      for (const g of res.groups.filter((g) => g.tag === GROUP.job)) out.push(PrinterService.job(g.attrs));
    }
    return out.sort((x, y) => y.id - x.id);
  }
}
