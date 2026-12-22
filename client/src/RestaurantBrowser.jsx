import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, MapPin, Phone, Search, Utensils, X, Minus, Plus } from 'lucide-react';
import './restaurant-browser.css';

const DEFAULT_LOCATION = { lat: 13.0100, lon: 80.2350, label: 'Anna University, Chennai' };
const RESTAURANT_PHOTOS = [
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1466978913421-dad2ebd01d17?auto=format&fit=crop&w=900&q=80',
];
const fallbackRestaurantPhoto = id => RESTAURANT_PHOTOS[[...String(id)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % RESTAURANT_PHOTOS.length];
const money = value => `₹${Number(value).toLocaleString('en-IN')}`;
const pickArray = value => {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['restaurants', 'hits', 'results', 'items', 'data', 'places', 'dishes']) {
    if (Array.isArray(value[key])) return value[key];
    if (value[key] && typeof value[key] === 'object') {
      const nested = pickArray(value[key]);
      if (nested.length) return nested;
    }
  }
  return [];
};
const unwrap = item => item?.restaurant || item?.hit || item;
const normalizeRestaurant = hit => {
  const item = unwrap(hit);
  const id = item?.id ?? item?.restaurant_id ?? item?.restaurantId;
  const address = item?.address;
  const photo = item?.photo || item?.photo_url || item?.image_url || item?.image || item?.cover_image || item?.photos?.[0]?.url || item?.photos?.[0]?.thumb || '';
  const phone = item?.phone || item?.phones?.[0]?.v || '';
  return {
    ...item,
    id: id == null ? '' : String(id),
    name: item?.name || item?.restaurant_name || 'Restaurant',
    cuisines: Array.isArray(item?.cuisines) ? item.cuisines : item?.cuisine ? [item.cuisine] : [],
    locality: item?.locality || item?.area || '',
    address: typeof address === 'string' ? address : address?.formatted || address?.label || Object.values(address || {}).filter(value => typeof value === 'string').join(', '),
    photo,
    phone,
    menuCount: Number.isFinite(Number(item?.menu_items)) ? Number(item.menu_items) : 0,
    distance: Number.isFinite(Number(item?.dist_m)) ? Number(item.dist_m) : null,
    open: typeof item?.open_now === 'boolean' ? item.open_now : null,
  };
};
function flattenMenu(value, output = [], sectionName = 'Menu') {
  if (Array.isArray(value)) { value.forEach(item => flattenMenu(item, output, sectionName)); return output; }
  if (!value || typeof value !== 'object') return output;
  const item = value.item || (value.dish && typeof value.dish === 'object' ? value.dish : value);
  const hasChildren = ['items', 'menu_items', 'menuItems', 'dishes', 'sections', 'categories', 'subcategories'].some(key => Array.isArray(item[key]));
  if ((item.name || item.dish_name) && !hasChildren && (item.price !== undefined || item.price_inr !== undefined || item.dish || item.menu_item_id)) {
    const menuItemId = item.id ?? item.menu_item_id ?? item.dish_id ?? item.item_id ?? item.dish;
    output.push({
      ...item,
      id: `${sectionName}:${item.id ?? item.menu_item_id ?? item.dish ?? output.length}`,
      menuItemId: menuItemId == null ? '' : String(menuItemId),
      name: item.name || item.dish_name,
      description: item.description || item.desc || '',
      price: item.price ?? item.price_inr ?? null,
      veg: typeof item.veg === 'boolean' ? item.veg : typeof item.is_veg === 'boolean' ? item.is_veg : null,
      section: sectionName,
    });
    return output;
  }
  if (Array.isArray(value.sections) || Array.isArray(value.categories)) {
    for (const section of value.sections || value.categories) flattenMenu(section, output, section.name || section.title || sectionName);
    return output;
  }
  if (Array.isArray(value.items) || Array.isArray(value.menu_items) || Array.isArray(value.menuItems) || Array.isArray(value.dishes)) {
    for (const entries of [value.items, value.menu_items, value.menuItems, value.dishes]) if (Array.isArray(entries)) flattenMenu(entries, output, value.name || sectionName);
    return output;
  }
  for (const key of ['data', 'menu']) {
    if (value[key]) flattenMenu(value[key], output, value.name || sectionName);
  }
  return output;
}

