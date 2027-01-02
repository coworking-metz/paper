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

## Shared printer (IPP)

With `SHARED_PRINTER=true`, paper also shows up on the network as a printer of its own (`SHARED_PRINTER_NAME`, default `paper`). Computers and phones add *paper* once, and keep printing through it when the physical printer changes: only `PRINTER_URL` changes.

**How it works:**
- **Announcement:** DNS-SD over mDNS (`_ipp._tcp`, with subtypes `_universal` for AirPrint and `_print` for IPP Everywhere), on the service's HTTP port, with a TXT record built from the device's own attributes (`pdl`, `URF`, `Color`, `Duplex`, `kind`, `rp` = the device's path). If the device is unreachable at startup, the announcement is retried every 30 s.
- **Relay:** IPP requests received on the device's path (e.g. `POST /ipp/print`) are forwarded to the device, and its answers sent back. The document is not converted: the client picks a format from the device's own `document-format-supported`. Attributes are kept byte for byte (`decodeRaw` / `encodeRaw`), collections and unknown attributes included. Only these change:
  - `ipp://` / `ipps://` URIs (`printer-uri`, `job-uri`…) point to the device on the way in, to paper on the way out.
  - `job-name`, `document-name`, `requesting-user-name` and `job-originating-user-name` become `paper`, both ways: no file name reaches the device, the logs or other users' job lists.
  - In printer attributes: `printer-uri-supported` is paper's own URL, always with its port (a `Host` header without one means 80, while an `ipp://` URI without one means 631), with no TLS (`uri-security-supported` = `none`), and `printer-uuid`, `printer-name`, `printer-info`, `printer-dns-sd-name` are paper's, and `printer-more-info` (the "printer web page" link of client settings) is paper's web page.
  - The answer uses the IPP version of the request, whatever the device answers.
- **Stable identity:** the UUID is derived from `SHARED_PRINTER_NAME` only, so clients see the same printer after a device change. A client that cached the old capabilities (e.g. duplex) may need the printer removed and added again.
- **Errors:**
  - A device that cannot be reached gives `server-error-service-unavailable`, which clients retry; a malformed request gives `client-error-bad-request`.
  - **No double print:** `Print-Job` and `Send-Document` wait up to 10 minutes for the device (`DEVICE_TIMEOUT_S` for the other operations). If the request fails once the connection was open (timeout, reset), the device may have the job: paper answers `server-error-internal-error`, which clients do not retry, and logs `ipp.uncertain`. Only a connection that never opened (refused, host unreachable, connect timeout) gives `server-error-service-unavailable`.

**Network requirements:**
- mDNS is multicast: `compose.yaml` uses **`network_mode: host`** (Linux host only; Docker Desktop on macOS/Windows does not forward multicast), and the service listens on `PORT` of the host directly. In a VM, its network card must be **bridged** to the LAN (see [Host](#host)).
- Multicast must reach the clients: see [Bonjour multicast](#why-scanning-from-macos-hangs-on-waiting-for-scanner) above. A paper host on a wire avoids the printer's Wi-Fi power saving, but not Wi-Fi client isolation or multicast filtering.
- Turn off AirPrint / Bonjour on the physical printer (its web page), or clients see two printers and some will bypass paper.

## Dry run

For tests, not production: anyone who can open the web page can read the documents kept. A restart forgets them.

- **Printer** (`PRINTER_DRY_RUN=true`): nothing is printed, whatever the way in. The printer is still read when it answers (status, capabilities, `Get-Printer-Attributes`).
  - Print page: the document is checked and converted as usual, and what would have been sent (PDF or PWG raster) is kept instead. With the printer unreachable, the file is kept as uploaded, unchecked and unconverted.
  - Shared printer: paper answers the job operations itself (`Print-Job`, `Create-Job` + `Send-Document`, `Get-Job-Attributes`, `Get-Jobs`, `Validate-Job`, `Cancel-Job`…: every job is at once `completed`), and any other operation with `server-error-operation-not-supported`. The document is kept as received.
  - Both share one job numbering. The last 20 documents, 256 MB at most (the newest one always), are kept in memory with their copies, sides, color and size, and listed in the *Kept documents* panel of the print page (`GET /api/dry-run/documents`, `GET /api/dry-run/documents/:id`).
  - A document is served for display only when its bytes are a PDF, JPEG or PNG (the client's `document-format` is not trusted); anything else, PWG raster or URF included, is a download.
- **Scanner** (`SCANNER_DRY_RUN=true`, needs `PRINTER_DRY_RUN`): `POST /api/scan` asks nothing of the scanner and returns the last document kept, as kept (its type and page count, whatever the scan settings), or `409 NOTHING_PRINTED` when there is none yet. The scan page still reads the scanner's status and capabilities when it answers, to offer its settings; the scanner may be unreachable, but `SCANNER_URL` must be set. The shared scanner (eSCL) is not affected.

## Shared scanner (eSCL)

With `SHARED_SCANNER=true`, paper also shows up as a scanner (`SHARED_SCANNER_NAME`, default `paper`): Image Capture, Preview, Windows Scan or Mopria apps scan through it.

- **Announcement:** `_uscan._tcp` on the service's HTTP port, TXT record from the scanner's capabilities (`vers`, `rs` = the device's path, `pdl`, `cs`, `is`, `duplex`, `UUID`).
- **Relay:** every request under the device's path (e.g. `/eSCL/*`) goes to the device as is: method, query, `Content-Type`, body. The answer comes back with its status and `Content-Type`; a `Location` pointing to the device (new scan job) is rewritten to paper. `NextDocument` gets `SCAN_TIMEOUT_S`, the rest `DEVICE_TIMEOUT_S`. An unreachable scanner gives `503`, which clients retry. Pages go through memory only.
- **Identity:** the `UUID` of `ScannerCapabilities` is replaced by paper's, derived from the name like the printer's. **Give the printer and the scanner the same name** (the default): macOS then pairs them as one multifunction device.
- The client drives the scan itself, so the device quirks handled by `/api/scan` (element order, draining until 404, empty feeder) are the client's business, as if it talked to the device directly. A web scan and a relayed scan at the same time: the second gets the device's `503`, and retries.
- The network requirements of the shared printer apply (host network, multicast); turn off the device's own `_uscan` announcement too.

## Deployment

See the [README](README.md) for the quick start.

- **Tested images only:** the build runs the typecheck and **all the tests**, so an image that builds is a tested image.
- **Hardened container:** the container runs as a non-root user on a read-only filesystem, with a `HEALTHCHECK` on `/healthz`.
- **Logs:** `docker compose logs -f`. One JSON line per event, never any content nor file name.
- **Client address:** print, scan and unblock events carry the IP address of the client (`client`), from the web page as from the shared printer and scanner, and show it in the service log of the page. It is the TCP peer address (`X-Forwarded-For` is not trusted): behind a reverse proxy, or with Docker's userland proxy in bridge mode, it may be the proxy's address. IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) are shown as IPv4.
- **Reserve the printer's IP in the router's DHCP.** Otherwise, update `.env` and run `docker compose up -d` after every IP change. `.local` (mDNS) names do not resolve reliably inside a Linux container.
- **Port:** the container uses the host's network and listens on port **80** (`PORT` in `compose.yaml`); set `PORT` in `.env` to use another one. It runs as the unprivileged `node` user: the image grants the `node` binary only the right to bind a port below 1024 (`setcap cap_net_bind_service`).

### Host

The service runs on any Linux machine with Docker and the Compose plugin (`docker compose`), amd64. Typically an Ubuntu Server VM on a NAS hypervisor (QNAP Virtualization Station, Synology VMM, Proxmox…):

- **Bridged network:** the VM's virtual switch must be in bridge mode, not NAT, so the VM gets its own LAN address (reserve it in the router's DHCP) and mDNS multicast reaches the clients. Behind NAT, nothing can be announced and clients cannot reach the VM.
- **Autostart:** start the VM with the NAS; `restart: unless-stopped` starts the container with Docker.
- **mDNS responder:** paper answers mDNS itself. If `avahi-daemon` runs in the VM (Ubuntu Desktop installs it, Server does not), keep the VM's host name different from the shared printer and scanner names, or stop it (`sudo systemctl disable --now avahi-daemon`).
- **Firewall:** if `ufw` is on, allow `PORT`/tcp (80 by default) and `5353`/udp (mDNS).
- **Resources:** 1 vCPU and 1 GB of RAM are plenty; a print is held in memory up to `MAX_UPLOAD_MB`, and the dry run keeps up to 256 MB.

### Updates

`.github/workflows/docker.yml` builds the image for `linux/amd64` on every push to `main`, or by hand (Actions › Docker image › Run workflow, on `main` only: a run on another branch is skipped), and pushes it to `ghcr.io/coworking-metz/paper` (a public package: the host pulls it without logging in) as `latest` and `sha-<commit>`. Pull requests are checked by the Tests workflow (`test.yml`); on `main`, the image build runs the typecheck and the tests itself.

To support an ARM host later, add `linux/arm64` to `platforms` and a `docker/setup-qemu-action` step.

**Automatic update on the host:** a cron job pulls the image and recreates the container only when it changed:

```sh
*/10 * * * * cd /path/to/paper && docker compose pull -q && docker compose up -d && docker image prune -f > /dev/null
```

- The host needs only `compose.yaml` and `.env`, no checkout, and opens no port to GitHub.
- A failed build publishes nothing, so a broken commit never reaches the host; the `HEALTHCHECK` then shows whether the new container is healthy (`docker compose ps`).
- **Roll back or pin:** `PAPER_TAG=sha-1a2b3c4` in `.env`, then `docker compose up -d`. Remove it to follow `latest` again.

### Configuration

Everything is set through environment variables. See [`.env.example`](.env.example).

| Variable           | Default                              | Purpose |
| ------------------ | ------------------------------------ | ------- |
| `PRINTER_URL`      | `ipp://192.168.20.133:631/ipp/print` | IPP endpoint (`ipp://` or `http://`). Empty = printing disabled. |
| `SCANNER_URL`      | `http://192.168.20.133/eSCL`         | eSCL endpoint. Empty = scanning disabled. |
| `SHARED_PRINTER`   | `false`                              | Announce paper on the network as a [shared printer](#shared-printer-ipp). Needs `PRINTER_URL`. |
| `SHARED_PRINTER_NAME` | `paper`                           | Name of the shared printer on the network, 63 bytes at most (DNS-SD label). |
| `PRINTER_DRY_RUN`  | `false`                              | Print nothing, from the print page or the shared printer: keep the documents in memory instead. See [Dry run](#dry-run). |
| `SCANNER_DRY_RUN`  | `false`                              | Scan page only: return the last document kept by the printer dry run instead of scanning. Needs `PRINTER_DRY_RUN`. |
| `SHARED_SCANNER`   | `false`                              | Announce paper on the network as a [shared scanner](#shared-scanner-escl). Needs `SCANNER_URL`. |
| `SHARED_SCANNER_NAME` | `paper`                           | Name of the shared scanner on the network, 63 bytes at most. |
| `MAX_UPLOAD_MB`    | `50`                                 | Maximum size of a file to print. |
| `DEVICE_TIMEOUT_S` | `10`                                 | Timeout of a request to a device. |
| `SCAN_TIMEOUT_S`   | `300`                                | Maximum duration of a scan. |
| `HOST` / `PORT`    | `0.0.0.0` / `3000` (`80` in Docker)  | HTTP listener. |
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
| `GET`  | `/api/print/jobs/:id` | One print job: `{ id, state, reasons, createdAt, completedAt, pages }` (no name nor owner), `state` as IPP's `job-state` (`pending`, `processing`, `completed`, `canceled`…). 404 `JOB_NOT_FOUND`. In dry run, kept documents show as `completed`. |
| `DELETE` | `/api/print/jobs/:id` | Cancels a print job, whoever sent it (they all go as the same IPP user), and returns it. 409 `JOB_NOT_CANCELABLE` once it is over, and always in dry run. |
| `POST` | `/api/scan`          | JSON settings (table below). Returns the file (`Content-Disposition: attachment`, `X-Scan-Pages` header). One scan at a time (409 `SCAN_IN_PROGRESS`). |
| `POST` | `/api/scanner/reset` | Ends abandoned scan jobs that keep the scanner busy. |
| `GET`  | `/api/jobs`          | Recent print jobs (no names nor owners) and scan jobs. |
| `GET`  | `/api/dry-run/documents`, `/api/dry-run/documents/:id` | Printer dry run only: documents kept, then one document. |
| any    | `/eSCL/*` (the device's path) | Shared scanner: eSCL relay. |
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
- The print and scan buttons only wait for the request in progress, never for the device status: an unreachable device, or a status that does not answer, still lets the request go, and the API's error shows as a toast. This lets the dry runs work without the devices.
- The language defaults to the browser's, then to `DEFAULT_LANG`.

```
src/core/      business logic, no HTTP: reusable by the future cloud API
  ipp.ts       IPP codec (RFC 8010): decoded form for reading, raw form for relaying + client
  ipp-proxy.ts shared printer: IPP relay to the device, dry run, DNS-SD TXT record
  kept-documents.ts dry run: documents kept in memory instead of printed, job numbering
  escl-proxy.ts shared scanner: eSCL relay to the device, DNS-SD TXT record
  escl.ts      eSCL client + XML
  printer.ts   capabilities, validation, format selection, printing, jobs
  scanner.ts   scanning (one at a time), draining until 404, PDF/ZIP assembly, unblocking
  convert.ts   type detection (magic bytes), image→PDF (EXIF), PDF→PWG raster (Ghostscript)
  events.ts    in-memory event log (ring buffer)
src/http/      Fastify: routes, HTTP statuses, API message i18n
src/locales/   API translations: errors and log (new language = new file, imported in src/http/i18n.ts)
src/dns-sd.ts  mDNS announcements of the shared printer and scanner (@homebridge/ciao)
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
