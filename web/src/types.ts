import type { PrinterStatus } from '../../src/core/printer.ts';
import type { ScannerStatus } from '../../src/core/scanner.ts';

export type { Orientation, PrinterStatus, PrintJob, PrintResult, Quality } from '../../src/core/printer.ts';
export type { BinaryRendering, ScanAdjustment, ScannerStatus, ScanColor, ScanFormat, ScanIntent, ScanSource } from '../../src/core/scanner.ts';
export type { EsclJob, Range } from '../../src/core/escl.ts';
export type { LogEvent } from '../../src/core/events.ts';

export interface Status {
  printer: PrinterStatus;
  scanner: ScannerStatus;
  limits: { maxUploadBytes: number };
  languages: string[];
}
