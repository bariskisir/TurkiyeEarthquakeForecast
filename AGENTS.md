# AGENTS.md

## Project

Türkiye Earthquake Forecast — an experimental Next.js dashboard that ranks regional
seismic activity across Türkiye and nearby areas. It merges a bundled Sismik Harita catalog
with daily UTC+3 append-only updates, computes M5+ through M7+ regional signals, and renders them on a
Leaflet map. Scores are **relative regional rankings, not occurrence probabilities**.

## Commands

- `npm run dev` — start the dev server at http://localhost:3000
- `npm run build` — production build
- `npm run start` — run the production build
- `npm run lint` — ESLint (`eslint-config-next`)
- `npm run typecheck` — `tsc --noEmit`
- `npm test` — deterministic Vitest unit, integration, UI, and golden-regression tests
- `npm run study:windows` — offline calibration-window study
- `npm run study:recurrence` — offline recurrence-pattern study
- `npm run data:update` — append missing Sismik Harita events and generate missing snapshots

Always run `npm run lint`, `npm run typecheck`, and `npm test` after changes.

## Tech Stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Plain CSS design tokens and responsive layout (`src/app/globals.css`)
- Leaflet (client-only direct integration, dynamically imported)
- Deployed on Vercel (serverless functions + CDN caching)

## Layout

- `src/app/page.tsx` — renders `Dashboard`
- `src/app/layout.tsx` — metadata, Leaflet stylesheet, global styles, telemetry tracker
- `src/app/api/forecast/route.ts` — `GET /api/forecast`; Node runtime, `force-dynamic`,
  daily bundle cached in memory + tmp file with a lock; sets CDN cache TTL until next UTC+3 day
- `src/lib/types.ts` — public domain/API types and option constants
- `src/lib/time.ts` — UTC+3 day math, `calculationDateKey`, `calculationCutoffSeconds`, snapshot ranges
- `src/lib/catalog/domain.ts` — pure catalogue validation, normalization, deduplication, recent projection
- `src/lib/catalog/sismik.ts` — Sismik Harita provider client (28-day windows, retries)
- `src/lib/catalog/service.ts` — daily UTC+3 refresh orchestration and degradation rules
- `src/lib/catalog/repository.ts` — bundled `data/*.json`, tmp shards, and B2 daily snapshot adapter
- `src/lib/storage/b2.ts` — Backblaze B2 S3-compatible object store + local cache facade
- `src/lib/forecast/` — modular deterministic ETAS forecast engine:
  `config`, `types`, `numeric`, `geometry`, `catalog`, `declustering`, `etas`,
  `indicators`, `recurrence`, `field`, `scoring`, `ranking`, `diagnostics`, `index`
- `src/lib/forecast-bundle.ts` — bundle version/prefix constants and runtime validators
- `src/lib/forecast-cache.ts` — bundled snapshots, tmp/B2 candidates, locks, freshness selection
- `src/lib/forecast-service.ts` — daily forecast orchestration, stale fallback, selector warming
- `src/lib/i18n.ts` — `copy` and `methodologyCopy` for `en`/`tr` locales
- `src/lib/privacy-notice.ts` — localized privacy/KVKK disclosure content
- `src/lib/format.ts`, `storage.ts`, `telemetry.ts` — locale formatting, browser storage, anonymous visit beacon
- `src/hooks/usePreferences.ts`, `useForecastData.ts`, `useDashboardSelection.ts` — client state and fetching
- `src/components/Dashboard.tsx` — composition; controls, workspace/map, recent earthquakes, modals
- `old/` — archived pre-rewrite sources (gitignored; excluded from tooling)
- `data/*.json` — bundled Sismik Harita shards (immutable source of truth)
- `data/snapshots/*.json` — pre-computed immutable forecast snapshots for every dropdown
  option through the current year; served as `cache: "bundle"` on first read, never recomputed

## Data Flow

1. `loadCatalog()` hydrates B2 catalogue prefixes into tmp, reads all `data/*.json` bundles plus
   tmp update shards, dedups by `eventKey`, and sorts newest-first.
2. Once per UTC+3 calendar day it fetches new or revised events from the Sismik Harita earthquake
   list API with a 48h overlap, splits stale ranges into at most 28-day windows, and persists
   the changed events plus metadata as one atomic B2 daily snapshot. Failures degrade gracefully.
3. `calculateForecastMatrix(events, options)` prepares events, estimates completeness magnitude and
   b-values on the trailing 10-year window, declusters via Gardner-Knopoff, computes background μ(x,y)
   via Gaussian kernel smoothing and triggered λ_trig via full ETAS spatio-temporal kernels, derives
   per-cell seismicity indicators (b-value anomaly, energy rate, natural-time EPS, CV, rate-change z),
   blends them into a threshold-dependent composite hazard score, selects spatially separated
   candidates, and returns the matrix for every method/threshold/count. Default count is 50.
4. `getForecast(date?)` serves dropdown selections from bundled `data/snapshots/*.json` when
   available (never recomputed), otherwise computes once and caches in tmp/B2; the daily snapshot for
   the current UTC+3 day is always recomputed when stale, and the first request of a day warms every
   not-yet-bundled selector option in the background.
5. The API assembles `ForecastResponse` with metadata and cache/status info.

## Conventions

- Add an English file-level explanation to code files and detailed English JSDoc above named functions and components.
- Use the `@/` import alias for `src` (see `tsconfig.json`).
- Bundled `data/*.json` and `data/snapshots/*.json` files are immutable; new/revised
  events go into tmp/B2 append snapshots, and new dropdown snapshots are computed at runtime
  (regenerate `data/snapshots` locally only when `FORECAST_MODEL` bumps).
- Keep code concise and match the existing dense functional style.
- All user-facing strings must be added to both `en` and `tr` in `src/lib/i18n.ts`.
- Times are handled and displayed in UTC.
- The disclaimer messaging (not a forecast/warning) must be preserved.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
