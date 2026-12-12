require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3001;
const AMADEUS_BASE = process.env.AMADEUS_BASE_URL || 'https://test.api.amadeus.com';

// Restrict CORS to your website origin
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',') : '*'
}));
app.use(express.json());

// Basic rate limiting to protect your free API quota
app.use('/api/', rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' }
}));

// In-memory OAuth2 token cache
let cachedToken = null;
let tokenExpiresAt = 0;

async function getAmadeusToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 30000) {
    return cachedToken;
  }

  const clientId = process.env.AMADEUS_CLIENT_ID;
  const clientSecret = process.env.AMADEUS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing AMADEUS_CLIENT_ID or AMADEUS_CLIENT_SECRET in .env');
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret
  });

  const res = await fetch(`${AMADEUS_BASE}/v1/security/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });

  if (!res.ok) {
    throw new Error(`Amadeus auth failed (${res.status})`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in * 1000);
  return cachedToken;
}

const IATA_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/flights?origin=DXB&destination=COK&departureDate=2026-12-20&adults=1
app.get('/api/flights', async (req, res) => {
  try {
    const origin = String(req.query.origin || '').trim().toUpperCase();
    const destination = String(req.query.destination || '').trim().toUpperCase();
    const departureDate = String(req.query.departureDate || '').trim();
    const returnDate = req.query.returnDate ? String(req.query.returnDate).trim() : '';
    const adults = Math.min(Math.max(parseInt(req.query.adults || '1', 10) || 1, 1), 9);
    const travelClass = ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST'].includes(String(req.query.travelClass || '').toUpperCase())
      ? String(req.query.travelClass).toUpperCase()
      : 'ECONOMY';
    const nonStop = req.query.nonStop === 'true' ? 'true' : 'false';
    const currencyCode = /^[A-Z]{3}$/.test(String(req.query.currency || '')) ? String(req.query.currency).toUpperCase() : 'AED';

    if (!IATA_RE.test(origin) || !IATA_RE.test(destination) || !DATE_RE.test(departureDate)) {
      return res.status(400).json({ error: 'Invalid origin, destination, or departureDate.' });
    }
    if (returnDate && !DATE_RE.test(returnDate)) {
      return res.status(400).json({ error: 'Invalid returnDate format (use YYYY-MM-DD).' });
    }

    const token = await getAmadeusToken();
    const params = new URLSearchParams({
      originLocationCode: origin,
      destinationLocationCode: destination,
      departureDate,
      adults: String(adults),
      travelClass,
      nonStop,
      currencyCode,
      max: '10'
    });
    if (returnDate) params.set('returnDate', returnDate);

    const apiRes = await fetch(`${AMADEUS_BASE}/v2/shopping/flight-offers?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const payload = await apiRes.json();

    if (!apiRes.ok) {
      return res.status(apiRes.status).json({ error: 'Flight lookup failed', details: payload.errors || [] });
    }

    const carriers = (payload.dictionaries && payload.dictionaries.carriers) || {};
    const offers = (payload.data || []).map(offer => {
      const firstItin = offer.itineraries[0];
      const segments = firstItin.segments;
      const firstSeg = segments[0];
      const lastSeg = segments[segments.length - 1];
      const carrierCode = firstSeg.carrierCode;

      return {
        id: offer.id,
        airlineCode: carrierCode,
        airlineName: carriers[carrierCode] || carrierCode,
        departureTime: firstSeg.departure.at,
        arrivalTime: lastSeg.arrival.at,
        duration: firstItin.duration,
        stops: segments.length - 1,
        price: offer.price.total,
        currency: offer.price.currency
      };
    });

    res.json({ count: offers.length, offers });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Unable to fetch flight availability.' });
  }
});

// GET /api/hotels?cityCode=DXB&checkInDate=2026-12-20&checkOutDate=2026-12-24&adults=2
app.get('/api/hotels', async (req, res) => {
  try {
    const cityCode = String(req.query.cityCode || '').trim().toUpperCase();
    const checkInDate = String(req.query.checkInDate || '').trim();
    const checkOutDate = String(req.query.checkOutDate || '').trim();
    const adults = Math.min(Math.max(parseInt(req.query.adults || '2', 10) || 2, 1), 9);

    if (!IATA_RE.test(cityCode) || !DATE_RE.test(checkInDate) || !DATE_RE.test(checkOutDate)) {
      return res.status(400).json({ error: 'Invalid cityCode, checkInDate, or checkOutDate.' });
    }

    const token = await getAmadeusToken();

    // Step 1: Fetch hotel IDs in the city
    const listRes = await fetch(
      `${AMADEUS_BASE}/v1/reference-data/locations/hotels/by-city?cityCode=${cityCode}&radius=15&radiusUnit=KM&hotelSource=ALL`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const listJson = await listRes.json();
    const hotelIds = (listJson.data || []).slice(0, 15).map(h => h.hotelId);

    if (!hotelIds.length) {
      return res.json({ count: 0, hotels: [] });
    }

    // Step 2: Fetch live offers for those hotel IDs
    const offerParams = new URLSearchParams({
      hotelIds: hotelIds.join(','),
      adults: String(adults),
      checkInDate,
      checkOutDate,
      bestRateOnly: 'true'
    });

    const offerRes = await fetch(`${AMADEUS_BASE}/v3/shopping/hotel-offers?${offerParams.toString()}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const offerJson = await offerRes.json();

    const hotels = (offerJson.data || []).map(item => {
      const offer = item.offers && item.offers[0];
      return {
        hotelId: item.hotel.hotelId,
        name: item.hotel.name,
        cityCode: item.hotel.cityCode,
        price: offer ? offer.price.total : null,
        currency: offer ? offer.price.currency : 'USD',
        checkInDate,
        checkOutDate
      };
    });

    res.json({ count: hotels.length, hotels });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Unable to fetch hotel availability.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'Ascent Travel Amadeus Proxy' });
});

app.listen(PORT, () => {
  console.log(`Ascent Travel Amadeus Proxy running on http://localhost:${PORT}`);
});
