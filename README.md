# Web Video Streaming

A platform that builds adaptive streaming optimised for animated video and measures how well it
works. Every upload is encoded into three bitrate ladders: Apple's static ladder, a content-adaptive
ladder derived from the video's own rate–quality curves, and a ladder optimised for animation, which
also weighs colour banding. The app compares the three on quality (VMAF, CAMBI), bitrate (BD-rate)
and real playback over HLS and DASH under emulated networks.

## Development

### Setup

Requirements:

- **Vite+ CLI (`vp`).** It also manages Node and pnpm.
  - Windows: `irm https://vite.plus/ps1 | iex`
  - macOS/Linux: `curl -fsSL https://vite.plus | bash`
- **.NET SDK 10.0.302+**, pinned in `backend/global.json`.
- **FFmpeg and ffprobe with libvmaf on `PATH`.** On Windows, use a full build from gyan.dev or BtbN.
  Distro builds often lack VMAF.

Then, from the repo root:

```bash
vp install
cp frontend/.env.example frontend/.env.local
```

**Or** run with docker.

### Run

**Docker:**

```bash
docker compose up --build
```

**Native:**

```bash
vp run dev
```

Open http://localhost:3000. The backend answers on http://localhost:5000.

### Additional commands

- `vp run frontend#dev` / `vp run api:dev`: start only the frontend or only the backend
- `vp check`: format check, lint and type check
- `vp check --fix`: the same, applying fixes
- `vp run frontend#test`: frontend unit tests (Vitest)
- `vp run frontend#test:api`: API tests against the running backend
- `vp run frontend#build`: production build of the frontend
- `vp run api:build`: build the backend
- `vp run api:format`: format all C# with `dotnet format`

## Architecture

```
frontend/              Next.js app (pnpm workspace member)
  app/                 routes: catalogue, video tabs (watch, results, benchmark, raw), results, method, upload
  components/          player, benchmark panel, shared UI
  feature/             video, analysis, results, upload timeline and method views
  hooks/               playback telemetry and the benchmark runner
  lib/abr/             ABR rules, the driver that applies them to hls.js and dash.js, and the playback simulator
  lib/benchmark/       benchmark matrix, metric definitions and types
  lib/results/         cross-video results tables and charts, reduced on the server
  tests/unit/          pure frontend logic: ABR rules, simulator, metrics, matrix, URLs, results rows, CSV
  tests/api/           the API as the frontend consumes it (contracts, upload end-to-end)
  Dockerfile           the frontend image, built from the repo root
backend/               ASP.NET Core API
  Api/                 endpoints: videos, upload sessions, streaming, benchmarks, database
  Core/                upload, transcoding pipeline, processing queue, FFmpeg wrappers
  Analysis/            VMAF and CAMBI, SI/TI, encode grid, ladder derivation and comparison, BD-rate,
                       packaging integrity and the per-segment ladder hints
  Data/                EF Core DbContext and entities (SQLite)
  Dockerfile           the backend image, with FFmpeg 8.1 and libvmaf
compose.yaml           both images together, for running the app in Docker
vite.config.ts         lint, format, staged-file and task config for the whole repo
```

### Configuration

**Frontend:** `frontend/.env.local`

| Variable               | Purpose                                                                     |
| ---------------------- | --------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`  | Backend URL used by the browser (default `http://localhost:5000`)           |
| `API_URL`              | Optional server-only backend URL for SSR, sitemap and robots                |
| `NEXT_PUBLIC_SITE_URL` | Public origin for `sitemap.xml` and `robots.txt`                            |
| `ACTION_PASSWORD`      | Password the UI asks for before any action. Empty disables it               |
| `REVALIDATE_SECRET`    | Secret the backend must send to `/api/revalidate`. Empty accepts any caller |

**Backend:** environment variables override `appsettings.json`, and nested keys use `__`. See
`backend/.env.example`. CORS only limits browsers, so in production set `ACTION_PASSWORD` on both
services: it is what stops direct requests from changing data.

The frontend caches what it renders from the backend until the backend reports a change: after every
database write, the backend calls the frontend's `/api/revalidate` with the cache tags it touched. In
production, set `FRONTEND_URL` (unless it matches `AllowedOrigins__0`) and the same
`REVALIDATE_SECRET` on both services.

| Variable                               | Purpose                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `PORT`                                 | Listen port (default `5000`)                                                                      |
| `VIDEO_STORAGE_ROOT`                   | Uploads, transcodes and thumbnails (default `App_Data/media`)                                     |
| `ConnectionStrings__DefaultConnection` | SQLite database (default `App_Data/app.db`)                                                       |
| `AllowedOrigins__0`                    | CORS origin for the frontend (default `http://localhost:3000`)                                    |
| `ACTION_PASSWORD`                      | Same value as the frontend; required on changes and the database download. Empty leaves them open |
| `FRONTEND_URL`                         | Frontend whose caches are expired after each write (default `AllowedOrigins__0`)                  |
| `REVALIDATE_SECRET`                    | Same value as the frontend; sent with that call                                                   |

`compose.yaml` sets the backend's storage and database under its `data` volume and points the two
services at each other over the Compose network.
