import { createHash } from 'node:crypto';
import type { EventLog } from './events.ts';
import { httpRequest } from './http.ts';
import {
  GROUP, IppClient, OP, TAG, attr, decodeRaw, encodeRaw, groupOf, isSuccess, rawAttr, statusName, toHttpUrl,
  type IppValue, type RawAttribute, type RawMessage,
} from './ipp.ts';
import { str, strs } from './printer.ts';

export interface IppProxyOptions {
  deviceUrl: string;
  name: string;
  timeoutMs: number;
  events: EventLog;
  dryRun?: boolean;
  documentTimeoutMs?: number;
  keptBytes?: number;
}

export interface SharedPrinterStatus {
  enabled: boolean;
  name?: string;
  dryRun?: boolean;
  kept?: number;
  keptBytes?: number;
}

export interface ReceivedDocument {
  id: number;
  jobId: number;
  time: string;
  format: string;
  bytes: number;
  copies?: number;
  sides?: string;
  color?: string;
  media?: string;
}

export const KEPT_DOCUMENTS = 20;
export const KEPT_BYTES = 256 * 1024 * 1024;
const DOCUMENT_TIMEOUT_MS = 10 * 60_000;
const NOT_SENT = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

const neverSent = (e: unknown) => NOT_SENT.has(String(((e as Error).cause as { code?: unknown } | undefined)?.code));

const ANONYMIZED = new Set(['job-name', 'document-name', 'requesting-user-name', 'job-originating-user-name']);
const ADVERTISED = [
  'printer-make-and-model', 'printer-location', 'document-format-supported', 'urf-supported',
  'print-color-mode-supported', 'sides-supported', 'printer-kind',
];

