# Exam Intelligence — Vercel & Self-Hosted Assessment Platform

A production-ready candidate assessment platform with a familiar exam-console interface, ready for **Vercel** serverless deployment and local execution.
The candidate console is the offline mirror of the live site (`public/` / `raw/`), backed by MongoDB (with PostgreSQL and SQLite still supported) and a full admin back-office.

> The quiz/exam console (`public/quiz.html`) intentionally keeps its original exam-interface styling.
> The public web pages around it — landing, dashboard, results, legal pages and admin — use the Exam Intelligence “Ei” identity.

---

## Deploy to Vercel

1. **Push this repository to GitHub / GitLab / Bitbucket**.
2. **Import into Vercel**:
   - Framework Preset: **Other**
   - Root Directory: `./`
3. **Add Environment Variables** in Vercel Project Settings:
   - `MONGODB_URI`: Your MongoDB Atlas connection string.
     ```
     MONGODB_URI=mongodb+srv://user:password@cluster0.example.mongodb.net/
     ```
   - `MONGODB_DB`: Database name, for example `exam_intelligence`.
   - In MongoDB Atlas, allow Vercel's serverless traffic (Network Access → `0.0.0.0/0`) or use a private endpoint.
   - `DATABASE_URL` is still supported as a Postgres/Neon fallback. When `MONGODB_URI` is set it takes precedence.
4. **Deploy!**
   - Vercel connects to MongoDB and creates indexes on first initialization.
   - Existing SQLite data can be copied with `node tools/migrate-sqlite-to-mongo.mjs`.
   - Access candidate console: `https://your-vercel-domain.vercel.app/index.html?726@@M62`
   - Access admin panel: `https://your-vercel-domain.vercel.app/admin/`

---

## Local Run

Requirements: Node ≥ 22 (Node 22.5+ for `node:sqlite`).

```powershell
npm start
```

No environment variables are required. With `MONGODB_URI` and `DATABASE_URL` unset the app uses a
local SQLite file (`data/ion.db`) created and seeded on first start.

To use MongoDB, copy `.env.example` to `.env` and set:

```
MONGODB_URI=mongodb+srv://user:password@cluster0.example.mongodb.net/
MONGODB_DB=exam_intelligence
```

To use Postgres instead, set:

```
DATABASE_URL=postgresql://user:password@host/db?sslmode=require
```

`MONGODB_URI` wins when both are present. The same code path then talks to
MongoDB, Postgres/Neon or SQLite; nothing else changes.

Default credentials:

| Role | Login | Password |
| --- | --- | --- |
| Candidate | `11111` | `Guest` |
| Admin | `admin` | `admin123` |

---

## Architecture & Vercel Structure

- `vercel.json` configures routing rewrites:
  - `/OnlineAssessment/(.*)` → `/$1`
  - Dynamic API routes (`/IBA/*`, `/IBACC/*`, `/api/admin/*`) → `api/index.mjs`
  - Static candidate pages and assets served from `public/` at CDN edge
- `api/index.mjs` — Vercel Serverless Function entrypoint dispatching requests through `src/app.mjs`.
- `public/` — Static mirror containing every HTML, CSS, JS, font, audio, video, and paper XML file intact.
- `public/admin/` — Admin single-page application.
- `src/db/connection.mjs` — storage selector: MongoDB when `MONGODB_URI` is set, `@neondatabase/serverless` when `DATABASE_URL` is set, `node:sqlite` (WAL) otherwise. Same async `run`/`one`/`all`/`transaction` surface.
- `src/db/mongo.mjs` — MongoDB connection, indexes and helpers. Repositories keep the same signatures but write row-shaped documents (one collection per former table).
- `src/db/schema.mjs` — Postgres DDL; `src/db/schema.sqlite.mjs` — SQLite DDL. `SCHEMA_SQL` resolves to the active SQL dialect; MongoDB creates its indexes in `mongo.mjs`.
- `src/db/seed.mjs` — Auto-seeds organization `726`, admin `admin`, assessment `M62` from paper XML, and candidate `11111`.
- `tools/migrate-sqlite-to-mongo.mjs` — Copies an existing SQLite database into MongoDB and advances the id counters.

---

## Candidate Flow

Login → Instructions → Group instructions → Quiz (8 groups, 47 questions) → Submit → Score card → Candidate Feedback → exit.
Exam state survives page refreshes and tab closures via periodic snapshots to `MockCandResponseHandler`.
