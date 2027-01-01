import { XMLParser } from 'fast-xml-parser';
import { httpRequest, type HttpResponse } from './http.ts';

export interface SourceCaps {
  colorModes: string[];
  formats: string[];
  resolutions: number[];
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
  intents: string[];
  binaryRenderings: string[];
}

export const ADJUSTMENTS = ['Brightness', 'CompressionFactor', 'Contrast', 'Gamma', 'Highlight', 'NoiseRemoval', 'Shadow', 'Sharpen', 'Threshold'] as const;
export type Adjustment = (typeof ADJUSTMENTS)[number];
export interface Range {
  min: number;
  max: number;
  normal: number;
  step: number;
}

export interface EsclCapabilities {
  model?: string;
  version?: string;
  platen?: SourceCaps;
  adf?: SourceCaps & { capacity?: number; duplex: boolean };
  adjustments: Partial<Record<Adjustment, Range>>;
  blankPageRemoval: boolean;
}

export interface EsclJob {
  uri: string;
  state: string;
}

export interface EsclStatus {
  state: string;
  adfState?: string;
  jobs: EsclJob[];
}

export interface ScanSettings {
  source: 'Platen' | 'Feeder';
  colorMode: string;
  format: string;
  resolution: number;
  width: number;
  height: number;
  intent?: string;
  binaryRendering?: string;
  duplex?: boolean;
  adjustments?: Partial<Record<Adjustment, number>>;
  blankPageRemoval?: boolean;
}

const ARRAYS = new Set(['SettingProfile', 'ColorMode', 'DocumentFormat', 'DocumentFormatExt', 'DiscreteResolution', 'JobInfo', 'Intent', 'BinaryRendering']);
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: true, parseTagValue: false, isArray: (name) => ARRAYS.has(name) });
const STANDARD_DPI = [75, 100, 150, 200, 300, 400, 600, 1200];

type X = any;

function sourceCaps(input: X): SourceCaps | undefined {
  if (!input) return undefined;
  const colorModes = new Set<string>();
  const formats = new Set<string>();
  const resolutions = new Set<number>();
  const binaryRenderings = new Set<string>();
  for (const p of input.SettingProfiles?.SettingProfile ?? []) {
    for (const b of p.BinaryRenderings?.BinaryRendering ?? []) binaryRenderings.add(String(b));
    for (const c of p.ColorModes?.ColorMode ?? []) colorModes.add(String(c));
    for (const f of [...(p.DocumentFormats?.DocumentFormat ?? []), ...(p.DocumentFormats?.DocumentFormatExt ?? [])]) formats.add(String(f));
    const res = p.SupportedResolutions;
    for (const r of res?.DiscreteResolutions?.DiscreteResolution ?? []) {
      if (r.XResolution === r.YResolution) resolutions.add(Number(r.XResolution));
    }
    const range = res?.XResolutionRange;
    if (range) STANDARD_DPI.filter((d) => d >= Number(range.Min) && d <= Number(range.Max)).forEach((d) => resolutions.add(d));
  }
  return {
    colorModes: [...colorModes],
    formats: [...formats],
    resolutions: [...resolutions].sort((a, b) => a - b),
    minWidth: Number(input.MinWidth ?? 0),
    minHeight: Number(input.MinHeight ?? 0),
    maxWidth: Number(input.MaxWidth),
    maxHeight: Number(input.MaxHeight),
    intents: (input.SupportedIntents?.Intent ?? []).map(String),
    binaryRenderings: [...binaryRenderings],
  };
}

export function parseCapabilities(xml: string): EsclCapabilities {
  const c = parser.parse(xml).ScannerCapabilities ?? {};
  const adf = sourceCaps(c.Adf?.AdfSimplexInputCaps);
  return {
    model: c.MakeAndModel ? String(c.MakeAndModel) : undefined,
    version: c.Version ? String(c.Version) : undefined,
    platen: sourceCaps(c.Platen?.PlatenInputCaps),
    adf: adf && {
      ...adf,
      capacity: c.Adf.FeederCapacity ? Number(c.Adf.FeederCapacity) : undefined,
      duplex: Boolean(c.Adf.AdfDuplexInputCaps),
    },
    adjustments: Object.fromEntries(
      ADJUSTMENTS.filter((a) => c[`${a}Support`]).map((a) => {
        const r = c[`${a}Support`];
        return [a, { min: Number(r.Min), max: Number(r.Max), normal: Number(r.Normal ?? r.Min), step: Number(r.Step ?? 1) }];
      }),
    ),
    blankPageRemoval: String(c.BlankPageDetectionAndRemoval) === 'true',
  };
}

