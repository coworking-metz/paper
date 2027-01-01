# paper — how it works

Details behind the [README](README.md): hardware support, device quirks, API, internals.

## Hardware support

The service only speaks open standards:

| Feature | Protocol                            | Typical endpoint           |
| ------- | ----------------------------------- | -------------------------- |
| Print   | IPP 2.0 (IPP Everywhere / AirPrint) | `ipp://<ip>:631/ipp/print` |
| Scan    | eSCL (AirScan / Mopria Scan)        | `http://<ip>/eSCL`         |

Any recent AirPrint / Mopria network printer works. **To switch printers, change `PRINTER_URL` and `SCANNER_URL`.** Nothing is hardcoded:

- Formats, duplex, color modes, sources, resolutions and copy limits are read from the device on every request, and the UI only offers what it supports.
- The printer and the scanner may be two different devices.
- An empty URL disables that feature.

The service adapts to the device's formats automatically:

- Images are laid out in a PDF (fit to page, EXIF rotation applied) when the printer accepts PDF.
- PDF is rasterized to PWG raster with Ghostscript (included in the Docker image) if the printer does not accept PDF.
- JPEG pages are wrapped in a PDF if the scanner returns JPEG when PDF was requested.

### Current device: Brother DCP-L3560CDW (firmware 1.49)

Checked on the actual hardware:

- **IPP**: PDF, JPEG, PWG raster and URF, but **no PNG**, so PNG is converted. Copies 1–999, duplex on the long and short edge, color / monochrome / auto, A4 by default.
- **eSCL 2.93**:
  - Sources: A4 glass, and a 50-sheet feeder that is **simplex only**.
  - Formats: PDF or JPEG.
  - Color, grayscale or black & white, at 100, 200, 300 or 600 dpi.

**Firmware quirks handled by the service:**

1. **Element order.** If the `ScanSettings` elements are not in schema order, the scanner silently ignores *every* setting: color, 200 dpi, Letter, JPEG.
2. **Drain every job.** A job must be read (`NextDocument`) until it returns **404**. Otherwise it stays "Processing" and the scanner answers 503 to **every** client, macOS included. The service always drains its jobs, or cancels them on error. The **"Unblock the scanner"** button (Diagnostics tab) ends jobs abandoned by other clients.
3. **Empty feeder → `500`.** The service checks `AdfState` first and shows a clear message.
4. **JPEG + black & white (1-bit) → `409`.** A JPEG cannot be 1-bit, so black & white is only offered as PDF.

### Why scanning from macOS hangs on "Waiting for scanner"

Diagnosed from a Mac on `192.168.20.0/24`. Two likely causes, plus a related note:

1. **Bonjour multicast does not get through.** Queried directly (`dig -p 5353 @192.168.20.133`), the printer correctly announces `_uscan._tcp` / `_uscans._tcp` (`rs=eSCL`, `is=platen,adf`). But a multicast browse (`dns-sd -B _uscan._tcp`) does not find it, and it does not answer queries sent to `224.0.0.251`. Image Capture and the Preview scanner depend on that browse. Things to check:
   - multicast filtering on the Wi-Fi or the router (IGMP snooping, "multicast enhancement", client isolation);
   - printer Wi-Fi power saving (first ping at 160 ms);
   - a wired connection for the printer.
2. **An abandoned job blocks the scanner** (quirk 2 above), and macOS then waits forever. Use "Unblock the scanner".
3. Unrelated to scanning: the macOS print queue uses the "Generic PCL Laser Printer" driver. Delete it and add the printer again as **AirPrint**.

This service needs no Bonjour: it reaches the device directly by IP.

## Deployment

See the [README](README.md) for the quick start.

- **Tested images only:** the build runs the typecheck and **all the tests**, so an image that builds is a tested image.
- **Hardened container:** the container runs as a non-root user on a read-only filesystem, with a `HEALTHCHECK` on `/healthz`.
- **Logs:** `docker compose logs -f`. One JSON line per event, never any content nor file name.
- **Reserve the printer's IP in the router's DHCP.** Otherwise, update `.env` and run `docker compose up -d` after every IP change. `.local` (mDNS) names do not resolve reliably inside a Linux container.
- **Port:** to publish another port, edit `ports:` in `compose.yaml`.

### Configuration

Everything is set through environment variables. See [`.env.example`](.env.example).

| Variable           | Default                              | Purpose |
| ------------------ | ------------------------------------ | ------- |
| `PRINTER_URL`      | `ipp://192.168.20.133:631/ipp/print` | IPP endpoint (`ipp://` or `http://`). Empty = printing disabled. |
| `SCANNER_URL`      | `http://192.168.20.133/eSCL`         | eSCL endpoint. Empty = scanning disabled. |
| `MAX_UPLOAD_MB`    | `50`                                 | Maximum size of a file to print. |
| `DEVICE_TIMEOUT_S` | `10`                                 | Timeout of a request to a device. |
| `SCAN_TIMEOUT_S`   | `300`                                | Maximum duration of a scan. |
| `HOST` / `PORT`    | `0.0.0.0` / `3000`                   | HTTP listener. |
| `DEFAULT_LANG`     | `fr`                                 | Default language (`fr`, `en`). |
| `LOG_LEVEL`        | `info`                               | Fastify log level. |
| `LOG_BUFFER_SIZE`  | `200`                                | Number of events kept for the status panels. |

