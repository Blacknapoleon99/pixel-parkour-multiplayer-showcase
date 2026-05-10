# Live Stack Plan

## Recommended stack

- Game server: Render Web Service
- Auth, profiles, progression, leaderboards: Supabase
- Payments later: Stripe Checkout + webhook on the same Node server

## Why this is the recommended path

This repo already runs as a long-lived Node + Express + Socket.IO service. Render fits that model directly. Supabase adds the missing account, profile, progression, and leaderboard layer without forcing a rewrite of the room simulation.

Cloudflare is still useful later for CDN, caching, and edge protection, but using Cloudflare as the primary backend for this codebase would push the project toward Workers/Durable Objects and a different server model.

## Current mock mode

The app is currently prepared in `mock` mode with a `supabase` target:

- local mock accounts gate menu deployment
- local profile, progression, and leaderboard storage still work
- the code now has a clean seam for moving those features to a real backend later

## First production steps

1. Choose the target Supabase project ref and run `npm run supabase:link -- --project-ref <ref>`
2. Push the tracked SQL migration with `npm run supabase:db:push`
3. Set Render environment variables / secrets from `.env.example`
4. Replace local auth with Supabase Auth
5. Replace local leaderboard/progression writes with server-side writes
6. Add rate limiting, session cleanup, and stricter editor isolation on the Node server

## Required secrets

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ALLOWED_ORIGIN`
- later `STRIPE_SECRET_KEY`
- later `STRIPE_WEBHOOK_SECRET`

Keep them in Render environment variables / secrets, not in the repo.

## Repository setup already in place

- Supabase CLI is installed locally in `tools/supabase-cli`
- Supabase CLI repo scaffold is initialized in `supabase/`
- the canonical database definition now belongs in `supabase/migrations/`
- `render.yaml` is the deployment blueprint for a free Render web service
- the game still runs in `mock` mode by default until the async live auth/profile path is fully wired
