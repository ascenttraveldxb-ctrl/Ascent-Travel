# Ascent Travel & Tourism — Multi-API Backend Proxy

Unified Node.js + Express backend proxy for **Ascent Travel & Tourism** (`https://ascenttraveldxb-ctrl.github.io/Ascent-Travel/`). Keeps all API keys safely in Render Environment Variables—never in `index.html`.

## Connected APIs
1. **Hotels (`/api/hotels`)** — Nuitée Connect (`NUITEE_API_KEY`)
2. **Experiences & Tours (`/api/experiences`)** — Nuitée Connect Experiences (`NUITEE_API_KEY`)
3. **Flights (`/api/flights`)** — Duffel (`DUFFEL_ACCESS_TOKEN`, primary) or Travelpayouts (`TRAVELPAYOUTS_TOKEN`, optional fallback)

## Render Environment Variables
- `NUITEE_API_KEY` = your Nuitée Connect key (`sand_...` or `prod_...`)
- `DUFFEL_ACCESS_TOKEN` = your Duffel token (`duffel_test_...` or `duffel_live_...` from https://duffel.com)
- `TRAVELPAYOUTS_TOKEN` = *(optional)* your Travelpayouts API token
- `ALLOWED_ORIGIN` = `https://ascenttraveldxb-ctrl.github.io`

## Verify Live Endpoints
- `https://ascent-travel.onrender.com/api/health`
- `https://ascent-travel.onrender.com/api/hotels?city=Dubai&checkin=2026-12-20&checkout=2026-12-24&adults=2&currency=AED`
- `https://ascent-travel.onrender.com/api/flights?origin=DXB&destination=COK&departureDate=2026-12-20&adults=1&cabin=economy&currency=AED`
- `https://ascent-travel.onrender.com/api/experiences?city=Dubai&date=2026-12-20&currency=AED`
