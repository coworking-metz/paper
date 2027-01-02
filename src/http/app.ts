import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { Config } from '../config.ts';
import { ServiceError, type ErrorCode } from '../core/errors.ts';
import type { EventLog } from '../core/events.ts';
import { detectType } from '../core/convert.ts';
import type { EsclProxy } from '../core/escl-proxy.ts';
import type { IppProxy } from '../core/ipp-proxy.ts';
import type { KeptDocuments } from '../core/kept-documents.ts';
import type { ColorMode, Orientation, PrinterService, Quality, Sides } from '../core/printer.ts';
import { BINARY_RENDERINGS, SCAN_ADJUSTMENTS, SCAN_COLORS, SCAN_FORMATS, SCAN_INTENTS, SCAN_SOURCES, type ScannerService, type ScanOptions } from '../core/scanner.ts';
import { LANGUAGES, pickLang, t } from './i18n.ts';

export interface Services {
  printer: PrinterService;
  scanner: ScannerService;
  events: EventLog;
  ipp?: IppProxy;
  escl?: EsclProxy;
  dryRun?: KeptDocuments;
}

type HttpErrorCode = ErrorCode | 'FILE_MISSING' | 'FILE_TOO_LARGE' | 'INVALID_REQUEST' | 'NOT_FOUND' | 'INTERNAL';

const STATUS: Record<HttpErrorCode, number> = {
  PRINTER_DISABLED: 503,
  PRINTER_UNREACHABLE: 502,
  PRINTER_NOT_ACCEPTING: 503,
  PRINTER_REJECTED: 502,
  FORMAT_NOT_SUPPORTED_BY_PRINTER: 415,
  CONVERSION_FAILED: 422,
  UNSUPPORTED_FILE_TYPE: 415,
  INVALID_OPTION: 400,
  SCANNER_DISABLED: 503,
  SCANNER_UNREACHABLE: 502,
  SCANNER_BUSY: 409,
  SCAN_IN_PROGRESS: 409,
  ADF_EMPTY: 409,
  SCAN_SETTINGS_REJECTED: 422,
  SCAN_FAILED: 502,
  SCAN_TIMEOUT: 504,
  NOTHING_PRINTED: 409,
  JOB_NOT_FOUND: 404,
  JOB_NOT_CANCELABLE: 409,
  FILE_MISSING: 400,
  FILE_TOO_LARGE: 413,
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  INTERNAL: 500,
};

const clientAddress = (req: FastifyRequest) => req.ip.replace(/^::ffff:/, '');
const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

