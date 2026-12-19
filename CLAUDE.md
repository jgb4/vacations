# Project Instructions

## UI / Design
- Use shadcn/ui as the default component system.
- Before creating a UI primitive, check whether an appropriate existing component exists.
- Aim for restrained product UI similar in spirit to Linear and Vercel.
- Favor typography, spacing, alignment, and subtle borders over decoration.
- Keep layouts compact.
- Use neutral colors with one accent color.
- Avoid gradients, glows, oversized radii, decorative icons, and excessive shadows.
- Cards are not the default container. Prefer sections, rows, whitespace, and dividers.
- Deliberately under-design first implementations. Establish hierarchy and usability before adding visual personality.

## Engineering
- Reuse existing components before creating new ones.
- Keep changes scoped to the requested task.
- Run relevant tests after changes.

## This repo
- Public repo, served by GitHub Pages at `/vacations/`; each trip is a page at `/vacations/<year>/<place>/`. See README.md for layout, build and deploy.
- **Never commit private details**: the password, people's names, where they're staying, travel times, or family photos. They live in the worker's storage, loaded from the git-ignored `worker/seed.local.json` and `worker/cover.local.jpg` (the lock page photo, which the worker serves without sign-in).
- Edit `web/`, then `npm run build`. The root `index.html`, `2026/` and `assets/` are build output.
- Trip days are defined twice: `web/src/lib/trips.ts` and `TRIPS` in `worker/src/index.js`. Keep them in step.
- Pictures on activities were removed for now at the user's request (see git history). Only the lock page photo remains.
