// Drop this route into your Render Express backend (ascent-travel.onrender.com)
// Set Environment Variable on Render: AVIATIONSTACK_API_KEY=your_free_key_here
// Free tier: https://aviationstack.com/ (5-min cache saves your monthly quota!)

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
    if (!r.ok) return res.status(502).json({ error: `Upstream API error ${r.status}` });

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