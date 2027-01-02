export const KEPT_DOCUMENTS = 20;
export const KEPT_BYTES = 256 * 1024 * 1024;

export interface KeptDocument {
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

export type DryRunStatus = { enabled: false } | { enabled: true; kept: number; keptBytes: number };

export class KeptDocuments {
  private readonly maxBytes: number;
  private readonly documents: (KeptDocument & { data: Buffer })[] = [];
  private lastJobId = 0;
  private lastDocumentId = 0;

  constructor(maxBytes = KEPT_BYTES) {
    this.maxBytes = maxBytes;
  }

  status(): DryRunStatus {
    return { enabled: true, kept: KEPT_DOCUMENTS, keptBytes: this.maxBytes };
  }

  newJobId(): number {
    return ++this.lastJobId;
  }

  hasJob(id: number): boolean {
    return Number.isInteger(id) && id >= 1 && id <= this.lastJobId;
  }

  keep(data: Buffer, details: Omit<KeptDocument, 'id' | 'time' | 'bytes'>): void {
    this.documents.push({ ...details, id: ++this.lastDocumentId, time: new Date().toISOString(), bytes: data.length, data });
    let total = this.documents.reduce((sum, d) => sum + d.bytes, 0);
    while (this.documents.length > 1 && (this.documents.length > KEPT_DOCUMENTS || total > this.maxBytes)) total -= this.documents.shift()!.bytes;
  }

  list(): KeptDocument[] {
    return this.documents.map(({ data: _data, ...d }) => d).toReversed();
  }

  data(id: number): Buffer | undefined {
    return this.documents.find((d) => d.id === id)?.data;
  }

  last(): Buffer | undefined {
    return this.documents.at(-1)?.data;
  }
}
