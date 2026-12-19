# Vacations

Password-protected shared trip calendars. Drag activities onto a day, add your own, attach pictures.

- `web/`: the site's source (React, Tailwind, shadcn/ui, dnd-kit). `npm install && npm run build` writes the built pages to the repo root, which GitHub Pages serves.
- `worker/`: a Cloudflare Worker that checks the password and stores each trip in its own SQLite Durable Object (activities, calendar, pictures).
- Weather comes from [Open-Meteo](https://open-meteo.com/), fetched by the browser.

## Run locally

    cd worker && npm install && npm run dev     # needs .dev.vars, see below
    cd web && npm install && npm run dev        # http://localhost:4320/2026/naples/
    cd worker && PASSWORD='...' npm test        # API tests, against the local worker

`.dev.vars` holds `PW_SALT`, `PW_HASH` and `SESSION_SECRET` as `KEY=value` lines; `make-secrets.mjs` generates them.

## Deploy the worker

    cd worker
    PASSWORD='...' node make-secrets.mjs > secrets.local.json
    npx wrangler deploy
    npx wrangler secret bulk secrets.local.json
    API=https://<worker address> PASSWORD='...' node seed.mjs   # homebase and travel, from seed.local.json

## Add a trip

Add it to `web/src/lib/trips.ts`, `TRIPS` in `worker/src/index.js`, and `web/vite.config.ts`, and copy `web/2026/naples/index.html` to its folder.
