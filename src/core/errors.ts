export type ErrorCode =
  | 'PRINTER_DISABLED'
  | 'PRINTER_UNREACHABLE'
  | 'PRINTER_NOT_ACCEPTING'
  | 'PRINTER_REJECTED'
  | 'FORMAT_NOT_SUPPORTED_BY_PRINTER'
  | 'CONVERSION_FAILED'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'INVALID_OPTION'
  | 'SCANNER_DISABLED'
  | 'SCANNER_UNREACHABLE'
  | 'SCANNER_BUSY'
  | 'SCAN_IN_PROGRESS'
  | 'ADF_EMPTY'
  | 'SCAN_SETTINGS_REJECTED'
  | 'SCAN_FAILED'
  | 'SCAN_TIMEOUT'
  | 'NOTHING_PRINTED'
  | 'JOB_NOT_FOUND'
  | 'JOB_NOT_CANCELABLE';

export class ServiceError extends Error {
  readonly code: ErrorCode;
  readonly params: Record<string, string | number>;
  constructor(code: ErrorCode, params: Record<string, string | number> = {}, options?: { cause?: unknown }) {
    super(code, options);
    this.code = code;
    this.params = params;
  }
}
