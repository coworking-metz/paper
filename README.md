# paper

Local print & scan service for a shared office: a REST API and a small debug page, in one Docker container on the LAN. No vendor driver, no internet, no documents stored.

Works with any AirPrint / Mopria network printer: IPP for printing, eSCL for scanning. Current device: Brother DCP-L3560CDW.

With `SHARED_PRINTER=true`, paper also announces itself on the network as a printer (AirPrint / IPP Everywhere) and relays to the real one: add *paper* once, keep it when the printer changes. `SHARED_SCANNER=true` does the same for the scanner (eSCL), see [Shared scanner](DOCS.md#shared-scanner-escl). See [Shared printer](DOCS.md#shared-printer-ipp). For tests, `PRINTER_DRY_RUN=true` prints nothing and keeps the documents on the web page, and `SCANNER_DRY_RUN=true` makes a scan return the last of them, see [Dry run](DOCS.md#dry-run).

## Run

```sh
cp .env.example .env        # set PRINTER_URL / SCANNER_URL
docker compose up -d        # pulls ghcr.io/coworking-metz/paper:latest
```

Open `http://<machine-ip>` (port 80; `PORT` in `.env` to change it). To switch printers, change the two URLs in `.env` and restart. To build from this checkout instead: `docker compose up -d --build`.

Every push to `main` publishes a new image (`linux/amd64`); see [Updates](DOCS.md#updates) to deploy it automatically.

## API

| Method | Route                | |
| ------ | -------------------- | - |
| `GET`  | `/api/status`        | Printer + scanner state and capabilities |
| `POST` | `/api/print`         | Multipart: print settings (`copies`, `color`, `sides`, `media`, `orientation`, `pages`…), then `file` (PDF, JPEG, PNG) |
| `GET`, `DELETE` | `/api/print/jobs/:id` | A print job's state / cancel it |
| `POST` | `/api/scan`          | JSON: `source`, `format`, `color`, `resolution`, `size`, `intent`, `adjustments`… → the file |
| `POST` | `/api/scanner/reset` | Unblock a scanner left busy by another client |
| `POST` | `/ipp/print`         | IPP, for the shared printer (the device's own path) |
| any    | `/eSCL/*`            | eSCL, for the shared scanner (the device's own path) |
| `GET`  | `/api/jobs`, `/api/logs` | Diagnostics |

Errors are `{ error: { code, message } }`. The message is translated (`?lang=` or `Accept-Language`, French / English).

The page keeps its settings in the URL only, for example `/?tab=scan&lang=en&theme=dark`. Nothing is kept in browser storage.

## Develop

Without Docker (Node 24+):

```sh
npm install
cp .env.example .env    # set PRINTER_URL / SCANNER_URL
npm run build           # build the front (web/dist), served by the API
npm run dev             # API + built front on http://localhost:3000, restarts on change
npm run dev:web         # optional: front with hot reload on http://localhost:5173 (API proxied)
npm test                # simulated printer, no hardware needed (also run by CI)
```

Ghostscript (`brew install ghostscript`) is only needed for a printer that cannot print PDF.

More: [DOCS.md](DOCS.md) covers hardware quirks, the macOS scan issue, the full API, configuration and internals.
