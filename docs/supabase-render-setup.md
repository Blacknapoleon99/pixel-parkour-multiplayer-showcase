# Supabase + Render Setup

## Recommendation

Use:

- Render Web Service for the Node + Express + Socket.IO game server
- Supabase for Auth, profiles, progression, and leaderboards

This matches the existing architecture directly. Render supports WebSockets and environment variables, which fits the current room server without a rewrite. Supabase gives Postgres + Auth on the free tier for early testing.

## Current state in this repo

- Supabase CLI is installed at `tools/supabase-cli/supabase.exe`
- repo-local Supabase config exists in `supabase/config.toml`
- canonical SQL should live in `supabase/migrations/`
- live schema migrations are present for:
  - profiles
  - campaign progression
  - leaderboard entries
  - account access tiers / billing state
  - Stripe billing events
- local development can run in `mock` or `live` mode
- production should run in `live` mode only

## One-time local setup

1. Authenticate CLI
   - `npm run supabase:login`
2. Inspect available projects
   - `npm run supabase:projects`
3. Link this repo to the intended project
   - `npm run supabase:link -- --project-ref <your-project-ref>`
4. Push the initial schema
   - `npm run supabase:db:push`

## Environment variables

### Client-visible values

These are safe to expose to the built frontend and must be set at build time:

- `VITE_BACKEND_MODE`
- `VITE_BACKEND_TARGET`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

### Server-only values

These must stay in Render secrets / env vars only:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ALLOWED_ORIGIN`
- `APP_URL`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `SUPPORT_EMAIL`

## Render deployment

The repo includes `render.yaml` for a free web service.

Recommended initial values:

- `NODE_ENV=production`
- `HOST=0.0.0.0`
- `BACKEND_MODE=live`
- `BACKEND_TARGET=supabase`
- `VITE_BACKEND_MODE=live`
- `VITE_BACKEND_TARGET=supabase`
- `VITE_SUPPORT_EMAIL=Blacknapoleon99@gmail.com`
- `VITE_STRIPE_CHECKOUT_ENABLED=true` only after Stripe secrets are configured in Render

Do not put live Stripe keys in `.env.local` or the repository. Set them only in Render secrets. If any live Stripe secrets were pasted into chat or a local shell during testing, rotate them before deployment.

## Migration contents

The current migrations create:

- `public.profiles`
- `public.campaign_progress`
- `public.leaderboard_entries`
- `public.billing_events`
- RLS policies for own-profile / own-progression / own-billing-event access
- public read access for leaderboard rows
- a trigger that auto-creates profile + campaign progress when a new Auth user is created
- a trigger that prevents browser clients from self-upgrading paid access fields on `public.profiles`

## Next implementation steps

1. Keep localhost/editor bypasses for development only
2. Move leaderboard writes to a server-validated path instead of direct client inserts
3. Add Render deployment from the GitHub `codex/dev` branch
4. Wire Stripe webhook secret and live checkout on Render
5. Decide whether to keep Supabase email confirmation on, or configure SMTP for higher signup throughput