export default function RestaurantBrowser({ api, token, location = DEFAULT_LOCATION, onNavigate, onReviewOrder, orderDraft }) {
  const [restaurants, setRestaurants] = useState([]);
  const [query, setQuery] = useState('');
  const [radius, setRadius] = useState(5000);
  const [selected, setSelected] = useState(null);
  const [menu, setMenu] = useState([]);
  const [menuFilter, setMenuFilter] = useState('');
  const [cart, setCart] = useState({});
  const [showUnlistedMenus, setShowUnlistedMenus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nextOffset, setNextOffset] = useState(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [error, setError] = useState('');
  const restaurantRequestId = useRef(0);

  const request = async path => {
    const response = await fetch(`${api}/indiarestros${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Restaurant data is unavailable.');
    return body;
  };
  const loadRestaurants = async (search = query, place = location, radiusValue = radius, offset = 0, append = false) => {
    const requestId = ++restaurantRequestId.current;
    setLoading(true); setError('');
    if (!append) { setVisibleCount(9); setNextOffset(null); }
    try {
      const params = new URLSearchParams({ radius_m: radiusValue, limit: 50, offset });
      const hasLat = place?.lat !== undefined && place?.lat !== null;
      const hasLon = place?.lon !== undefined && place?.lon !== null;
      if (hasLat !== hasLon) throw new Error('Choose a valid location with both latitude and longitude.');
      if (hasLat && (!Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon)) || Number(place.lat) < -90 || Number(place.lat) > 90 || Number(place.lon) < -180 || Number(place.lon) > 180)) {
        throw new Error('Choose a valid location before searching for restaurants.');
      }
      if (hasLat && hasLon) {
        params.set('lat', place.lat); params.set('lon', place.lon);
      }
      if (place.near) params.set('near', place.near);
      if (search.trim()) params.set('q', search.trim());
      if (place.city) params.set('city', place.city);
      if (place.locality) params.set('locality', place.locality);
      if (!hasLat && !place.near && !place.city && !place.locality) throw new Error('Choose a valid location before searching for restaurants.');
      const data = await request(`/restaurants?${params}`);
      if (requestId !== restaurantRequestId.current) return;
      const rows = pickArray(data).map(normalizeRestaurant).filter(item => item.id)
        .sort((a, b) => (b.menuCount > 0) - (a.menuCount > 0) || (a.distance ?? Infinity) - (b.distance ?? Infinity));
      setRestaurants(current => append ? [...current, ...rows] : rows);
      setNextOffset(data?.next_offset ?? data?.nextOffset ?? null);
    } catch (e) {
      if (requestId === restaurantRequestId.current) { setRestaurants([]); setError(e.message); }
    } finally { if (requestId === restaurantRequestId.current) setLoading(false); }
  };

  useEffect(() => {
    setSelected(null); setMenu([]); setCart({});
    loadRestaurants('', location);
  }, [api, token, location.lat, location.lon, location.near, location.city, location.locality, location.label]);

  async function openRestaurant(restaurant) {
    setSelected(restaurant); setMenu([]); setMenuFilter(''); setCart({}); setMenuLoading(true); setError('');
    try {
      const [details, menuData] = await Promise.all([
        request(`/restaurants/${encodeURIComponent(restaurant.id)}`),
        request(`/restaurants/${encodeURIComponent(restaurant.id)}/menu?limit=60`),
      ]);
      const detail = normalizeRestaurant(unwrap(details));
      const fullRestaurant = { ...restaurant, ...detail };
      setSelected({ ...fullRestaurant, photo: fullRestaurant.photo || restaurant.photo || fallbackRestaurantPhoto(restaurant.id) });
      const items = flattenMenu(menuData);
      setMenu(items);
      if (orderDraft?.restaurant?.id === restaurant.id) {
        const restored = {};
        for (const selectedItem of orderDraft.items || []) {
          const menuItem = items.find(item => item.menuItemId && item.menuItemId === String(selectedItem.menuItemId));
          if (menuItem) restored[menuItem.id] = selectedItem.quantity;
        }
        setCart(restored);
      }
    } catch (e) { setError(e.message); }
    finally { setMenuLoading(false); }
  }

  const [visibleCount, setVisibleCount] = useState(9);
  const menuReadyRestaurants = useMemo(() => restaurants.filter(restaurant => showUnlistedMenus || restaurant.menuCount > 0), [restaurants, showUnlistedMenus]);
  const visibleRestaurants = useMemo(() => menuReadyRestaurants.slice(0, visibleCount), [menuReadyRestaurants, visibleCount]);
  const menuGroups = useMemo(() => {
    const filter = menuFilter.trim().toLowerCase();
    return menu.filter(item => !filter || `${item.name} ${item.description} ${item.section}`.toLowerCase().includes(filter))
      .reduce((groups, item) => { (groups[item.section] ||= []).push(item); return groups; }, {});
  }, [menu, menuFilter]);
  const cartItems = useMemo(() => menu.filter(item => cart[item.id] > 0 && Number.isFinite(Number(item.price)) && item.price !== null).map(item => ({ ...item, quantity: cart[item.id] })), [menu, cart]);
  const cartTotal = cartItems.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);
  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const changeCart = (item, delta) => setCart(current => {
    const quantity = Math.max(0, Math.min(99, (current[item.id] || 0) + delta));
    return { ...current, [item.id]: quantity };
  });
  const address = selected?.address || [selected?.locality, selected?.city].filter(Boolean).join(', ');

  return <section className="restaurant-browser section-block" aria-labelledby="restaurant-browser-title">
    <div className="section-heading"><div><span className="section-kicker">RESTAURANT DISCOVERY · INDIARESTROS</span><h2 id="restaurant-browser-title">Browse restaurants and menus.</h2></div></div>
    <div className="ir-controls">
      <form className="ir-search" onSubmit={event => { event.preventDefault(); loadRestaurants(); }}><Search size={16}/><input aria-label="Search nearby restaurants" placeholder="Search restaurant or cuisine" value={query} onChange={event => setQuery(event.target.value)}/><button type="submit" disabled={loading}>Search</button></form>
      <label className="ir-radius">Within <select value={radius} onChange={event => { const next = Number(event.target.value); setRadius(next); loadRestaurants(query, location, next); }}><option value={1000}>1 km</option><option value={3000}>3 km</option><option value={5000}>5 km</option><option value={10000}>10 km</option></select></label>
    </div>
    <p className="ir-location-caption"><MapPin size={13}/>{location.label} · live listings via IndiaRestros</p>
    <label className="ir-unlisted-toggle"><input type="checkbox" checked={showUnlistedMenus} onChange={event=>{setShowUnlistedMenus(event.target.checked);setVisibleCount(9)}}/> Include restaurants without a listed menu</label>
    {error && <p className="restaurant-loading" role="alert">{error}</p>}
    {loading && <p className="restaurant-loading">Loading nearby restaurants…</p>}
    {!loading && !error && visibleRestaurants.length === 0 && <p className="restaurant-loading">{restaurants.length && !showUnlistedMenus?'No nearby restaurants have a menu listed yet. Turn on “Include restaurants without a listed menu” to browse all nearby places.':'No restaurants found in this area. Try a larger radius or another place.'}</p>}
    {!loading && visibleRestaurants.length > 0 && <div className="osm-restaurant-grid ir-restaurant-grid">{visibleRestaurants.map((restaurant,index) => <button type="button" key={restaurant.id} className="osm-rest-card ir-rest-card" onClick={() => openRestaurant(restaurant)}>
      <div className="osm-rest-photo"><img src={restaurant.photo || fallbackRestaurantPhoto(restaurant.id)} alt={restaurant.photo ? `${restaurant.name} restaurant` : 'Illustrative restaurant photo'} onError={event=>{event.currentTarget.src=fallbackRestaurantPhoto(restaurant.id)}}/><span className="ir-live-badge">{restaurant.menuCount>0?`${restaurant.menuCount} MENU ITEMS`:'MENU NOT LISTED'}</span></div>
      <div className="osm-rest-body"><h4>{restaurant.name}</h4><p className="osm-rest-cuisine">{restaurant.cuisines.join(', ') || restaurant.kind || 'Restaurant'}</p><div className="osm-rest-meta"><span><MapPin size={11}/>{restaurant.locality || restaurant.city || 'Chennai'}</span>{restaurant.distance !== null && <span>{(restaurant.distance / 1000).toFixed(1)} km</span>}{restaurant.open !== null && <span>{restaurant.open ? 'Open now' : 'Closed now'}</span>}</div><small>{restaurant.cost_for_two ? `₹${restaurant.cost_for_two} for two` : 'Menu and prices vary'} · View menu <ArrowRight size={12}/></small></div>
    </button>)}</div>}
    {!loading && (menuReadyRestaurants.length > visibleCount || nextOffset !== null) && <button className="ir-load-more" type="button" onClick={()=>menuReadyRestaurants.length > visibleCount?setVisibleCount(count=>count+9):loadRestaurants(query,location,radius,nextOffset,true)}>{menuReadyRestaurants.length > visibleCount?'Show more restaurants':'Load more restaurants'} <ArrowRight size={15}/></button>}
    <p className="restaurant-demo-notice" role="note">Restaurant and menu information is supplied by IndiaRestros. Menu listings do not confirm current stock or surplus availability.</p>
    {selected && <div className="ir-menu-overlay" onMouseDown={event => event.target === event.currentTarget && setSelected(null)}><section className="ir-menu-panel" role="dialog" aria-modal="true" aria-label={`${selected.name} menu`}>
      <button className="osm-menu-close" onClick={() => setSelected(null)} aria-label="Close menu"><X size={20}/></button><div className="ir-panel-hero">{selected.photo&&<img src={selected.photo} alt="" onError={event=>{event.currentTarget.style.display='none'}}/>}<div><span className="section-kicker">RESTAURANT MENU</span><h2>{selected.name}</h2><p className="ir-detail-line"><MapPin size={14}/>{address || 'Address not provided'}{selected.phone && <a href={`tel:${selected.phone}`}><Phone size={14}/>{selected.phone}</a>}</p></div></div>
      {menuLoading ? <p className="restaurant-loading">Loading this restaurant’s menu…</p> : <>
        <div className="ir-menu-heading"><div><span className="section-kicker">RESTAURANT MENU</span><h3>{menu.length} menu {menu.length === 1 ? 'item' : 'items'}</h3></div><label className="ir-menu-filter"><Search size={14}/><input placeholder="Search this menu" value={menuFilter} onChange={event=>setMenuFilter(event.target.value)}/></label></div>
        {menu.length ? <div className="ir-menu-sections">{Object.entries(menuGroups).map(([section,items])=><section key={section}><h4>{section}</h4>{items.map((item,index)=><article className="ir-menu-item" key={item.id||`${section}-${index}`}><div className="ir-menu-item-copy"><b>{item.name}</b>{item.description&&<p>{item.description}</p>}<small>{item.veg===true?'Vegetarian':item.veg===false?'Non-vegetarian':'Diet type not listed'} · Surplus status not reported</small></div><div className="ir-menu-item-purchase">{item.price!==null&&Number.isFinite(Number(item.price))?<><strong>{money(item.price)}</strong>{cart[item.id]?<div className="ir-quantity"><button type="button" aria-label={`Remove one ${item.name}`} onClick={()=>changeCart(item,-1)}><Minus size={13}/></button><b>{cart[item.id]}</b><button type="button" aria-label={`Add one ${item.name}`} onClick={()=>changeCart(item,1)}><Plus size={13}/></button></div>:<button type="button" className="ir-add-button" onClick={()=>changeCart(item,1)}>ADD</button>}</>:<small>Price not listed</small>}</div></article>)}</section>)}</div> : <div className="ir-no-menu"><Utensils size={24}/><b>No menu is listed for this restaurant yet.</b><span>IndiaRestros has not supplied dishes or prices for this listing.</span></div>}
      </>}
      {!menuLoading && cartCount>0 && <div className="ir-cart-bar"><div><b>{cartCount} item{cartCount===1?'':'s'} · {money(cartTotal)}</b><small>Listed menu prices · availability not confirmed</small></div><button type="button" onClick={() => onReviewOrder?.({ restaurant: selected, items: cartItems })}>Review order <ArrowRight size={15}/></button></div>}
      {!menuLoading && <button type="button" className="ir-context-action" onClick={() => { setSelected(null); onNavigate?.({ restaurant: selected, menu }, 'restaurant'); }}>Carry restaurant details to BatchBite <ArrowRight size={15}/></button>}
    </section></div>}
  </section>;
}
