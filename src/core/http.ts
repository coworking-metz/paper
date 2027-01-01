export interface HttpResponse {
  status: number;
  location: string | null;
  contentType: string | null;
  body: Buffer;
}

export async function httpRequest(
  url: string,
  o: { method?: string; headers?: Record<string, string>; body?: Buffer | string; timeoutMs: number },
): Promise<HttpResponse> {
  const res = await fetch(url, { method: o.method ?? 'GET', headers: o.headers, body: o.body as BodyInit | undefined, signal: AbortSignal.timeout(o.timeoutMs) });
  return { status: res.status, location: res.headers.get('location'), contentType: res.headers.get('content-type'), body: Buffer.from(await res.arrayBuffer()) };
}
