const BASE_URL = 'https://indiarestros.com/api/v1';
const CACHE_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_REQUESTS_PER_MINUTE = 100;
const cache = new Map();
let requestWindowStarted = Date.now();
let requestsInWindow = 0;

export class IndiaRestrosError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export async function indiaRestrosRequest(path, params = {}) {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const key = url.toString();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  if (Date.now() - requestWindowStarted >= 60_000) {
    requestWindowStarted = Date.now();
    requestsInWindow = 0;
  }
  if (requestsInWindow >= MAX_REQUESTS_PER_MINUTE) {
    throw new IndiaRestrosError('Restaurant search is busy. Please try again shortly.', 503);
  }
  requestsInWindow += 1;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(key, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) {
      if (response.status === 429) throw new IndiaRestrosError('Restaurant search is busy. Please try again shortly.', 503);
      if (response.status === 404) throw new IndiaRestrosError('IndiaRestros could not find that location or restaurant endpoint. Try a city or locality name.', 502);
      throw new IndiaRestrosError(`Restaurant data is unavailable right now (${response.status}).`, 502);
    }
    const data = await response.json();
    if (cache.size >= 500) {
      for (const [cachedKey, entry] of cache) if (entry.expiresAt <= Date.now()) cache.delete(cachedKey);
      if (cache.size >= 500) cache.delete(cache.keys().next().value);
    }
    cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  } catch (error) {
    if (error instanceof IndiaRestrosError) throw error;
    throw new IndiaRestrosError(error.name === 'AbortError'
      ? 'Restaurant data took too long to respond. Please try again.'
      : 'Could not connect to restaurant data. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}