## REST API

Every error has the same shape: `{ "error": { "code": "ADF_EMPTY", "message": "…", "params": {} } }`.

- **`code`** is stable, whatever the language.
- **`message`** is translated: `?lang=fr|en` first, then the `Accept-Language` header, then `DEFAULT_LANG`.

| Method | Route                | Description |
| ------ | -------------------- | ----------- |
| `GET`  | `/api/status`        | Printer and scanner state, capabilities, toner, limits. |
| `POST` | `/api/print`         | `multipart/form-data`: settings (table below), then `file`. Returns `{ jobId, format, converted, message }`. |
| `POST` | `/api/scan`          | JSON settings (table below). Returns the file (`Content-Disposition: attachment`, `X-Scan-Pages` header). One scan at a time (409 `SCAN_IN_PROGRESS`). |
| `POST` | `/api/scanner/reset` | Ends abandoned scan jobs that keep the scanner busy. |
| `GET`  | `/api/jobs`          | Recent print jobs (no names nor owners) and scan jobs. |
| `GET`  | `/api/logs`          | Service log, translated. |
| `GET`  | `/api/languages`     | Available languages. |
| `GET`  | `/healthz`           | Liveness probe. |

Examples:

```sh
curl -F copies=2 -F color=monochrome -F sides=two-sided-long-edge -F file=@doc.pdf http://localhost:3000/api/print
curl -H 'Content-Type: application/json' -d '{"source":"adf","format":"pdf","color":"grayscale","resolution":300}' \
     -OJ http://localhost:3000/api/scan
```

