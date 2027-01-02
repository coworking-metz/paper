import type { PrinterStatus } from '../../src/core/printer.ts';
import type { ScannerStatus } from '../../src/core/scanner.ts';
import type { SharedScannerStatus } from '../../src/core/escl-proxy.ts';
import type { SharedPrinterStatus } from '../../src/core/ipp-proxy.ts';
import type { DryRunStatus } from '../../src/core/kept-documents.ts';

export type { Orientation, PrinterStatus, PrintJob, PrintResult, Quality } from '../../src/core/printer.ts';
export type { BinaryRendering, ScanAdjustment, ScannerStatus, ScanColor, ScanFormat, ScanIntent, ScanSource } from '../../src/core/scanner.ts';
export type { EsclJob, Range } from '../../src/core/escl.ts';
export type { LogEvent } from '../../src/core/events.ts';
export type { SharedPrinterStatus } from '../../src/core/ipp-proxy.ts';
export type { DryRunStatus, KeptDocument } from '../../src/core/kept-documents.ts';

export interface Status {
  printer: PrinterStatus;
  scanner: ScannerStatus;
  sharedPrinter: SharedPrinterStatus;
  sharedScanner: SharedScannerStatus;
  dryRun: DryRunStatus;
  limits: { maxUploadBytes: number };
  languages: string[];
}
