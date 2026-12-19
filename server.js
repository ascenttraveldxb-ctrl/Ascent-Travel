require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3001;
const LITEAPI_BASE = 'https://api.liteapi.travel/v3.0';
const DUFFEL_BASE = 'https://api.duffel.com';
const TRAVELPAYOUTS_BASE = 'https://api.travelpayouts.com/aviasales/v3';

app.use(cors({
  origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',').map(s => s.trim()) : '*'
}));
app.use(express.json());

app.use('/api/', rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' }
}));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IATA_RE = /^[A-Z]{3}$/;

function formatIsoDuration(iso) {
  if (!iso || typeof iso !== 'string') return '';
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
  if (!m) return iso;
  const h = m[1] ? `${m[1]}h` : '';
  const mins = m[2] ? `${m[2]}m` : '';
  return [h, mins].filter(Boolean).join(' ') || iso;
}

function formatMinutes(mins) {
  const n = parseInt(mins, 10);
  if (!n || n <= 0) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

function formatTime(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '--:--';
  const m = isoStr.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : isoStr.slice(0, 5);
}

// 1. HOTELS: Nuitée Connect (LiteAPI)
// GET /api/hotels?city=Dubai&checkin=2026-12-20&checkout=2026-12-24&adults=2&currency=AED
app.get('/api/hotels', async (req, res) => {
  try {
    const apiKey = process.env.NUITEE_API_KEY;
    if (!apiKey) {
      return res.json({ configured: false, count: 0, hotels: [], message: 'Hotel API key not configured.' });
    }

    const city = String(req.query.city || '').trim();
    const checkin = String(req.query.checkin || '').trim();
    const checkout = String(req.query.checkout || '').trim();
    const adults = Math.min(Math.max(parseInt(req.query.adults || '2', 10) || 2, 1), 9);
    const currency = /^[A-Z]{3}$/.test(String(req.query.currency || '')) ? String(req.query.currency).toUpperCase() : 'AED';
    const guestNationality = /^[A-Z]{2}$/.test(String(req.query.nationality || '')) ? String(req.query.nationality).toUpperCase() : 'AE';

    if (!city || !DATE_RE.test(checkin) || !DATE_RE.test(checkout)) {
      return res.status(400).json({ error: 'Invalid city, checkin, or checkout date (use YYYY-MM-DD).' });
    }

    const placeRes = await fetch(`${LITEAPI_BASE}/data/places?textQuery=${encodeURIComponent(city)}`, {
      headers: { 'X-API-Key': apiKey, accept: 'application/json' }
    });
    const placeJson = await placeRes.json();
    const firstPlace = (placeJson.data || [])[0];
    if (!firstPlace || !firstPlace.placeId) {
      return res.json({ configured: true, count: 0, hotels: [], message: 'No matching destination found.' });
    }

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

    const hotelMetaMap = {};
    if (Array.isArray(ratesJson.hotels)) {
      for (const h of ratesJson.hotels) {
        if (h && h.id) hotelMetaMap[h.id] = h;
      }
    }

    const hotels = (ratesJson.data || []).slice(0, 12).map(item => {
      const firstRoom = item.roomTypes && item.roomTypes[0];
      const offerRate = firstRoom && firstRoom.offerRetailRate;
      const nestedRate = firstRoom && firstRoom.rates && firstRoom.rates[0] && firstRoom.rates[0].retailRate && firstRoom.rates[0].retailRate.total && firstRoom.rates[0].retailRate.total[0];
      const rateObj = offerRate || nestedRate || null;
      const hotelInfo = item.hotel || hotelMetaMap[item.hotelId] || {};
      return {
        hotelId: item.hotelId,
        name: hotelInfo.name || `Hotel ${item.hotelId}`,
        address: hotelInfo.address || firstPlace.displayName,
        starRating: hotelInfo.starRating || hotelInfo.stars || null,
        price: rateObj ? Number(rateObj.amount) : null,
        currency: rateObj && rateObj.currency ? rateObj.currency : currency,
        checkin,
        checkout
      };
    });

    res.json({ configured: true, count: hotels.length, place: firstPlace.displayName, hotels });
  } catch (err) {
    console.error('Hotels error:', err.message);
    res.status(500).json({ error: 'Unable to fetch hotel availability.' });
  }
});

// 2. FLIGHTS: Duffel (Primary) + Travelpayouts (Secondary)
// GET /api/flights?origin=DXB&destination=COK&departureDate=2026-12-20&returnDate=&adults=1&cabin=economy&currency=AED&direct=false
app.get('/api/flights', async (req, res) => {
  try {
    const origin = String(req.query.origin || '').trim().toUpperCase();
    const destination = String(req.query.destination || '').trim().toUpperCase();
    const departureDate = String(req.query.departureDate || '').trim();
    const returnDate = String(req.query.returnDate || '').trim();
    const adults = Math.min(Math.max(parseInt(req.query.adults || '1', 10) || 1, 1), 9);
    const cabin = ['economy', 'premium_economy', 'business', 'first'].includes(String(req.query.cabin || '').toLowerCase())
      ? String(req.query.cabin).toLowerCase()
      : 'economy';
    const currency = /^[A-Z]{3}$/.test(String(req.query.currency || '')) ? String(req.query.currency).toUpperCase() : 'AED';
    const directOnly = String(req.query.direct || 'false') === 'true';

    if (!IATA_RE.test(origin) || !IATA_RE.test(destination) || !DATE_RE.test(departureDate)) {
      return res.status(400).json({ error: 'Invalid origin, destination IATA code, or departureDate (YYYY-MM-DD).' });
    }

    const duffelToken = process.env.DUFFEL_ACCESS_TOKEN;
    const tpToken = process.env.TRAVELPAYOUTS_TOKEN;

    if (duffelToken) {
      const slices = [{ origin, destination, departure_date: departureDate }];
      if (returnDate && DATE_RE.test(returnDate)) {
        slices.push({ origin: destination, destination: origin, departure_date: returnDate });
      }
      const passengers = Array.from({ length: adults }, () => ({ type: 'adult' }));

      const duffelRes = await fetch(`${DUFFEL_BASE}/air/offer_requests?return_offers=true`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2',
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          data: {
            slices,
            passengers,
            cabin_class: cabin
          }
        })
      });

      const duffelJson = await duffelRes.json();
      if (duffelRes.ok && duffelJson.data && Array.isArray(duffelJson.data.offers)) {
        let flights = duffelJson.data.offers.map(offer => {
          const slice0 = (offer.slices || [])[0] || {};
          const segments = slice0.segments || [];
          const firstSeg = segments[0] || {};
          const lastSeg = segments[segments.length - 1] || firstSeg;
          const stopCount = Math.max(0, segments.length - 1);
          const owner = offer.owner || {};
          const carrierCode = (firstSeg.marketing_carrier && firstSeg.marketing_carrier.iata_code) || owner.iata_code || '';
          const flightNo = firstSeg.marketing_carrier_flight_number ? `${carrierCode}${firstSeg.marketing_carrier_flight_number}` : '';
          return {
            id: offer.id,
            provider: 'duffel',
            airline: owner.name || 'Partner Airline',
            flightNumber: flightNo,
            origin,
            destination,
            departureTime: formatTime(firstSeg.departing_at),
            arrivalTime: formatTime(lastSeg.arriving_at),
            duration: formatIsoDuration(slice0.duration),
            stops: stopCount === 0 ? 'Non-stop' : `${stopCount} Stop${stopCount > 1 ? 's' : ''}`,
            stopCount,
            price: Number(offer.total_amount),
            currency: offer.total_currency || currency
          };
        });

        if (directOnly) {
          flights = flights.filter(f => f.stopCount === 0);
        }
        flights.sort((a, b) => a.price - b.price);
        return res.json({ configured: true, provider: 'duffel', count: Math.min(flights.length, 12), flights: flights.slice(0, 12) });
      }
      console.error('Duffel lookup failed:', duffelJson.errors || duffelRes.status);
      if (!tpToken) {
        return res.status(duffelRes.status || 502).json({ error: 'Flight search failed', details: duffelJson.errors || duffelJson });
      }
    }

    if (tpToken) {
      const qs = new URLSearchParams({
        origin,
        destination,
        departure_at: departureDate,
        one_way: returnDate && DATE_RE.test(returnDate) ? 'false' : 'true',
        direct: directOnly ? 'true' : 'false',
        currency: currency.toLowerCase(),
        sorting: 'price',
        limit: '15',
        token: tpToken
      });
      if (returnDate && DATE_RE.test(returnDate)) {
        qs.set('return_at', returnDate);
      }

      const tpRes = await fetch(`${TRAVELPAYOUTS_BASE}/prices_for_dates?${qs.toString()}`, {
        headers: { Accept: 'application/json' }
      });
      const tpJson = await tpRes.json();
      if (tpRes.ok && tpJson.success && Array.isArray(tpJson.data)) {
        const flights = tpJson.data.slice(0, 12).map((item, idx) => {
          const transfers = Number(item.transfers ?? item.number_of_changes ?? 0);
          return {
            id: `tp_${idx}_${item.airline || 'XX'}${item.flight_number || ''}`,
            provider: 'travelpayouts',
            airline: item.airline ? `${item.airline} Airlines` : 'Partner Carrier',
            flightNumber: item.airline && item.flight_number ? `${item.airline}${item.flight_number}` : '',
            origin: item.origin || origin,
            destination: item.destination || destination,
            departureTime: formatTime(item.departure_at),
            arrivalTime: item.return_at ? formatTime(item.return_at) : 'See schedule',
            duration: formatMinutes(item.duration_to || item.duration) || 'Flexible',
            stops: transfers === 0 ? 'Non-stop' : `${transfers} Stop${transfers > 1 ? 's' : ''}`,
            stopCount: transfers,
            price: Number(item.price ?? item.value ?? 0),
            currency: (tpJson.currency || currency).toUpperCase()
          };
        });
        return res.json({ configured: true, provider: 'travelpayouts', count: flights.length, flights });
      }
      return res.status(tpRes.status || 502).json({ error: 'Travelpayouts flight search failed', details: tpJson });
    }

    return res.json({
      configured: false,
      count: 0,
      flights: [],
      message: 'Add DUFFEL_ACCESS_TOKEN or TRAVELPAYOUTS_TOKEN in Render Environment Variables to enable live flight search.'
    });
  } catch (err) {
    console.error('Flights error:', err.message);
    res.status(500).json({ error: 'Unable to fetch flight availability.' });
  }
});

