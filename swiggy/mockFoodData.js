const restaurants = [
  {
    id: 'mock-rest-spice',
    name: 'Campus Spice Kitchen',
    cuisines: ['North Indian', 'Mughlai'],
    avgRating: 4.3,
    totalRatings: '1.2K+',
    costForTwo: '₹350 for two',
    areaName: 'North Campus',
    distanceKm: 1.4,
    deliveryTimeMinutes: 28,
    deliveryTimeRange: '25-30 mins',
    veg: false,
    offer: 'Mock offer: 10% off',
    imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=600&q=80',
    availabilityStatus: 'OPEN'
  },
  {
    id: 'mock-rest-banyan',
    name: 'Banyan Bowl Kitchen',
    cuisines: ['South Indian', 'Vegetarian'],
    avgRating: 4.5,
    totalRatings: '860+',
    costForTwo: '₹280 for two',
    areaName: 'Library Road',
    distanceKm: 0.8,
    deliveryTimeMinutes: 22,
    deliveryTimeRange: '20-25 mins',
    veg: true,
    offer: 'Mock offer: Free delivery',
    imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=600&q=80',
    availabilityStatus: 'OPEN'
  },
  {
    id: 'mock-rest-riverstone',
    name: 'Riverstone Dosa Demo',
    cuisines: ['South Indian', 'Snacks'],
    avgRating: 4.1,
    totalRatings: '540+',
    costForTwo: '₹240 for two',
    areaName: 'East Gate',
    distanceKm: 2.2,
    deliveryTimeMinutes: 35,
    deliveryTimeRange: '30-40 mins',
    veg: true,
    imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=600&q=80',
    availabilityStatus: 'CLOSED',
    nextOpenTime: '9:00 AM tomorrow'
  }
];

