export interface LogEvent {
  time: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  params: Record<string, string | number | boolean>;
}

export class EventLog {
  private readonly items: LogEvent[] = [];
  private readonly size: number;
  private readonly sink?: (e: LogEvent) => void;

  constructor(size: number, sink?: (e: LogEvent) => void) {
    this.size = size;
    this.sink = sink;
  }

  add(level: LogEvent['level'], event: string, params: LogEvent['params'] = {}): void {
    const e: LogEvent = { time: new Date().toISOString(), level, event, params };
    this.items.push(e);
    if (this.items.length > this.size) this.items.shift();
    this.sink?.(e);
  }

  list(): LogEvent[] {
    return this.items.toReversed();
  }
}
