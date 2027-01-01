import { httpRequest } from './http.ts';

export const OP = {
  printJob: 0x0002,
  validateJob: 0x0004,
  createJob: 0x0005,
  sendDocument: 0x0006,
  cancelJob: 0x0008,
  getJobAttributes: 0x0009,
  getJobs: 0x000a,
  getPrinterAttributes: 0x000b,
  cancelMyJobs: 0x0039,
  closeJob: 0x003b,
} as const;

export const GROUP = { operation: 0x01, job: 0x02, end: 0x03, printer: 0x04, unsupported: 0x05 } as const;

export const TAG = {
  integer: 0x21,
  boolean: 0x22,
  enum: 0x23,
  octetString: 0x30,
  dateTime: 0x31,
  resolution: 0x32,
  rangeOfInteger: 0x33,
  begCollection: 0x34,
  textWithLanguage: 0x35,
  nameWithLanguage: 0x36,
  endCollection: 0x37,
  text: 0x41,
  name: 0x42,
  keyword: 0x44,
  uri: 0x45,
  charset: 0x47,
  naturalLanguage: 0x48,
  mimeMediaType: 0x49,
  memberAttrName: 0x4a,
} as const;

export type IppScalar = string | number | boolean;
export type IppValue =
  | IppScalar
  | null
  | { lower: number; upper: number }
  | { x: number; y: number; units: 'dpi' | 'dpcm' }
  | IppCollection;
export interface IppCollection {
  [member: string]: IppValue[];
}

export interface IppAttribute {
  name: string;
  tag: number;
  values: (IppScalar | Buffer | IppAttribute[])[];
}

export interface IppGroup {
  tag: number;
  attrs: Record<string, IppValue[]>;
}

export interface IppMessage {
  version: string;
  code: number;
  requestId: number;
  groups: IppGroup[];
  data: Buffer;
}

export const attr = (name: string, tag: number, ...values: (IppScalar | Buffer)[]): IppAttribute => ({ name, tag, values });
export const collection = (name: string, ...members: IppAttribute[]): IppAttribute => ({ name, tag: TAG.begCollection, values: [members] });

function encodeValue(tag: number, v: IppScalar | Buffer): Buffer {
  if (Buffer.isBuffer(v)) return v;
  if (tag === TAG.integer || tag === TAG.enum) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(Number(v));
    return b;
  }
  if (tag === TAG.boolean) return Buffer.from([v ? 1 : 0]);
  return Buffer.from(String(v), 'utf8');
}

function encodeEntry(tag: number, name: string, value: Buffer): Buffer {
  const n = Buffer.from(name, 'utf8');
  const head = Buffer.alloc(3);
  head.writeUInt8(tag, 0);
  head.writeUInt16BE(n.length, 1);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(value.length);
  return Buffer.concat([head, n, len, value]);
}

function encodeAttr(parts: Buffer[], a: IppAttribute, name: string): void {
  a.values.forEach((v, i) => {
    const n = i === 0 ? name : '';
    if (!Array.isArray(v)) return parts.push(encodeEntry(a.tag, n, encodeValue(a.tag, v)));
    parts.push(encodeEntry(TAG.begCollection, n, Buffer.alloc(0)));
    for (const m of v) {
      parts.push(encodeEntry(TAG.memberAttrName, '', Buffer.from(m.name, 'utf8')));
      encodeAttr(parts, m, '');
    }
    parts.push(encodeEntry(TAG.endCollection, '', Buffer.alloc(0)));
  });
}

export function encode(msg: { code: number; requestId: number; groups: { tag: number; attrs: IppAttribute[] }[]; data?: Buffer }): Buffer {
  const parts: Buffer[] = [];
  const head = Buffer.alloc(8);
  head.writeUInt8(2, 0);
  head.writeUInt8(0, 1);
  head.writeUInt16BE(msg.code, 2);
  head.writeUInt32BE(msg.requestId, 4);
  parts.push(head);
  for (const g of msg.groups) {
    parts.push(Buffer.from([g.tag]));
    for (const a of g.attrs) encodeAttr(parts, a, a.name);
  }
  parts.push(Buffer.from([GROUP.end]));
  if (msg.data) parts.push(msg.data);
  return Buffer.concat(parts);
}