const menus = {
  'mock-rest-spice': [
    {
      title: 'Biryani and Rice',
      categoryId: 'mock-category-spice-rice',
      totalItems: 2,
      hasMoreItems: false,
      items: [
        { id: 'mock-item-chicken-biryani', name: 'Chicken Dum Biryani', description: 'Mock menu item with fragrant rice and spices.', price: 249, inStock: 12, isVeg: false, isBestseller: true, rating: '4.4', imageUrl: 'https://images.unsplash.com/photo-1563379091339-03246963d96c?w=500&q=80', hasVariants: true, hasAddons: true, priceModel: 'combination', variations: [{ name: 'Half', price: 179, isVeg: false, id: 'mock-variation-chicken-half', groupId: 'mock-group-biryani-size', default: 1, inStock: 12 }, { name: 'Full', price: 289, isVeg: false, id: 'mock-variation-chicken-full', groupId: 'mock-group-biryani-size', default: 0, inStock: 0 }], addons: [{ groupId: 'mock-group-biryani-sides', groupName: 'Add-ons', minAddons: 0, maxAddons: 2, choices: [{ id: 'mock-addon-raita', name: 'Extra Raita', price: 25 }, { id: 'mock-addon-salan', name: 'Salan', price: 20 }] }] },
        { id: 'mock-item-paneer-rice', name: 'Paneer Pulao Bowl', description: 'Mock vegetarian rice bowl.', price: 189, inStock: 8, isVeg: true, isBestseller: false, rating: '4.2', imageUrl: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?w=500&q=80', hasVariants: false, hasAddons: false }
      ]
    },
    {
      title: 'Curries',
      categoryId: 'mock-category-spice-curries',
      totalItems: 2,
      hasMoreItems: false,
      items: [
        { id: 'mock-item-paneer-makhani', name: 'Paneer Makhani', description: 'Mock paneer curry with a creamy tomato gravy.', price: 219, inStock: 10, isVeg: true, isBestseller: true, rating: '4.5', imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=500&q=80', hasVariants: false, hasAddons: false },
        { id: 'mock-item-dal-tadka', name: 'Dal Tadka', description: 'Mock lentil curry.', price: 159, inStock: 15, isVeg: true, isBestseller: false, rating: '4.1', hasVariants: false, hasAddons: false }
      ]
    }
  ],
  'mock-rest-banyan': [
    {
      title: 'South Indian Meals',
      categoryId: 'mock-category-banyan-meals',
      totalItems: 2,
      hasMoreItems: false,
      items: [
        { id: 'mock-item-mini-idli', name: 'Mini Idli Sambar', description: 'Mock steamed idlis served with sambar.', price: 129, inStock: 18, isVeg: true, isBestseller: true, rating: '4.6', imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=500&q=80', hasVariants: false, hasAddons: false },
        { id: 'mock-item-veg-thali', name: 'South Indian Veg Thali', description: 'Mock lunch thali with rice and sides.', price: 199, inStock: 9, isVeg: true, isBestseller: false, rating: '4.3', hasVariants: false, hasAddons: false }
      ]
    },
    {
      title: 'Dosa',
      categoryId: 'mock-category-banyan-dosa',
      totalItems: 2,
      hasMoreItems: false,
      items: [
        { id: 'mock-item-masala-dosa', name: 'Masala Dosa', description: 'Mock crisp dosa with potato masala.', price: 149, inStock: 14, isVeg: true, isBestseller: true, rating: '4.5', imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=500&q=80', hasVariants: false, hasAddons: false },
        { id: 'mock-item-rava-dosa', name: 'Rava Dosa', description: 'Mock semolina dosa.', price: 169, inStock: 7, isVeg: true, isBestseller: false, rating: '4.2', hasVariants: false, hasAddons: false }
      ]
    }
  ],
  'mock-rest-riverstone': [
    {
      title: 'Dosa and Uttapam',
      categoryId: 'mock-category-riverstone-dosa',
      totalItems: 2,
      hasMoreItems: false,
      items: [
        { id: 'mock-item-onion-uttapam', name: 'Onion Uttapam', description: 'Mock uttapam topped with onion.', price: 139, inStock: 0, isVeg: true, isBestseller: false, rating: '4.0', hasVariants: false, hasAddons: false },
        { id: 'mock-item-plain-dosa', name: 'Plain Dosa', description: 'Mock plain dosa.', price: 99, inStock: 0, isVeg: true, isBestseller: false, rating: '4.1', hasVariants: false, hasAddons: false }
      ]
    }
  ]
};

const officialLocationSchema = {
  oneOf: [
    { required: ['addressId'] },
    { required: ['latitude', 'longitude'], not: { required: ['addressId'] } }
  ]
};

export const mockFoodTools = [
  {
    name: 'get_addresses',
    description: 'List illustrative mock delivery addresses. These are not real Swiggy addresses.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'number', minimum: 1 },
        pageSize: { type: 'number', minimum: 1, maximum: 10 },
        explicitAddressId: { type: 'string' },
        selectedAddressId: { type: 'string' },
        latitude: { type: 'number' },
        longitude: { type: 'number' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'search_restaurants',
    description: 'Search for restaurants for food delivery. Mock data is illustrative and not live Swiggy availability.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1 },
        addressId: { type: 'string' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        offset: { type: 'number', minimum: 0 },
        filters: { type: 'array', items: { type: 'string' } },
        sortKey: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_restaurant_menu',
    description: 'Get a restaurant menu and restaurant details. Mock data is illustrative.',
    inputSchema: {
      type: 'object',
      required: ['restaurantId'],
      properties: {
        restaurantId: { type: 'string' },
        addressId: { type: 'string' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        page: { type: 'number', minimum: 1 },
        pageSize: { type: 'number', minimum: 1, maximum: 8 }
      },
      allOf: [officialLocationSchema],
      additionalProperties: false
    }
  },
  {
    name: 'search_menu',
    description: 'Search food menu dishes. Mock data is illustrative and not live Swiggy availability.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1 },
        addressId: { type: 'string' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        restaurantIdOfAddedItem: { type: 'string' },
        vegFilter: { type: 'number', enum: [0, 1] },
        offset: { type: 'number', minimum: 0 }
      },
      additionalProperties: false
    }
  },
  {
    name: 'update_food_cart',
    description: 'Update the mock Food cart for this MCP session. Mock data is illustrative and not live Swiggy cart data.',
    inputSchema: {
      type: 'object',
      required: ['restaurantId', 'cartItems'],
      properties: {
        restaurantId: { type: 'string' },
        restaurantName: { type: 'string' },
        addressId: { type: 'string' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        cutleryOptIn: { type: 'boolean' },
        cartItems: {
          type: 'array',
          items: {
            type: 'object',
            required: ['menu_item_id', 'quantity'],
            properties: {
              menu_item_id: { type: 'string' },
              quantity: { type: 'number', minimum: 1 },
              variants: { type: 'array', items: { $ref: '#/$defs/selection' } },
              variantsV2: { type: 'array', items: { $ref: '#/$defs/selection' } },
              addons: { type: 'array', items: { $ref: '#/$defs/addon' } }
            },
            additionalProperties: false
          }
        }
      },
      $defs: {
        selection: {
          type: 'object',
          properties: {
            group_id: { type: 'string' },
            variation_id: { type: 'string' }
          },
          required: ['group_id', 'variation_id'],
          additionalProperties: false
        },
        addon: {
          type: 'object',
          properties: {
            group_id: { type: 'string' },
            id: { type: 'string' },
            quantity: { type: 'number', minimum: 1 }
          },
          required: ['group_id', 'id'],
          additionalProperties: false
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_food_cart',
    description: 'Read the mock Food cart for this MCP session. Mock data is illustrative and not live Swiggy cart data.',
    inputSchema: {
      type: 'object',
      required: ['addressId'],
      properties: {
        addressId: { type: 'string' },
        restaurantName: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_food_orders',
    description: 'Read illustrative mock Swiggy Food order history for this mock MCP session.',
    inputSchema: {
      type: 'object',
      required: ['addressId'],
      properties: {
        addressId: { type: 'string' },
        activeOnly: { type: 'boolean' },
        orderCount: { type: 'number', maximum: 15 }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_food_order_details',
    description: 'Read illustrative mock details for a Swiggy Food order in this mock MCP session.',
    inputSchema: {
      type: 'object',
      required: ['orderId'],
      properties: {
        orderId: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'track_food_order',
    description: 'Read illustrative mock tracking for Swiggy Food orders in this mock MCP session.',
    inputSchema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_food_delivery_status',
    description: 'Read illustrative mock delivery status for a Swiggy Food order in this mock MCP session.',
    inputSchema: {
      type: 'object',
      required: ['orderId'],
      properties: {
        orderId: { type: 'string' }
      },
      additionalProperties: false
    }
  }
];

function hasMockLocation(args) {
  return Boolean(args.addressId) ||
    (Number.isFinite(args.latitude) && Number.isFinite(args.longitude));
}

function failure(message) {
  return { success: false, error: { message } };
}

function queryMatches(query, values) {
  const needle = query.trim().toLowerCase();
  return !needle || ['popular restaurants', 'restaurants', 'food'].includes(needle) ||
    values.filter(Boolean).some(value => String(value).toLowerCase().includes(needle));
}

function runRestaurantSearch(args) {
  if (typeof args.query !== 'string' || !args.query.trim()) {
    return failure('query is required.');
  }
  if ((args.filters?.length || 0) > 0 || args.sortKey) {
    return failure('This mock response advertises no filter tokens or sort keys.');
  }
  const matches = restaurants.filter(restaurant =>
    queryMatches(args.query, [
      restaurant.name,
      restaurant.areaName,
      ...restaurant.cuisines,
      ...(menus[restaurant.id] || []).flatMap(category => category.items.map(item => item.name))
    ])
  );
  const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0;
  const pageSize = 2;
  const page = matches.slice(offset, offset + pageSize);
  const nextOffset = offset + page.length;
  return {
    success: true,
    data: {
      restaurants: page,
      dishes: [],
      nextOffset: nextOffset < matches.length ? nextOffset : undefined,
      query: args.query,
      totalRestaurants: matches.length,
      hasMore: nextOffset < matches.length
    },
    message: 'Illustrative mock results only; not live Swiggy restaurant data.'
  };
}

function runRestaurantMenu(args) {
  if (typeof args.restaurantId !== 'string' || !args.restaurantId) {
    return failure('restaurantId is required.');
  }
  if (!hasMockLocation(args)) {
    return failure('Provide addressId or both latitude and longitude.');
  }
  const restaurant = restaurants.find(item => item.id === args.restaurantId);
  if (!restaurant) return failure('Restaurant not found in the mock catalogue.');

  const allCategories = menus[restaurant.id] || [];
  const pageSize = Math.min(8, Math.max(1, Number(args.pageSize) || 5));
  const page = Math.max(1, Number(args.page) || 1);
  const start = (page - 1) * pageSize;
  const categories = allCategories.slice(start, start + pageSize).map(category => ({
    ...category,
    items: category.items.map(({ id, name, description, price, inStock, isVeg, isBestseller, rating, imageUrl, hasVariants, hasAddons }) => ({
      id, name, description, price, inStock, isVeg, isBestseller, rating, imageUrl, hasVariants, hasAddons
    }))
  }));
  return {
    success: true,
    data: {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: 'Mock City',
        areaName: restaurant.areaName,
        cuisines: restaurant.cuisines,
        avgRating: restaurant.avgRating,
        avgRatingString: restaurant.avgRating.toFixed(1),
        totalRatingsString: restaurant.totalRatings,
        costForTwoMessage: restaurant.costForTwo,
        isOpen: restaurant.availabilityStatus === 'OPEN',
        deliveryTime: restaurant.deliveryTimeMinutes,
        slaString: restaurant.deliveryTimeRange,
        address: `${restaurant.areaName}, Mock City`,
        imageUrl: restaurant.imageUrl
      },
      categories,
      totalCategories: allCategories.length,
      page,
      pageSize,
      hasMore: start + categories.length < allCategories.length
    },
    message: 'Illustrative mock menu only; not live Swiggy menu data.'
  };
}

function allDishes() {
  return restaurants.flatMap(restaurant =>
    (menus[restaurant.id] || []).flatMap(category =>
      category.items.map(item => ({
        name: item.name,
        price: item.price,
        isVeg: item.isVeg,
        menu_item_id: item.id,
        inStock: item.inStock,
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
        imageUrl: item.imageUrl,
        rating: item.rating,
        hasVariants: item.hasVariants,
        hasAddons: item.hasAddons,
        ...(item.priceModel ? { priceModel: item.priceModel } : {}),
        ...(item.variations ? { variations: item.variations } : {}),
        ...(item.variantsV2 ? { variantsV2: item.variantsV2 } : {}),
        ...(item.addons ? { addons: item.addons } : {})
      }))
    )
  );
}

function runDishSearch(args) {
  if (typeof args.query !== 'string' || !args.query.trim()) {
    return failure('query is required.');
  }
  const matches = allDishes().filter(dish =>
    queryMatches(args.query, [dish.name, dish.restaurant_name]) &&
    (!args.restaurantIdOfAddedItem || dish.restaurant_id === args.restaurantIdOfAddedItem) &&
    (args.vegFilter !== 1 || dish.isVeg)
  );
  const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0;
  const pageSize = 10;
  const items = matches.slice(offset, offset + pageSize);
  const nextOffset = offset + items.length;
  return {
    success: true,
    data: {
      items,
      query: args.query,
      restaurantIdOfAddedItem: args.restaurantIdOfAddedItem,
      totalItems: matches.length,
      hasMore: nextOffset < matches.length,
      nextOffset: nextOffset < matches.length ? nextOffset : undefined
    },
    message: 'Illustrative mock dish results only; not live Swiggy menu data.'
  };
}

function selectedVariants(item, args) {
  const isV2 = Array.isArray(item.variantsV2);
  const property = isV2 ? 'variantsV2' : 'variants';
  const otherProperty = isV2 ? 'variants' : 'variantsV2';
  const selections = args[otherProperty] || [];
  if (selections.length) return null;
  const selected = args[property] || [];
  const available = isV2
    ? item.variantsV2.flatMap(group => group.variations.map(option => ({ ...option, groupId: group.groupId })))
    : item.variations || [];
  if (item.hasVariants && selected.length === 0) return null;
  const resolved = [];
  for (const selection of selected) {
    const option = available.find(candidate =>
      candidate.groupId === selection.group_id && candidate.id === selection.variation_id
    );
    if (!option) return null;
    resolved.push(option);
  }
  return resolved;
}

function runUpdateFoodCart(args, transport) {
  if (typeof args.restaurantId !== 'string' || !Array.isArray(args.cartItems)) {
    return failure('restaurantId and cartItems are required.');
  }
  const restaurant = restaurants.find(item => item.id === args.restaurantId);
  if (!restaurant || restaurant.availabilityStatus !== 'OPEN') return failure('Restaurant is not available.');
  if (args.addressId === undefined && (args.latitude === undefined || args.longitude === undefined) &&
      (args.latitude !== undefined || args.longitude !== undefined)) {
    return failure('Provide both latitude and longitude.');
  }

  const dishes = allDishes();
  const itemQuantities = new Map();
  const cartItems = [];
  for (const requested of args.cartItems) {
    const item = dishes.find(dish =>
      dish.menu_item_id === requested.menu_item_id && dish.restaurant_id === args.restaurantId
    );
    const quantity = Number(requested.quantity);
    if (!item || !Number.isSafeInteger(quantity) || quantity <= 0 ||
        !Number.isSafeInteger(item.inStock) || item.inStock <= 0) {
      return failure('A cart item is unavailable or has invalid quantity.');
    }
    const variants = selectedVariants(item, requested);
    if (variants === null) return failure('A cart item has invalid or incomplete variant selections.');
    const addons = requested.addons || [];
    const resolvedAddons = [];
    for (const addon of addons) {
      const group = (item.addons || []).find(candidate => candidate.groupId === addon.group_id);
      const choice = group?.choices.find(candidate => candidate.id === addon.id);
      const addonQuantity = Number(addon.quantity ?? 1);
      if (!choice || !Number.isSafeInteger(addonQuantity) || addonQuantity <= 0) {
        return failure('A cart item has an invalid add-on selection.');
      }
      resolvedAddons.push({ ...choice, groupId: group.groupId, quantity: addonQuantity });
    }
    for (const group of item.addons || []) {
      const selectedCount = resolvedAddons.filter(addon => addon.groupId === group.groupId).length;
      if (selectedCount < (group.minAddons || 0) ||
          (group.maxAddons > 0 && selectedCount > group.maxAddons)) {
        return failure('A cart item does not meet its add-on selection limits.');
      }
    }

    const aggregateQuantity = (itemQuantities.get(item.menu_item_id) || 0) + quantity;
    if (aggregateQuantity > item.inStock) return failure('Cart quantity exceeds current stock.');
    itemQuantities.set(item.menu_item_id, aggregateQuantity);

    let unitPrice = Number(item.price);
    const selectedVariantPrice = variants.reduce((sum, option) => sum + Number(option.price || 0), 0);
    if (item.priceModel === 'combination' && variants.length) unitPrice = Number(variants[0].price);
    else unitPrice += selectedVariantPrice;
    unitPrice += resolvedAddons.reduce((sum, addon) => sum + Number(addon.price || 0) * addon.quantity, 0);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return failure('A cart item has invalid pricing.');
    const lineTotal = unitPrice * quantity;
    cartItems.push({
      menu_item_id: item.menu_item_id,
      name: item.name,
      imageUrl: item.imageUrl,
      quantity,
      is_veg: item.isVeg,
      subtotal: lineTotal,
      total: lineTotal,
      final_price: unitPrice,
      in_stock: true,
      ...(variants.length ? {
        variants: variants.map(option => ({
          id: option.id,
          name: option.name,
          group_id: option.groupId,
          variation_id: option.id,
          price: option.price
        }))
      } : {}),
      ...(resolvedAddons.length ? {
        addons: resolvedAddons.map(addon => ({
          id: addon.id,
          name: addon.name,
          group_id: addon.groupId,
          price: addon.price,
          quantity: addon.quantity
        }))
      } : {}),
      ...(item.addons ? {
        valid_addons: item.addons.map(group => ({
          group_id: group.groupId,
          name: group.groupName,
          minAddons: group.minAddons,
          maxAddons: group.maxAddons,
          choices: group.choices
        }))
      } : {})
    });
  }

  const itemTotal = cartItems.reduce((sum, item) => sum + item.total, 0);
  const cart = {
    cart_id: transport.cartId,
    result: 'Cart updated',
    restaurant: { id: restaurant.id, name: args.restaurantName || restaurant.name, area: restaurant.areaName },
    items: cartItems,
    item_count: cartItems.reduce((sum, item) => sum + item.quantity, 0),
    pricing: { item_total: itemTotal, delivery_charge: 25, taxes_and_charges: 5, to_pay: itemTotal + 30 },
    offers: { coupon_discount: 0, free_delivery_applied: false }
  };
  transport.foodCart = cart;
  return {
    success: true,
    data: { data: cart, statusCode: 200, statusMessage: 'OK' },
    message: 'Illustrative mock cart only; not a live Swiggy cart.'
  };
}

function runGetFoodCart(args, transport) {
  if (typeof args.addressId !== 'string' || !args.addressId) return failure('addressId is required.');
  const cart = transport.foodCart || {
    items: [],
    item_count: 0,
    pricing: { item_total: 0, delivery_charge: 0, taxes_and_charges: 0, to_pay: 0 }
  };
  return {
    success: true,
    data: { data: cart, addressId: args.addressId },
    message: 'Illustrative mock cart only; not a live Swiggy cart.'
  };
}

function mockOrdersFor(transport) {
  const firstId = String((transport.mockOrderIdBase || 7000000000000) + 1);
  const secondId = String((transport.mockOrderIdBase || 7000000000000) + 2);
  const firstOrder = {
    orderId: firstId,
    restaurantId: 'mock-rest-spice',
    restaurantName: 'Campus Spice Kitchen',
    restaurantAreaName: 'North Campus',
    orderTotal: '₹408.00',
    orderStatus: 'On the way',
    orderDeliveryStatus: 'On the way',
    orderType: 'Delivery',
    orderedItems: '2 × Paneer Pulao Bowl',
    orderedTime: '2026-12-09T18:15:00+05:30',
    isActiveOrder: true,
    actions: []
  };
  const secondOrder = {
    orderId: secondId,
    restaurantId: 'mock-rest-banyan',
    restaurantName: 'Banyan Bowl Kitchen',
    restaurantAreaName: 'Library Road',
    orderTotal: '₹278.00',
    orderStatus: 'Delivered',
    orderDeliveryStatus: 'Delivered',
    orderType: 'Delivery',
    orderedItems: '2 × Mini Idli Sambar',
    orderedTime: '2026-12-08T20:20:00+05:30',
    isActiveOrder: false,
    actions: []
  };
  const details = new Map([
    [firstId, {
      order_id: Number(firstId),
      delivery_address: {
        id: 'mock-address',
        name: 'Mock delivery address',
        address_line1: 'Illustrative campus location',
        address: 'Illustrative campus location, Mock City',
        area: 'North Campus',
        mobile: '',
        city: 'Mock City',
        lat: '0',
        lng: '0'
      },
      order_items: [{
        item_id: 'mock-item-paneer-rice',
        name: 'Paneer Pulao Bowl',
        is_veg: 'true',
        quantity: '2',
        total: '378.00',
        subtotal: '378.00',
        final_price: '189.00',
        base_price: '189.00',
        packing_charges: '0.00'
      }],
      charges: { item_total: '378.00', delivery_charge: '25.00', taxes_and_charges: '5.00' },
      is_coupon_applied: false,
      order_time: firstOrder.orderedTime,
      confirmed_time: firstOrder.orderedTime,
      customer_id: 'mock-customer',
      order_status: firstOrder.orderStatus,
      post_status: firstOrder.orderDeliveryStatus,
      order_type: firstOrder.orderType,
      restaurant_id: firstOrder.restaurantId,
      restaurant_name: firstOrder.restaurantName,
      restaurant_address: 'North Campus, Mock City',
      restaurant_locality: 'North Campus',
      restaurant_area_name: 'North Campus',
      restaurant_cuisine: ['North Indian', 'Mughlai'],
      payment_method: 'Mock payment method',
      order_total: 408,
      item_total: 378,
      order_tax: 5,
      order_discount: 0,
      coupon_discount: 0,
      order_delivery_charge: 25,
      is_cancellable: false,
      is_reorderable_order: false
    }],
    [secondId, {
      order_id: Number(secondId),
      delivery_address: {
        id: 'mock-address',
        name: 'Mock delivery address',
        address_line1: 'Illustrative campus location',
        address: 'Illustrative campus location, Mock City',
        area: 'Library Road',
        mobile: '',
        city: 'Mock City',
        lat: '0',
        lng: '0'
      },
      order_items: [{
        item_id: 'mock-item-mini-idli',
        name: 'Mini Idli Sambar',
        is_veg: 'true',
        quantity: '2',
        total: '258.00',
        subtotal: '258.00',
        final_price: '129.00',
        base_price: '129.00',
        packing_charges: '0.00'
      }],
      charges: { item_total: '258.00', delivery_charge: '15.00', taxes_and_charges: '5.00' },
      is_coupon_applied: false,
      order_time: secondOrder.orderedTime,
      confirmed_time: secondOrder.orderedTime,
      customer_id: 'mock-customer',
      order_status: secondOrder.orderStatus,
      post_status: secondOrder.orderDeliveryStatus,
      order_type: secondOrder.orderType,
      restaurant_id: secondOrder.restaurantId,
      restaurant_name: secondOrder.restaurantName,
      restaurant_address: 'Library Road, Mock City',
      restaurant_locality: 'Library Road',
      restaurant_area_name: 'Library Road',
      restaurant_cuisine: ['South Indian', 'Vegetarian'],
      payment_method: 'Mock payment method',
      order_total: 278,
      item_total: 258,
      order_tax: 5,
      order_discount: 0,
      coupon_discount: 0,
      order_delivery_charge: 15,
      is_cancellable: false,
      is_reorderable_order: false
    }]
  ]);
  return { orders: [firstOrder, secondOrder], details };
}

function runGetFoodOrders(args, transport) {
  if (typeof args.addressId !== 'string' || !args.addressId) return failure('addressId is required.');
  if (args.activeOnly !== undefined && typeof args.activeOnly !== 'boolean') {
    return failure('activeOnly must be a boolean.');
  }
  const count = args.orderCount === undefined ? 5 : Number(args.orderCount);
  if (!Number.isSafeInteger(count) || count < 1 || count > 15) {
    return failure('orderCount must be a whole number no greater than 15.');
  }
  const { orders } = mockOrdersFor(transport);
  const selected = orders
    .filter(order => !args.activeOnly || order.isActiveOrder)
    .slice(0, count);
  return {
    success: true,
    data: {
      orders: selected,
      statusMessage: selected.length
        ? 'Illustrative mock order history; not real Swiggy account data.'
        : 'No illustrative mock orders are available.'
    },
    message: 'Illustrative mock order history only; not real Swiggy order data.'
  };
}

function runGetFoodOrderDetails(args, transport) {
  if (typeof args.orderId !== 'string' || !args.orderId) return failure('orderId is required.');
  const { details } = mockOrdersFor(transport);
  const order = details.get(args.orderId);
  if (!order) return failure('Order not found in this illustrative mock account.');
  return {
    success: true,
    data: { order, statusMessage: 'Illustrative mock order details; not real Swiggy account data.' },
    message: 'Illustrative mock order details only; not real Swiggy order data.'
  };
}

function runTrackFoodOrder(args, transport) {
  if (args.orderId !== undefined && (typeof args.orderId !== 'string' || !args.orderId)) {
    return failure('orderId must be a non-empty string when provided.');
  }
  const { orders } = mockOrdersFor(transport);
  const selected = orders.filter(order =>
    order.isActiveOrder && (!args.orderId || order.orderId === args.orderId)
  );
  const tracking = selected.map(order => ({
    orderId: order.orderId,
    title: order.restaurantName,
    subtitle: order.orderedItems,
    etaText: 'Illustrative ETA: 15–20 minutes',
    orderStatus: order.orderStatus,
    progressPercentage: '75'
  }));
  return {
    success: true,
    data: {
      orders: tracking,
      statusMessage: 'Illustrative mock tracking; not real Swiggy delivery information.'
    },
    message: 'Illustrative mock tracking only; not real Swiggy delivery information.'
  };
}

function runGetFoodDeliveryStatus(args, transport) {
  if (typeof args.orderId !== 'string' || !args.orderId) return failure('orderId is required.');
  const { orders } = mockOrdersFor(transport);
  const order = orders.find(item => item.orderId === args.orderId);
  if (!order) return failure('Order not found in this illustrative mock account.');
  const serverNow = Date.now();
  return {
    success: true,
    data: {
      orderId: order.orderId,
      deliveryBy: order.isActiveOrder ? serverNow + 20 * 60 * 1000 : null,
      serverNow,
      ...(order.isActiveOrder ? { etaText: 'Illustrative ETA: 15–20 minutes' } : {}),
      cancelled: false,
      delivered: !order.isActiveOrder,
      disabled: false,
      statusText: order.orderDeliveryStatus,
      pollIntervalSec: 30
    },
    message: 'Illustrative mock delivery status only; not real Swiggy delivery information.'
  };
}

function runGetAddresses(args = {}, transport = {}) {
  const prefix = transport.mockAddressPrefix || 'mock-address';
  const addresses = transport.mockAddresses || [
    {
      id: `${prefix}-home`,
      addressLine: '12 Sample Street, North Campus, Bengaluru',
      phoneNumber: '0000000000',
      addressCategory: 'Home',
      addressTag: 'Sample home'
    },
    {
      id: `${prefix}-hostel`,
      addressLine: 'Room 204, Example Hostel, North Campus, Bengaluru',
      phoneNumber: '0000000000',
      addressCategory: 'Other',
      addressTag: 'Sample hostel'
    }
  ];
  const page = Number.isSafeInteger(Number(args.page)) && Number(args.page) > 0
    ? Number(args.page)
    : 1;
  const pageSize = Number.isSafeInteger(Number(args.pageSize)) && Number(args.pageSize) > 0
    ? Math.min(Number(args.pageSize), 10)
    : 10;
  const totalPages = Math.ceil(addresses.length / pageSize);
  const pageAddresses = addresses.slice((page - 1) * pageSize, page * pageSize);
  const candidateAddressIds = pageAddresses.map(address => address.id);
  return {
    success: true,
    data: {
      addresses: pageAddresses,
      pagination: {
        page,
        pageSize,
        total: addresses.length,
        totalPages,
        hasMore: page < totalPages
      },
      resolution: {
        ...(candidateAddressIds[0] ? { defaultAddressId: candidateAddressIds[0] } : {}),
        resolutionSource: addresses.length ? 'ranked_saved_address' : 'no_saved_address',
        needsUserClarification: addresses.length > 1,
        candidateAddressIds
      }
    },
    message: 'Illustrative mock addresses only; these are not real Swiggy addresses.'
  };
}

export function runMockFoodTool(name, args = {}, transport = {}) {
  if (name === 'get_addresses') return runGetAddresses(args, transport);
  if (name === 'search_restaurants') return runRestaurantSearch(args);
  if (name === 'get_restaurant_menu') return runRestaurantMenu(args);
  if (name === 'search_menu') return runDishSearch(args);
  if (name === 'update_food_cart') return runUpdateFoodCart(args, transport);
  if (name === 'get_food_cart') return runGetFoodCart(args, transport);
  if (name === 'get_food_orders') return runGetFoodOrders(args, transport);
  if (name === 'get_food_order_details') return runGetFoodOrderDetails(args, transport);
  if (name === 'track_food_order') return runTrackFoodOrder(args, transport);
  if (name === 'get_food_delivery_status') return runGetFoodDeliveryStatus(args, transport);
  return null;
}
