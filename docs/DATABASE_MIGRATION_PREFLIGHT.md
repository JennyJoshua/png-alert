# Supabase migration preflight

## Current migration order

The core MVP schema is represented using Supabase CLI-compatible timestamped migration names:

1. `20261106064000_png_alert_core_init.sql` — the original core schema from `0001_init.sql`.
2. `20261106064100_png_alert_core_security_hardening.sql` — the original hardening migration from `0002_security_hardening.sql`.
3. The existing social-foundation migrations, beginning at `20261106064204`.

The SQL bodies are carried forward unchanged. The two legacy short-name files are removed from the migration directory so the CLI has one unambiguous migration history.

## Why the timestamps precede the social migrations

The hosted database already records the five social migrations, while the audit found none of the core MVP tables. Giving the core migrations earlier timestamps makes the intended dependency order explicit: core schema first, core hardening second, then the social migrations already recorded remotely.

Because these core timestamps are earlier than the latest migration already recorded remotely, the preflight uses `--include-all`. Supabase documents this flag as including local migrations that are absent from the remote migration history. The dry-run output must be checked to ensure it lists only the two expected core migrations before any later apply decision.

This is a proposed reconciliation, not proof that applying these migrations to the live project is safe.

## Safe preflight workflow

`.github/workflows/supabase-migration-preflight.yml` is manual-only and runs `supabase db push --dry-run --include-all --remote`. It does not include a command that applies migrations.

The repository includes a minimal `supabase/config.toml` so the CLI has a project configuration and migration directory.

Before running the workflow, configure these GitHub Actions repository secrets:

- `SUPABASE_PROJECT_REF`
- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_DB_PASSWORD`

When manually starting the workflow, type the exact project ref as an additional confirmation. The workflow checks it against the secret before linking the CLI.

## Approval boundary

- A dry-run is a preview; it does not change the hosted schema.
- Review the exact target and output. The expected pending migrations are only the two core migrations listed above.
- Do not run a non-dry-run `supabase db push` until the dry-run output, recovery plan, and migration SQL have been independently reviewed and the owner has explicitly approved the database change.
- Do not use `supabase migration repair` to mark the core migrations applied. That command changes migration history and does not execute the schema SQL.
- Do not paste these migrations into the Dashboard SQL Editor as a substitute for tracked CLI migrations.
