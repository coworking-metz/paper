# Agent notes

- Read [DOCS.md](DOCS.md) first: the device quirks there (eSCL element order, draining jobs until 404, 500 on empty feeder, 409 on JPEG + 1-bit) explain code that looks odd.
- Stay generic: no mention of a specific site or organization (name, location, network) in code, docs, fixtures or UI (repository URLs in `package.json` excepted).
- No comments in code: clear names instead. An explanation worth keeping (device quirk, non-obvious choice) goes in DOCS.md.
- English everywhere (code, docs, tests). French only in `src/locales/fr.json` (API) and `web/src/locales/fr.json` (front). Every user-facing string goes through these files, with the same keys in every language (a test checks it).
- `src/core` stays HTTP-free: it throws `ServiceError(code)`, and `src/http/app.ts` maps codes to HTTP statuses and translated messages.
- No document content or file name in logs, job names or disk: memory only.
- Nothing device-specific hardcoded: read capabilities from the device. Reproduce new device quirks in `test/fake-device.ts`.
- TypeScript runs on Node directly (erasable syntax only: no enums, no parameter properties; `.ts` import extensions).
- Front (Vue, `web/`): settings go in the URL (route + query, `web/src/stores/settings.ts`), never in localStorage/cookies. Routes are named through `ROUTE_NAMES` (`web/src/router/names.ts`); toasts go through `web/src/notify.ts`; in `.vue` files, `<template>` comes before `<script>`; data through `useAppQuery` (`web/src/queries.ts`), not the store: show its `errorText` with `ErrorBadge` and a skeleton while `isInitialLoading`.
- Before finishing: `npm run typecheck && npm test && npm run build`.
