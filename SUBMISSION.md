# Submission

## Links
- **GitHub repository:** https://github.com/Puruxs/Grant_review-final-project
- **Live application:** <deploy on Vercel/Render from this repo and paste live URL here>

## Notes for the reviewer
- On first startup against an empty database, the API automatically seeds realistic demo data (2 program officers, 5 reviewers, 14 applications across 3 funding rounds, completed reviews, a draft review, overdue assignments, and a declared conflict of interest).
- If `DATABASE_URL` is configured (e.g. Neon or Supabase PostgreSQL), run `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma` before starting. When `DATABASE_URL` is omitted locally, the API automatically launches an embedded `@electric-sql/pglite` PostgreSQL wire server so all migrations, `NUMERIC(12,2)` columns, `FOR UPDATE` row locks, and PL/pgSQL triggers work out of the box.
- Free-tier web services (such as Render free plan) sleep after idle periods and may take 30–60 seconds on the first request.

## Demo credentials

Quick-fill demo buttons are also provided on the `/login` page.

| Role | Email | Password | Notes |
|---|---|---|---|
| Program officer | `elena@foundation.org` | `GrantOfficer2026!` | Primary officer; overdue alerts active |
| Program officer | `marcus@foundation.org` | `GrantOfficer2026!` | Secondary officer (for owner filter) |
| Reviewer | `priya@reviewers.org` | `Reviewer2026!` | At 5/5 active assignments cap |
| Reviewer | `julian@reviewers.org` | `Reviewer2026!` | Has an overdue assignment |
| Reviewer | `sofia@reviewers.org` | `Reviewer2026!` | Has a declared COI on Beacon Pantry |
| Reviewer | `david@reviewers.org` | `Reviewer2026!` | Has an in-progress draft review |
| Reviewer | `hannah@reviewers.org` | `Reviewer2026!` | 0 active assignments (available for bulk assign) |

## Stack

| Layer | What you used | Why |
|---|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS v4, Recharts | Strong typing, rapid UI iteration, compatible Recharts visualizations |
| Backend | Node.js 24, TypeScript, Express, Zod (`@grant-review/shared`) | Explicit modular monolith with shared request boundary schemas |
| Database | Supabase PostgreSQL (`grant-review19`) + Prisma 6 (with PGlite fallback locally) | `NUMERIC(12,2)` money precision, row locks (`FOR UPDATE`), RLS, and immutable triggers |
| Hosting | Vercel (`vercel.json` + `api/index.mjs` + `apps/web/dist`) or single Node service (`infra/render.yaml`) | Same-origin SPA + Express API |

## Goal checklist

| # | Goal | Status (Done / Partial / Not done) | Evidence / notes |
|---|---|---|---|
| 1 | Accounts and roles | Done | `apps/api/tests/auth.test.ts`, `apps/api/src/middleware/auth.ts` |
| 2 | Grant applications | Done | `apps/api/tests/applications.test.ts`, `NUMERIC(12,2)` |
| 3 | Review scores | Done | `apps/api/tests/reviews-lifecycle.test.ts`, 1–5 checks + completion lock |
| 4 | Status lifecycle | Done | `apps/api/tests/reviews-lifecycle.test.ts`, strict transitions + 3-review gate |
| 5 | Reviewer assignment | Done | `apps/api/tests/assignments.test.ts`, `FOR UPDATE` 5-cap + COI blocking |
| 6 | Finding applications | Done | `apps/api/src/modules/applications/applications.service.ts` SQL search/filter/sort/page |
| 7 | Bulk assignment and CSV | Done | `apps/api/tests/rounds.test.ts`, per-pair report + criterion CSV |
| 8 | Dashboard | Done | `apps/api/tests/timeline-alerts-dashboard.test.ts`, Recharts 8-week chart |
| 9 | Immutable history | Done | `trg_prevent_application_events_update/delete` verified in tests |
| 10 | Overdue alerts | Done | `alert_dismissals` keyed by `due_date_snapshot` verified in tests |

## Actual time spent
~8.5 hours across 7 incremental slices (foundation/auth, applications, assignments/COI, reviews/lifecycle, bulk/CSV, alerts/dashboard, web UI/acceptance tests/docs).

## What would you do next with another 12 hours?
1. Add Playwright browser E2E tests running against the built React UI and API.
2. Add ESLint + Prettier CI checks on pull requests.
3. Add email notifications for reviewer assignments and decision announcements (stretch goal).

## What are you least happy with in this codebase, and why?
`listApplications` in `apps/api/src/modules/applications/applications.service.ts` computes assignment/review/overdue counts via correlated subqueries and uses `ILIKE '%term%'` on organization/email. It is clear and fast for hundreds of applications per round, but at 100x scale it should move to `pg_trgm` indexes and pre-aggregated CTEs.
