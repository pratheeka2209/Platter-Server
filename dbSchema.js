import crypto from 'node:crypto';

export function createEmptyDb() {
  return {
    students: [],
    groups: [],
    swiggyGroups: [],
    orders: [],
    individualOrders: [],
    groupOrders: [],
    sessions: [],
    authSessions: [],
    favorites: [],
    connections: [],
    idempotency: [],
    swiggyConnections: [],
    swiggyOAuthClients: [],
    swiggyOAuthStates: [],
    swiggyAddressSelections: []
  };
}

export function normalizeDb(db, mongoIds) {
  for (const key of Object.keys(createEmptyDb())) {
    if (!Array.isArray(db[key])) db[key] = [];
  }

  db.groups = db.groups
    .filter(group => group && typeof group === 'object')
    .map(group => {
      const members = Array.isArray(group.members)
        ? group.members.map(member => typeof member === 'string'
          ? { name: member, quantity: 1 }
          : { ...member, quantity: Math.max(1, Number(member.quantity ?? member.qty) || 1) })
        : [];
      const legacyOrder = db.orders.find(order => order.groupId === group.id);
      const normalized = {
        ...group,
        members,
        organizer: group.organizer || members[0]?.name || 'Former organizer',
        inviteCode: group.inviteCode || group.code ||
          crypto.createHash('sha256').update(String(group.id)).digest('hex').slice(0, 6).toUpperCase(),
        status: group.status || (legacyOrder ? 'Confirmed' : 'Open'),
        finalPrice: group.finalPrice ?? legacyOrder?.price ?? null,
        finalQuantity: group.finalQuantity ?? legacyOrder?.count ?? null
      };
      if (mongoIds?.has(group)) mongoIds.set(normalized, mongoIds.get(group));
      return normalized;
    });
  return db;
}
