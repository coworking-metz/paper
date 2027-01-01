import { spawn } from 'node:child_process';
import { PDFDocument, degrees } from 'pdf-lib';

export type DocType = 'application/pdf' | 'image/jpeg' | 'image/png';

export function detectType(b: Buffer): DocType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  return null;
}

export function jpegOrientation(b: Buffer): number {
  let pos = 2;
  while (pos + 4 <= b.length && b[pos] === 0xff) {
    const marker = b[pos + 1];
    const len = b.readUInt16BE(pos + 2);
    if (marker === 0xda) break;
    if (marker === 0xe1 && b.toString('latin1', pos + 4, pos + 10) === 'Exif\0\0') {
      const tiff = pos + 10;
      const le = b.toString('latin1', tiff, tiff + 2) === 'II';
      const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > b.length) return 1;
      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > b.length) return 1;
        if (u16(entry) === 0x0112) return u16(entry + 8);
      }
      return 1;
    }
    pos += 2 + len;
  }
  return 1;
}

export interface PageSizeMm {
  w: number;
  h: number;
}

export function mediaSizeMm(keyword: string | undefined): PageSizeMm {
  const m = keyword?.match(/_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|in)$/);
  if (!m) return { w: 210, h: 297 };
  const k = m[3] === 'in' ? 25.4 : 1;
  return { w: Number(m[1]) * k, h: Number(m[2]) * k };
}

const MARGIN_MM = 5;
const pt = (mm: number) => (mm * 72) / 25.4;

export async function imageToPdf(img: Buffer, type: 'image/jpeg' | 'image/png', page: PageSizeMm, landscape?: boolean): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const bytes = new Uint8Array(img);
  const image = type === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const orientation = type === 'image/jpeg' ? jpegOrientation(img) : 1;
  const quarter = orientation >= 5;
  const [dispW, dispH] = quarter ? [image.height, image.width] : [image.width, image.height];

  let [pw, ph] = [pt(page.w), pt(page.h)];
  if (landscape ?? dispW > dispH) [pw, ph] = [Math.max(pw, ph), Math.min(pw, ph)];
  const m = pt(MARGIN_MM);
  const s = Math.min((pw - 2 * m) / dispW, (ph - 2 * m) / dispH);
  const [W, H] = [image.width * s, image.height * s];
  const bx = (pw - dispW * s) / 2;
  const by = (ph - dispH * s) / 2;

  const p = pdf.addPage([pw, ph]);
  if (orientation === 3 || orientation === 4) p.drawImage(image, { x: bx + W, y: by + H, width: W, height: H, rotate: degrees(180) });
  else if (orientation === 6 || orientation === 7) p.drawImage(image, { x: bx, y: by + W, width: W, height: H, rotate: degrees(-90) });
  else if (orientation === 5 || orientation === 8) p.drawImage(image, { x: bx + H, y: by, width: W, height: H, rotate: degrees(90) });
  else p.drawImage(image, { x: bx, y: by, width: W, height: H });
  return Buffer.from(await pdf.save());
}

export function parsePageRanges(spec: string, count: number): number[] | null {
  const parts = spec.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const out: number[] = [];
  for (const part of parts) {
    const m = part.match(/^(\d+)(?:\s*-\s*(\d*))?$/);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : m[2] === '' ? count : Number(m[2]);
    if (from < 1 || to < from || to > count) return null;
    for (let i = from; i <= to; i++) out.push(i - 1);
  }
  return out;
}

export async function pdfPageCount(pdf: Buffer): Promise<number> {
  return (await PDFDocument.load(new Uint8Array(pdf), { ignoreEncryption: true })).getPageCount();
}

export async function selectPages(pdf: Buffer, indices: number[]): Promise<Buffer> {
  const src = await PDFDocument.load(new Uint8Array(pdf), { ignoreEncryption: true });
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(src, indices)) out.addPage(page);
  return Buffer.from(await out.save());
}

export interface RasterOptions {
  color: boolean;
  dpi: number;
  page: PageSizeMm;
}

export function pdfToPwgRaster(pdf: Buffer, o: RasterOptions, gs = 'gs'): Promise<Buffer> {
  const args = [
    '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE',
    '-sstdout=%stderr',
    '-sDEVICE=pwgraster',
    `-r${o.dpi}`,
    `-dcupsColorSpace=${o.color ? 19 : 18}`,
    '-dcupsBitsPerColor=8',
    `-dDEVICEWIDTHPOINTS=${Math.round(pt(o.page.w))}`,
    `-dDEVICEHEIGHTPOINTS=${Math.round(pt(o.page.h))}`,
    '-dFIXEDMEDIA', '-dPDFFitPage',
    '-sOutputFile=-', '-',
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(gs, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (c: Buffer) => out.push(c));
    p.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`gs exited ${code}: ${err.trim().slice(-500)}`))));
    p.stdin.on('error', () => {});
    p.stdin.end(pdf);
  });
}
