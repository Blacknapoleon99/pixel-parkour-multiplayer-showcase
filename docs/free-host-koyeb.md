# Free Host Deployment: Koyeb

This repo is now packaged for a Docker-based Koyeb deploy.

## Why Koyeb

Koyeb is the best current free fit for this project because it supports long-lived WebSocket connections and can build directly from the repo with a `Dockerfile`.

## Important Free-Tier Tradeoffs

- Free services can scale to zero after idle time, so the first visitor after a quiet period may see a cold start.
- Multiplayer room state is stored in memory, so the service must stay at a single instance.
- The filesystem is ephemeral. Gameplay is fine, but production should not rely on server-side editor uploads persisting forever.

## Service Settings

- Builder: Dockerfile
- Instance count: `1`
- Health check path: `/api/health`
- Start port: `3000`
- Region: choose the region closest to your expected players. If most players are in Europe, use Frankfurt to stay close to the current Supabase project.

## Required Environment Variables

- `NODE_ENV=production`
- `HOST=0.0.0.0`
- `PORT=3000`
- `TRUST_PROXY=1`
- `APP_URL=https://<your-koyeb-domain>`
- `ALLOWED_ORIGIN=https://<your-koyeb-domain>`
- `BACKEND_MODE=live`
- `SUPABASE_URL=<server-side project URL>`
- `SUPABASE_SERVICE_ROLE_KEY=<server-side service role key>`
- `VITE_SUPABASE_URL=<public project URL>`
- `VITE_SUPABASE_ANON_KEY=<public anon key>`

Optional billing variables:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`

## Deploy Steps

1. Create a Koyeb web service from this repo.
2. Point it at the branch you want to deploy.
3. Use the Dockerfile builder.
4. Set the environment variables above.
5. Set the health check to `/api/health`.
6. Keep the instance count at `1`.

## Notes

- The app is already tuned for lower-latency websocket delivery by using websocket-only transport and volatile high-frequency state updates.
- Free hosting is acceptable for a first deploy, but it will not be as stable as a paid always-on service.
