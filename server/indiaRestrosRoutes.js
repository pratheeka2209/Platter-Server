import express from 'express';
import { indiaRestrosRequest } from './indiaRestrosService.js';

const router = express.Router();
const validCoord = value => value !== undefined && Number.isFinite(Number(value)) && Number(value) >= -180 && Number(value) <= 180;
const boundedText = (value, max = 120) => typeof value === 'string' && value.trim().length <= max;
const fail = (res, message) => res.status(400).json({ error: message });

function validateLocation(query) {
  const hasLat = query.lat !== undefined, hasLon = query.lon !== undefined;
  if (hasLat !== hasLon) return 'Provide both latitude and longitude.';
  if (hasLat && (!validCoord(query.lat) || !validCoord(query.lon) || Number(query.lat) < -90 || Number(query.lat) > 90)) return 'Provide valid latitude and longitude coordinates.';
  if (query.radius_m !== undefined && (!Number.isInteger(Number(query.radius_m)) || Number(query.radius_m) < 100 || Number(query.radius_m) > 50000)) return 'Radius must be between 100 and 50000 metres.';
  return '';
}

function validateTextQuery(query) {
  for (const key of ['q', 'dish', 'near', 'city', 'locality', 'state']) {
    if (query[key] !== undefined && !boundedText(query[key])) return `${key} must be at most 120 characters.`;
  }
  return validateLocation(query);
}

function listParams(query, maxLimit) {
  const params = {};
  for (const key of ['q', 'dish', 'near', 'city', 'locality', 'state', 'lat', 'lon', 'radius_m', 'kind', 'cuisine', 'diet', 'brand', 'open_now', 'veg', 'max_price', 'type', 'parent']) {
    if (query[key] !== undefined) params[key] = query[key];
  }
  const limit = query.limit === undefined ? Math.min(maxLimit, 30) : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) return { error: `Limit must be between 1 and ${maxLimit}.` };
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) return { error: 'Offset must be a non-negative whole number.' };
  params.limit = limit;
  params.offset = offset;
  return { params };
}

router.get('/restaurants', async (req, res, next) => {
  const error = validateTextQuery(req.query);
  if (error) return fail(res, error);
  const list = listParams(req.query, 50);
  if (list.error) return fail(res, list.error);
  try { res.json(await indiaRestrosRequest('/restaurants', list.params)); } catch (e) { next(e); }
});

router.get('/dishes', async (req, res, next) => {
  const error = validateTextQuery(req.query);
  if (error) return fail(res, error);
  const list = listParams(req.query, 60);
  if (list.error) return fail(res, list.error);
  try { res.json(await indiaRestrosRequest('/dishes', list.params)); } catch (e) { next(e); }
});

router.get('/places', async (req, res, next) => {
  const error = validateTextQuery(req.query);
  if (error) return fail(res, error);
  const limit = req.query.limit === undefined ? 30 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return fail(res, 'Limit must be between 1 and 500.');
  const params = {};
  for (const key of ['q', 'type', 'parent']) if (req.query[key] !== undefined) params[key] = req.query[key];
  params.limit = limit;
  try { res.json(await indiaRestrosRequest('/places', params)); } catch (e) { next(e); }
});

router.get('/places/:id', async (req, res, next) => {
  if (!req.params.id || req.params.id.length > 200) return fail(res, 'Choose a valid place.');
  try { res.json(await indiaRestrosRequest(`/places/${encodeURIComponent(req.params.id)}`)); } catch (e) { next(e); }
});

router.get('/restaurants/:id', async (req, res, next) => {
  if (!req.params.id || req.params.id.length > 200) return fail(res, 'Choose a valid restaurant.');
  try { res.json(await indiaRestrosRequest(`/restaurants/${encodeURIComponent(req.params.id)}`)); } catch (e) { next(e); }
});

router.get('/restaurants/:id/menu', async (req, res, next) => {
  if (!req.params.id || req.params.id.length > 200) return fail(res, 'Choose a valid restaurant.');
  const error = validateLocation(req.query);
  if (error) return fail(res, error);
  const list = listParams(req.query, 60);
  if (list.error) return fail(res, list.error);
  try { res.json(await indiaRestrosRequest(`/restaurants/${encodeURIComponent(req.params.id)}/menu`, list.params)); } catch (e) { next(e); }
});

export default router;
