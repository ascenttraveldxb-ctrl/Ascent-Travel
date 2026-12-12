# Ascent Travel & Tourism — Secure Amadeus API Proxy

This package keeps your `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` safely on the server so they are never exposed in your HTML/browser code.

## Setup Steps

1. Create a free developer account at [Amadeus for Developers](https://developers.amadeus.com/) and create an app in **My Self-Service Workspace** to get your **API Key** and **API Secret**.
2. Copy `.env.example` to `.env` and paste your credentials:
   ```bash
   cp .env.example .env
   ```
3. Install dependencies and start the proxy server:
   ```bash
   npm install
   npm start
   ```
4. Test the endpoints:
   - Health check: `http://localhost:3001/api/health`
   - Flight search: `http://localhost:3001/api/flights?origin=CCJ&destination=DXB&departureDate=2026-12-20&adults=1`
   - Hotel search: `http://localhost:3001/api/hotels?cityCode=DXB&checkInDate=2026-12-20&checkOutDate=2026-12-24&adults=2`

5. In production, host `server.js` on your Node.js server (or Render/Railway/Vercel) and update `PROXY_BASE_URL` in `amadeus-client.js` and `ALLOWED_ORIGIN` in `.env`.
