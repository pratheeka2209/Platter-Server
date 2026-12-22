import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { inspectDb, transact } from './store.js';
import { RestaurantService, MenuService, ReservationService } from './services/MockServices.js';
import { SwiggyFoodDiscovery } from './swiggy/foodDiscovery.js';
import batchbiteRouter from './batchbite.js';
import indiaRestrosRouter from './indiaRestrosRoutes.js';
import { createIndiaRestrosBatchbiteRouter } from './indiaRestrosBatchbiteRoutes.js';
import { createBatchbiteSurplusRouter } from './batchbiteSurplusRoutes.js';
import { createRestaurantRepresentativeAuthRouter } from './restaurantRepresentativeAuth.js';
import { createRestaurantRepresentativeRouter } from './restaurantRepresentativeRoutes.js';
import { indiaRestrosRequest } from './indiaRestrosService.js';
import { createSmartMealRouter } from './smartMealRoutes.js';
import { getSwiggyConfig } from './swiggy/config.js';
import { createSwiggyLogger } from './swiggy/logger.js';
import {
  createSwiggyOAuthCallbackRouter,
  createSwiggyOAuthRouter,
  createSwiggyRouter
} from './swiggy/swiggyRoutes.js';
import { SwiggyOAuthService } from './swiggy/oauthService.js';
import { createSwiggyBatchbiteRouter } from './swiggy/batchbiteGroups.js';
import { createSwiggyFoodOrdersRouter } from './swiggy/foodOrders.js';

