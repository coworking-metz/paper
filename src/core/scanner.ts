import { setTimeout as sleep } from 'node:timers/promises';
import { zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { detectType, mediaSizeMm, pdfPageCount } from './convert.ts';
import { ServiceError } from './errors.ts';
import { ADJUSTMENTS, EsclClient, buildScanSettings, type Adjustment, type EsclCapabilities, type EsclJob, type Range, type SourceCaps } from './escl.ts';
import type { EventLog } from './events.ts';

export const SCAN_SOURCES = ['platen', 'adf'] as const;
export const SCAN_FORMATS = ['pdf', 'jpeg'] as const;
export const SCAN_COLORS = ['color', 'grayscale', 'bw'] as const;
export type ScanSource = (typeof SCAN_SOURCES)[number];
export type ScanFormat = (typeof SCAN_FORMATS)[number];
export type ScanColor = (typeof SCAN_COLORS)[number];
export const SCAN_INTENTS = {
  document: 'Document', 'text-and-graphic': 'TextAndGraphic', photo: 'Photo', preview: 'Preview', object: 'Object', 'business-card': 'BusinessCard',
} as const;
export type ScanIntent = keyof typeof SCAN_INTENTS;
export const SCAN_ADJUSTMENTS = {
  brightness: 'Brightness', contrast: 'Contrast', compression: 'CompressionFactor', sharpen: 'Sharpen', threshold: 'Threshold',
  gamma: 'Gamma', highlight: 'Highlight', shadow: 'Shadow', noiseRemoval: 'NoiseRemoval',
} as const satisfies Record<string, Adjustment>;
export type ScanAdjustment = keyof typeof SCAN_ADJUSTMENTS;
export const BINARY_RENDERINGS = { halftone: 'Halftone', threshold: 'Threshold' } as const;
export type BinaryRendering = keyof typeof BINARY_RENDERINGS;
export const SCAN_SIZES = [
  'iso_a4_210x297mm', 'na_letter_8.5x11in', 'na_legal_8.5x14in', 'iso_a5_148x210mm', 'iso_a6_105x148mm',
  'iso_b5_176x250mm', 'jis_b5_182x257mm', 'na_executive_7.25x10.5in',
] as const;

export interface ScanOptions {
  source: ScanSource;
  format: ScanFormat;
  color: ScanColor;
  resolution: number;
  size?: string;
  intent?: ScanIntent;
  adjustments?: Partial<Record<ScanAdjustment, number>>;
  binaryRendering?: BinaryRendering;
  blankPageRemoval?: boolean;
  duplex?: boolean;
}

export interface ScanResult {
  data: Buffer;
  contentType: string;
  extension: 'pdf' | 'jpg' | 'png' | 'zip' | 'bin';
  pages: number;
}

export interface ScanSourceCapabilities {
  formats: ScanFormat[];
  colors: ScanColor[];
  resolutions: number[];
  capacity?: number;
  sizes: string[];
  intents: ScanIntent[];
  binaryRenderings: BinaryRendering[];
  duplex?: boolean;
  blankPageRemoval?: boolean;
}

export interface ScannerStatus {
  enabled: boolean;
  reachable: boolean;
  url?: string;
  model?: string;
  state?: string;
  adfState?: string;
  scanning: boolean;
  jobs: EsclJob[];
  sources: Partial<Record<ScanSource, ScanSourceCapabilities>>;
  adjustments: Partial<Record<ScanAdjustment, Range>>;
  error?: string;
}

const COLOR_MODE: Record<ScanColor, string> = { color: 'RGB24', grayscale: 'Grayscale8', bw: 'BlackAndWhite1' };
const MIME: Record<ScanFormat, string> = { pdf: 'application/pdf', jpeg: 'image/jpeg' };
function area(keyword: string): { width: number; height: number } {
  const mm = mediaSizeMm(keyword);
  return { width: Math.round((mm.w / 25.4) * 300), height: Math.round((mm.h / 25.4) * 300) };
}
const fits = (src: SourceCaps, a: { width: number; height: number }) =>
  a.width <= src.maxWidth + 3 && a.height <= src.maxHeight + 3 && a.width >= src.minWidth && a.height >= src.minHeight;

const pick = <K extends string>(map: Record<K, string>, values: string[]) => (Object.keys(map) as K[]).filter((k) => values.includes(map[k]));

function simplify(caps: EsclCapabilities, source: ScanSource): ScanSourceCapabilities | undefined {
  const src = source === 'adf' ? caps.adf : caps.platen;
  if (!src) return undefined;
  return {
    formats: SCAN_FORMATS.filter((f) => src.formats.includes(MIME[f])),
    colors: SCAN_COLORS.filter((c) => src.colorModes.includes(COLOR_MODE[c])),
    resolutions: src.resolutions,
    sizes: SCAN_SIZES.filter((k) => fits(src, area(k))),
    intents: src.intents.length ? pick(SCAN_INTENTS, src.intents) : ['document'],
    binaryRenderings: pick(BINARY_RENDERINGS, src.binaryRenderings),
    ...(caps.adf && source === 'adf'
      ? { capacity: caps.adf.capacity, duplex: caps.adf.duplex, blankPageRemoval: caps.blankPageRemoval }
      : {}),
  };
}

function adjustments(caps: EsclCapabilities): Partial<Record<ScanAdjustment, Range>> {
  return Object.fromEntries(
    (Object.keys(SCAN_ADJUSTMENTS) as ScanAdjustment[]).filter((k) => caps.adjustments[SCAN_ADJUSTMENTS[k]]).map((k) => [k, caps.adjustments[SCAN_ADJUSTMENTS[k]]]),
  );
}

const clamp = (a: { width: number; height: number }, src: SourceCaps) => ({
  width: Math.min(a.width, src.maxWidth || a.width),
  height: Math.min(a.height, src.maxHeight || a.height),
});

const DRY_RUN_EXTENSIONS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', unknown: 'bin' } as const;

function invalid(option: string, value: unknown): never {
  throw new ServiceError('INVALID_OPTION', { option, value: String(value) });
}

export interface ScannerServiceOptions {
  url: string;
  timeoutMs: number;
  scanTimeoutMs: number;
  events: EventLog;
  retryDelayMs?: number;
  lastPrinted?: () => Buffer | undefined;
}

export class ScannerService {
  private readonly o: ScannerServiceOptions;
  private readonly escl: EsclClient;
  private scanning = false;

  constructor(o: ScannerServiceOptions) {
    this.o = o;
    this.escl = new EsclClient({ url: o.url, timeoutMs: o.timeoutMs });
  }

  get enabled(): boolean {
    return this.o.url !== '';
  }

  private async device<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (cause) {
      throw new ServiceError('SCANNER_UNREACHABLE', { detail: String((cause as Error).message) }, { cause });
    }
  }

  async status(): Promise<ScannerStatus> {
    const base = { scanning: this.scanning, jobs: [], sources: {}, adjustments: {} };
    if (!this.enabled) return { enabled: false, reachable: false, ...base };
    try {
      const [caps, st] = await Promise.all([this.escl.capabilities(), this.escl.status()]);
      const sources: ScannerStatus['sources'] = {};
      for (const s of SCAN_SOURCES) if (simplify(caps, s)) sources[s] = simplify(caps, s);
      return { enabled: true, reachable: true, url: this.o.url, model: caps.model, ...base, ...st, sources, adjustments: adjustments(caps) };
    } catch (e) {
      return { enabled: true, reachable: false, url: this.o.url, ...base, error: (e as Error).message };
    }
  }

  async scan(opts: ScanOptions, client = 'unknown'): Promise<ScanResult> {
    if (!this.enabled) throw new ServiceError('SCANNER_DISABLED');
    if (this.o.lastPrinted) return this.replayLastPrinted(this.o.lastPrinted(), client);
    if (this.scanning) throw new ServiceError('SCAN_IN_PROGRESS');
    this.scanning = true;
    const started = Date.now();
    try {
      const caps: EsclCapabilities = await this.device(() => this.escl.capabilities());
      const simple = simplify(caps, opts.source);
      if (!simple) throw new ServiceError('INVALID_OPTION', { option: 'source', value: opts.source });
      if (!simple.formats.includes(opts.format)) throw new ServiceError('INVALID_OPTION', { option: 'format', value: opts.format });
      if (!simple.colors.includes(opts.color) || (opts.format === 'jpeg' && opts.color === 'bw'))
        throw new ServiceError('INVALID_OPTION', { option: 'color', value: opts.color });
      if (!simple.resolutions.includes(opts.resolution))
        throw new ServiceError('INVALID_OPTION', { option: 'resolution', value: opts.resolution });
      const size = opts.size ?? simple.sizes[0];
      if (!size || !simple.sizes.includes(size)) invalid('size', size);
      if (opts.intent && !simple.intents.includes(opts.intent)) invalid('intent', opts.intent);
      const ranges = adjustments(caps);
      for (const [k, v] of Object.entries(opts.adjustments ?? {}) as [ScanAdjustment, number][]) {
        const r = ranges[k];
        if (!r || !Number.isInteger(v) || v < r.min || v > r.max || (v - r.min) % r.step) invalid(k, v);
      }
      if (opts.binaryRendering && (opts.color !== 'bw' || !simple.binaryRenderings.includes(opts.binaryRendering)))
        invalid('binaryRendering', opts.binaryRendering);
      if (opts.blankPageRemoval && !simple.blankPageRemoval) invalid('blankPageRemoval', true);
      if (opts.duplex && !simple.duplex) invalid('duplex', true);

      const st = await this.device(() => this.escl.status());
      if (st.state !== 'Idle') throw new ServiceError('SCANNER_BUSY', { state: st.state });
      if (opts.source === 'adf' && st.adfState === 'ScannerAdfEmpty') throw new ServiceError('ADF_EMPTY');

      const settings = buildScanSettings({
        source: opts.source === 'adf' ? 'Feeder' : 'Platen',
        colorMode: COLOR_MODE[opts.color],
        format: MIME[opts.format],
        resolution: opts.resolution,
        ...clamp(area(size), opts.source === 'adf' ? caps.adf! : caps.platen!),
        intent: SCAN_INTENTS[opts.intent ?? 'document'],
        binaryRendering: opts.binaryRendering && BINARY_RENDERINGS[opts.binaryRendering],
        duplex: simple.duplex ? Boolean(opts.duplex) : undefined,
        adjustments: Object.fromEntries(Object.entries(opts.adjustments ?? {}).map(([k, v]) => [SCAN_ADJUSTMENTS[k as ScanAdjustment], v])),
        blankPageRemoval: simple.blankPageRemoval ? Boolean(opts.blankPageRemoval) : undefined,
      });
      const { job, status } = await this.device(() => this.escl.createJob(settings));
      if (!job) {
        if (status === 503) throw new ServiceError('SCANNER_BUSY', { state: `HTTP ${status}` });
        if (status === 409) throw new ServiceError('SCAN_SETTINGS_REJECTED');
        if (opts.source === 'adf') {
          const after = await this.escl.status().catch(() => undefined);
          if (!after || after.adfState !== 'ScannerAdfLoaded') throw new ServiceError('ADF_EMPTY');
        }
        throw new ServiceError('SCAN_FAILED', { detail: `HTTP ${status}` });
      }

      const pages = await this.collect(job, started);
      const result = await ScannerService.assemble(pages, opts.format, opts.resolution);
      this.o.events.add('info', 'scan.completed', {
        source: opts.source, format: opts.format, color: opts.color, resolution: opts.resolution, size,
        pages: result.pages, bytes: result.data.length, ms: Date.now() - started, client,
      });
      return result;
    } catch (e) {
      const code = e instanceof ServiceError ? e.code : 'SCAN_FAILED';
      this.o.events.add(code === 'ADF_EMPTY' || code === 'SCANNER_BUSY' ? 'warn' : 'error', 'scan.failed', { code, source: opts.source, client });
      throw e instanceof ServiceError ? e : new ServiceError('SCAN_FAILED', { detail: (e as Error).message }, { cause: e });
    } finally {
      this.scanning = false;
    }
  }

  private async replayLastPrinted(data: Buffer | undefined, client: string): Promise<ScanResult> {
    if (!data) throw new ServiceError('NOTHING_PRINTED');
    const type = detectType(data);
    const result: ScanResult = {
      data,
      contentType: type ?? 'application/octet-stream',
      extension: DRY_RUN_EXTENSIONS[type ?? 'unknown'],
      pages: type === 'application/pdf' ? await pdfPageCount(data).catch(() => 1) : 1,
    };
    this.o.events.add('info', 'scan.dryRun', { pages: result.pages, bytes: data.length, client });
    return result;
  }

  private async collect(job: string, started: number): Promise<Buffer[]> {
    const pages: Buffer[] = [];
    let finished = false;
    try {
      for (;;) {
        const left = this.o.scanTimeoutMs - (Date.now() - started);
        if (left <= 0) throw new ServiceError('SCAN_TIMEOUT');
        let res;
        try {
          res = await this.escl.nextDocument(job, left);
        } catch (cause) {
          throw new ServiceError('SCAN_FAILED', { detail: String((cause as Error).message) }, { cause });
        }
        if (res.status === 200) pages.push(res.body);
        else if (res.status === 404) {
          finished = true;
          break;
        } else if (res.status === 503) await sleep(this.o.retryDelayMs ?? 1000);
        else throw new ServiceError('SCAN_FAILED', { detail: `NextDocument HTTP ${res.status}` });
      }
    } finally {
      if (!finished) await this.escl.deleteJob(job).catch(() => undefined);
    }
    if (pages.length === 0) throw new ServiceError('SCAN_FAILED', { detail: 'no document' });
    return pages;
  }

  static async assemble(docs: Buffer[], format: ScanFormat, dpi: number): Promise<ScanResult> {
    if (format === 'jpeg') {
      if (docs.some((d) => detectType(d) !== 'image/jpeg')) throw new ServiceError('SCAN_FAILED', { detail: 'unexpected format' });
      if (docs.length === 1) return { data: docs[0], contentType: 'image/jpeg', extension: 'jpg', pages: 1 };
      const files = Object.fromEntries(docs.map((d, i) => [`scan-${String(i + 1).padStart(2, '0')}.jpg`, new Uint8Array(d)]));
      return { data: Buffer.from(zipSync(files, { level: 0 })), contentType: 'application/zip', extension: 'zip', pages: docs.length };
    }
    if (docs.length === 1 && detectType(docs[0]) === 'application/pdf') {
      const pages = (await PDFDocument.load(docs[0], { ignoreEncryption: true })).getPageCount();
      return { data: docs[0], contentType: 'application/pdf', extension: 'pdf', pages };
    }
    const out = await PDFDocument.create();
    for (const d of docs) {
      const type = detectType(d);
      if (type === 'application/pdf') {
        const src = await PDFDocument.load(d, { ignoreEncryption: true });
        for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
      } else if (type === 'image/jpeg') {
        const img = await out.embedJpg(new Uint8Array(d));
        const [w, h] = [(img.width * 72) / dpi, (img.height * 72) / dpi];
        out.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
      } else throw new ServiceError('SCAN_FAILED', { detail: 'unexpected format' });
    }
    return { data: Buffer.from(await out.save()), contentType: 'application/pdf', extension: 'pdf', pages: out.getPageCount() };
  }

  async reset(client = 'unknown'): Promise<number> {
    if (!this.enabled) throw new ServiceError('SCANNER_DISABLED');
    if (this.scanning) throw new ServiceError('SCAN_IN_PROGRESS');
    const st = await this.device(() => this.escl.status());
    const stuck = st.jobs.filter((j) => j.state === 'Processing' || j.state === 'Pending');
    for (const j of stuck) {
      const path = new URL(j.uri, this.o.url).pathname;
      for (let i = 0; i < 100; i++) {
        const res = await this.escl.nextDocument(path, this.o.timeoutMs).catch(() => undefined);
        if (!res || res.status !== 200) break;
      }
      await this.escl.deleteJob(path).catch(() => undefined);
    }
    this.o.events.add('warn', 'scan.reset', { jobs: stuck.length, client });
    return stuck.length;
  }
}
