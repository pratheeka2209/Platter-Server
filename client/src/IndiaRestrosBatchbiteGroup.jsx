import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, LockKeyhole, MapPin, Minus, Plus, Search, ShoppingBag, Users } from 'lucide-react';

const money = value => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const idOf = item => String(item?.id ?? item?.restaurant_id ?? item?.restaurantId ?? '');
const locationIdentity = value => JSON.stringify([
  value?.lat ?? null, value?.lon ?? null, value?.near || '', value?.city || '',
  value?.locality || '', value?.label || ''
]);
const rowsFrom = value => {
  if (Array.isArray(value)) return value;
  for (const key of ['results', 'restaurants', 'items', 'data']) {
    if (Array.isArray(value?.[key])) return value[key];
    if (value?.[key] && typeof value[key] === 'object') {
      const nested = rowsFrom(value[key]);
      if (nested.length) return nested;
    }
  }
  return [];
};
const normalizeRestaurant = hit => {
  const item = hit?.restaurant || hit;
  const address = item?.address;
  return {
    ...item,
    id: idOf(item),
    name: item?.name || item?.restaurant_name || 'Restaurant',
    address: typeof address === 'string' ? address : address?.formatted || address?.label || '',
    image: item?.photo || item?.photo_url || item?.image_url || item?.image || item?.photos?.[0]?.url || item?.photos?.[0]?.thumb || '',
    rating: item?.rating_external?.value ?? item?.rating ?? null,
    distance: Number.isFinite(Number(item?.dist_m)) ? Number(item.dist_m) : null
  };
};
function selectedUnitPrice(item, draft) {
  const variants = (item.variants || []).flatMap(group => {
    const selectedId = draft.variants?.[group.id];
    if (!selectedId) return group.required ? [{ invalid: true }] : [];
    return [group.options.find(option => option.id === selectedId) || { invalid: true }];
  });
  const addons = (draft.addons || []).map(id => (item.addons || []).find(addon => addon.id === id) || { invalid: true });
  if (variants.some(option => option.invalid || option.price == null) || addons.some(option => option.invalid || option.price == null)) return null;
  const absolute = variants.filter(option => option.priceMode !== 'additional');
  if (absolute.length > 1) return null;
  return (absolute[0]?.price ?? item.price) + variants.filter(option => option.priceMode === 'additional').reduce((sum, option) => sum + option.price, 0) + addons.reduce((sum, addon) => sum + addon.price, 0);
}

