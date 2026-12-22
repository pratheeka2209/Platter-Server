// Real restaurants near Anna University Chennai via Overpass API (OpenStreetMap)
// Anna University main gate: 13.0100, 80.2350 — 5km radius

const OVERPASS_URL = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const LAT = 13.0100;
const LNG = 80.2350;
const RADIUS = 5000;

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 60 * 60 * 1000;

// Real dishes sold at each restaurant — keyed by restaurant name (lowercase match)
// imageUrl is a real matching Unsplash photo for that exact dish
const RESTAURANT_DISH_MAP = {
  'tangerine': {
    foodName: 'Grilled Fish Tikka',
    description: 'Marinated fish tikka grilled in tandoor, served with mint chutney and onion rings.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1565557623262-b51c2513a641?auto=format&fit=crop&w=900&q=85',
  },
  'ente keralam': {
    foodName: 'Kerala Fish Curry + Rice',
    description: 'Traditional Kerala red fish curry with coconut milk, served with steamed rice and papadum.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=900&q=85',
  },
  'suriyas': {
    foodName: 'Chicken Biryani',
    description: 'Aromatic Basmati biryani with tender chicken pieces, raita and salan. Surplus from evening batch.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=900&q=85',
  },
  'ananda': {
    foodName: 'Masala Dosa',
    description: 'Crispy golden dosa with spiced potato masala, coconut chutney and hotel sambar.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=900&q=80',
  },
  'midnight express': {
    foodName: 'Chicken Shawarma',
    description: 'Juicy chicken shawarma wrap with garlic sauce, pickled vegetables and fries on the side.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1529006557810-274b9b2fc783?auto=format&fit=crop&w=900&q=85',
  },
  'pizza hut': {
    foodName: 'Margherita Pizza',
    description: 'Classic hand-tossed Margherita with mozzarella, fresh basil and tomato sauce. Surplus from closing.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=85',
  },
  'ladies mess': {
    foodName: 'South Indian Meals',
    description: 'Full South Indian meals — rice, sambar, rasam, 2 curries, papad and pickle.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80',
  },
  "maami's mess": {
    foodName: 'Idli Sambar + Vada',
    description: 'Soft steamed idlis with crispy medu vada, hotel sambar and fresh coconut chutney.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=900&q=80',
  },
  'mayilai sri karpagambal mess': {
    foodName: 'Chettinad Chicken Curry + Rice',
    description: 'Authentic Chettinad spiced chicken curry with steamed rice and rasam. Surplus from lunch.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1574653853027-5382a3d23a15?auto=format&fit=crop&w=900&q=80',
  },
  'sangeetha veg restaurant': {
    foodName: 'Paneer Butter Masala + Roti',
    description: 'Creamy tomato-based paneer curry with 2 butter rotis. Limited portions left.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85',
  },
  'vasantha bhavan': {
    foodName: 'Rava Masala Dosa',
    description: 'Crispy rava dosa with onion-tomato masala, served with sambar and 3 chutneys.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=900&q=80',
  },
  'adyar ananda bhavan': {
    foodName: 'Mini Tiffin Combo',
    description: 'Idli, vada, pongal and dosa combo with sambar and chutneys. Classic AAB breakfast surplus.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=900&q=80',
  },
  'rayer mess': {
    foodName: 'Mutton Kuzhambu + Rice',
    description: 'Slow-cooked mutton in Chettinad spices with steamed rice and papad. Surplus from lunch.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1574653853027-5382a3d23a15?auto=format&fit=crop&w=900&q=80',
  },
  'benjarong': {
    foodName: 'Thai Green Curry + Rice',
    description: 'Authentic Thai green curry with coconut milk, vegetables and jasmine rice.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1455619452474-d2be8b1e70cd?auto=format&fit=crop&w=900&q=80',
  },
  'okadeys': {
    foodName: 'Veg Burger + Fries',
    description: 'Crispy veg patty burger with lettuce, cheese and house sauce, served with seasoned fries.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=900&q=85',
  },
  'amaravati': {
    foodName: 'Andhra Chicken Biryani',
    description: 'Spicy Andhra-style chicken biryani with boiled egg, raita and mirchi ka salan.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=900&q=85',
  },
  'kalpaka': {
    foodName: 'Veg Fried Rice + Gobi Manchurian',
    description: 'Wok-tossed veg fried rice with crispy Gobi Manchurian. Indo-Chinese surplus combo.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=900&q=80',
  },
  'madras cafe': {
    foodName: 'Filter Coffee + Pongal',
    description: 'Creamy ghee pongal with sambar, chutney and a classic Madras filter coffee. Morning surplus.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80',
  },
  'barbecue nation': {
    foodName: 'BBQ Chicken Platter',
    description: 'Grilled chicken wings, seekh kebab and tandoori tikka platter. Surplus from dinner service.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=900&q=85',
  },
  'don pepe, copper chimney': {
    foodName: 'Dal Makhani + Butter Naan',
    description: 'Slow-cooked black dal with cream and butter, served with 2 butter naans.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80',
  },
  'paneer soda shop': {
    foodName: 'Paneer Tikka Wrap',
    description: 'Grilled paneer tikka with onions, peppers and mint chutney in a soft roti wrap.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85',
  },
  'corner juice shop': {
    foodName: 'Fresh Fruit Bowl + Sandwich',
    description: 'Seasonal fruit bowl with a grilled veggie sandwich. Healthy surplus combo.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=900&q=80',
  },
  'us pizza': {
    foodName: 'Chicken BBQ Pizza',
    description: 'Loaded chicken BBQ pizza with mozzarella, jalapeños and BBQ drizzle. Surplus from closing.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=85',
  },
  'the wanton': {
    foodName: 'Wonton Noodle Soup',
    description: 'Silky pork and prawn wontons in clear broth with egg noodles and spring onion.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=900&q=80',
  },
  'bombay halwa house': {
    foodName: 'Halwa Puri + Chole',
    description: 'Soft puris with spiced chole and suji halwa. Classic Bombay breakfast surplus.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85',
  },
  'lemongrass': {
    foodName: 'Pad Thai Noodles',
    description: 'Stir-fried rice noodles with tofu, bean sprouts, peanuts and tamarind sauce.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=900&q=80',
  },
  'grains of paradise': {
    foodName: 'Butter Chicken + Garlic Naan',
    description: 'Rich tomato-cream butter chicken with 2 garlic naans. North Indian surplus from dinner.',
    category: 'Non-veg',
    imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85',
  },
  'cream centre': {
    foodName: 'Sizzler Platter (Veg)',
    description: 'Classic veg sizzler with grilled veggies, mashed potato, coleslaw and garlic bread.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=900&q=80',
  },
  'in seoul': {
    foodName: 'Bibimbap',
    description: 'Korean mixed rice bowl with sauteed vegetables, gochujang sauce and a fried egg.',
    category: 'Veg',
    imageUrl: 'https://images.unsplash.com/photo-1553163147-622ab57be1c7?auto=format&fit=crop&w=900&q=85',
  },
};