function decodeValue(tag: number, b: Buffer): IppValue {
  if (tag >= 0x10 && tag <= 0x1f) return null;
  switch (tag) {
    case TAG.integer:
    case TAG.enum:
      return b.readInt32BE(0);
    case TAG.boolean:
      return b[0] !== 0;
    case TAG.rangeOfInteger:
      return { lower: b.readInt32BE(0), upper: b.readInt32BE(4) };
    case TAG.resolution:
      return { x: b.readInt32BE(0), y: b.readInt32BE(4), units: b[8] === 4 ? 'dpcm' : 'dpi' };
    case TAG.dateTime: {
      const sign = String.fromCharCode(b[8]);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${b.readUInt16BE(0)}-${pad(b[2])}-${pad(b[3])}T${pad(b[4])}:${pad(b[5])}:${pad(b[6])}${sign}${pad(b[9])}:${pad(b[10])}`;
    }
    case TAG.textWithLanguage:
    case TAG.nameWithLanguage: {
      const langLen = b.readUInt16BE(0);
      const textLen = b.readUInt16BE(2 + langLen);
      return b.subarray(4 + langLen, 4 + langLen + textLen).toString('utf8');
    }
    default:
      return b.toString('utf8');
  }
}

function readEntryAt(buf: Buffer, start: number): { tag: number; name: string; value: Buffer; end: number } {
  let pos = start;
  const need = (n: number) => {
    if (pos + n > buf.length) throw new Error('IPP: truncated message');
  };
  need(3);
  const tag = buf.readUInt8(pos);
  const nameLen = buf.readUInt16BE(pos + 1);
  pos += 3;
  need(nameLen + 2);
  const name = buf.toString('utf8', pos, pos + nameLen);
  pos += nameLen;
  const valueLen = buf.readUInt16BE(pos);
  pos += 2;
  need(valueLen);
  return { tag, name, value: buf.subarray(pos, pos + valueLen), end: pos + valueLen };
}

export function decode(buf: Buffer): IppMessage {
  let pos = 8;
  const need = (n: number) => {
    if (pos + n > buf.length) throw new Error('IPP: truncated message');
  };
  const readEntry = () => {
    const e = readEntryAt(buf, pos);
    pos = e.end;
    return e;
  };
  const readCollection = (): IppCollection => {
    const out: IppCollection = {};
    let member = '';
    for (;;) {
      const e = readEntry();
      if (e.tag === TAG.endCollection) return out;
      if (e.tag === TAG.memberAttrName) {
        member = e.value.toString('utf8');
        out[member] = [];
      } else {
        (out[member] ??= []).push(e.tag === TAG.begCollection ? readCollection() : decodeValue(e.tag, e.value));
      }
    }
  };

  if (buf.length < 9) throw new Error('IPP: message too short');
  const msg: IppMessage = {
    version: `${buf[0]}.${buf[1]}`,
    code: buf.readUInt16BE(2),
    requestId: buf.readUInt32BE(4),
    groups: [],
    data: Buffer.alloc(0),
  };
  let group: IppGroup | undefined;
  let current: IppValue[] | undefined;
  for (;;) {
    need(1);
    const tag = buf.readUInt8(pos);
    if (tag === GROUP.end) {
      pos += 1;
      break;
    }
    if (tag < 0x10) {
      pos += 1;
      group = { tag, attrs: {} };
      msg.groups.push(group);
      continue;
    }
    if (!group) throw new Error('IPP: attribute outside of a group');
    const e = readEntry();
    if (e.name) current = group.attrs[e.name] = [];
    if (!current) throw new Error('IPP: additional value without attribute');
    current.push(e.tag === TAG.begCollection ? readCollection() : decodeValue(e.tag, e.value));
  }
  msg.data = buf.subarray(pos);
  return msg;
}

export interface RawValue {
  tag: number;
  value: Buffer;
  collection?: Buffer;
}

export interface RawAttribute {
  name: string;
  values: RawValue[];
}

export interface RawMessage {
  version: Buffer;
  code: number;
  requestId: number;
  groups: { tag: number; attrs: RawAttribute[] }[];
  data: Buffer;
}

export const rawAttr = (name: string, tag: number, ...values: IppScalar[]): RawAttribute => ({
  name,
  values: values.map((v) => ({ tag, value: encodeValue(tag, v) })),
});

function skipCollection(buf: Buffer, start: number): number {
  let pos = start;
  for (let depth = 1; depth > 0; ) {
    const e = readEntryAt(buf, pos);
    pos = e.end;
    if (e.tag === TAG.begCollection) depth++;
    if (e.tag === TAG.endCollection) depth--;
  }
  return pos;
}

export function decodeRaw(buf: Buffer): RawMessage {
  if (buf.length < 9) throw new Error('IPP: message too short');
  const msg: RawMessage = {
    version: buf.subarray(0, 2),
    code: buf.readUInt16BE(2),
    requestId: buf.readUInt32BE(4),
    groups: [],
    data: Buffer.alloc(0),
  };
  let pos = 8;
  let group: RawMessage['groups'][number] | undefined;
  let current: RawAttribute | undefined;
  for (;;) {
    if (pos >= buf.length) throw new Error('IPP: truncated message');
    const tag = buf[pos];
    if (tag === GROUP.end) {
      pos += 1;
      break;
    }
    if (tag < 0x10) {
      pos += 1;
      group = { tag, attrs: [] };
      msg.groups.push(group);
      continue;
    }
    if (!group) throw new Error('IPP: attribute outside of a group');
    const e = readEntryAt(buf, pos);
    pos = e.end;
    const value: RawValue = { tag: e.tag, value: e.value };
    if (e.tag === TAG.begCollection) {
      const end = skipCollection(buf, pos);
      value.collection = buf.subarray(pos, end);
      pos = end;
    }
    if (e.name) {
      current = { name: e.name, values: [] };
      group.attrs.push(current);
    }
    if (!current) throw new Error('IPP: additional value without attribute');
    current.values.push(value);
  }
  msg.data = buf.subarray(pos);
  return msg;
}

export function encodeRaw(msg: RawMessage): Buffer {
  const head = Buffer.alloc(8);
  msg.version.copy(head, 0, 0, 2);
  head.writeUInt16BE(msg.code, 2);
  head.writeUInt32BE(msg.requestId, 4);
  const parts: Buffer[] = [head];
  for (const g of msg.groups) {
    parts.push(Buffer.from([g.tag]));
    for (const a of g.attrs) {
      a.values.forEach((v, i) => {
        parts.push(encodeEntry(v.tag, i === 0 ? a.name : '', v.value));
        if (v.collection) parts.push(v.collection);
      });
    }
  }
  parts.push(Buffer.from([GROUP.end]), msg.data);
  return Buffer.concat(parts);
}

export const isSuccess = (status: number) => status < 0x0100;

export const STATUS_NAMES: Record<number, string> = {
  0x0400: 'client-error-bad-request',
  0x0401: 'client-error-forbidden',
  0x0404: 'client-error-not-possible',
  0x0406: 'client-error-not-found',
  0x040a: 'client-error-document-format-not-supported',
  0x040b: 'client-error-attributes-or-values-not-supported',
  0x0500: 'server-error-internal-error',
  0x0501: 'server-error-operation-not-supported',
  0x0502: 'server-error-service-unavailable',
  0x0506: 'server-error-not-accepting-jobs',
  0x0507: 'server-error-busy',
};

export const statusName = (s: number) => STATUS_NAMES[s] ?? `0x${s.toString(16).padStart(4, '0')}`;

export function toHttpUrl(printerUrl: string): string {
  const u = new URL(printerUrl);
  return u.protocol === 'ipp:' ? `http://${u.hostname}:${u.port || '631'}${u.pathname}${u.search}` : printerUrl;
}

export interface IppClientOptions {
  url: string;
  timeoutMs: number;
}

export class IppClient {
  private readonly o: IppClientOptions;
  private requestId = 0;

  constructor(o: IppClientOptions) {
    this.o = o;
  }

  async send(
    operation: number,
    operationAttrs: IppAttribute[],
    jobAttrs: IppAttribute[] = [],
    data?: Buffer,
  ): Promise<IppMessage> {
    this.requestId = (this.requestId % 0x7fffffff) + 1;
    const groups: { tag: number; attrs: IppAttribute[] }[] = [
      {
        tag: GROUP.operation,
        attrs: [
          attr('attributes-charset', TAG.charset, 'utf-8'),
          attr('attributes-natural-language', TAG.naturalLanguage, 'en'),
          attr('printer-uri', TAG.uri, this.o.url),
          ...operationAttrs,
        ],
      },
    ];
    if (jobAttrs.length) groups.push({ tag: GROUP.job, attrs: jobAttrs });
    const body = encode({ code: operation, requestId: this.requestId, groups, data });
    const res = await httpRequest(toHttpUrl(this.o.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/ipp' },
      body,
      timeoutMs: this.o.timeoutMs,
    });
    if (res.status !== 200) throw new Error(`IPP: HTTP ${res.status}`);
    return decode(res.body);
  }
}

export const groupOf = (msg: IppMessage, tag: number): Record<string, IppValue[]> =>
  msg.groups.find((g) => g.tag === tag)?.attrs ?? {};