export default function IndiaRestrosBatchbiteGroup({ page, api, token, location, notify, initialOrder, onInitialOrderApplied }) {
  const [restaurants, setRestaurants] = useState([]);
  const [restaurantLoading, setRestaurantLoading] = useState(false);
  const [restaurantQuery, setRestaurantQuery] = useState('');
  const [selectedRestaurant, setSelectedRestaurant] = useState(() => initialOrder?.restaurant || null);
  const [groupName, setGroupName] = useState('');
  const [description, setDescription] = useState('');
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID());
  const [orderKey, setOrderKey] = useState(() => crypto.randomUUID());
  const [inviteCode, setInviteCode] = useState(new URLSearchParams(window.location.search).get('batchbiteGroup') || '');
  const [invitePreview, setInvitePreview] = useState(null);
  const [groups, setGroups] = useState([]);
  const [group, setGroup] = useState(null);
  const [menu, setMenu] = useState([]);
  const [menuQuery, setMenuQuery] = useState('');
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const restaurantRequestId = useRef(0);
  const root = api.replace(/\/batchbite\/?$/, '').replace(/\/$/, '');

  async function request(path, options = {}) {
    const response = await fetch(`${root}/batchbite/indiarestros${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'BatchBite request failed.');
    return data;
  }
  async function loadGroups() {
    try { setGroups(await request('/groups')); } catch (failure) { setError(failure.message); }
  }
  async function openGroup(id, carriedItems = []) {
    setBusy(true); setError('');
    try {
      const next = await request(`/groups/${encodeURIComponent(id)}`);
      const menuData = await request(`/groups/${encodeURIComponent(id)}/menu`);
      const nextMenu = menuData.items || [];
      const initial = {};
      for (const selection of next.ownSelections || []) initial[selection.menuItemId] = {
        quantity: selection.quantity,
        variants: Object.fromEntries(selection.variants.map(value => [value.groupId, value.optionId])),
        addons: selection.addons.map(value => value.id)
      };
      let nextGroup = next;
      if (carriedItems.length && !(next.ownSelections || []).length) {
        const available = new Map(nextMenu.filter(item => item.id).map(item => [String(item.id), item]));
        const matched = carriedItems.filter(item => item.menuItemId && available.has(String(item.menuItemId)));
        for (const item of matched) initial[String(item.menuItemId)] = { quantity: item.quantity, variants: {}, addons: [] };
        const missing = carriedItems.length - matched.length;
        const needsOptions = matched.some(item => available.get(String(item.menuItemId)).variants?.some(groupOption => groupOption.required));
        if (missing) setError('Some reviewed items were not available on the current IndiaRestros menu. They remain in your saved review cart.');
        else if (needsOptions) setError('Your restaurant was carried forward. Choose the required menu options, then save your selections.');
        else {
          const items = matched.map(item => ({ menuItemId: String(item.menuItemId), quantity: item.quantity, variants: [], addonIds: [] }));
          try {
            nextGroup = await request(`/groups/${encodeURIComponent(id)}/selections`, { method: 'PUT', body: JSON.stringify({ items }) });
            onInitialOrderApplied?.();
            notify?.('Your reviewed items were added to the BatchBite group.');
          } catch (failure) {
            setError(`The group was created, but its reviewed items could not be saved: ${failure.message}`);
          }
        }
      }
      setGroup(nextGroup); setMenu(nextMenu);
      setDrafts(initial);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function loadRestaurants(search = restaurantQuery, place = location) {
    const requestId = ++restaurantRequestId.current;
    setRestaurantLoading(true); setError('');
    if (initialOrder && locationIdentity(initialOrder.location) !== locationIdentity(place)) setSelectedRestaurant(null);
    try {
      const params = new URLSearchParams({ limit: '30', q: search.trim() });
      const hasLat = place?.lat !== undefined && place?.lat !== null;
      const hasLon = place?.lon !== undefined && place?.lon !== null;
      if (hasLat !== hasLon) throw new Error('Choose a valid location with both latitude and longitude.');
      if (hasLat && (!Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon)) || Number(place.lat) < -90 || Number(place.lat) > 90 || Number(place.lon) < -180 || Number(place.lon) > 180)) {
        throw new Error('Choose a valid location before searching for restaurants.');
      }
      if (hasLat && hasLon) {
        params.set('lat', place.lat); params.set('lon', place.lon); params.set('radius_m', '5000');
      }
      if (place?.near) params.set('near', place.near);
      if (place?.city) params.set('city', place.city);
      if (place?.locality) params.set('locality', place.locality);
      if (!hasLat && !place?.near && !place?.city && !place?.locality) {
        throw new Error('Choose a valid location before searching for restaurants.');
      }
      const response = await fetch(`${root}/indiarestros/restaurants?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'IndiaRestros restaurant search failed.');
      if (requestId !== restaurantRequestId.current) return;
      const result = rowsFrom(data).map(normalizeRestaurant).filter(item => item.id);
      setRestaurants(result);
      setSelectedRestaurant(current => {
        const carriedRestaurantStillValid = current?.id === initialOrder?.restaurant?.id &&
          locationIdentity(initialOrder?.location) === locationIdentity(place);
        return carriedRestaurantStillValid || result.some(item => item.id === current?.id) ? current : null;
      });
    } catch (failure) {
      if (requestId === restaurantRequestId.current) { setRestaurants([]); setError(failure.message); }
    } finally { if (requestId === restaurantRequestId.current) setRestaurantLoading(false); }
  }
  function searchRestaurants(event) {
    event?.preventDefault();
    return loadRestaurants();
  }
  useEffect(() => {
    if (page !== 'BatchBite') return;
    setRestaurants([]);
    if (initialOrder && locationIdentity(initialOrder.location) !== locationIdentity(location)) setSelectedRestaurant(null);
    loadRestaurants('', location);
  }, [page, root, token, location?.lat, location?.lon, location?.near, location?.city, location?.locality, location?.label]);
  async function createGroup(event) {
    event.preventDefault(); if (!selectedRestaurant) return;
    setBusy(true); setError('');
    try {
      const created = await request('/groups', {
        method: 'POST', headers: { 'Idempotency-Key': creationKey },
        body: JSON.stringify({ name: groupName.trim(), description: description.trim(), restaurantId: selectedRestaurant.id })
      });
      const canCarryOrder = initialOrder?.restaurant?.id === selectedRestaurant.id &&
        locationIdentity(initialOrder.location) === locationIdentity(location);
      setCreationKey(crypto.randomUUID()); setGroup(created); await openGroup(created.id, canCarryOrder ? initialOrder.items : []); await loadGroups();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function findInvite(event) {
    event?.preventDefault(); if (!inviteCode.trim()) return;
    setBusy(true); setError('');
    try { setInvitePreview(await request(`/groups/invite/${encodeURIComponent(inviteCode.trim().toUpperCase())}`)); }
    catch (failure) { setError(failure.message); setInvitePreview(null); }
    finally { setBusy(false); }
  }
  async function joinGroup() {
    if (!invitePreview) return;
    setBusy(true); setError('');
    try {
      const joined = await request(`/groups/join/${encodeURIComponent(invitePreview.inviteCode)}`, { method: 'POST', body: '{}' });
      const canCarryOrder = initialOrder?.restaurant?.id === joined.restaurant?.id;
      setGroup(joined); await openGroup(joined.id, canCarryOrder ? initialOrder.items : []); await loadGroups(); setInvitePreview(null);
      if (initialOrder && !canCarryOrder) setError('You joined a group for a different restaurant. Your reviewed cart is still saved and was not added to that group.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function saveSelections() {
    if (!group) return;
    setBusy(true); setError('');
    try {
      const items = menu.filter(item => Number(drafts[item.id]?.quantity) > 0).map(item => ({
        menuItemId: item.id, quantity: Number(drafts[item.id].quantity),
        variants: Object.entries(drafts[item.id].variants || {}).filter(([, optionId]) => optionId).map(([groupId, optionId]) => ({ groupId, optionId })),
        addonIds: drafts[item.id].addons || []
      }));
      const next = await request(`/groups/${encodeURIComponent(group.id)}/selections`, { method: 'PUT', body: JSON.stringify({ items }) });
      setGroup(next); await loadGroups(); notify?.('Your BatchBite selection was saved.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function groupAction(action, key) {
    if (!group) return;
    setBusy(true); setError('');
    try {
      const result = await request(`/groups/${encodeURIComponent(group.id)}/${action}`, {
        method: 'POST', ...(key ? { headers: { 'Idempotency-Key': key } } : {}), body: '{}'
      });
      if (action === 'orders') { setOrderKey(crypto.randomUUID()); notify?.(`CampusBite group order request ${result.id} saved; it has not been sent to the restaurant.`); }
      else setGroup(result);
      if (action === 'leave') { setGroup(null); await loadGroups(); }
      else if (action === 'orders') { await openGroup(group.id); await loadGroups(); }
      else await loadGroups();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function copyInvite() {
    try { await navigator.clipboard.writeText(`${window.location.origin}${group.inviteLink}`); notify?.('BatchBite invite link copied.'); }
    catch { setError(`Invite code: ${group.inviteCode}`); }
  }

  useEffect(() => {
    if (page === 'BatchBite' || page === 'My Groups') loadGroups();
  }, [page, api, token]);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('batchbiteGroup');
    if (code && (page === 'BatchBite' || page === 'My Groups')) { setInviteCode(code); findInvite(); }
  }, [page]);
  useEffect(() => {
    if (!group?.id || group.status === 'REQUESTED' || page === 'My Orders') return undefined;
    const timer = window.setInterval(async () => {
      try { setGroup(await request(`/groups/${encodeURIComponent(group.id)}`)); } catch { /* Keep the last valid view while offline. */ }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [group?.id, group?.status, api, token, page]);

  const visibleMenu = useMemo(() => menu.filter(item => !menuQuery.trim() || `${item.name} ${item.description} ${item.section}`.toLowerCase().includes(menuQuery.trim().toLowerCase())), [menu, menuQuery]);
  const menuSections = useMemo(() => Object.groupBy ? Object.groupBy(visibleMenu, item => item.section || 'Menu') : visibleMenu.reduce((groups, item) => ({ ...groups, [item.section || 'Menu']: [...(groups[item.section || 'Menu'] || []), item] }), {}), [visibleMenu]);
  const editable = group?.status === 'OPEN' && group.viewerMember;
  if (page !== 'BatchBite' && page !== 'My Groups') return null;

  return <>
    {error && <p className="bb-inline-error" role="alert">{error}</p>}
    {page === 'BatchBite' && !group && <section className="bb-menu-section" aria-labelledby="ir-batchbite-title">
      <div className="bb-list-head"><div><span className="section-kicker">INDIARESTROS GROUP ORDERING</span><h2 id="ir-batchbite-title">Order together from one restaurant.</h2><p>Choose a listed restaurant, share the invite, and let everyone add their own dishes.</p></div></div>
      <form className="bb-invite-bar" onSubmit={searchRestaurants}><div><b>Find a restaurant</b><small><MapPin size={13}/> {location?.label || 'Search by restaurant or area'}</small></div><label className="bb-search"><Search size={15}/><input value={restaurantQuery} onChange={event => setRestaurantQuery(event.target.value)} placeholder="Search IndiaRestros restaurants"/></label><button type="submit" className="bb-outline" disabled={busy || restaurantLoading}>Search</button></form>
      {restaurantLoading && <p className="bb-loading">Loading restaurants for {location?.label || 'the selected location'}…</p>}
      {restaurants.length > 0 && <div className="bb-groups">{restaurants.map(item => <button type="button" className="bb-group-card" key={item.id} onClick={() => { setSelectedRestaurant(item); setCreationKey(crypto.randomUUID()); }} aria-pressed={selectedRestaurant?.id === item.id}><span className="bb-order-icon">{item.image ? <img src={item.image} alt=""/> : <MapPin size={18}/>}</span><span className="bb-group-info"><b>{item.name}</b><small>{item.address || [item.locality, item.city].filter(Boolean).join(', ') || 'Address not listed'}</small><small>{item.rating != null ? `Rating ${item.rating}` : 'Rating not listed'}{item.distance != null ? ` · ${(item.distance / 1000).toFixed(1)} km` : ''}</small></span><ArrowRight size={16}/></button>)}</div>}
      {!restaurantLoading && !error && restaurants.length === 0 && <p className="bb-empty">No IndiaRestros restaurants were found for this location. Try another location or search term.</p>}
      {selectedRestaurant && <form className="bb-invite-bar" onSubmit={createGroup}><div><b>Group for {selectedRestaurant.name}</b><small>{selectedRestaurant.address || selectedRestaurant.locality || selectedRestaurant.city || 'IndiaRestros listing'}</small></div><label>Group name<input value={groupName} onChange={event => { setGroupName(event.target.value); setCreationKey(crypto.randomUUID()); }} required minLength="2" maxLength="60" placeholder="e.g. Friday lunch"/></label><label>Description <span>(optional)</span><input value={description} onChange={event => { setDescription(event.target.value); setCreationKey(crypto.randomUUID()); }} maxLength="300" placeholder="Add a note for the group"/></label><button type="submit" className="btn-primary" disabled={busy}>Create group <Users size={15}/></button></form>}
      <form className="bb-invite-bar" onSubmit={findInvite}><div><b>Join a friend's restaurant group</b><small>Enter the BatchBite group ID or join code.</small></div><input aria-label="BatchBite IndiaRestros group ID or invite code" value={inviteCode} onChange={event => setInviteCode(event.target.value)} placeholder="Group ID or BB-XXXXXXXX"/><button type="submit" className="bb-outline" disabled={busy}>Find group</button></form>
      {invitePreview && <div className="bb-order"><span className="bb-order-main"><b>{invitePreview.name}</b><small>{invitePreview.restaurant.name} · {invitePreview.memberCount} members · organised by {invitePreview.organizer}</small></span><button type="button" className="btn-primary" disabled={busy || invitePreview.status !== 'OPEN' || invitePreview.joined} onClick={joinGroup}>{invitePreview.joined ? 'Already joined' : 'Join group'} <Users size={14}/></button></div>}
    </section>}

    {page === 'My Groups' && !group && <section className="bb-menu-section"><div className="bb-list-head"><div><span className="section-kicker">INDIARESTROS GROUP ORDERS</span><h2>Your restaurant groups</h2></div><button className="bb-outline" type="button" onClick={loadGroups}>Refresh</button></div>{groups.length ? <div className="bb-groups">{groups.map(item => <button type="button" className="bb-group-card" key={item.id} onClick={() => openGroup(item.id)}><span className="bb-order-icon"><Users size={18}/></span><span className="bb-group-info"><b>{item.name}</b><small>{item.restaurant.name} · {item.members.length} members</small><small>{item.status} · {item.inviteCode}</small></span><ArrowRight size={16}/></button>)}</div> : <p className="bb-empty">No IndiaRestros restaurant groups yet.</p>}</section>}

    {group && <section className="bb-menu-section" aria-labelledby="ir-group-title">
      <div className="bb-list-head"><div><span className="section-kicker">BATCHBITE · INDIARESTROS</span><h2 id="ir-group-title">{group.name}</h2><p>{group.description || 'Shared menu selections from one IndiaRestros restaurant.'}</p><p><b>{group.restaurant.name}</b> · {group.restaurant.address || [group.restaurant.locality, group.restaurant.city].filter(Boolean).join(', ')}</p></div><div><span className={'bb-status ' + group.status.toLowerCase()}>{group.status}</span><button type="button" className="bb-outline" onClick={copyInvite}><Copy size={14}/> Copy invite</button></div></div>
      <div className="bb-subbar"><span>Invite code <b>{group.inviteCode}</b> · {group.members.length} members · {group.viewerOrganizer ? 'organizer view' : 'member view'}</span>{group.viewerOrganizer && group.status === 'OPEN' && <button type="button" className="bb-outline" disabled={busy} onClick={() => groupAction('refresh')} >Refresh consolidated cart</button>}</div>
      {group.members.map(member => <article className="bb-order" key={member.name}><span className="bb-order-main"><b>{member.name}{member.isViewer ? ' · you' : ''}{member.isOrganizer ? ' · organizer' : ''}</b><small>{member.quantity == null ? 'Selection details visible to organizer only' : member.quantity ? `${member.quantity} items · ${money(member.contribution)}` : 'No selection yet'}</small></span>{member.isViewer && <span>{group.status}</span>}</article>)}
      {editable && <>
        <form className="bb-invite-bar" onSubmit={event => { event.preventDefault(); }}><label className="bb-search"><Search size={15}/><input placeholder="Search this restaurant menu" value={menuQuery} onChange={event => setMenuQuery(event.target.value)}/></label><button className="bb-outline" type="button" disabled={busy} onClick={() => openGroup(group.id)}>Reload menu</button></form>
        {Object.entries(menuSections).map(([section, items]) => <section className="bb-orders" key={section}><h3>{section}</h3>{items.map(item => {
          const itemKey = item.id || `${item.section}:${item.name}`;
          const draft = drafts[itemKey] || { quantity: 0, variants: {}, addons: [] };
          const quantity = Number(draft.quantity || 0);
          const unitPrice = selectedUnitPrice(item, draft);
          return <article className="bb-order" key={`${item.section}-${itemKey}`}><span className="bb-order-icon">{item.image && <img src={item.image} alt=""/>}</span><span className="bb-order-main"><b>{item.name}</b>{item.description && <small>{item.description}</small>}<small>{item.veg === true ? 'Vegetarian' : item.veg === false ? 'Non-vegetarian' : 'Diet type not listed'} · IndiaRestros menu listing{!item.id ? ' · ID unavailable for ordering' : ''}</small></span><strong>{unitPrice == null ? 'Price not listed' : money(unitPrice)}</strong>{item.variants?.map(groupOption => <label key={groupOption.id}>{groupOption.name}<select value={draft.variants?.[groupOption.id] || ''} onChange={event => setDrafts(current => ({ ...current, [itemKey]: { ...draft, variants: { ...draft.variants, [groupOption.id]: event.target.value } } }))}><option value="">Choose if desired</option>{groupOption.options.map(option => <option key={option.id} value={option.id}>{option.name}{option.price != null ? ` · ${money(option.price)}` : ''}</option>)}</select></label>)}{item.addons?.map(addon => <label key={addon.id}><input type="checkbox" checked={(draft.addons || []).includes(addon.id)} onChange={event => setDrafts(current => ({ ...current, [itemKey]: { ...draft, addons: event.target.checked ? [...(draft.addons || []), addon.id] : draft.addons.filter(value => value !== addon.id) } }))}/>{addon.name}{addon.price != null ? ` · ${money(addon.price)}` : ''}</label>)}<div className="bb-card-actions"><button type="button" className="bb-individual" disabled={busy || quantity <= 0} onClick={() => setDrafts(current => ({ ...current, [itemKey]: { ...draft, quantity: Math.max(0, quantity - 1) } }))}><Minus size={14}/></button><b>{quantity}</b><button type="button" className="bb-group" disabled={busy || !item.id || unitPrice == null || quantity >= 99} onClick={() => setDrafts(current => ({ ...current, [itemKey]: { ...draft, quantity: quantity + 1 } }))}><Plus size={14}/></button></div></article>;
        })}</section>)}
        <button type="button" className="btn-primary" disabled={busy} onClick={saveSelections}>Save my selections <Check size={15}/></button>
      </>}
      {(group.ownSelections || []).length > 0 && <div className="bb-orders"><h3>Your selection</h3>{group.ownSelections.map(item => <article className="bb-order" key={item.identity}><span className="bb-order-main"><b>{item.quantity} × {item.name}</b><small>{money(item.unitPrice)} each{item.variants?.length ? ` · ${item.variants.map(value => value.name).join(', ')}` : ''}{item.addons?.length ? ` · ${item.addons.map(value => value.name).join(', ')}` : ''}</small></span><strong>{money(item.subtotal)}</strong></article>)}<div className="bb-total"><span>Your contribution</span><b>{money(group.ownContribution)}</b></div></div>}
      {group.viewerOrganizer && <div className="bb-orders"><h3>Consolidated cart · {group.consolidatedCart.quantity} items</h3>{group.consolidatedCart.items.map(item => <article className="bb-order" key={item.identity}><span className="bb-order-main"><b>{item.quantity} × {item.name}</b><small>{item.variants?.map(value => value.name).join(', ')} {item.addons?.map(value => value.name).join(', ')}</small><small>{item.contributions.map(person => `${person.student}: ${person.quantity}`).join(' · ')}</small></span><strong>{money(item.unitPrice)} each · {money(item.subtotal)}</strong></article>)}<div className="bb-total"><span>Total group order request</span><b>{money(group.consolidatedCart.total)}</b></div></div>}
      {group.viewerOrganizer && group.status === 'OPEN' && <button type="button" className="btn-primary" disabled={busy || !group.consolidatedCart.quantity} onClick={() => groupAction('lock')}><LockKeyhole size={15}/> Lock selections</button>}
      {group.viewerOrganizer && group.status === 'LOCKED' && <><button type="button" className="bb-outline" disabled={busy} onClick={() => groupAction('reopen')}>Reopen group</button><button type="button" className="btn-primary" disabled={busy} onClick={() => groupAction('orders', orderKey)}><ShoppingBag size={15}/> Submit group order request</button></>}
      {group.order && <p className="bb-final-note">Order request {group.order.id} saved. Restaurant confirmation and payment are not available through this integration.</p>}
      {group.status === 'OPEN' && <button type="button" className="bb-text-danger" disabled={busy} onClick={() => groupAction('leave')}>Leave group</button>}
      <div className="bb-dialog-actions"><button type="button" className="bb-outline" onClick={() => { setGroup(null); if (page === 'My Groups') loadGroups(); }}>Close group</button></div>
    </section>}
  </>;
}