export function stableUuid(seed: string): string {
  const h = createHash('sha1').update(seed).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const originOf = (ippUrl: string) => ippUrl.match(/^ipps?:\/\/[^/]+/)?.[0] ?? ippUrl;

function rewrite(msg: RawMessage, origin: string, printer = new Map<string, RawAttribute>()): RawMessage {
  const rewriteAttr = (a: RawAttribute, group: number): RawAttribute => {
    const override = group === GROUP.printer ? printer.get(a.name) : undefined;
    if (override) return override;
    if (ANONYMIZED.has(a.name)) return rawAttr(a.name, TAG.name, 'paper');
    return {
      name: a.name,
      values: a.values.map((v) => (v.tag === TAG.uri ? { ...v, value: Buffer.from(v.value.toString('utf8').replace(/^ipps?:\/\/[^/]+/, origin)) } : v)),
    };
  };
  return { ...msg, groups: msg.groups.map((g) => ({ tag: g.tag, attrs: g.attrs.map((a) => rewriteAttr(a, g.tag)) })) };
}

function rawValue(msg: RawMessage, group: number, name: string): Buffer | undefined {
  return msg.groups.find((g) => g.tag === group)?.attrs.find((a) => a.name === name)?.values[0]?.value;
}

export function dnsSdTxt(a: Record<string, IppValue[]>, o: { uuid: string; path: string }): Record<string, string> {
  const model = str(a['printer-make-and-model']) ?? 'IPP printer';
  return {
    txtvers: '1',
    qtotal: '1',
    rp: o.path.replace(/^\/+/, ''),
    ty: model,
    product: `(${model})`,
    note: str(a['printer-location']) ?? '',
    pdl: strs(a['document-format-supported']).join(','),
    URF: strs(a['urf-supported']).join(',') || 'none',
    UUID: o.uuid,
    Color: strs(a['print-color-mode-supported']).includes('color') ? 'T' : 'F',
    Duplex: strs(a['sides-supported']).some((s) => s !== 'one-sided') ? 'T' : 'F',
    kind: strs(a['printer-kind']).join(',') || 'document',
  };
}

export class IppProxy {
  readonly uuid: string;
  readonly path: string;
  private readonly o: IppProxyOptions;
  private readonly deviceOrigin: string;
  private readonly keptBytes: number;
  private readonly documents: (ReceivedDocument & { data: Buffer })[] = [];
  private lastJobId = 0;
  private lastDocumentId = 0;

  constructor(o: IppProxyOptions) {
    this.o = o;
    this.uuid = stableUuid(o.name);
    const u = new URL(o.deviceUrl);
    this.path = u.pathname;
    this.deviceOrigin = `ipp://${u.hostname}:${u.port || (u.protocol === 'http:' ? '80' : '631')}`;
    this.keptBytes = o.keptBytes ?? KEPT_BYTES;
  }

  async printerAttributes(): Promise<Record<string, IppValue[]>> {
    const client = new IppClient({ url: this.o.deviceUrl, timeoutMs: this.o.timeoutMs });
    const res = await client.send(OP.getPrinterAttributes, [attr('requested-attributes', TAG.keyword, ...ADVERTISED)]);
    if (!isSuccess(res.code)) throw new Error(`IPP: ${statusName(res.code)}`);
    return groupOf(res, GROUP.printer);
  }

  status(): SharedPrinterStatus {
    return this.o.dryRun ? { enabled: true, name: this.o.name, dryRun: true, kept: KEPT_DOCUMENTS, keptBytes: this.keptBytes } : { enabled: true, name: this.o.name, dryRun: false };
  }

  received(): ReceivedDocument[] {
    return this.documents.map(({ data: _data, ...d }) => d).toReversed();
  }

  receivedData(id: number): Buffer | undefined {
    return this.documents.find((d) => d.id === id)?.data;
  }

  async handle(body: Buffer, publicUrl: string, client = 'unknown'): Promise<Buffer> {
    let req: RawMessage;
    try {
      req = decodeRaw(body);
    } catch {
      return this.reply({ version: Buffer.from([2, 0]), requestId: 0 }, 0x0400);
    }
    if (this.o.dryRun && req.code !== OP.getPrinterAttributes) return this.simulate(req, publicUrl, client);
    const withDocument = req.code === OP.printJob || req.code === OP.sendDocument;
    let res: RawMessage;
    try {
      const r = await httpRequest(toHttpUrl(this.o.deviceUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/ipp' },
        body: encodeRaw(rewrite(req, this.deviceOrigin)),
        timeoutMs: withDocument ? (this.o.documentTimeoutMs ?? DOCUMENT_TIMEOUT_MS) : this.o.timeoutMs,
      });
      if (r.status !== 200) throw new Error(`IPP: HTTP ${r.status}`);
      res = decodeRaw(r.body);
    } catch (e) {
      if (withDocument && !neverSent(e)) {
        this.o.events.add('error', 'ipp.uncertain', { detail: (e as Error).message, client });
        return this.reply(req, 0x0500);
      }
      this.o.events.add('error', 'ipp.unreachable', { detail: (e as Error).message, client });
      return this.reply(req, 0x0502);
    }
    this.logPrint(req, res, client);
    return encodeRaw({ ...rewrite(res, originOf(publicUrl), this.printerOverrides(publicUrl)), version: req.version });
  }

  private printerOverrides(publicUrl: string): Map<string, RawAttribute> {
    return new Map(
      [
        rawAttr('printer-uri-supported', TAG.uri, publicUrl),
        rawAttr('uri-security-supported', TAG.keyword, 'none'),
        rawAttr('uri-authentication-supported', TAG.keyword, 'none'),
        rawAttr('printer-uuid', TAG.uri, `urn:uuid:${this.uuid}`),
        rawAttr('printer-name', TAG.name, this.o.name),
        rawAttr('printer-info', TAG.text, this.o.name),
        rawAttr('printer-dns-sd-name', TAG.name, this.o.name),
        rawAttr('printer-more-info', TAG.uri, `http://${new URL(publicUrl).host}/`),
      ].map((a) => [a.name, a]),
    );
  }

  private logPrint(req: RawMessage, res: RawMessage, client: string): void {
    if (req.code !== OP.printJob && req.code !== OP.sendDocument) return;
    if (!isSuccess(res.code)) {
      this.o.events.add('error', 'ipp.rejected', { status: statusName(res.code), client });
      return;
    }
    const id = rawValue(res, GROUP.job, 'job-id');
    const jobId = id?.length === 4 ? id.readInt32BE(0) : 0;
    const format = rawValue(req, GROUP.operation, 'document-format')?.toString('utf8') ?? 'application/octet-stream';
    this.o.events.add('info', 'ipp.submitted', { jobId, format, bytes: req.data.length, client });
  }

  private simulate(req: RawMessage, publicUrl: string, client: string): Buffer {
    const job = (id: number): RawMessage['groups'][number] => ({
      tag: GROUP.job,
      attrs: [
        rawAttr('job-id', TAG.integer, id),
        rawAttr('job-uri', TAG.uri, `${publicUrl}/${id}`),
        rawAttr('job-state', TAG.enum, 9),
        rawAttr('job-state-reasons', TAG.keyword, 'job-completed-successfully'),
      ],
    });
    const targetJob = () => {
      const id = rawValue(req, GROUP.operation, 'job-id');
      const n = id?.length === 4 ? id.readInt32BE(0) : Number(rawValue(req, GROUP.operation, 'job-uri')?.toString('utf8').match(/(\d+)$/)?.[1] ?? 0);
      return n >= 1 && n <= this.lastJobId ? n : undefined;
    };
    switch (req.code) {
      case OP.printJob: {
        const id = ++this.lastJobId;
        this.keep(req, id, client);
        return this.reply(req, 0, [job(id)]);
      }
      case OP.createJob:
        return this.reply(req, 0, [job(++this.lastJobId)]);
      case OP.sendDocument:
      case OP.getJobAttributes: {
        const id = targetJob();
        if (!id) return this.reply(req, 0x0406);
        if (req.code === OP.sendDocument) this.keep(req, id, client);
        return this.reply(req, 0, [job(id)]);
      }
      case OP.getJobs: {
        const completed = rawValue(req, GROUP.operation, 'which-jobs')?.toString('utf8') === 'completed';
        return this.reply(req, 0, completed ? [...new Set(this.received().map((d) => d.jobId))].map(job) : []);
      }
      case OP.validateJob:
      case OP.cancelJob:
      case OP.cancelMyJobs:
      case OP.closeJob:
        return this.reply(req, 0);
      default:
        return this.reply(req, 0x0501);
    }
  }

  private keep(req: RawMessage, jobId: number, client: string): void {
    if (!req.data.length) return;
    const text = (group: number, name: string) => rawValue(req, group, name)?.toString('utf8');
    const copies = rawValue(req, GROUP.job, 'copies');
    const doc = {
      id: ++this.lastDocumentId,
      jobId,
      time: new Date().toISOString(),
      format: text(GROUP.operation, 'document-format') ?? 'application/octet-stream',
      bytes: req.data.length,
      copies: copies?.length === 4 ? copies.readInt32BE(0) : undefined,
      sides: text(GROUP.job, 'sides'),
      color: text(GROUP.job, 'print-color-mode'),
      media: text(GROUP.job, 'media'),
      data: req.data,
    };
    this.documents.push(doc);
    let total = this.documents.reduce((sum, d) => sum + d.bytes, 0);
    while (this.documents.length > 1 && (this.documents.length > KEPT_DOCUMENTS || total > this.keptBytes)) total -= this.documents.shift()!.bytes;
    this.o.events.add('info', 'ipp.dryRun', { jobId, format: doc.format, bytes: doc.bytes, client });
  }

  private reply(req: Pick<RawMessage, 'version' | 'requestId'>, status: number, groups: RawMessage['groups'] = []): Buffer {
    return encodeRaw({
      version: req.version,
      code: status,
      requestId: req.requestId,
      groups: [
        { tag: GROUP.operation, attrs: [rawAttr('attributes-charset', TAG.charset, 'utf-8'), rawAttr('attributes-natural-language', TAG.naturalLanguage, 'en')] },
        ...groups,
      ],
      data: Buffer.alloc(0),
    });
  }
}