// 3. EXPERIENCES & TOURS: Nuitée Connect Experiences (same NUITEE_API_KEY)
// GET /api/experiences?city=Dubai&date=2026-12-20&currency=AED
app.get('/api/experiences', async (req, res) => {
  try {
    const apiKey = process.env.NUITEE_API_KEY;
    if (!apiKey) {
      return res.json({ configured: false, count: 0, experiences: [], message: 'Nuitée API key not configured.' });
    }

    const city = String(req.query.city || 'Dubai').trim();
    const date = String(req.query.date || '').trim();
    const currency = /^[A-Z]{3}$/.test(String(req.query.currency || '')) ? String(req.query.currency).toUpperCase() : 'AED';

    const qs = new URLSearchParams({
      currency,
      textSearch: city,
      'pagination[limit]': '12'
    });
    if (date && DATE_RE.test(date)) {
      qs.set('dateRange[from]', date);
    }

    const expRes = await fetch(`${LITEAPI_BASE}/experiences/tours?${qs.toString()}`, {
      headers: { 'X-API-Key': apiKey, accept: 'application/json' }
    });
    const expJson = await expRes.json();

    if (!expRes.ok) {
      return res.status(expRes.status).json({ error: 'Experiences lookup failed', details: expJson.error || expJson });
    }

    const rawList = Array.isArray(expJson.data) ? expJson.data : [];
    const experiences = rawList.slice(0, 12).map(t => {
      const priceObj = t.price || t.retailPrice || {};
      const amount = typeof t.price === 'number'
        ? t.price
        : (t.sellingPrice ?? priceObj.amount ?? priceObj.value ?? null);
      const curr = (priceObj.currency || t.currency || currency).toUpperCase();
      return {
        id: t.id || t.tourId,
        title: t.title || t.name || 'Curated Experience',
        description: (t.description || t.summary || '').replace(/<[^>]*>/g, '').slice(0, 140),
        duration: t.duration ? formatMinutes(t.duration) : (t.durationText || 'Flexible'),
        rating: t.rating || t.reviewScore || null,
        price: amount !== null ? Number(amount) : null,
        currency: curr,
        city
      };
    });

    res.json({ configured: true, count: experiences.length, city, experiences });
  } catch (err) {
    console.error('Experiences error:', err.message);
    res.status(500).json({ error: 'Unable to fetch experiences.' });
  }
});

