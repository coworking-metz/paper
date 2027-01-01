import { describe, expect, it } from 'vitest';
import { buildScanSettings, parseCapabilities, parseStatus } from '../src/core/escl.ts';
import { fixture } from './fake-device.ts';

describe('eSCL', () => {
  it('parses the real Brother capabilities', () => {
    const caps = parseCapabilities(fixture('brother-escl-capabilities.xml').toString());
    expect(caps.model).toBe('Brother DCP-L3560CDW series');
    expect(caps.platen).toEqual({
      colorModes: ['BlackAndWhite1', 'Grayscale8', 'RGB24'],
      formats: ['application/pdf', 'image/jpeg'],
      resolutions: [100, 200, 300, 600],
      minWidth: 64,
      minHeight: 64,
      maxWidth: 2550,
      maxHeight: 3507,
      intents: ['Document', 'TextAndGraphic', 'Photo', 'Preview'],
      binaryRenderings: ['Halftone', 'Threshold'],
    });
    expect(caps.adf).toMatchObject({ capacity: 50, duplex: false, maxHeight: 4200 });
    expect(caps.adjustments).toEqual({
      Brightness: { min: -5, max: 5, normal: 0, step: 1 },
      CompressionFactor: { min: 1, max: 3, normal: 2, step: 1 },
      Contrast: { min: -5, max: 5, normal: 0, step: 1 },
    });
    expect(caps.blankPageRemoval).toBe(true);
  });

  it('parses status with jobs', () => {
    const st = parseStatus(
      '<scan:ScannerStatus xmlns:scan="s" xmlns:pwg="p"><pwg:State>Processing</pwg:State><scan:AdfState>ScannerAdfEmpty</scan:AdfState>' +
        '<scan:Jobs><scan:JobInfo><pwg:JobUri>/eSCL/ScanJobs/1</pwg:JobUri><pwg:JobState>Processing</pwg:JobState></scan:JobInfo></scan:Jobs></scan:ScannerStatus>',
    );
    expect(st).toEqual({ state: 'Processing', adfState: 'ScannerAdfEmpty', jobs: [{ uri: '/eSCL/ScanJobs/1', state: 'Processing' }] });
  });

  it('writes settings in schema order (Brother ignores everything otherwise)', () => {
    const xml = buildScanSettings({ source: 'Feeder', colorMode: 'Grayscale8', format: 'application/pdf', resolution: 300, width: 2480, height: 3507 });
    const order = ['Version', 'Intent', 'ScanRegions', 'DocumentFormat', 'InputSource', 'ColorMode', 'XResolution', 'YResolution'];
    const positions = order.map((tag) => xml.indexOf(`:${tag}>`));
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('writes every optional setting in schema order too (checked on the Brother: all applied)', () => {
    const xml = buildScanSettings({
      source: 'Feeder', colorMode: 'BlackAndWhite1', format: 'application/pdf', resolution: 300, width: 1748, height: 2480,
      intent: 'TextAndGraphic', duplex: false, binaryRendering: 'Threshold',
      adjustments: { Contrast: 1, Brightness: -2, CompressionFactor: 3 }, blankPageRemoval: true,
    });
    const order = [
      'Version', 'Intent>TextAndGraphic', 'ScanRegions', 'DocumentFormat', 'InputSource', 'Duplex>false', 'ColorMode', 'BinaryRendering>Threshold',
      'XResolution', 'YResolution', 'Brightness>-2', 'CompressionFactor>3', 'Contrast>1', 'BlankPageDetectionAndRemoval>true',
    ];
    const positions = order.map((tag) => xml.indexOf(`:${tag}`));
    expect(positions.every((p) => p > 0), xml).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});
