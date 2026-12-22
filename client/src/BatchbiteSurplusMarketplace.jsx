import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, MapPin, Search, Users, Minus, Plus, Utensils, Leaf, RefreshCw } from 'lucide-react';

const rupees = value => `\u20B9${Number(value || 0).toLocaleString("en-IN")}`;
const dateTime = value => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Not provided';

export default function BatchbiteSurplusMarketplace({ api, token, location, notify }) {
  const [listings, setListings] = useState([]), [reservations, setReservations] = useState([]), [query, setQuery] = useState(''), [restaurantId, setRestaurantId] = useState(''), [sort, setSort] = useState('recommended');
  const [veg, setVeg] = useState(''), [maxPrice, setMaxPrice] = useState(''), [radius, setRadius] = useState(5000);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(''), [error, setError] = useState(''), [quantities, setQuantities] = useState({});
  const [submitKeys, setSubmitKeys] = useState({}), [soloKeys, setSoloKeys] = useState({});
  const endpoint = `${api}/surplus`;
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }), [token]);
  const load = useCallback(async () => {
    const params = new URLSearchParams({ q: query, sort });
    if (restaurantId) params.set('restaurantId', restaurantId);
    if (veg) params.set('vegetarian', veg);
    if (location?.lat != null && location?.lon != null) { params.set('lat', location.lat); params.set('lon', location.lon); params.set('radius_m', String(radius)); }
    if (location?.near) params.set('near', location.near);
    if (location?.city) params.set('city', location.city);
    if (location?.locality) params.set('locality', location.locality);
    try {
      const [response, reservationResponse] = await Promise.all([fetch(`${endpoint}/listings?${params}`, { headers }), fetch(`${endpoint}/reservations`, { headers })]);
      const [data, reservationData] = await Promise.all([response.json().catch(() => ({})), reservationResponse.json().catch(() => [])]);
      if (!response.ok) throw new Error(data.error || 'Could not load restaurant surplus listings.');
      if (!reservationResponse.ok) throw new Error(reservationData.error || 'Could not load your surplus reservations.');
      setListings((data.listings || []).filter(item => !maxPrice || Number(item.surplusPrice) <= Number(maxPrice)));
      setReservations(Array.isArray(reservationData) ? reservationData : []);
      setError('');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [endpoint, headers, query, restaurantId, sort, radius, veg, location?.lat, location?.lon, location?.near, location?.city, location?.locality, maxPrice]);
  useEffect(() => { setLoading(true); load(); const timer = setInterval(load, 15000); return () => clearInterval(timer); }, [load]);

  async function changeReservation(listing, quantity) {
    setBusy(listing.id); setError('');
    try {
      const response = await fetch(`${endpoint}/listings/${encodeURIComponent(listing.id)}/reservation`, { method: 'PUT', headers, body: JSON.stringify({ quantity }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update your reservation.');
      setListings(rows => rows.map(row => row.id === listing.id ? data.listing : row));
      setQuantities(state => ({ ...state, [listing.id]: quantity }));
      notify?.(quantity ? 'Reservation updated. The restaurant has not confirmed the group yet.' : 'Your reservation was cancelled and stock was released.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  }
  async function submit(listing) {
    const groupId = listing.group?.id;
    if (!groupId) return;
    const key = submitKeys[groupId] || (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).replaceAll('-', '_');
    setSubmitKeys(state => ({ ...state, [groupId]: key })); setBusy(groupId); setError('');
    try {
      const response = await fetch(`${endpoint}/groups/${encodeURIComponent(groupId)}/submit`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: '{}' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not submit this group.');
      notify?.('Sent to the restaurant for confirmation.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  }
  async function orderSolo(listing, quantity) {
    const key = soloKeys[listing.id] || (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).replaceAll('-', '_');
    setSoloKeys(state => ({ ...state, [listing.id]: key })); setBusy(`solo:${listing.id}`); setError('');
    try {
      const response = await fetch(`${endpoint}/listings/${encodeURIComponent(listing.id)}/solo-order`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: JSON.stringify({ quantity }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not place your solo surplus order.');
      setSoloKeys(state => { const next = { ...state }; delete next[listing.id]; return next; });
      notify?.('Solo order sent to the restaurant for confirmation.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  }
  const totalMeals = listings.reduce((n, item) => n + item.remainingQuantity, 0);
  const restaurants = [...new Map(listings.map(item => [item.restaurantId, item.restaurant])).entries()];
  return <>
    {reservations.length > 0 && <section className="bb-menu-section" aria-label="Your restaurant surplus reservations"><div className="bb-list-head"><div><span className="section-kicker">YOUR SURPLUS ORDERS</span><h2>Track solo and group orders.</h2><p>Restaurant confirmation and pickup status update automatically.</p></div></div><div className="bb-orders">{reservations.map(reservation => <article className="bb-order" key={reservation.id}><span className="bb-order-icon"><Users size={20}/></span><div className="bb-order-main"><b>{reservation.group?.orderType === 'SOLO' ? 'Solo order' : 'Group order'} · {reservation.foodName} · {reservation.restaurant?.name}</b><small>{reservation.quantity} plates · {rupees(reservation.total)} · {reservation.status.replaceAll('_', ' ').toLowerCase()}</small><small>Restaurant: {reservation.group?.status?.replaceAll('_', ' ').toLowerCase() || 'closed'} · {reservation.group?.totalReservedQuantity || 0}/{reservation.group?.minimumQuantity || 0} plates · {reservation.group?.participantCount || 0} students</small><small>Pickup by {dateTime(reservation.pickupDeadline)} · Payment status: {reservation.paymentStatus || 'NOT_STARTED'}</small></div>{reservation.group?.orderType !== 'SOLO' && reservation.status === 'RESERVED' && ['OPEN','MINIMUM_REACHED'].includes(reservation.group?.status) && <button className="bb-outline" disabled={!!busy} onClick={() => changeReservation({ id: reservation.listingId }, 0)}>Cancel group reservation</button>}</article>)}</div><small>Payment provider is not configured. No payment is shown as successful.</small></section>}
    <section className="bb-menu-section" id="bb-menu">
    <div className="bb-list-head"><div><span className="section-kicker">RESTAURANT SURPLUS · GROUP ORDERS</span><h2>Good food, available near you.</h2><p>Check surplus prices, savings, pickup and food-safety details. Start a group or join one, then submit it for restaurant confirmation.</p></div></div>
    <div className="bb-menu-tools" style={{ gap: 12, flexWrap: 'wrap' }}>
      <label className="bb-search"><Search size={17}/><input aria-label="Search surplus food" placeholder="Search dishes or restaurants" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <label className="bb-sort">Restaurant<select value={restaurantId} onChange={e => setRestaurantId(e.target.value)}><option value="">All restaurants</option>{restaurants.map(([id, restaurant]) => <option value={id} key={id}>{restaurant.name}</option>)}</select></label>
      <label className="bb-sort">Vegetarian<select value={veg} onChange={e => setVeg(e.target.value)}><option value="">Any</option><option value="true">Vegetarian</option><option value="false">Non-vegetarian</option><option value="unknown">Not specified</option></select></label>
      <label className="bb-sort">Max ₹<input type="number" min="1" value={maxPrice} onChange={e => setMaxPrice(e.target.value)} placeholder="Any" style={{ width: 85 }}/></label>
      <label className="bb-sort">Within<select value={radius} onChange={e => setRadius(Number(e.target.value))}><option value="1000">1 km</option><option value="3000">3 km</option><option value="5000">5 km</option><option value="10000">10 km</option><option value="25000">25 km</option></select></label>
      <label className="bb-sort">Sort<select value={sort} onChange={e => setSort(e.target.value)}><option value="recommended">Recommended</option><option value="price">Price</option><option value="discount">Discount</option><option value="distance">Distance</option><option value="deadline">Pickup deadline</option></select></label>
    </div>
    <p className="bb-subbar"><span><MapPin size={14}/> {location?.label || 'Choose a campus location'} · {totalMeals} plates available</span><button className="bb-outline" type="button" onClick={load}><RefreshCw size={14}/> Refresh</button></p>
    {error && <div className="bb-alert" role="alert">{error}</div>}
    {loading ? <div className="bb-loading">Loading current restaurant listings…</div> : listings.length ? <div className="bb-meal-grid">{listings.map(item => {
      const own = item.ownReservation, quantity = quantities[item.id] ?? own?.quantity ?? 1, group = item.group;
      const maxQuantity = Math.min(item.remainingQuantity + (own?.quantity || 0), item.maximumPerStudent || 99);
      const savings = item.originalPrice > item.surplusPrice ? Math.round((item.originalPrice - item.surplusPrice) / item.originalPrice * 100) : 0;
      const canEditReservation = !group || ['OPEN', 'MINIMUM_REACHED'].includes(group.status);
      return <article className="bb-meal bb-surplus-card" key={item.id}>
        <div className="bb-photo">{item.imageUrl ? <img src={item.imageUrl} alt={item.foodName}/> : <div className="bb-surplus-no-img"><Utensils size={32}/></div>}<div className="bb-photo-top"><span className="bb-food-tag bb-surplus-tag">{item.demoSeed ? 'DEMO SAMPLE' : item.vegetarian === true ? <><Leaf size={13}/> VEGETARIAN</> : item.vegetarian === false ? <><Utensils size={13}/> NON-VEG</> : 'SURPLUS'}</span>{savings > 0 && <span className="bb-discount-tag">{savings}% off reference</span>}</div><div className="bb-photo-bottom"><span><MapPin size={12}/>{item.restaurant.locality || item.restaurant.city || item.restaurant.address || 'Restaurant pickup'}</span><span><Clock size={12}/>{dateTime(item.pickupDeadline)}</span></div></div>
        <div className="bb-meal-body"><div className="bb-restaurant">{item.restaurant.name}<span>{item.category}</span></div><h3>{item.foodName}</h3><p>{item.description || 'Restaurant-posted surplus food.'}</p>
          <div className="bb-inventory"><span>{item.remainingQuantity} plates left</span><span>Group minimum <b>{item.minimumQuantity}</b></span></div>
          <div className="bb-prices"><div><b>{rupees(item.surplusPrice)}</b><small>surplus price per plate</small></div>{item.originalPrice && <div><b>{rupees(item.originalPrice)}</b><small>reference price</small></div>}{savings > 0 && <span>Save {rupees(item.originalPrice - item.surplusPrice)}</span>}</div>
          {item.demoSeed && <p role="note"><b>Preview data only.</b> This sample restaurant and food offer are not real and cannot be fulfilled.</p>}
          {item.originalPrice && <small>Reference: {item.originalPriceSource || 'restaurant supplied'}{item.originalPriceCheckedAt ? ` · checked ${dateTime(item.originalPriceCheckedAt)}` : ''}</small>}
          {group && <div className="bb-total" style={{ display: 'block' }}><b>{group.totalReservedQuantity}/{group.minimumQuantity} plates · {group.participantCount} students</b><div role="progressbar" aria-valuenow={group.totalReservedQuantity} aria-valuemin="0" aria-valuemax={group.minimumQuantity}><progress value={group.totalReservedQuantity} max={group.minimumQuantity}/></div><small>Group status: {group.status.replaceAll('_', ' ').toLowerCase()}</small></div>}
          {item.allergens?.length > 0 && <p><b>Allergens:</b> {item.allergens.join(', ')}</p>}
          <p><b>Pickup:</b> {dateTime(item.pickupStartAt)} – {dateTime(item.pickupDeadline)}<br/><b>Safe consumption by:</b> {dateTime(item.safeConsumptionDeadline)}</p>
          <details><summary>Food safety and restaurant details</summary><p>{item.foodSafetyInstructions}</p><small>IndiaRestros restaurant listing · {item.restaurant.address || item.restaurant.city}</small></details>
          <div className="bb-qty-row"><span>Quantity · {rupees(item.surplusPrice * quantity)}</span><div className="bb-stepper"><button type="button" aria-label="Decrease quantity" disabled={quantity <= 1 || !!busy} onClick={() => setQuantities(state => ({ ...state, [item.id]: quantity - 1 }))}><Minus size={15}/></button><b>{quantity}</b><button type="button" aria-label="Increase quantity" disabled={!!busy || quantity >= maxQuantity} onClick={() => setQuantities(state => ({ ...state, [item.id]: quantity + 1 }))}><Plus size={15}/></button></div></div>
          <div className="bb-card-actions"><button className="bb-individual" disabled={!!busy || quantity > maxQuantity || maxQuantity <= 0} onClick={() => orderSolo(item, quantity)}>Order solo</button>{canEditReservation ? <button className="bb-group" disabled={!!busy || quantity > maxQuantity || maxQuantity <= 0} onClick={() => changeReservation(item, quantity)}><Users size={16}/>{group ? own?.quantity ? 'Update group order' : 'Join group order' : 'Start group order'}</button> : <button className="bb-group" disabled><Users size={16}/>Group closed</button>}</div>
          {own && canEditReservation && <button className="bb-outline" disabled={!!busy} onClick={() => changeReservation(item, 0)}>Cancel group reservation</button>}
          {group?.canSubmit && group.id && <button className="btn-primary bb-wide" disabled={!!busy} onClick={() => submit(item)}>{busy === group.id ? 'Submitting…' : 'Submit group for restaurant confirmation'}</button>}
          {group?.status === 'PENDING_RESTAURANT_CONFIRMATION' && <small>Awaiting the restaurant’s decision. No payment has been collected.</small>}
        </div>
      </article>;
    })}</div> : <div className="bb-empty"><Utensils size={26}/><h3>No active restaurant surplus listings</h3><p>There are no genuine surplus listings in this area right now. Check again later or change the location and filters.</p></div>}
  </section>
  </>;
}