// 4. LIVE FLIGHT STATUS: AviationStack (with 5-min cache to save free-tier quota!)
// GET /api/flight-status?flight=EK531
// Set Environment Variable on Render: AVIATIONSTACK_API_KEY=your_free_key_here
const flightCache = new Map(); // key -> { ts, payload }
const CACHE_TTL_MS = 5 * 60 * 1000;

app.get('/api/flight-status', async (req, res) => {
  try {
    const flight = String(req.query.flight || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');

    if (!flight || flight.length < 3) {
      return res.status(400).json({ error: 'Invalid flight number.' });
    }

    const cached = flightCache.get(flight);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return res.json({ ...cached.payload, cached: true });
    }

    const apiKey = process.env.AVIATIONSTACK_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: 'AVIATIONSTACK_API_KEY not set on server.' });
    }

    const url = `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(flight)}&limit=1`;
    const r = await fetch(url);
    if (!r.ok) {
      return res.status(502).json({ error: `Upstream API error ${r.status}` });
    }

    const json = await r.json();
    const row = json?.data?.[0];
    if (!row) {
      return res.status(404).json({ error: 'Flight not found.' });
    }

    const payload = {
      flight,
      status: row.flight_status || 'scheduled',
      airline: row.airline?.name || '',
      aircraft: row.aircraft?.iata || '',
      delayMinutes: Math.max(Number(row.departure?.delay || 0), Number(row.arrival?.delay || 0)),
      updatedAt: new Date().toISOString(),
      departure: {
        iata: row.departure?.iata || '',
        airport: row.departure?.airport || '',
        terminal: row.departure?.terminal || 'TBA',
        gate: row.departure?.gate || 'TBA',
        scheduled: row.departure?.scheduled || '',
        estimated: row.departure?.estimated || row.departure?.actual || ''
      },
      arrival: {
        iata: row.arrival?.iata || '',
        airport: row.arrival?.airport || '',
        terminal: row.arrival?.terminal || 'TBA',
        gate: row.arrival?.gate || 'TBA',
        scheduled: row.arrival?.scheduled || '',
        estimated: row.arrival?.estimated || row.arrival?.actual || ''
      }
    };

    flightCache.set(flight, { ts: Date.now(), payload });
    res.json({ ...payload, cached: false });
  } catch (err) {
    console.error('Flight status error:', err);
    res.status(500).json({ error: 'Unable to fetch live flight status.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'Ascent Travel Multi-API Proxy',
    apis: {
      hotels_nuitee: Boolean(process.env.NUITEE_API_KEY),
      experiences_nuitee: Boolean(process.env.NUITEE_API_KEY),
      flights_duffel: Boolean(process.env.DUFFEL_ACCESS_TOKEN),
      flights_travelpayouts: Boolean(process.env.TRAVELPAYOUTS_TOKEN),
      flight_status_aviationstack: Boolean(process.env.AVIATIONSTACK_API_KEY)
    }
  });
});

app.listen(PORT, () => {
  console.log(`Ascent Travel Multi-API Proxy running on http://localhost:${PORT}`);
});
