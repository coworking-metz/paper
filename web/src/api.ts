import { i18n } from '@/i18n';

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'Accept-Language': i18n.global.locale.value, ...init.headers } });
  } catch {
    throw new Error(i18n.global.t('error.NETWORK'));
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  }
  return res;
}

export const getJson = async <T>(path: string): Promise<T> => (await api(path)).json();