const app = express();
const port = Number(process.env.PORT) || 4000;
const scrypt = promisify(crypto.scrypt);
const reservationService = new ReservationService();
const swiggyConfig = getSwiggyConfig();
const swiggyLogger = createSwiggyLogger();
const swiggyOAuthService = new SwiggyOAuthService({
  config: swiggyConfig,
  inspectDb,
  transact,
  logger: swiggyLogger
});
const foodDiscovery = new SwiggyFoodDiscovery({
  config: swiggyConfig,
  logger: swiggyLogger,
  oauthService: swiggyOAuthService,
  inspectDb,
  transact
});
const restaurantService = new RestaurantService(foodDiscovery);
const menuService = new MenuService(foodDiscovery);
const DAY = 24 * 60 * 60 * 1000;
const allowedOrigins = new Set((process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174').split(',').map(value => value.trim()).filter(Boolean));

app.use(cors({
  origin(origin, cb) { cb(null, !origin || allowedOrigins.has(origin)); },
  exposedHeaders: ['x-campusbite-food-mode', 'x-campusbite-next-offset']
}));
app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const fail = (res, status, message) => res.status(status).json({ error: message });
const id = prefix => `${prefix}-${crypto.randomUUID()}`;
const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const clean = value => typeof value === 'string' ? value.trim() : '';
const positiveInt = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const offers = [
  { id: 'biryani', name: 'Dum Biryani Feast', restaurant: 'The Spice Route', image: 'https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=900&q=80', category: 'Non-veg', original: 180, individualPrice: 120, available: 30, ends: 'Collect by 9:30 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 120 }, { min: 5, price: 100 }, { min: 10, price: 85 }, { min: 20, price: 70 }] },
  { id: 'thali', name: 'Homestyle Veg Thali', restaurant: "Amma's Kitchen", image: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 160, individualPrice: 110, available: 24, ends: 'Collect by 8:45 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 110 }, { min: 5, price: 95 }, { min: 10, price: 80 }, { min: 20, price: 65 }] },
  { id: 'pizza', name: 'Classic Margherita', restaurant: 'Campus Oven', image: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 220, individualPrice: 150, available: 16, ends: 'Collect by 10 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 150 }, { min: 5, price: 130 }, { min: 10, price: 110 }, { min: 20, price: 90 }] },
  { id: 'dosa', name: 'Masala Dosa Box', restaurant: 'Dosa Corner', image: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=900&q=80', category: 'Veg', original: 130, individualPrice: 90, available: 20, ends: 'Collect by 9 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 90 }, { min: 5, price: 75 }, { min: 10, price: 60 }, { min: 20, price: 50 }] },
  { id: 'paneer-butter-masala', name: 'Paneer Butter Masala', restaurant: 'Punjab Junction', image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 190, individualPrice: 145, available: 18, ends: 'Collect by 9:15 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 145 }, { min: 5, price: 125 }, { min: 10, price: 110 }, { min: 20, price: 95 }] },
  { id: 'veg-jalfrezi', name: 'Vegetable Jalfrezi', restaurant: 'Green Chilli', image: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 170, individualPrice: 125, available: 16, ends: 'Collect by 9:20 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 125 }, { min: 5, price: 110 }, { min: 10, price: 95 }, { min: 20, price: 80 }] },
  { id: 'crispy-samosas', name: 'Crispy Samosas', restaurant: 'Chaat Street', image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85', category: 'Veg', original: 90, individualPrice: 65, available: 24, ends: 'Collect by 8:30 PM', area: 'Anna University, Chennai', tiers: [{ min: 1, price: 65 }, { min: 5, price: 55 }, { min: 10, price: 45 }, { min: 20, price: 35 }] }
];
const initialSessions = [
  { id: 's1', title: 'First-Year Food Buddies', restaurant: 'CafÃ© Mocha, Anna University', cuisine: 'Any cuisine', budget: 180, time: 'Today Â· 7:30 PM', date: 'Today Â· 7:30 PM', people: 3, capacity: 6, tag: 'New here? Join us!', emoji: 'ðŸ‘‹', members: ['Aarav', 'Priya', 'Ishita'], memberIds: [], host: 'Aarav', hostId: null, department: 'Computer Science', interests: ['movies', 'music', 'travel'], status: 'open', waitlist: [], waitlistIds: [] },
  { id: 's2', title: 'South Indian comfort food', restaurant: 'Dosa Corner, Anna University, Chennai', cuisine: 'South Indian', budget: 120, time: 'Today Â· 8:00 PM', date: 'Today Â· 8:00 PM', people: 4, capacity: 6, tag: 'Easygoing dinner', emoji: 'ðŸ¥ž', members: ['Riya', 'Kabir', 'Dev', 'Ananya'], memberIds: [], host: 'Riya', hostId: null, department: 'Mechanical', interests: ['food', 'cricket', 'coding'], status: 'open', waitlist: [], waitlistIds: [] },
  { id: 's3', title: 'Budget dinner crew', restaurant: "Amma's Kitchen, Anna University, Chennai", cuisine: 'North Indian', budget: 100, time: 'Today Â· 8:30 PM', date: 'Today Â· 8:30 PM', people: 2, capacity: 5, tag: 'Under â‚¹100', emoji: 'ðŸ²', members: ['Neha', 'Arjun'], memberIds: [], host: 'Neha', hostId: null, department: 'Civil', interests: ['books', 'hiking'], status: 'open', waitlist: [], waitlistIds: [] },
  { id: 's4', title: 'Pizza & new friends', restaurant: 'Campus Oven, Anna University, Chennai', cuisine: 'Italian', budget: 250, time: 'Tomorrow Â· 7:00 PM', date: 'Tomorrow Â· 7:00 PM', people: 2, capacity: 4, tag: 'First meet-up', emoji: 'ðŸ•', members: ['Sana', 'Vikram'], memberIds: [], host: 'Sana', hostId: null, department: 'Electronics', interests: ['gaming', 'music', 'art'], status: 'open', waitlist: [], waitlistIds: [] }
];

async function auth(req, res, next) {
  try {
    const value = req.get('authorization') || '';
    const token = value.startsWith('Bearer ') ? value.slice(7) : '';
    if (!token) return fail(res, 401, 'Sign in to continue.');
    const found = await inspectDb(db => {
      const session = db.authSessions.find(s => s.tokenHash === tokenHash(token) && s.expiresAt > Date.now());
      const user = session && db.students.find(s => s.id === session.studentId);
      return user ? { id: user.id, name: user.name, email: user.email } : null;
    });
    if (!found) return fail(res, 401, 'Your session has expired. Sign in again.');
    req.user = found;
    next();
  } catch (error) { next(error); }
}

app.get('/api/health', (req, res) => res.json({ ok: true, mode: 'demo' }));

// Compatibility endpoints now use the live IndiaRestros restaurant catalogue.
app.get('/api/nearby/restaurants', auth, async (req, res, next) => {
  try {
    const data = await indiaRestrosRequest('/restaurants', { lat: 13.0100, lon: 80.2350, radius_m: 3000, limit: 30 });
    const rows = (() => {
      if (Array.isArray(data)) return data;
      for (const key of ['restaurants', 'hits', 'results', 'data']) {
        if (Array.isArray(data?.[key])) return data[key];
        if (data?.[key] && typeof data[key] === 'object') {
          for (const nestedKey of ['restaurants', 'hits', 'results', 'items']) if (Array.isArray(data[key][nestedKey])) return data[key][nestedKey];
        }
      }
      return [];
    })();
    res.json(rows.map(hit => {
      const item = hit?.restaurant || hit;
      return { ...item, id: String(item.id ?? item.restaurant_id ?? ''), cuisine: Array.isArray(item.cuisines) ? item.cuisines.join(', ') : item.cuisine || '', area: item.locality || item.area || item.city || 'Chennai', areaName: item.locality || item.area || item.city || 'Chennai', sourceType: 'indiarestros' };
    }).filter(item => item.id));
  } catch (e) { next(e); }
});
app.get('/api/nearby/surplus', auth, (req, res) => res.json([]));

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const name = clean(req.body?.name), email = clean(req.body?.email).toLowerCase(), password = req.body?.password;
    if (name.length < 2 || name.length > 80) return fail(res, 400, 'Name must be between 2 and 80 characters.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return fail(res, 400, 'Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) return fail(res, 400, 'Password must be at least 10 characters.');
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
    const created = await transact(db => {
      if (db.students.some(s => s.email?.toLowerCase() === email)) return { conflict: true };
      const student = { id: id('st'), name, email, college: clean(req.body.college).slice(0, 120), year: '1st year', preference: 'Any', budget: 150, department: '', interests: [], passwordHash, passwordSalt: salt, createdAt: new Date().toISOString() };
      db.students.push(student);
      return { student };
    });
    if (created.conflict) return fail(res, 409, 'An account with that email already exists.');
    const session = await issueSession(created.student.id);
    res.status(201).json({ token: session.token, student: publicStudent(created.student) });
  } catch (error) { next(error); }
});
app.post('/api/auth/login', async (req, res, next) => {
  try {
    const email = clean(req.body?.email).toLowerCase(), password = req.body?.password;
    if (!email || typeof password !== 'string') return fail(res, 400, 'Email and password are required.');
    const student = await inspectDb(db => db.students.find(s => s.email?.toLowerCase() === email) || null);
    if (!student?.passwordHash || !student.passwordSalt) return fail(res, 401, 'Email or password is incorrect.');
    const candidate = await scrypt(password, student.passwordSalt, 64);
    if (!crypto.timingSafeEqual(candidate, Buffer.from(student.passwordHash, 'hex'))) return fail(res, 401, 'Email or password is incorrect.');
    const session = await issueSession(student.id);
    res.json({ token: session.token, student: publicStudent(student) });
  } catch (error) { next(error); }
});
// Compatibility aliases retained for clients using the original onboarding paths.
app.post('/api/students/register', async (req, res, next) => {
  try {
    const name = clean(req.body?.name), email = clean(req.body?.email).toLowerCase(), password = req.body?.password;
    if (name.length < 2 || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 10) return fail(res, 400, 'Provide a valid name, email, and password of at least 10 characters.');
    const salt = crypto.randomBytes(16).toString('hex'), passwordHash = (await scrypt(password, salt, 64)).toString('hex');
    const result = await transact(db => { if (db.students.some(s => s.email?.toLowerCase() === email)) return null; const student = { id: id('st'), name, email, college: clean(req.body.college).slice(0, 120), year: clean(req.body.year) || '1st year', preference: req.body.preference || 'Any', budget: Number(req.body.budget) || 150, department: '', interests: [], passwordHash, passwordSalt: salt }; db.students.push(student); return student; });
    if (!result) return fail(res, 409, 'An account with that email already exists.');
    const session = await issueSession(result.id); res.status(201).json({ token: session.token, student: publicStudent(result) });
  } catch (error) { next(error); }
});
app.post('/api/students/login', async (req, res, next) => {
  try {
    const email = clean(req.body?.email).toLowerCase(), password = req.body?.password;
    if (!email || typeof password !== 'string') return fail(res, 400, 'Email and password are required.');
    const student = await inspectDb(db => db.students.find(s => s.email?.toLowerCase() === email) || null);
    if (!student?.passwordHash || typeof student.passwordSalt !== 'string') return fail(res, 401, 'Email or password is incorrect.');
    const candidate = await scrypt(password, student.passwordSalt, 64);
    if (!crypto.timingSafeEqual(candidate, Buffer.from(student.passwordHash, 'hex'))) return fail(res, 401, 'Email or password is incorrect.');
    const session = await issueSession(student.id); res.json({ token: session.token, student: publicStudent(student) });
  } catch (error) { next(error); }
});
async function issueSession(studentId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await transact(db => { db.authSessions = db.authSessions.filter(s => s.expiresAt > Date.now()); db.authSessions.push({ tokenHash: tokenHash(token), studentId, expiresAt: Date.now() + 30 * DAY }); });
  return { token };
}
const publicStudent = student => { const { passwordHash, passwordSalt, ...safe } = student; return safe; };
app.post('/api/auth/logout', auth, async (req, res, next) => {
  try { const token = req.get('authorization').slice(7); await transact(db => { db.authSessions = db.authSessions.filter(s => s.tokenHash !== tokenHash(token)); }); res.json({ ok: true }); } catch (error) { next(error); }
});
app.get('/api/auth/me', auth, async (req, res, next) => {
  try { const student = await inspectDb(db => db.students.find(s => s.id === req.user.id)); res.json({ student: publicStudent(student) }); } catch (error) { next(error); }
});
app.use('/api/batchbite/swiggy', auth, createSwiggyBatchbiteRouter({
  config: swiggyConfig,
  foodDiscovery,
  logger: swiggyLogger
}));
app.use('/api/restaurant/auth', createRestaurantRepresentativeAuthRouter());
app.use('/api/restaurant', createRestaurantRepresentativeRouter());
app.use('/api/batchbite/surplus', auth, createBatchbiteSurplusRouter());
app.use('/api/batchbite', auth, batchbiteRouter);
app.use('/api/smart-meals', auth, createSmartMealRouter({
  getAvailableMeals: offerAvailability,
  foodDiscovery,
  restaurantService,
  menuService
}));
app.use('/api/swiggy/oauth/callback', createSwiggyOAuthCallbackRouter({
  oauthService: swiggyOAuthService,
  logger: swiggyLogger
}));
app.use('/api/swiggy/oauth', auth, createSwiggyOAuthRouter({
  config: swiggyConfig,
  logger: swiggyLogger,
  oauthService: swiggyOAuthService
}));
app.use('/api/swiggy/orders', auth, createSwiggyFoodOrdersRouter({
  config: swiggyConfig,
  foodDiscovery,
  oauthService: swiggyOAuthService,
  logger: swiggyLogger
}));
app.use('/api/swiggy', auth, createSwiggyRouter({
  config: swiggyConfig,
  logger: swiggyLogger,
  oauthService: swiggyOAuthService,
  foodDiscovery
}));
app.use('/api', auth);
app.use('/api/indiarestros', indiaRestrosRouter);
app.use('/api/batchbite/indiarestros', createIndiaRestrosBatchbiteRouter());

app.get('/api/offers', async (req, res, next) => {
  try { res.json(await offerAvailability()); } catch (error) { next(error); }
});
function readNonNegativeInteger(value, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
function readLocation(req) {
  return {
    ...(typeof req.query.addressId === 'string' ? { addressId: req.query.addressId } : {}),
    ...(req.query.latitude !== undefined ? { latitude: req.query.latitude } : {}),
    ...(req.query.longitude !== undefined ? { longitude: req.query.longitude } : {})
  };
}
function markFoodDataMode(res) {
  res.setHeader('x-campusbite-food-mode', swiggyConfig.mode);
}
function handleFoodDiscoveryError(error, res, next) {
  if ([400, 404, 503].includes(error.status)) {
    return fail(res, error.status, error.message);
  }
  if (error.status === 502) {
    return fail(res, 502, 'Restaurant discovery is temporarily unavailable.');
  }
  next(error);
}
async function getRestaurantMenu(req, res, next, restaurantId) {
  const page = readNonNegativeInteger(req.query.page, 1);
  const pageSize = readNonNegativeInteger(req.query.pageSize, 5);
  if (page === null || page < 1) return fail(res, 400, 'Page must be a positive whole number.');
  if (pageSize === null || pageSize < 1 || pageSize > 8) return fail(res, 400, 'Page size must be between 1 and 8.');
  try {
    const data = await restaurantService.details(req.user.id, restaurantId, {
      page,
      pageSize,
      ...readLocation(req)
    });
    markFoodDataMode(res);
    res.json(data);
  } catch (error) {
    handleFoodDiscoveryError(error, res, next);
  }
}
app.get('/api/restaurants', async (req, res, next) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : 'popular restaurants';
  const offset = readNonNegativeInteger(req.query.offset, 0);
  if (!query || query.length > 120) return fail(res, 400, 'Search query must be between 1 and 120 characters.');
  if (offset === null) return fail(res, 400, 'Offset must be a non-negative whole number.');
  try {
    const result = await restaurantService.list(req.user.id, {
      query,
      offset,
      ...readLocation(req)
    });
    markFoodDataMode(res);
    if (result.nextOffset !== undefined) {
      res.setHeader('x-campusbite-next-offset', String(result.nextOffset));
    }
    res.json(result.restaurants);
  } catch (error) {
    handleFoodDiscoveryError(error, res, next);
  }
});
app.get('/api/restaurants/:restaurantId/menu', async (req, res, next) => {
  await getRestaurantMenu(req, res, next, req.params.restaurantId);
});
app.get('/api/restaurants/:restaurantId', async (req, res, next) => {
  await getRestaurantMenu(req, res, next, req.params.restaurantId);
});
app.get('/api/menu', async (req, res, next) => {
  const restaurantId = typeof req.query.restaurantId === 'string' ? req.query.restaurantId.trim() : '';
  const query = typeof req.query.query === 'string'
    ? req.query.query.trim()
    : typeof req.query.q === 'string'
      ? req.query.q.trim()
      : '';
  const offset = readNonNegativeInteger(req.query.offset, 0);
  if (offset === null) return fail(res, 400, 'Offset must be a non-negative whole number.');
  if (!query && !restaurantId) return res.json([]);
  if (query.length > 120) return fail(res, 400, 'Search query must not exceed 120 characters.');

  try {
    let result;
    if (query) {
      result = await menuService.search(req.user.id, {
          query,
          restaurantId,
          offset,
          vegFilter: req.query.vegFilter === '1' ? 1 : undefined,
          ...readLocation(req)
        });
    } else {
      const page = readNonNegativeInteger(req.query.page, 1);
      const pageSize = readNonNegativeInteger(req.query.pageSize, 5);
      if (page === null || page < 1) return fail(res, 400, 'Page must be a positive whole number.');
      if (pageSize === null || pageSize < 1 || pageSize > 8) return fail(res, 400, 'Page size must be between 1 and 8.');
      result = await menuService.list(req.user.id, restaurantId, {
          page,
          pageSize,
          ...readLocation(req)
        });
    }
    markFoodDataMode(res);
    res.json(result);
  } catch (error) {
    handleFoodDiscoveryError(error, res, next);
  }
});
async function offerAvailability() {
  return inspectDb(db => offers.map(o => ({ ...o, available: Math.max(0, o.available - inventoryUsed(db, o.id)) })));
}
function inventoryUsed(db, offerId, exceptGroup = null) {
  const individual = db.individualOrders.filter(o => o.offerId === offerId && !o.cancelled).reduce((n, o) => n + o.quantity, 0);
  return individual + db.groups.filter(g => g.offerId === offerId && g.id !== exceptGroup && !['Cancelled', 'cancelled'].includes(g.status)).reduce((n, g) => n + g.members.reduce((sum, m) => sum + m.quantity, 0), 0);
}

app.get('/api/students/profile', async (req, res, next) => {
  try { const student = await inspectDb(db => db.students.find(s => s.id === req.user.id)); res.json(publicStudent(student)); } catch (error) { next(error); }
});
app.put('/api/students/profile', async (req, res, next) => {
  try {
    const { name, college, year, preference, budget, department, interests } = req.body || {};
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) return fail(res, 400, 'Name must be between 2 and 80 characters.');
    if (budget !== undefined && (!Number.isFinite(Number(budget)) || Number(budget) < 1 || Number(budget) > 100000)) return fail(res, 400, 'Budget must be a positive amount.');
    if (preference !== undefined && !['Veg', 'Non-veg', 'Any'].includes(preference)) return fail(res, 400, 'Choose a valid food preference.');
    if (interests !== undefined && (!Array.isArray(interests) || interests.some(x => typeof x !== 'string' || x.length > 40))) return fail(res, 400, 'Interests must be a list of short text values.');
    const result = await transact(db => {
      const student = db.students.find(s => s.id === req.user.id);
      Object.assign(student, { name: name.trim(), college: clean(college).slice(0, 120), year: clean(year).slice(0, 40) || '1st year', preference: preference || 'Any', budget: Number(budget) || 150, department: clean(department).slice(0, 80), interests: interests || [] });
      return publicStudent(student);
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.get('/api/recommendations', async (req, res, next) => {
  try {
    const student = await inspectDb(db => db.students.find(s => s.id === req.user.id));
    const budget = req.query.budget === undefined ? student.budget || 150 : Number(req.query.budget), preference = req.query.preference || student.preference || 'Any';
    if (!Number.isFinite(budget) || budget < 1 || budget > 100000) return fail(res, 400, 'Budget must be between 1 and 100000.');
    if (!['Veg', 'Non-veg', 'Any'].includes(preference)) return fail(res, 400, 'Choose a valid food preference.');
    const liveOffers = await offerAvailability();
    res.json(liveOffers
      .filter(item => (preference === 'Any' || item.category === preference) && item.individualPrice <= budget)
      .map(item => ({ offer: item, reason: `${item.restaurant} · ₹${item.individualPrice} per meal.` })));
  } catch (error) { next(error); }
});
app.use('/api', batchbiteRouter);
app.post('/api/groups/:id/confirm', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const group = db.groups.find(item => item.id === req.params.id);
      if (!group) return { error: [404, 'Group not found.'] };
      if (group.organizerId !== req.user.id) return { error: [403, 'Only the organizer can finalize this group.'] };
      if (group.status !== 'Open') return { error: [409, 'This group is no longer open.'] };
      const meal = offers.find(item => item.id === group.offerId);
      if (!meal) return { error: [404, 'Offer not found.'] };
      const quantity = group.members.reduce((sum, member) => sum + member.quantity, 0);
      if (quantity > meal.available - inventoryUsed(db, meal.id, group.id)) return { error: [409, 'Order exceeds available inventory.'] };
      group.status = 'Payment Pending'; group.finalQuantity = quantity; group.finalPrice = [...meal.tiers].reverse().find(item => quantity >= item.min).price;
      group.finalisedAt = new Date().toISOString(); group.members.forEach(member => { member.amount = member.quantity * group.finalPrice; member.paymentStatus = 'Pending'; });
      return { id: group.id, name: group.name, code: group.inviteCode, offerId: group.offerId, status: group.status, finalPrice: group.finalPrice, totalQuantity: quantity, members: group.members.map(({ studentId, ...member }) => member) };
    });
    if (result.error) return fail(res, ...result.error);
    res.status(202).json({ ...result, message: 'Group finalized. Each member must pay their own simulated share through the BatchBite group dashboard.' });
  } catch (error) { next(error); }
});
app.patch('/api/orders/:id/status', async (req, res, next) => {
  try {
    const statuses = ['confirmed Â· simulated', 'preparing Â· simulated', 'ready for collection Â· simulated', 'collected Â· simulated'];
    const requested = clean(req.body?.status).toLowerCase();
    if (!statuses.includes(requested)) return fail(res, 400, 'Invalid simulated order status.');
    const result = await transact(db => {
      const order = [...db.individualOrders, ...db.groupOrders, ...db.orders].find(x => x.id === req.params.id && x.studentId === req.user.id);
      if (!order) return { error: [404, 'Order not found.'] };
      const current = statuses.indexOf(String(order.status || '').toLowerCase());
      if (current < 0 || statuses.indexOf(requested) < current) return { error: [409, 'Order status cannot move backwards.'] };
      order.status = requested.replace(/^\w/, c => c.toUpperCase()); return order;
    });
    if (result.error) return fail(res, ...result.error); res.json(result);
  } catch (error) { next(error); }
});
function publicSwiggyFavorite(favorite) {
  const { studentId, ...visible } = favorite;
  return visible;
}

async function refreshSwiggyFavorite(favorite, studentId) {
  const unknown = {
    ...publicSwiggyFavorite(favorite),
    availability: 'unknown',
    availabilityStatus: null,
    availabilityNote: 'Current Swiggy availability could not be verified.'
  };
  try {
    if (favorite.itemType === 'restaurant') {
      const result = await restaurantService.list(studentId, { query: favorite.name });
      const restaurant = result.restaurants.find(item => item.id === favorite.restaurantId);
      if (!restaurant) {
        return {
          ...unknown,
          availability: 'unavailable',
          availabilityNote: 'This restaurant is no longer in the current Swiggy search results.'
        };
      }
      const status = restaurant.availabilityStatus;
      return {
        ...publicSwiggyFavorite(favorite),
        availability: status === 'OPEN' ? 'available'
          : status === 'CLOSED' || status === 'UNAVAILABLE' ? 'unavailable'
            : 'unknown',
        availabilityStatus: typeof status === 'string' ? status : null,
        availabilityNote: status === 'OPEN'
          ? ''
          : status === 'CLOSED' || status === 'UNAVAILABLE'
            ? 'This restaurant is not currently open for Swiggy delivery.'
            : 'Current Swiggy availability could not be verified.'
      };
    }

    const result = await menuService.search(studentId, {
      query: favorite.name,
      restaurantId: favorite.restaurantId
    });
    const item = result.items.find(candidate =>
      candidate.menu_item_id === favorite.swiggyItemId &&
      candidate.restaurant_id === favorite.restaurantId
    );
    if (!item) {
      return {
        ...unknown,
        availability: 'unavailable',
        availabilityNote: 'This dish is no longer in the current Swiggy search results.'
      };
    }
    const inStock = typeof item.inStock === 'number' && Number.isFinite(item.inStock)
      ? item.inStock
      : null;
    return {
      ...publicSwiggyFavorite(favorite),
      availability: inStock === null ? 'unknown' : inStock > 0 ? 'available' : 'unavailable',
      availabilityStatus: null,
      ...(typeof item.price === 'number' && Number.isFinite(item.price)
        ? { currentPrice: item.price }
        : {}),
      ...(typeof item.imageUrl === 'string' ? { currentImageUrl: item.imageUrl } : {}),
      availabilityNote: inStock === null
        ? 'Current dish availability could not be verified.'
        : inStock > 0 ? '' : 'This dish is currently out of stock.'
    };
  } catch (error) {
    if (isExpectedSwiggyDiscoveryError(error)) return unknown;
    throw error;
  }
}

function isExpectedSwiggyDiscoveryError(error) {
  return [400, 404, 409, 502, 503].includes(error.status);
}

app.get('/api/favorites/swiggy', async (req, res, next) => {
  try {
    const favorites = await inspectDb(db => db.favorites.filter(f =>
      f.studentId === req.user.id && f.providerType === 'swiggy'
    ));
    const current = [];
    for (const favorite of favorites) {
      current.push(await refreshSwiggyFavorite(favorite, req.user.id));
    }
    res.json(current);
  } catch (error) { next(error); }
});
app.post('/api/favorites/swiggy', async (req, res, next) => {
  try {
    const type = req.body?.type;
    const restaurantId = clean(req.body?.restaurantId);
    const name = clean(req.body?.name);
    if (!['restaurant', 'dish'].includes(type) ||
        !restaurantId || restaurantId.length > 200 ||
        name.length < 1 || name.length > 150) {
      return fail(res, 400, 'Provide a restaurant or dish from Swiggy discovery.');
    }

    let record;
    if (type === 'restaurant') {
      const result = await restaurantService.list(req.user.id, { query: name });
      const restaurant = result.restaurants.find(item => item.id === restaurantId);
      if (!restaurant) return fail(res, 404, 'This restaurant is no longer in the current Swiggy search results.');
      record = {
        id: id('swiggy-favorite'),
        studentId: req.user.id,
        providerType: 'swiggy',
        itemType: 'restaurant',
        restaurantId: restaurant.id,
        swiggyItemId: null,
        name: restaurant.name,
        restaurantName: restaurant.name,
        availabilityStatus: typeof restaurant.availabilityStatus === 'string'
          ? restaurant.availabilityStatus
          : null,
        restaurantDetails: {
          cuisines: Array.isArray(restaurant.cuisines) ? restaurant.cuisines.slice(0, 12) : [],
          ...(Number.isFinite(restaurant.avgRating) ? { avgRating: restaurant.avgRating } : {}),
          ...(typeof restaurant.totalRatings === 'string' ? { totalRatings: restaurant.totalRatings.slice(0, 40) } : {}),
          ...(typeof restaurant.areaName === 'string' ? { areaName: restaurant.areaName.slice(0, 100) } : {}),
          ...(typeof restaurant.imageUrl === 'string' && /^https?:\/\//i.test(restaurant.imageUrl)
            ? { imageUrl: restaurant.imageUrl.slice(0, 1000) }
            : {})
        },
        sourceMode: swiggyConfig.mode,
        createdAt: new Date().toISOString()
      };
    } else {
      const swiggyItemId = clean(req.body?.swiggyItemId);
      if (!swiggyItemId || swiggyItemId.length > 200) return fail(res, 400, 'Provide the Swiggy dish ID.');
      const result = await menuService.search(req.user.id, { query: name, restaurantId });
      const item = result.items.find(candidate =>
        candidate.menu_item_id === swiggyItemId &&
        candidate.restaurant_id === restaurantId
      );
      if (!item) return fail(res, 404, 'This dish is no longer in the current Swiggy search results.');
      record = {
        id: id('swiggy-favorite'),
        studentId: req.user.id,
        providerType: 'swiggy',
        itemType: 'dish',
        restaurantId,
        swiggyItemId: item.menu_item_id,
        name: item.name,
        restaurantName: typeof item.restaurant_name === 'string'
          ? item.restaurant_name
          : clean(req.body?.restaurantName),
        ...(typeof item.price === 'number' && Number.isFinite(item.price)
          ? { price: item.price }
          : {}),
        ...(typeof item.inStock === 'number' && Number.isFinite(item.inStock)
          ? { lastKnownStock: item.inStock }
          : {}),
        ...(typeof item.imageUrl === 'string' && /^https?:\/\//i.test(item.imageUrl)
          ? { imageUrl: item.imageUrl.slice(0, 1000) }
          : {}),
        sourceMode: swiggyConfig.mode,
        createdAt: new Date().toISOString()
      };
    }

    const saved = await transact(db => {
      const existing = db.favorites.find(favorite =>
        favorite.studentId === req.user.id &&
        favorite.providerType === 'swiggy' &&
        favorite.itemType === record.itemType &&
        favorite.restaurantId === record.restaurantId &&
        favorite.swiggyItemId === record.swiggyItemId
      );
      if (existing) return { favorite: existing, duplicate: true };
      db.favorites.push(record);
      return { favorite: record, duplicate: false };
    });
    const favorite = publicSwiggyFavorite(saved.favorite);
    const availability = favorite.itemType === 'restaurant'
      ? favorite.availabilityStatus === 'OPEN' ? 'available'
        : favorite.availabilityStatus === 'CLOSED' || favorite.availabilityStatus === 'UNAVAILABLE'
          ? 'unavailable'
          : 'unknown'
      : typeof favorite.lastKnownStock === 'number'
        ? favorite.lastKnownStock > 0 ? 'available' : 'unavailable'
        : 'unknown';
    res.status(saved.duplicate ? 200 : 201).json({ ...favorite, availability });
  } catch (error) {
    handleFoodDiscoveryError(error, res, next);
  }
});
app.delete('/api/favorites/swiggy/:favoriteId', async (req, res, next) => {
  try {
    const removed = await transact(db => {
      const index = db.favorites.findIndex(favorite =>
        favorite.id === req.params.favoriteId &&
        favorite.studentId === req.user.id &&
        favorite.providerType === 'swiggy'
      );
      if (index < 0) return false;
      db.favorites.splice(index, 1);
      return true;
    });
    if (!removed) return fail(res, 404, 'Swiggy favorite not found.');
    res.json({ id: req.params.favoriteId, saved: false });
  } catch (error) { next(error); }
});
app.get('/api/favorites', async (req, res, next) => {
  try { res.json(await inspectDb(db => db.favorites.filter(f => f.studentId === req.user.id && f.offerId).map(f => f.offerId))); } catch (error) { next(error); }
});
app.post('/api/favorites/:offerId', async (req, res, next) => {
  try {
    if (!offers.some(o => o.id === req.params.offerId)) return fail(res, 404, 'Offer not found.');
    await transact(db => { if (!db.favorites.some(f => f.studentId === req.user.id && f.offerId === req.params.offerId)) db.favorites.push({ studentId: req.user.id, offerId: req.params.offerId, createdAt: new Date().toISOString() }); });
    res.status(201).json({ offerId: req.params.offerId, saved: true });
  } catch (error) { next(error); }
});
app.delete('/api/favorites/:offerId', async (req, res, next) => {
  try { if (!offers.some(offer => offer.id === req.params.offerId)) return fail(res, 404, 'Offer not found.'); await transact(db => { db.favorites = db.favorites.filter(f => !(f.studentId === req.user.id && f.offerId === req.params.offerId)); }); res.json({ offerId: req.params.offerId, saved: false }); } catch (error) { next(error); }
});

function mergeSessions(db) {
  const all = new Map(initialSessions.map(s => [s.id, structuredClone(s)]));
  for (const s of db.sessions) all.set(s.id, s);
  return [...all.values()];
}
function sessionView(s, viewerId) {
  const { memberIds, waitlistIds, hostId, ...safe } = s;
  return {
    ...safe,
    providerType: s.providerType || 'manual',
    restaurantDetails: s.restaurantDetails || null,
    people: s.members.length,
    members: [...s.members],
    waitlist: [...(s.waitlist || [])],
    viewerMember: !!memberIds?.includes(viewerId),
    viewerWaitlisted: !!waitlistIds?.includes(viewerId),
    viewerHost: !!hostId && hostId === viewerId
  };
}
app.get('/api/sessions', async (req, res, next) => {
  try { res.json(await inspectDb(db => mergeSessions(db).map(s => sessionView(s, req.user.id)))); } catch (error) { next(error); }
});
app.post('/api/sessions', async (req, res, next) => {
  try {
    const {
      title, restaurant, cuisine, budget, capacity, department, interests, date, time, tag,
      providerType, swiggyRestaurantId
    } = req.body || {};
    const cap = Number(capacity), amount = Number(budget);
    if (clean(title).length < 3 || clean(title).length > 100 || clean(restaurant).length < 3 || clean(restaurant).length > 150) return fail(res, 400, 'Enter a table title and public restaurant.');
    if (!Number.isInteger(cap) || cap < 2 || cap > 12 || !Number.isFinite(amount) || amount < 1 || amount > 100000) return fail(res, 400, 'Choose a table size of 2â€“12 and a valid budget.');
    const source = providerType === undefined ? 'manual' : providerType;
    if (!['manual', 'swiggy'].includes(source)) return fail(res, 400, 'Choose a supported restaurant source.');

    let restaurantName = restaurant.trim();
    let restaurantDetails = null;
    if (source === 'swiggy') {
      const selectedId = clean(swiggyRestaurantId);
      if (!selectedId || selectedId.length > 200) return fail(res, 400, 'Select a Swiggy restaurant from the search results.');
      let result;
      try {
        result = await restaurantService.list(req.user.id, { query: restaurantName });
      } catch (error) {
        return handleFoodDiscoveryError(error, res, next);
      }
      const selected = result.restaurants.find(item => item.id === selectedId);
      if (!selected) return fail(res, 400, 'That Swiggy restaurant is no longer in the search results. Search again.');
      if (selected.availabilityStatus !== 'OPEN') return fail(res, 409, 'This restaurant is not currently listed as open for Swiggy delivery. Search for an open listing.');
      if (typeof selected.name !== 'string' || !selected.name.trim()) return fail(res, 502, 'Swiggy did not return a valid restaurant name.');

      restaurantName = selected.name.trim();
      restaurantDetails = {
        id: selected.id,
        name: restaurantName,
        cuisines: Array.isArray(selected.cuisines)
          ? selected.cuisines.filter(value => typeof value === 'string').slice(0, 12).map(value => value.slice(0, 80))
          : [],
        ...(Number.isFinite(selected.avgRating) ? { avgRating: selected.avgRating } : {}),
        ...(typeof selected.totalRatings === 'string' ? { totalRatings: selected.totalRatings.slice(0, 40) } : {}),
        ...(typeof selected.costForTwo === 'string' ? { costForTwo: selected.costForTwo.slice(0, 80) } : {}),
        ...(typeof selected.areaName === 'string' ? { areaName: selected.areaName.slice(0, 100) } : {}),
        ...(Number.isFinite(selected.distanceKm) ? { distanceKm: selected.distanceKm } : {}),
        ...(Number.isFinite(selected.deliveryTimeMinutes) ? { deliveryTimeMinutes: selected.deliveryTimeMinutes } : {}),
        ...(typeof selected.deliveryTimeRange === 'string' ? { deliveryTimeRange: selected.deliveryTimeRange.slice(0, 40) } : {}),
        ...(typeof selected.veg === 'boolean' ? { veg: selected.veg } : {}),
        ...(typeof selected.offer === 'string' ? { offer: selected.offer.slice(0, 120) } : {}),
        ...(typeof selected.imageUrl === 'string' && /^https?:\/\//i.test(selected.imageUrl)
          ? { imageUrl: selected.imageUrl.slice(0, 1000) }
          : {}),
        availabilityStatus: selected.availabilityStatus,
        ...(typeof selected.nextOpenTime === 'string' ? { nextOpenTime: selected.nextOpenTime.slice(0, 80) } : {})
      };
    }

    const session = {
      id: id('s'),
      title: title.trim(),
      restaurant: restaurantName,
      providerType: source,
      ...(source === 'swiggy' ? {
        swiggyRestaurantId: restaurantDetails.id,
        restaurantDetails,
        restaurantSourceMode: swiggyConfig.mode
      } : {}),
      cuisine: clean(cuisine).slice(0, 60) || 'Any cuisine',
      budget: amount,
      time: clean(time || date).slice(0, 80) || 'Today',
      date: clean(date || time).slice(0, 80) || 'Today',
      capacity: cap,
      people: 1,
      members: [req.user.name],
      memberIds: [req.user.id],
      host: req.user.name,
      hostId: req.user.id,
      department: clean(department).slice(0, 80),
      interests: Array.isArray(interests) ? interests.filter(x => typeof x === 'string').slice(0, 20) : [],
      tag: clean(tag).slice(0, 80) || 'New table',
      emoji: 'ðŸ½ï¸',
      status: 'open',
      waitlist: [],
      waitlistIds: [],
      createdAt: new Date().toISOString()
    };
    await transact(db => { db.sessions.push(session); });
    res.status(201).json(sessionView(session, req.user.id));
  } catch (error) { next(error); }
});
app.post('/api/sessions/:id/join', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const s = mergeSessions(db).find(x => x.id === req.params.id);
      if (!s) return { error: [404, 'Dining session not found.'] };
      if (s.status !== 'open') return { error: [409, 'This table is closed to new members.'] };
      if (s.memberIds?.includes(req.user.id) || s.members.includes(req.user.name)) return { error: [409, 'You have already joined this table.'] };
      if (s.waitlistIds?.includes(req.user.id)) return { error: [409, 'You are already on the waitlist.'] };
      s.memberIds ||= []; s.waitlistIds ||= []; s.members ||= []; s.waitlist ||= [];
      while (s.memberIds.length < s.members.length) s.memberIds.unshift(null);
      while (s.waitlistIds.length < s.waitlist.length) s.waitlistIds.push(null);
      if (s.members.length >= s.capacity) {
        s.waitlist.push(req.user.name); s.waitlistIds.push(req.user.id); saveSession(db, s);
        return { session: sessionView(s, req.user.id), waitlisted: true };
      }
      s.members.push(req.user.name); s.memberIds.push(req.user.id); s.people = s.members.length; saveSession(db, s);
      return { session: sessionView(s, req.user.id), waitlisted: false };
    });
    if (result.error) return fail(res, ...result.error);
    res.json({ ...result.session, waitlisted: result.waitlisted });
  } catch (error) { next(error); }
});
function saveSession(db, s) { const at = db.sessions.findIndex(x => x.id === s.id); if (at >= 0) db.sessions[at] = s; else db.sessions.push(s); }
function promoteWaitlist(s) {
  s.memberIds ||= []; s.waitlistIds ||= []; s.members ||= []; s.waitlist ||= [];
  if (s.waitlist.length && s.members.length < s.capacity) {
    s.members.push(s.waitlist.shift());
    if (s.waitlistIds.length) s.memberIds.push(s.waitlistIds.shift());
    s.people = s.members.length;
  }
}
app.post('/api/sessions/:id/leave', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const s = db.sessions.find(x => x.id === req.params.id);
      if (!s) return { error: [404, 'Session not found.'] };
      s.memberIds ||= Array(s.members.length).fill(null); s.waitlistIds ||= [];
      const waiting = s.waitlistIds.indexOf(req.user.id);
      if (waiting >= 0) { s.waitlistIds.splice(waiting, 1); s.waitlist.splice(waiting, 1); }
      else {
        const member = s.memberIds.indexOf(req.user.id);
        if (member < 0) return { error: [404, 'You are not a participant in this table.'] };
        s.memberIds.splice(member, 1); s.members.splice(member, 1); promoteWaitlist(s);
      }
      s.people = s.members.length; return sessionView(s, req.user.id);
    });
    if (result.error) return fail(res, ...result.error);
    res.json(result);
  } catch (error) { next(error); }
});
async function hostTransition(req, res, status) {
  const result = await transact(db => {
    const s = db.sessions.find(x => x.id === req.params.id);
    if (!s) return { error: [404, 'Session not found.'] };
    if (s.hostId !== req.user.id) return { error: [403, 'Only the host can change this table.'] };
    if (s.status !== 'open') return { error: [409, 'Only an open table can change status.'] };
    s.status = status; return sessionView(s, req.user.id);
  });
  if (result.error) return fail(res, ...result.error);
  res.json(result);
}
app.post('/api/sessions/:id/close', async (req, res, next) => { try { await hostTransition(req, res, 'closed'); } catch (error) { next(error); } });
app.post('/api/sessions/:id/cancel', async (req, res, next) => { try { await hostTransition(req, res, 'cancelled'); } catch (error) { next(error); } });
app.post('/api/sessions/:id/eatagain', async (req, res, next) => {
  try {
    const result = await transact(db => {
      const s = db.sessions.find(x => x.id === req.params.id);
      if (!s || !s.memberIds?.includes(req.user.id)) return { error: [403, 'Only a participant can save these connections.'] };
      db.connections ||= [];
      const connections = s.memberIds.filter(memberId => memberId && memberId !== req.user.id);
      for (const studentId of connections) if (!db.connections.some(c => c.ownerId === req.user.id && c.studentId === studentId)) db.connections.push({ ownerId: req.user.id, studentId, name: s.members[s.memberIds.indexOf(studentId)] });
      return { connections: db.connections.filter(c => c.ownerId === req.user.id).map(c => c.name) };
    });
    if (result.error) return fail(res, ...result.error);
    res.json(result);
  } catch (error) { next(error); }
});
app.get('/api/connections', async (req, res, next) => { try { res.json(await inspectDb(db => db.connections.filter(c => c.ownerId === req.user.id).map(c => c.name))); } catch (error) { next(error); } });
app.get('/api/sessions/:id/participants', async (req, res, next) => {
  try {
    const s = await inspectDb(db => mergeSessions(db).find(x => x.id === req.params.id));
    if (!s) return fail(res, 404, 'Session not found.');
    if (![...(s.memberIds || []), ...(s.waitlistIds || [])].includes(req.user.id) && s.hostId !== req.user.id) return fail(res, 403, 'Only table participants can view the participant list.');
    res.json({ participants: s.members, count: s.members.length, capacity: s.capacity, waitlist: s.waitlist || [] });
  } catch (error) { next(error); }
});
app.post('/api/sessions/:id/reserve', async (req, res, next) => {
  try {
    const s = await inspectDb(db => mergeSessions(db).find(x => x.id === req.params.id));
    if (!s) return fail(res, 404, 'Session not found.');
    if (s.hostId !== req.user.id) return fail(res, 403, 'Only the host can request a reservation.');
    res.status(201).json({ ...(await reservationService.reserve(s)), simulated: true, message: 'Demo reservation only; no restaurant booking was placed.' });
  } catch (error) { next(error); }
});

app.use('/api', (req, res) => fail(res, 404, 'API route not found.'));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof SyntaxError && 'body' in err) return fail(res, 400, 'Request body must be valid JSON.');
  console.error('Request failed:', err.message);
  res.status(Number.isInteger(err.status) ? err.status : 500).json({ error: err.status ? err.message : 'Something went wrong. Please try again.' });
});
app.listen(port, () => console.log(`CampusBite API listening on http://localhost:${port}`));