export function parseStatus(xml: string): EsclStatus {
  const s = parser.parse(xml).ScannerStatus ?? {};
  return {
    state: String(s.State ?? 'Unknown'),
    adfState: s.AdfState ? String(s.AdfState) : undefined,
    jobs: (s.Jobs?.JobInfo ?? []).map((j: X) => ({ uri: String(j.JobUri), state: String(j.JobState) })),
  };
}

export function buildScanSettings(s: ScanSettings): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">' +
    '<pwg:Version>2.0</pwg:Version>' +
    `<scan:Intent>${s.intent ?? 'Document'}</scan:Intent>` +
    '<pwg:ScanRegions><pwg:ScanRegion>' +
    '<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>' +
    '<pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset>' +
    `<pwg:Width>${s.width}</pwg:Width><pwg:Height>${s.height}</pwg:Height>` +
    '</pwg:ScanRegion></pwg:ScanRegions>' +
    `<pwg:DocumentFormat>${s.format}</pwg:DocumentFormat>` +
    `<pwg:InputSource>${s.source}</pwg:InputSource>` +
    (s.duplex === undefined ? '' : `<scan:Duplex>${s.duplex}</scan:Duplex>`) +
    `<scan:ColorMode>${s.colorMode}</scan:ColorMode>` +
    (s.binaryRendering ? `<scan:BinaryRendering>${s.binaryRendering}</scan:BinaryRendering>` : '') +
    `<scan:XResolution>${s.resolution}</scan:XResolution>` +
    `<scan:YResolution>${s.resolution}</scan:YResolution>` +
    ADJUSTMENTS.map((a) => (s.adjustments?.[a] === undefined ? '' : `<scan:${a}>${s.adjustments[a]}</scan:${a}>`)).join('') +
    (s.blankPageRemoval === undefined ? '' : `<scan:BlankPageDetectionAndRemoval>${s.blankPageRemoval}</scan:BlankPageDetectionAndRemoval>`) +
    '</scan:ScanSettings>'
  );
}

export interface EsclClientOptions {
  url: string;
  timeoutMs: number;
}

export class EsclClient {
  private readonly o: EsclClientOptions;

  constructor(o: EsclClientOptions) {
    this.o = o;
  }

  private req(path: string, method = 'GET', body?: string, timeoutMs = this.o.timeoutMs): Promise<HttpResponse> {
    const url = path.startsWith('/') ? new URL(path, this.o.url).href : `${this.o.url}/${path}`;
    return httpRequest(url, {
      method,
      body,
      headers: body ? { 'Content-Type': 'text/xml' } : {},
      timeoutMs,
    });
  }

  private static ok(res: HttpResponse, what: string): string {
    if (res.status !== 200) throw new Error(`eSCL ${what}: HTTP ${res.status}`);
    return res.body.toString('utf8');
  }

  async capabilities(): Promise<EsclCapabilities> {
    return parseCapabilities(EsclClient.ok(await this.req('ScannerCapabilities'), 'ScannerCapabilities'));
  }

  async status(): Promise<EsclStatus> {
    return parseStatus(EsclClient.ok(await this.req('ScannerStatus'), 'ScannerStatus'));
  }

  async createJob(settings: string): Promise<{ job?: string; status: number }> {
    const res = await this.req('ScanJobs', 'POST', settings);
    if (res.status !== 201 || !res.location) return { status: res.status };
    return { job: new URL(res.location, this.o.url).pathname, status: res.status };
  }

  nextDocument(job: string, timeoutMs: number): Promise<HttpResponse> {
    return this.req(`${job}/NextDocument`, 'GET', undefined, timeoutMs);
  }

  async deleteJob(job: string): Promise<number> {
    return (await this.req(job, 'DELETE')).status;
  }
}
