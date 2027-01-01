import { describe, expect, it } from 'vitest';
import { GROUP, OP, TAG, attr, collection, decode, encode, groupOf, toHttpUrl } from '../src/core/ipp.ts';
import { fixture } from './fake-device.ts';

describe('IPP codec', () => {
  it('decodes a real Get-Printer-Attributes response (Brother DCP-L3560CDW)', () => {
    const msg = decode(fixture('brother-get-printer-attributes.bin'));
    const p = groupOf(msg, GROUP.printer);
    expect(msg.code).toBe(0);
    expect(Object.keys(p).length).toBeGreaterThan(100);
    expect(p['document-format-supported']).toContain('application/pdf');
    expect(p['document-format-supported']).not.toContain('image/png');
    expect(p['copies-supported']).toEqual([{ lower: 1, upper: 999 }]);
    expect(p['printer-resolution-default']).toEqual([{ x: 600, y: 600, units: 'dpi' }]);
    expect(p['printer-state-change-date-time']?.[0]).toMatch(/^\d{4}-\d\d-\d\dT/);
    const mediaCol = p['media-col-default']?.[0] as Record<string, unknown[]>;
    expect(mediaCol['media-size']).toEqual([{ 'x-dimension': [21000], 'y-dimension': [29700] }]);
    expect((p['media-col-database'] ?? []).length).toBeGreaterThan(10);
  });

  it('round-trips a request with multi-valued attributes and document data', () => {
    const data = Buffer.from('%PDF-1.4 …');
    const buf = encode({
      code: OP.printJob,
      requestId: 42,
      groups: [
        { tag: GROUP.operation, attrs: [attr('attributes-charset', TAG.charset, 'utf-8'), attr('requested-attributes', TAG.keyword, 'a', 'b')] },
        { tag: GROUP.job, attrs: [attr('copies', TAG.integer, 3), attr('x-flag', TAG.boolean, true)] },
      ],
      data,
    });
    const msg = decode(buf);
    expect(msg).toMatchObject({ version: '2.0', code: OP.printJob, requestId: 42 });
    expect(groupOf(msg, GROUP.operation)['requested-attributes']).toEqual(['a', 'b']);
    expect(groupOf(msg, GROUP.job)).toEqual({ copies: [3], 'x-flag': [true] });
    expect(msg.data.equals(data)).toBe(true);
  });

  it('encodes nested collections (media-col)', () => {
    const mediaCol = collection(
      'media-col',
      collection('media-size', attr('x-dimension', TAG.integer, 14800), attr('y-dimension', TAG.integer, 21000)),
      attr('media-source', TAG.keyword, 'manual'),
    );
    const msg = decode(encode({ code: OP.printJob, requestId: 1, groups: [{ tag: GROUP.job, attrs: [mediaCol, attr('copies', TAG.integer, 2)] }] }));
    expect(groupOf(msg, GROUP.job)).toEqual({
      'media-col': [{ 'media-size': [{ 'x-dimension': [14800], 'y-dimension': [21000] }], 'media-source': ['manual'] }],
      copies: [2],
    });
  });

  it('rejects truncated messages', () => {
    const buf = fixture('brother-get-printer-attributes.bin');
    expect(() => decode(buf.subarray(0, 200))).toThrow(/truncated/);
  });

  it('maps ipp:// URLs to HTTP with the default port', () => {
    expect(toHttpUrl('ipp://10.0.0.5/ipp/print')).toBe('http://10.0.0.5:631/ipp/print');
    expect(toHttpUrl('ipp://printer.lan:8631/ipp/print')).toBe('http://printer.lan:8631/ipp/print');
    expect(toHttpUrl('http://10.0.0.5:631/ipp/print')).toBe('http://10.0.0.5:631/ipp/print');
  });
});