export function buildApp(cfg: Config, s: Services, logger?: Logger) {
  const app = Fastify({
    ...(logger ? { loggerInstance: logger } : {}),
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 64 * 1024,
  });
  const maxMb = Math.round(cfg.maxUploadBytes / 1024 / 1024);
  const lang = (req: FastifyRequest) => pickLang((req.query as Record<string, unknown>)?.lang, req.headers['accept-language'], cfg.defaultLang);
  const fail = (req: FastifyRequest, reply: FastifyReply, code: HttpErrorCode, params: Record<string, unknown> = {}) =>
    reply
      .code(STATUS[code])
      .header('Cache-Control', 'no-store')
      .send({ error: { code, message: t(lang(req), `error.${code}`, params), params } });

  app.register(multipart, { limits: { fileSize: cfg.maxUploadBytes, files: 1, fields: 10, fieldSize: 100 } });
  const front = root('web/dist');
  const hasFront = existsSync(front);
  if (hasFront) app.register(fastifyStatic, { root: front, index: 'index.html' });

  app.setErrorHandler((err: Error & { code?: string; statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof ServiceError) return fail(req, reply, err.code, err.params);
    if (err.statusCode === 413 || err.code === 'FST_REQ_FILE_TOO_LARGE' || err.code === 'FST_FILES_LIMIT')
      return fail(req, reply, 'FILE_TOO_LARGE', { max: maxMb });
    if (err.validation || (err.statusCode && err.statusCode < 500)) return fail(req, reply, 'INVALID_REQUEST', { detail: err.message });
    req.log.error(err);
    return fail(req, reply, 'INTERNAL');
  });
  app.setNotFoundHandler((req, reply) => {
    const spa = hasFront && req.method === 'GET' && !req.url.startsWith('/api/') && !/\.\w+(\?|$)/.test(req.url);
    return spa ? reply.sendFile('index.html') : fail(req, reply, 'NOT_FOUND');
  });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/api/languages', async () => ({ languages: LANGUAGES, default: pickLang(undefined, undefined, cfg.defaultLang) }));

  app.get('/api/status', async (_req, reply) => {
    const [printer, scanner] = await Promise.all([s.printer.status(), s.scanner.status()]);
    reply.header('Cache-Control', 'no-store');
    return {
      printer,
      scanner,
      sharedPrinter: s.ipp?.status() ?? { enabled: false },
      sharedScanner: s.escl?.status() ?? { enabled: false },
      dryRun: s.dryRun?.status() ?? { enabled: false },
      limits: { maxUploadBytes: cfg.maxUploadBytes },
      languages: LANGUAGES,
    };
  });

  app.post('/api/print', async (req, reply) => {
    if (!req.isMultipart()) return fail(req, reply, 'INVALID_REQUEST', { detail: 'multipart/form-data expected' });
    const fields: Record<string, string> = {};
    let file: Buffer | undefined;
    for await (const part of req.parts()) {
      if (part.type === 'file') file = await part.toBuffer();
      else fields[part.fieldname] = String(part.value);
    }
    if (!file?.length) return fail(req, reply, 'FILE_MISSING');
    const result = await s.printer.print(file, {
      copies: fields.copies === undefined ? 1 : Number(fields.copies),
      color: (fields.color ?? 'color') as ColorMode,
      sides: (fields.sides ?? 'one-sided') as Sides,
      media: fields.media || undefined,
      source: fields.source || undefined,
      mediaType: fields.mediaType || undefined,
      orientation: (fields.orientation || undefined) as Orientation | undefined,
      numberUp: fields.numberUp ? Number(fields.numberUp) : undefined,
      scaling: fields.scaling || undefined,
      quality: (fields.quality || undefined) as Quality | undefined,
      collate: fields.collate ? fields.collate === 'true' : undefined,
      pages: fields.pages || undefined,
    }, clientAddress(req));
    return { ...result, message: t(lang(req), 'print.success', { ...result }) };
  });

  const jobParams = {
    schema: { params: { type: 'object', properties: { id: { type: 'integer', minimum: 1 } }, required: ['id'] } },
  };
  app.get<{ Params: { id: number } }>('/api/print/jobs/:id', jobParams, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return s.printer.job(req.params.id);
  });
  app.delete<{ Params: { id: number } }>('/api/print/jobs/:id', jobParams, async (req) =>
    s.printer.cancel(req.params.id, clientAddress(req)),
  );

  app.post<{ Body: ScanOptions }>(
    '/api/scan',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source: { type: 'string', enum: [...SCAN_SOURCES], default: 'platen' },
            format: { type: 'string', enum: [...SCAN_FORMATS], default: 'pdf' },
            color: { type: 'string', enum: [...SCAN_COLORS], default: 'color' },
            resolution: { type: 'integer', minimum: 50, maximum: 2400, default: 300 },
            size: { type: 'string', maxLength: 64 },
            intent: { type: 'string', enum: Object.keys(SCAN_INTENTS) },
            adjustments: {
              type: 'object',
              additionalProperties: false,
              properties: Object.fromEntries(Object.keys(SCAN_ADJUSTMENTS).map((k) => [k, { type: 'integer' }])),
            },
            binaryRendering: { type: 'string', enum: Object.keys(BINARY_RENDERINGS) },
            blankPageRemoval: { type: 'boolean' },
            duplex: { type: 'boolean' },
          },
        },
      },
    },
    async (req, reply) => {
      const r = await s.scanner.scan(req.body ?? { source: 'platen', format: 'pdf', color: 'color', resolution: 300 }, clientAddress(req));
      const stamp = new Date().toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-');
      return reply
        .header('Content-Type', r.contentType)
        .header('Content-Disposition', `attachment; filename="scan-${stamp}.${r.extension}"`)
        .header('Cache-Control', 'no-store')
        .header('X-Scan-Pages', String(r.pages))
        .send(r.data);
    },
  );

  const ipp = s.ipp;
  if (ipp) {
    const bodyLimit = cfg.maxUploadBytes + 1024 * 1024;
    app.addContentTypeParser('application/ipp', { parseAs: 'buffer', bodyLimit }, (_req, body, done) => done(null, body));
    app.post(ipp.path, { bodyLimit }, async (req, reply) =>
      reply.header('Content-Type', 'application/ipp').send(await ipp.handle(req.body as Buffer, `ipp://${req.hostname}:${req.port ?? 80}${ipp.path}`, clientAddress(req))),
    );
  }

  const kept = s.dryRun;
  if (kept) {
    app.get('/api/dry-run/documents', async (_req, reply) => {
      reply.header('Cache-Control', 'no-store');
      return kept.list();
    });
    app.get<{ Params: { id: string } }>('/api/dry-run/documents/:id', async (req, reply) => {
      const data = kept.data(Number(req.params.id));
      if (!data) return fail(req, reply, 'NOT_FOUND');
      const type = detectType(data);
      const extension = type ? type.split('/')[1] : 'bin';
      return reply
        .header('Content-Type', type ?? 'application/octet-stream')
        .header('Content-Disposition', `${type ? 'inline' : 'attachment'}; filename="paper-${req.params.id}.${extension}"`)
        .header('Cache-Control', 'no-store')
        .send(data);
    });
  }

  const escl = s.escl;
  if (escl) {
    app.register(async (scope) => {
      scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));
      scope.all(`${escl.path}/*`, async (req, reply) => {
        const res = await escl.handle(
          { method: req.method, path: req.url.slice(escl.path.length), contentType: req.headers['content-type'], body: req.body as Buffer | undefined, client: clientAddress(req) },
          `${req.protocol}://${req.host}`,
        );
        if (res.contentType) reply.header('Content-Type', res.contentType);
        if (res.location) reply.header('Location', res.location);
        return reply.code(res.status).header('Cache-Control', 'no-store').send(res.body);
      });
    });
  }

  app.post('/api/scanner/reset', async (req) => ({ cleared: await s.scanner.reset(clientAddress(req)) }));

  app.get('/api/jobs', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const [print, scanner] = await Promise.all([
      s.printer.enabled ? s.printer.jobs() : Promise.resolve([]),
      s.scanner.status(),
    ]);
    return { print, scan: scanner.jobs };
  });

  app.get('/api/logs', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const l = lang(req);
    return s.events.list().map((e) => ({ ...e, message: t(l, `log.${e.event}`, e.params) }));
  });

  return app;
}
