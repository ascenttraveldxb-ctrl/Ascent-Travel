require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3001;
const LITEAPI_BASE = 'https://api.liteapi.travel/v3.0';

app.use(cors({
  origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',') : '*'
}));
app.use(express.json());

app.use('/api/', rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' }
}));

function getApiKey() {
  const key = process.env.NUITEE_API_KEY;
  if (!key) throw new Error('Missing NUITEE_API_KEY in environment variables');
  return key;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/hotels?city=Dubai&checkin=2026-12-20&checkout=2026-12-24&adults=2&currency=AED
app.get('/api/hotels', async (req, res) => {
  try {
    const city = String(req.query.city || '').trim();
    const checkin = String(req.query.checkin || '').trim();
    const checkout = String(req.query.checkout || '').trim();
    const adults = Math.min(Math.max(parseInt(req.query.adults || '2', 10) || 2, 1), 9);
    const currency = /^[A-Z]{3}$/.test(String(req.query.currency || '')) ? String(req.query.currency).toUpperCase() : 'AED';
    const guestNationality = /^[A-Z]{2}$/.test(String(req.query.nationality || '')) ? String(req.query.nationality).toUpperCase() : 'AE';

    if (!city || !DATE_RE.test(checkin) || !DATE_RE.test(checkout)) {
      return res.status(400).json({ error: 'Invalid city, checkin, or checkout date (use YYYY-MM-DD).' });
    }

    const apiKey = getApiKey();

    // Step 1: Resolve city name to placeId via Nuitée Connect Places API
    const placeRes = await fetch(`${LITEAPI_BASE}/data/places?textQuery=${encodeURIComponent(city)}`, {
      headers: { 'X-API-Key': apiKey, accept: 'application/json' }
    });
    const placeJson = await placeRes.json();
    const firstPlace = (placeJson.data || [])[0];
    if (!firstPlace || !firstPlace.placeId) {
      return res.json({ count: 0, hotels: [], message: 'No matching destination found.' });
    }

    // Step 2: Fetch live hotel rates for that placeId
    const ratesRes = await fetch(`${LITEAPI_BASE}/hotels/rates`, {
      method: 'POST',
      headers: {
        'X-API-Key': apiKey,
        accept: 'application/json',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        placeId: firstPlace.placeId,
        occupancies: [{ adults }],
        currency,
        guestNationality,
        checkin,
        checkout,
        roomMapping: true,
        includeHotelData: true
      })
    });

    const ratesJson = await ratesRes.json();
    if (!ratesRes.ok) {
      return res.status(ratesRes.status).json({ error: 'Hotel rate lookup failed', details: ratesJson.error || ratesJson });
    }

    const hotels = (ratesJson.data || []).slice(0, 12).map(item => {
      const firstRoom = item.roomTypes && item.roomTypes[0];
      const offerRate = firstRoom && firstRoom.offerRetailRate;
      const hotelInfo = item.hotel || {};
      return {
        hotelId: item.hotelId,
        name: hotelInfo.name || `Hotel ${item.hotelId}`,
        address: hotelInfo.address || firstPlace.displayName,
        starRating: hotelInfo.starRating || null,
        price: offerRate ? offerRate.amount : null,
        currency: offerRate ? offerRate.currency : currency,
        checkin,
        checkout
      };
    });

    res.json({ count: hotels.length, place: firstPlace.displayName, hotels });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: 'Unable to fetch hotel availability.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'Ascent Travel Nuitée Connect Proxy' });
});

app.listen(PORT, () => {
  console.log(`Ascent Travel Nuitée Proxy running on http://localhost:${PORT}`);
});
