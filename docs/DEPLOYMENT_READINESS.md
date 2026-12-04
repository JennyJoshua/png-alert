# PNG Alert deployment readiness

## Current state (4 December 2026)

- The core database migrations have been applied to the dedicated Supabase project.
- Read-only verification confirmed the core tables, the four public feed views, the Auth user-created profile trigger, and service-role execute grants for the server workflow RPCs.
- The public feed views currently return zero rows. This is an empty pilot dataset, not a connectivity error.
- Repository CI on the merged `main` commit passed lint, typecheck, tests, production build, and built-output secret scanning.
- The Render service currently associated with this repository is `png-alert-pr1-preview` (free plan, branch `feat/png-alert-mvp`, auto-deploy disabled). Its recorded live deploy is from 4 November 2026, before the final merge and database migrations.
- No production service deployed from `main` was identified. No deployment was triggered as part of these checks.

## Required runtime configuration

Set these values on the intended Render service. Do not commit values to GitHub or expose the service-role key to browser code.

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | PNG Alert Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable/anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only privileged key; never prefix with `NEXT_PUBLIC_` |
| `PNG_ALERT_PUBLIC_ORIGIN` | Exact canonical HTTPS origin of the deployed app; required for production POST/redirect handling |
| `ALLOW_ANONYMOUS_REPORTS` | Keep `false` for the initial pilot unless separately approved |

The repository's `.env.example` lists the same names. Existing Render secret values were not read or changed during this review.

## Deployment gate checklist

Before any deployment:

1. Confirm whether the existing preview service should be repointed to `main` or whether a separate production service should be created.
2. Confirm the canonical public URL and set `PNG_ALERT_PUBLIC_ORIGIN` to that exact HTTPS origin.
3. Confirm the three Supabase values belong to project ref `lmzjkrvnnarrqplsyiqb`. Never use the Materials Marketplace project's credentials.
4. Confirm `ALLOW_ANONYMOUS_REPORTS=false` for launch.
5. Run the GitHub Actions CI checks against the final `main` commit.
6. Obtain explicit owner approval before triggering the Render deployment.
7. After approval and deployment, perform GET-only smoke checks first. Test account creation, report submission, flags, and moderator actions only in a planned test window because those flows create or modify records.

## Known verification limits

- Database checks were read-only and do not prove that the deployed Next.js application can authenticate or call the hosted APIs end-to-end.
- The current Render preview is stale; its HTTP behavior was not confirmed.
- Real sign-up, report submission, moderation writes, and email delivery have not been tested.
- The public views contain no records, so the public feed will be empty until approved test or real reports are published.
- No production deployment or hosted database write was performed during the readiness review.