**Print settings** (all optional; values must be in the printer's capabilities, see `printer.capabilities` in `/api/status`, else `INVALID_OPTION`):

| Field | IPP attribute | Values |
|---|---|---|
| `copies` | `copies` | 1..`copiesMax` (default 1) |
| `color` | `print-color-mode` | `color`, `monochrome` |
| `sides` | `sides` | `one-sided`, `two-sided-long-edge`, `two-sided-short-edge` |
| `media` | `media` | PWG size keyword from `media` (default `mediaDefault`); `mediaReady` = loaded now |
| `source` | `media-col.media-source` | tray, from `sources` |
| `mediaType` | `media-col.media-type` | paper type, from `mediaTypes` |
| `orientation` | `orientation-requested` | `auto`, `portrait`, `landscape`, `reverse-portrait`, `reverse-landscape`; images are laid out accordingly |
| `numberUp` | `number-up` | pages per sheet, from `numberUp` |
| `scaling` | `print-scaling` | from `scalings` (`auto`, `fit`, `fill`, `none`…) |
| `quality` | `print-quality` | `draft`, `normal`, `high`, from `qualities` |
| `collate` | `multiple-document-handling` | `true`/`false`, when `collate` is supported |
| `pages` | (none) | e.g. `1-3, 5, 8-`: PDF pages kept by this service (pdf-lib), so it works whatever the printer |

With `source` or `mediaType`, the size goes in `media-col` (`media` and `media-col` are exclusive). Values checked on the DCP-L3560CDW with Validate-Job.

**Scan settings** (JSON; all optional but the first four; allowed values per source in `scanner.sources` and `scanner.adjustments` of `/api/status`, else `INVALID_OPTION`):

| Field | eSCL element | Values |
|---|---|---|
| `source` | `InputSource` | `platen`, `adf` |
| `format` | `DocumentFormat` | `pdf`, `jpeg` (multi-page JPEG → ZIP) |
| `color` | `ColorMode` | `color`, `grayscale`, `bw` (PDF only) |
| `resolution` | `X/YResolution` | dpi, from `resolutions` |
| `size` | `ScanRegions` | PWG size keyword from `sizes` (default: the first, A4 when it fits) |
| `intent` | `Intent` | `document`, `text-and-graphic`, `photo`, `preview`… from `intents` |
| `adjustments` | `Brightness`, `Contrast`, `CompressionFactor`, `Sharpen`, `Threshold`, `Gamma`, `Highlight`, `Shadow`, `NoiseRemoval` | `{ brightness: 2, … }`, integers within each range |
| `binaryRendering` | `BinaryRendering` | `halftone`, `threshold` (with `bw`) |
| `duplex` | `Duplex` | `true` (feeder with duplex) |
| `blankPageRemoval` | `BlankPageDetectionAndRemoval` | `true` (feeder) |

Element order in ScanSettings follows the schema (see Brother quirks): checked on the DCP-L3560CDW by scanning with every element present, size, color mode and compression were all applied.

HTTP statuses:

| Status | Meaning |
| ------ | ------- |
| `400`  | Invalid option. |
| `409`  | Scanner busy, feeder empty, or a scan already running. |
| `413`  | File too large. |
| `415`  | Unsupported file type. |
| `422`  | Settings rejected by the scanner, or conversion failed. |
| `502`  | Device unreachable. |
| `503`  | Feature disabled. |
| `504`  | Scan timeout. |

**Security:** the service is open access, with no authentication, by design. Expose it on the LAN only.

## Code layout

TypeScript runs directly on Node 24+ (type stripping), so the server has no build step. The front is a Vue 3 app built by Vite into `web/dist` (`npm run build`), which the API serves if present. TypeScript is pinned to 6.x: `vue-tsc` does not support the native TypeScript 7 compiler yet.

**Front settings:**
- The settings live in the URL only, never in browser storage: the tab is the route (`/print`, `/scan`), the rest is the query: `lang` and `theme` (`system` = auto\|`light`\|`dark`). Each page ends with a status panel for its device (state, toner or feeder, recent jobs, its part of the service log), refreshed every 10 s. Scan results pile up in the scan page (newest first) as blob URLs, in page memory only: removing one or leaving the page revokes them. JPEG results get a preview; a feeder ZIP is unpacked in the browser (fflate) to preview each page.
- Defaults are left out of the URL.
- The language defaults to the browser's, then to `DEFAULT_LANG`.

```
src/core/      business logic, no HTTP: reusable by the future cloud API
  ipp.ts       IPP codec (RFC 8010) + client
  escl.ts      eSCL client + XML
  printer.ts   capabilities, validation, format selection, printing, jobs
  scanner.ts   scanning (one at a time), draining until 404, PDF/ZIP assembly, unblocking
  convert.ts   type detection (magic bytes), image→PDF (EXIF), PDF→PWG raster (Ghostscript)
  events.ts    in-memory event log (ring buffer)
src/http/      Fastify: routes, HTTP statuses, API message i18n
src/locales/   API translations: errors and log (new language = new file, imported in src/http/i18n.ts)
src/log.ts     pino logger: one JSON line per event, in English, no document content
web/           Vue 3 + Vite + Tailwind single page (types shared with src/core)
  src/router/          names.ts (ROUTE_NAMES), routes.ts, index.ts (vue-router)
  src/views/           PrintPage, ScanPage
  src/stores/          pinia: settings.ts (URL-backed, nothing else)
  src/queries.ts       vue-query: status / jobs / logs polling through useAppQuery
  src/notify.ts        toasts (vue-sonner + components/NotificationToast.vue)
  src/locales/         front translations (vue-i18n; new language = new file, picked up automatically)
  src/components/      Icon, Segmented, Spinner…; diagnostics/ holds the printer and scanner status panels
test/          IPP + eSCL simulator with the Brother quirks, fixtures captured from the real hardware
```

**Implementation notes** (what the code does not say, since it carries no comments):
- pdf-lib ignores a Buffer's `byteOffset`, and Node Buffers are often slices of a shared pool: bytes are copied into a new `Uint8Array` before `PDFDocument.load` / `embedJpg` / `embedPng`.
- Images always go through PDF when the printer takes PDF: same fit-to-page, 5 mm margin and EXIF rotation whatever the printer.
- IPP `job-name` is always `paper`, never the file name (it may reveal the content). Job lists drop names and owners.
- `media` and `media-col` are exclusive in IPP: with a tray or paper type, the size goes inside `media-col` (in 1/100 mm).
- Page ranges are applied by the service (pdf-lib), not sent as `page-ranges`: same result whatever the printer, and the PWG raster path gets it too.
- Scan sizes are in 1/300 inch and clamped to the source's maximum, with a few dots of tolerance: A4 is 3508 high, the Brother glass 3507.
- Ghostscript may exit before reading all of stdin: its `EPIPE` is ignored, the exit code reports the failure. Everything goes through pipes; it may spool to `$TMPDIR`, a tmpfs in the container.
- Front, `Segmented` with a typed "other" value: Vue's `v-model` turns a `type="number"` input value into a number, hence `String()` before parsing.
- Front, `useAppQuery`: vue-query clears the error of a query that never succeeded each time it refetches, so the last error message is kept until the next success. Skeletons show only on the first load, before any data or error.

**Tests:**

- The suite runs against the simulated device (`test/fake-device.ts`) and decodes real Brother responses (`test/fixtures/`).
- The Ghostscript test is skipped when `gs` is missing; it runs in the Docker build.

## Later

The service will be called by a cloud API, through a port forward on the router. The business logic (`src/core`) is already independent from the HTTP layer. Before opening access beyond the LAN, add caller authentication.