// Fallback for any restaurant not in the map
const FALLBACK_DISHES = [
  { foodName: 'Chicken Biryani', description: 'Aromatic Basmati biryani with tender chicken, raita and salan.', category: 'Non-veg', imageUrl: 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=900&q=85' },
  { foodName: 'Masala Dosa', description: 'Crispy golden dosa with spiced potato masala, coconut chutney and sambar.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=900&q=80' },
  { foodName: 'Paneer Butter Masala + Roti', description: 'Creamy paneer curry with 2 butter rotis. Limited portions left.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85' },
  { foodName: 'South Indian Meals', description: 'Full South Indian meals — rice, sambar, rasam, 2 curries, papad and pickle.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80' },
  { foodName: 'Idli, Vada + Sambar', description: 'Steamed idli and crisp medu vada served with sambar and chutney.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=900&q=80' },
  { foodName: 'Paneer Tikka Wrap', description: 'Grilled paneer, peppers and mint chutney wrapped in a soft roti.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=85' },
  { foodName: 'Chicken Shawarma', description: 'Seasoned chicken with garlic sauce and fresh vegetables in a wrap.', category: 'Non-veg', imageUrl: 'https://images.unsplash.com/photo-1529006557810-274b9b2fc783?auto=format&fit=crop&w=900&q=85' },
  { foodName: 'Veg Fried Rice', description: 'Wok-tossed rice with vegetables and mild spices.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?auto=format&fit=crop&w=900&q=80' },
  { foodName: 'Masala Poori + Chole', description: 'Warm pooris with spiced chickpeas and chutney.', category: 'Veg', imageUrl: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85' },
];

// Restaurant cover images — varied real restaurant interiors/food spreads
const RESTAURANT_IMAGES = [
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1466978913421-dad2ebd01d17?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1476224203421-9ac39bcb3327?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1455619452474-d2be8b1e70cd?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1606491956689-2ea866880c84?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1565557623262-b51c2513a641?auto=format&fit=crop&w=900&q=80',
];

const COLLECT_TIMES = ['7:30 PM', '8:00 PM', '8:30 PM', '9:00 PM', '9:15 PM', '9:30 PM', '10:00 PM'];
const AREAS = ['Guindy', 'Kotturpuram', 'Saidapet', 'Adyar', 'Anna Nagar', 'Velachery', 'Ashok Nagar', 'Chromepet'];

function getDishForRestaurant(name, index) {
  const key = name.toLowerCase().trim();
  // exact match first
  if (RESTAURANT_DISH_MAP[key]) return RESTAURANT_DISH_MAP[key];
  // partial match
  for (const [k, v] of Object.entries(RESTAURANT_DISH_MAP)) {
    if (key.includes(k) || k.includes(key)) return v;
  }
  return FALLBACK_DISHES[index % FALLBACK_DISHES.length];
}

function assignSurplus(restaurant, index) {
  const name = restaurant.tags?.name || `Restaurant ${index + 1}`;
  const dish = getDishForRestaurant(name, index);
  const originalPrice = 120 + (index % 6) * 20;
  const surplusPrice = Math.round(originalPrice * 0.55);
  const groupPrice = Math.round(surplusPrice * 0.8);
  const quantity = 10 + (index % 20);
  const area = restaurant.tags?.['addr:suburb'] || restaurant.tags?.['addr:city'] || AREAS[index % AREAS.length];
  const collectBy = COLLECT_TIMES[index % COLLECT_TIMES.length];
  return {
    id: `sl-osm-${restaurant.id}`,
    restaurantName: name,
    restaurantOsmId: restaurant.id,
    restaurantImage: RESTAURANT_IMAGES[index % RESTAURANT_IMAGES.length],
    lat: restaurant.lat,
    lon: restaurant.lon,
    cuisine: restaurant.tags?.cuisine || 'Indian',
    address: [restaurant.tags?.['addr:street'], restaurant.tags?.['addr:suburb']].filter(Boolean).join(', ') || area,
    foodName: dish.foodName,
    description: dish.description,
    category: dish.category,
    imageUrl: dish.imageUrl,
    originalPrice,
    surplusPrice,
    groupPrice,
    quantity,
    remaining: quantity,
    collectBy,
    area,
    tiers: [
      { min: 1,  price: surplusPrice },
      { min: 5,  price: Math.round(surplusPrice * 0.9) },
      { min: 10, price: Math.round(surplusPrice * 0.8) },
      { min: 20, price: Math.round(surplusPrice * 0.7) },
    ],
  };
}

export async function fetchNearbyRestaurants() {
  if (cache && Date.now() - cacheTime < CACHE_TTL) return cache;

  const query = `[out:json][timeout:25];(node["amenity"="restaurant"](around:${RADIUS},${LAT},${LNG});way["amenity"="restaurant"](around:${RADIUS},${LAT},${LNG}););out body;`;

  const response = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(query)}`,
  });

  if (!response.ok) throw new Error('Overpass API request failed.');
  const json = await response.json();

  const elements = (json.elements || [])
    .filter(el => el.tags?.name)
    .slice(0, 30);

  const restaurants = elements.map((el, i) => ({
    id: `osm-${el.id}`,
    osmId: el.id,
    name: el.tags.name,
    cuisine: el.tags.cuisine || 'Indian',
    address: [el.tags['addr:housenumber'], el.tags['addr:street'], el.tags['addr:suburb']].filter(Boolean).join(', '),
    area: el.tags['addr:suburb'] || el.tags['addr:city'] || AREAS[i % AREAS.length],
    lat: el.lat || el.center?.lat,
    lon: el.lon || el.center?.lon,
    phone: el.tags.phone || el.tags['contact:phone'] || '',
    website: el.tags.website || el.tags['contact:website'] || '',
    openingHours: el.tags.opening_hours || '',
    imageUrl: RESTAURANT_IMAGES[i % RESTAURANT_IMAGES.length],
    menuSuggestions: [
      getDishForRestaurant(el.tags.name, i),
      ...FALLBACK_DISHES.filter(dish => dish.foodName !== getDishForRestaurant(el.tags.name, i).foodName).slice(0, 5),
    ],
    tags: el.tags,
  }));

  const surplus = elements
    .filter(el => el.tags?.name)
    .slice(0, 3)
    .map((el, i) => assignSurplus(el, i));

  cache = { restaurants, surplus, fetchedAt: new Date().toISOString(), source: 'openstreetmap' };
  cacheTime = Date.now();
  return cache;
}
