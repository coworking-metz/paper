import ciao, { type CiaoService } from '@homebridge/ciao';
import type { EventLog } from './core/events.ts';

export interface Announcement {
  event: 'ipp' | 'escl';
  type: string;
  subtypes?: string[];
  name: string;
  port: number;
  txt: () => Promise<Record<string, string>>;
}

export function announce(a: Announcement, events: EventLog, retryMs = 30_000): () => Promise<void> {
  const responder = ciao.getResponder();
  let service: CiaoService | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const start = async (): Promise<void> => {
    let txt: Record<string, string>;
    try {
      txt = await a.txt();
    } catch (e) {
      events.add('warn', `${a.event}.advertiseRetry`, { detail: (e as Error).message });
      if (!stopped) timer = setTimeout(() => void start(), retryMs);
      return;
    }
    if (stopped) return;
    service = responder.createService({ name: a.name, type: a.type, subtypes: a.subtypes, port: a.port, txt });
    await service.advertise();
    events.add('info', `${a.event}.advertised`, { name: a.name, port: a.port });
  };
  void start().catch((e: Error) => events.add('error', `${a.event}.advertiseFailed`, { detail: e.message }));

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await service?.end();
    await responder.shutdown();
  };
}
