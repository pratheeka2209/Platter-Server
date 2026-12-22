import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const base = path.dirname(fileURLToPath(import.meta.url));
export const dataPath = process.env.CAMPUSBITE_DATA_FILE || path.join(base, 'data', 'db.json');
let tail = Promise.resolve();

const emptyDb = () => ({ students: [], groups: [], swiggyGroups: [], indiaRestrosBatchbiteGroups: [], orders: [], individualOrders: [], groupOrders: [], sessions: [], authSessions: [], favorites: [], connections: [], idempotency: [], swiggyConnections: [], swiggyOAuthClients: [], swiggyOAuthStates: [], swiggyAddressSelections: [], surplusListings: [] });

export async function readDb() {
  try {
    const raw = JSON.parse(await fs.readFile(dataPath, 'utf8'));
    const db = { ...emptyDb(), ...raw };
    for (const key of Object.keys(emptyDb())) if (!Array.isArray(db[key])) db[key] = [];
    db.groups = db.groups.filter(g => g && typeof g === 'object').map(g => {
      const members = Array.isArray(g.members) ? g.members.map(member => typeof member === 'string' ? { name: member, quantity: 1 } : { ...member, quantity: Math.max(1, Number(member.quantity ?? member.qty) || 1) }) : [];
      const legacyOrder = db.orders.find(order => order.groupId === g.id);
      return { ...g, members, organizer: g.organizer || members[0]?.name || 'Former organizer', inviteCode: g.inviteCode || g.code || crypto.createHash('sha256').update(String(g.id)).digest('hex').slice(0, 6).toUpperCase(), status: g.status || (legacyOrder ? 'Confirmed' : 'Open'), finalPrice: g.finalPrice ?? legacyOrder?.price ?? null, finalQuantity: g.finalQuantity ?? legacyOrder?.count ?? null };
    });
    return db;
  } catch (error) {
    if (error.code === 'ENOENT') return emptyDb();
    throw new Error('The application data file is invalid or unreadable.');
  }
}

async function atomicWrite(db) {
  await fs.mkdir(path.dirname(dataPath), { recursive: true });
  const temp = `${dataPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(db, null, 2), { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temp, dataPath);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

export function transact(change) {
  const operation = tail.then(async () => {
    const db = await readDb();
    const result = await change(db);
    await atomicWrite(db);
    return result;
  });
  tail = operation.catch(() => {});
  return operation;
}

export function inspectDb(read) {
  const operation = tail.then(async () => read(await readDb()));
  tail = operation.catch(() => {});
  return operation;
}
