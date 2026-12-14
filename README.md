# Ascent Travel & Tourism — Nuitée Connect Backend Proxy

This server keeps your `NUITEE_API_KEY` (`sand_...` or `prod_...`) safely on the server so it is never exposed in `index.html`.

## Setup on Render (Free Node.js Hosting)

1. Replace `server.js`, `package.json`, `.env.example`, and `README.md` in your `Ascent-Travel` GitHub repository.
2. Go to [Render](https://render.com) → **New → Web Service** → connect `ascenttraveldxb-ctrl/Ascent-Travel`.
3. Set:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Add **Environment Variables** in Render:
   - `NUITEE_API_KEY` = your Nuitée Connect API key (`sand_...` for testing, `prod_...` for live)
   - `ALLOWED_ORIGIN` = `https://ascenttraveldxb-ctrl.github.io`
5. Deploy and test:
   - `https://YOUR-RENDER-URL.onrender.com/api/health`
   - `https://YOUR-RENDER-URL.onrender.com/api/hotels?city=Dubai&checkin=2026-12-20&checkout=2026-12-24&adults=2&currency=AED`
