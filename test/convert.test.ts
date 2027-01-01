import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { detectType, imageToPdf, jpegOrientation, mediaSizeMm, parsePageRanges, pdfPageCount, selectPages } from '../src/core/convert.ts';
import { JPEG, PNG, makePdf } from './fake-device.ts';

function withOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, 0, 0]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, payload, jpeg.subarray(2)]);
}

const pageSize = async (pdf: Buffer) => {
  const { width, height } = (await PDFDocument.load(pdf)).getPage(0).getSize();
  return { width: Math.round(width), height: Math.round(height) };
};

describe('detectType', () => {
  it('uses magic bytes, not names', async () => {
    expect(detectType(await makePdf())).toBe('application/pdf');
    expect(detectType(JPEG)).toBe('image/jpeg');
    expect(detectType(PNG)).toBe('image/png');
    expect(detectType(Buffer.from('<html>%PDF</html>'))).toBeNull();
    expect(detectType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectType(Buffer.alloc(0))).toBeNull();
  });
});

describe('jpegOrientation', () => {
  it('reads the EXIF orientation, 1 when absent', () => {
    expect(jpegOrientation(JPEG)).toBe(1);
    expect(jpegOrientation(withOrientation(JPEG, 6))).toBe(6);
    expect(jpegOrientation(withOrientation(JPEG, 3))).toBe(3);
  });
});

describe('mediaSizeMm', () => {
  it('parses PWG media keywords', () => {
    expect(mediaSizeMm('iso_a4_210x297mm')).toEqual({ w: 210, h: 297 });
    const letter = mediaSizeMm('na_letter_8.5x11in');
    expect(letter.w).toBeCloseTo(215.9);
    expect(letter.h).toBeCloseTo(279.4);
    expect(mediaSizeMm(undefined)).toEqual({ w: 210, h: 297 });
  });
});

describe('imageToPdf', () => {
  const a4 = { w: 210, h: 297 };
  it('puts a landscape image on a landscape A4 page', async () => {
    expect(await pageSize(await imageToPdf(PNG, 'image/png', a4))).toEqual({ width: 842, height: 595 });
  });
  it('applies EXIF rotation: a 4x2 photo tagged "rotate 90°" prints portrait', async () => {
    expect(await pageSize(await imageToPdf(withOrientation(JPEG, 6), 'image/jpeg', a4))).toEqual({ width: 595, height: 842 });
    expect(await pageSize(await imageToPdf(withOrientation(JPEG, 3), 'image/jpeg', a4))).toEqual({ width: 842, height: 595 });
  });
  it('forces the page orientation when asked', async () => {
    expect(await pageSize(await imageToPdf(PNG, 'image/png', a4, false))).toEqual({ width: 595, height: 842 });
    expect(await pageSize(await imageToPdf(withOrientation(JPEG, 6), 'image/jpeg', a4, true))).toEqual({ width: 842, height: 595 });
  });
  it('fails on a corrupt image', async () => {
    await expect(imageToPdf(PNG.subarray(0, 30), 'image/png', a4)).rejects.toThrow();
  });
});

describe('page ranges', () => {
  it('parses lists and ranges, open-ended included', () => {
    expect(parsePageRanges('1-3, 5', 6)).toEqual([0, 1, 2, 4]);
    expect(parsePageRanges(' 4- ', 6)).toEqual([3, 4, 5]);
    expect(parsePageRanges('2', 2)).toEqual([1]);
  });

  it('refuses bad syntax and pages out of the document', () => {
    for (const spec of ['', 'a', '0', '3-1', '1-7', '1,,x', '-2']) expect(parsePageRanges(spec, 6), spec).toBeNull();
  });

  it('keeps only the selected pages', async () => {
    const out = await selectPages(await makePdf(5), [1, 3]);
    expect(await pdfPageCount(out)).toBe(2);
  });
});
