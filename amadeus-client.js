// Frontend helper for calling your secure Amadeus backend proxy
// Never put AMADEUS_CLIENT_ID or AMADEUS_CLIENT_SECRET in browser JS.

const PROXY_BASE_URL = 'http://localhost:3001'; // Change to your live backend URL in production

function extractIataCode(inputVal) {
  const match = String(inputVal || '').match(/\(([A-Z]{3})\)/);
  if (match) return match[1];
  const trimmed = String(inputVal || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(trimmed) ? trimmed : '';
}

export async function fetchLiveFlights({ from, to, departureDate, returnDate, adults = 1, travelClass = 'ECONOMY', nonStop = false, currency = 'AED' }) {
  const origin = extractIataCode(from);
  const destination = extractIataCode(to);
  if (!origin || !destination) {
    throw new Error('Please select valid 3-letter airport codes.');
  }

  const params = new URLSearchParams({
    origin,
    destination,
    departureDate,
    adults: String(adults),
    travelClass,
    nonStop: String(Boolean(nonStop)),
    currency
  });
  if (returnDate) params.set('returnDate', returnDate);

  const res = await fetch(`${PROXY_BASE_URL}/api/flights?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Server error (${res.status})`);
  }
  return res.json();
}

export async function fetchLiveHotels({ cityInput, checkInDate, checkOutDate, adults = 2 }) {
  const cityCode = extractIataCode(cityInput) || 'DXB';
  const params = new URLSearchParams({
    cityCode,
    checkInDate,
    checkOutDate,
    adults: String(adults)
  });

  const res = await fetch(`${PROXY_BASE_URL}/api/hotels?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Server error (${res.status})`);
  }
  return res.json();
}
