import { EsclClient, type EsclCapabilities } from './escl.ts';
import type { EventLog } from './events.ts';
import { httpRequest } from './http.ts';
import { stableUuid } from './ipp-proxy.ts';

export interface EsclProxyOptions {
  deviceUrl: string;
  name: string;
  timeoutMs: number;
  scanTimeoutMs: number;
  events: EventLog;
}

export interface SharedScannerStatus {
  enabled: boolean;
  name?: string;
}

export interface RelayRequest {
  method: string;
  path: string;
  contentType?: string;
  body?: Buffer;
  client?: string;
}

export interface RelayResponse {
  status: number;
  contentType?: string;
  location?: string;
  body: Buffer;
}

const COLOR_SPACES: Record<string, string> = { RGB24: 'color', RGB48: 'color', Grayscale8: 'grayscale', Grayscale16: 'grayscale', BlackAndWhite1: 'binary' };

export function uscanTxt(caps: EsclCapabilities, o: { uuid: string; path: string }): Record<string, string> {
  const sources = [caps.platen, caps.adf].filter((s) => s !== undefined);
  const unique = (values: string[]) => [...new Set(values)].join(',');
  return {
    txtvers: '1',
    vers: caps.version ?? '2.0',
    rs: o.path.replace(/^\/+/, ''),
    ty: caps.model ?? 'eSCL scanner',
    UUID: o.uuid,
    pdl: unique(sources.flatMap((s) => s.formats)),
    cs: ['color', 'grayscale', 'binary'].filter((c) => sources.some((s) => s.colorModes.some((m) => COLOR_SPACES[m] === c))).join(','),
    is: [caps.platen && 'platen', caps.adf && 'adf'].filter(Boolean).join(','),
    duplex: caps.adf?.duplex ? 'T' : 'F',
  };
}

export class EsclProxy {
  readonly uuid: string;
  readonly path: string;
  private readonly o: EsclProxyOptions;
  private readonly deviceOrigin: string;

  constructor(o: EsclProxyOptions) {
    this.o = o;
    this.uuid = stableUuid(o.name);
    const u = new URL(o.deviceUrl);
    this.path = u.pathname.replace(/\/+$/, '');
    this.deviceOrigin = u.origin;
  }

  status(): SharedScannerStatus {
    return { enabled: true, name: this.o.name };
  }

  capabilities(): Promise<EsclCapabilities> {
    return new EsclClient({ url: this.o.deviceUrl, timeoutMs: this.o.timeoutMs }).capabilities();
  }

  async handle(req: RelayRequest, publicOrigin: string): Promise<RelayResponse> {
    const pathname = req.path.split('?')[0];
    const creating = req.method === 'POST' && pathname === '/ScanJobs';
    const client = req.client ?? 'unknown';
    let res;
    try {
      res = await httpRequest(`${this.o.deviceUrl}${req.path}`, {
        method: req.method,
        headers: req.contentType ? { 'Content-Type': req.contentType } : {},
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
        timeoutMs: pathname.endsWith('/NextDocument') ? this.o.scanTimeoutMs : this.o.timeoutMs,
      });
    } catch (e) {
      this.o.events.add('error', 'escl.unreachable', { detail: (e as Error).message, client });
      return { status: 503, body: Buffer.alloc(0) };
    }
    if (creating) {
      if (res.status === 201) this.o.events.add('info', 'escl.submitted', { client });
      else this.o.events.add('error', 'escl.rejected', { status: res.status, client });
    }
    let body = res.body;
    if (pathname === '/ScannerCapabilities' && res.status === 200)
      body = Buffer.from(body.toString('utf8').replace(/(<(?:\w+:)?UUID>)[^<]*(<\/(?:\w+:)?UUID>)/, `$1${this.uuid}$2`));
    let location: string | undefined;
    if (res.location) {
      const u = new URL(res.location, this.o.deviceUrl);
      location = u.origin === this.deviceOrigin ? `${publicOrigin}${u.pathname}${u.search}` : res.location;
    }
    return { status: res.status, contentType: res.contentType ?? undefined, location, body };
  }
}
