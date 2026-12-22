import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { surplusCollections, withSurplusTransaction } from './batchbiteSurplusStore.js';
import { makeId, clean } from './surplusData.js';

const scrypt = promisify(crypto.scrypt);
const tokenHash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = (res, status, message) => res.status(status).json({ error: message });
const publicRepresentative = representative => ({ id: representative.id, email: representative.email, name: representative.name, restaurant: representative.restaurant, restaurantId: representative.restaurantId, status: representative.status });

async function newSession(c, representative, now, session) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await c.sessions.insertOne({ id: makeId('RSES'), representativeId: representative.id, tokenHash: tokenHash(token), expiresAt, createdAt: now }, { session });
  return { token, expiresAt };
}

export function createRestaurantRepresentativeAuth({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction } = {}) {
  return async function restaurantRepresentativeAuth(req, res, next) {
    try {
      const auth = req.get('authorization') || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!token) return fail(res, 401, 'Restaurant representative sign-in is required.');
      const c = await collectionsProvider();
      const session = await c.sessions.findOne({ tokenHash: tokenHash(token), expiresAt: { $gt: new Date() } });
      const representative = session && await c.representatives.findOne({ id: session.representativeId, status: 'ACTIVE' });
      if (!representative) return fail(res, 401, 'Restaurant representative session expired. Sign in again.');
      req.restaurantRepresentative = publicRepresentative(representative);
      req.restaurantSessionId = session.id;
      next();
    } catch (error) { next(error); }
  };
}

export function createRestaurantRepresentativeAuthRouter({ collectionsProvider = surplusCollections, transaction = withSurplusTransaction } = {}) {
  const router = express.Router();

  router.post('/claim-invite', async (req, res, next) => {
    try {
      const inviteToken = clean(req.body?.inviteToken), name = clean(req.body?.name), password = req.body?.password;
      if (inviteToken.length < 32 || inviteToken.length > 200) return fail(res, 400, 'Enter a valid restaurant invitation.');
      if (name.length < 2 || name.length > 80) return fail(res, 400, 'Name must be between 2 and 80 characters.');
      if (typeof password !== 'string' || password.length < 12 || password.length > 200) return fail(res, 400, 'Password must be between 12 and 200 characters.');
      const now = new Date(), inviteHash = tokenHash(inviteToken), salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
      const result = await transaction(async (c, session) => {
        const invite = await c.invites.findOne({ tokenHash: inviteHash, claimedAt: null, expiresAt: { $gt: now } }, { session });
        if (!invite) return { error: [400, 'This restaurant invitation is invalid, used, or expired.'] };
        if (await c.representatives.findOne({ email: invite.email }, { session })) return { error: [409, 'A restaurant representative account already exists for this email.'] };
        const representative = { id: makeId('RREP'), email: invite.email, name, restaurantId: invite.restaurantId, restaurant: invite.restaurant, passwordHash, passwordSalt: salt, status: 'ACTIVE', createdAt: now, invitedAt: invite.createdAt };
        const claimed = await c.invites.updateOne({ id: invite.id, tokenHash: inviteHash, claimedAt: null, expiresAt: { $gt: now } }, { $set: { claimedAt: now, claimedBy: representative.id } }, { session });
        if (!claimed.matchedCount) return { error: [409, 'This invitation was just claimed.'] };
        await c.representatives.insertOne(representative, { session });
        return { representative, session: await newSession(c, representative, now, session) };
      });
      if (result.error) return fail(res, ...result.error);
      res.status(201).json({ token: result.session.token, expiresAt: result.session.expiresAt, representative: publicRepresentative(result.representative) });
    } catch (error) { next(error); }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const email = clean(req.body?.email).toLowerCase(), password = req.body?.password;
      if (!email || typeof password !== 'string') return fail(res, 400, 'Email and password are required.');
      const c = await collectionsProvider();
      const representative = await c.representatives.findOne({ email, status: 'ACTIVE' });
      if (!representative?.passwordHash || !representative.passwordSalt) return fail(res, 401, 'Email or password is incorrect.');
      const candidate = await scrypt(password, representative.passwordSalt, 64);
      if (!crypto.timingSafeEqual(candidate, Buffer.from(representative.passwordHash, 'hex'))) return fail(res, 401, 'Email or password is incorrect.');
      const issued = await transaction(async (collections, session) => newSession(collections, representative, new Date(), session));
      res.json({ token: issued.token, expiresAt: issued.expiresAt, representative: publicRepresentative(representative) });
    } catch (error) { next(error); }
  });

  router.post('/logout', createRestaurantRepresentativeAuth({ collectionsProvider }), async (req, res, next) => {
    try { const c = await collectionsProvider(); await c.sessions.deleteOne({ id: req.restaurantSessionId }); res.json({ ok: true }); }
    catch (error) { next(error); }
  });

  return router;
}
