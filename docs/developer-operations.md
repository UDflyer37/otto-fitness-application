# Developer operations

This page collects source-level contracts that are useful when changing or
operating the Next.js rebuild. The product README stays focused on usage; this
page explains where data lives, which interfaces are public, and how to recover
common failures.

## Runtime architecture

- The app is a Next.js App Router project with one page entry point:
  `app/page.tsx` renders `components/AppShell.tsx`.
- Most application logic runs in client components. The only server route is
  `POST /api/describe-workout`, which optionally calls an OpenAI-compatible
  model and otherwise falls back to the local parser in `lib/parseWorkout.ts`.
- There is no application database or account system. User state is scoped to
  the browser profile that opened the app.
- The service worker in `public/sw.js` is registered only in production by
  `components/ServiceWorker.tsx`; `next dev` intentionally skips it so hot
  reload is not served from cache.

## Local state and backup model

Primary app data is serialized to `localStorage` under `otto-fitness.v1` from
`lib/state.tsx`. The stored object is loaded into the `AppData` shape:

```ts
{
  version: 2,
  settings: {
    maxes: { squat, bench, deadlift, press },
    workingMax,
    barWeight,
    plates
  },
  programs,
  library,
  session,
  history
}
```

Operational constraints:

- The default settings are 45 lb bar weight, plates `[45, 35, 25, 10, 5]`, no
  maxes set, and `workingMax: true`.
- Percent-based targets use `workingMaxFor`; when the working-max toggle is on,
  the app rounds each entered max to 90% before applying an exercise percentage.
- Session progress is keyed by exercise id and stores completed set count,
  skip state, an optional note, and an optional mid-session swap.
- Exercise notes are capped at 400 characters.
- Finished workout history is newest-first and capped to the latest 50 entries.
- If storage is blocked or full, the app keeps working in memory for that page
  load, but changes may not survive a refresh.

The offline-demo timestamp is separate from app data. It is stored as
`otto-offline.v1` by `lib/offline.ts` after movement demo precaching completes.

## Import, export, and recovery

The Programs & data panel in `components/YouView.tsx` exposes the data recovery
workflow:

- **Export backup (JSON)** downloads settings, programs, and history, plus
  `app`, `version`, and `exportedAt` metadata. The exercise library is rebuilt
  from programs when imports replace the program list.
- **Import workouts** accepts CSV and JSON. CSV is parsed by
  `lib/workoutFile.ts`; JSON is treated as an app backup when it has a
  `programs` array, or as legacy Anvil tables when it has the original
  `workouts` / `workout_details` shape handled by `importAnvilTables`.
- Importing programs calls `replacePrograms`, which replaces the current
  program list, rebuilds the library, and clears any active session.
- Importing an app backup also applies `settings` when that field exists. The
  current history is not restored by `handleImport`; keep the exported JSON
  file as the source of truth if a full-device restore needs manual follow-up.
- **Restore built-in programs** resets the program list and library to
  `DEFAULT_PROGRAMS` and clears any active session. It does not clear maxes or
  history.
- **Reset all** exists in state (`resetAll`) for a full default-data reset, but
  it is not exposed in the current You screen.

When investigating a report of "missing data," first confirm the browser and
device are the same ones that created the data. Then inspect `localStorage` for
`otto-fitness.v1`, ask for the latest exported JSON backup, and avoid clearing
site data until a backup exists.

## `POST /api/describe-workout`

The builder's Describe tab can call the public API route at
`app/api/describe-workout/route.ts`.

Request:

```json
{
  "text": "Tuesday squat day: 5x5 back squat at 80%, then rows",
  "library": [
    {
      "id": "bench-lib",
      "name": "Bench Press",
      "sets": "3",
      "reps": "8",
      "percent": 70,
      "lift": "bench"
    }
  ]
}
```

Response on success:

```json
{
  "program": {
    "name": "Tuesday squat day",
    "exercises": [
      {
        "id": "back-squat-...",
        "name": "Back Squat",
        "sets": "5",
        "reps": "5",
        "percent": 80,
        "lift": "squat"
      }
    ]
  },
  "source": "local"
}
```

Constraints and failure behavior:

- `text` is required and trimmed to 1,200 characters. Missing text returns
  `400` with `{ "error": "Describe the workout first." }`.
- `library` is optional and sanitized to movement names, defaults, percentages,
  and known lifts. At most 80 library movement names are included in the model
  prompt.
- The route returns `source: "local"` whenever no model key is configured, the
  request fails, the model returns invalid JSON, or the normalized reply has no
  usable exercises.
- Set `OPENLLM_ENDPOINT` + `OPENLLM_API_KEY` for an OpenAI-compatible gateway,
  or `OPENAI_API_KEY` to call `https://api.openai.com/v1/chat/completions`.
  `OPENLLM_MODEL` or `OPENAI_MODEL` overrides the default `gpt-4o-mini`.
- The route is force-dynamic and public on a public deployment. Keep deployment
  protection in place before adding a server-side model key.

## Offline worker runbook

`public/sw.js` uses versioned cache names derived from `VERSION`:

- `otto-v1-shell` for the document, manifest, and app icons.
- `otto-v1-static` for `/_next/static`, icons, manifest, and other same-origin
  static responses.
- `otto-v1-moves` for movement demo frames under `/moves/`.

Fetch strategy:

- Navigations are network-first and fall back to the cached document.
- Movement demos and content-hashed Next static files are cache-first.
- `/api/` requests are never intercepted, so the describer always goes to the
  network.
- Other same-origin GETs use stale-while-revalidate.

Movement demo precaching is initiated by `saveDemosOffline` in `lib/offline.ts`.
It posts all frame URLs to the worker, which downloads up to five at a time,
reports progress over a `MessagePort`, and skips individual failed frames so one
bad asset does not fail the whole batch.

Troubleshooting:

1. If offline saving says it is unavailable during local development, use a
   production build; this is expected in `next dev`.
2. If a production device keeps stale shell or movement assets after a deploy,
   bump `VERSION` in `public/sw.js` so activation deletes older `otto-*` caches.
3. If saving demos times out, check the device's connection and retry from the
   You tab. The timeout is 240 seconds.
4. If one movement still has no animation offline, verify that its slug exists
   in `lib/moveArt.ts` and that the corresponding images exist in
   `public/moves/<slug>/`.

## Release checks

Before shipping application code changes:

```bash
npm install
npm run typecheck
npm run build
```

Additional scripts:

- `npm run icons` regenerates PWA icons in `public/icons`.
- `npm run moves` re-fetches movement demo frames and rewrites
  `lib/moveArt.ts`; it uses macOS `sips`, and the generated images are committed
  so builds do not need image tooling.

The package declares Node `>=20.9.0`. Keep local and CI runtimes on that version
or newer before diagnosing framework or TypeScript failures.
