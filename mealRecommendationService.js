import { recommendMeals, recommendationNotices } from './mealScoring.js';

export function getSmartMealRecommendations({ meals, preferences, favoriteIds }) {
  return {
    recommendations: recommendMeals(meals, preferences, favoriteIds),
    notices: recommendationNotices(meals, preferences)
  };
}

function flattenMenuCategories(categories) {
  return categories.flatMap(category => [
    ...(Array.isArray(category.items) ? category.items : []),
    ...(Array.isArray(category.subcategories)
      ? flattenMenuCategories(category.subcategories)
      : [])
  ]);
}

function normalizeCuisine(value) {
  return String(value || '').trim().toLowerCase().replace(/[-_]/g, ' ');
}

export function getSwiggyMealRecommendations({ menu, restaurant, preferences, favoriteIds }) {
  if (restaurant.availabilityStatus !== 'OPEN' || menu.restaurant?.isOpen === false) {
    return {
      recommendations: [],
      notices: ['This Swiggy restaurant is no longer listed as open for delivery.']
    };
  }

  const menuItems = flattenMenuCategories(menu.categories);
  const restaurantCuisines = Array.isArray(restaurant.cuisines) ? restaurant.cuisines : [];
  const cuisine = restaurantCuisines.find(value =>
    normalizeCuisine(value) === normalizeCuisine(preferences.cuisine)
  ) || restaurantCuisines[0];
  const unavailableCount = menuItems.filter(item =>
    typeof item.inStock === 'number' && Number.isFinite(item.inStock) && item.inStock <= 0
  ).length;
  const unknownAvailabilityCount = menuItems.filter(item =>
    typeof item.inStock !== 'number' || !Number.isFinite(item.inStock)
  ).length;
  const itemsWithKnownDiet = menuItems.filter(item =>
    typeof item.isVeg === 'boolean' ||
    preferences.foodPreference === 'both'
  );
  const meals = itemsWithKnownDiet
    .filter(item =>
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      typeof item.price === 'number' &&
      Number.isFinite(item.price) &&
      typeof item.inStock === 'number' &&
      Number.isFinite(item.inStock) &&
      item.inStock > 0
    )
    .map(item => ({
      id: `swiggy-dish:${restaurant.id}:${item.id}`,
      swiggyRestaurantId: restaurant.id,
      swiggyItemId: item.id,
      restaurant: restaurant.name,
      restaurantCuisines,
      name: item.name,
      individualPrice: item.price,
      available: item.inStock,
      category: item.isVeg === true ? 'Veg' : item.isVeg === false ? 'Non-veg' : 'Unspecified',
      ...(typeof cuisine === 'string' ? { cuisine, cuisineSource: 'restaurant' } : {}),
      image: item.imageUrl,
      description: item.description,
      dietaryTags: undefined
    }));

  const result = getSmartMealRecommendations({ meals, preferences, favoriteIds });
  const notices = [...result.notices];
  if (itemsWithKnownDiet.length < menuItems.length &&
      preferences.foodPreference !== 'both') {
    notices.push('Some Swiggy dishes lack a vegetarian classification and were excluded for this food preference.');
  }
  if (preferences.cuisine !== 'any' && restaurantCuisines.length > 0) {
    notices.push('Swiggy provides cuisine labels for the restaurant, not each dish; cuisine matching uses the restaurant listing.');
  }
  if (unavailableCount > 0) {
    notices.push('Unavailable Swiggy dishes were excluded from recommendations.');
  }
  if (unknownAvailabilityCount > 0) {
    notices.push('Swiggy dishes without a numeric stock count were excluded because availability could not be verified.');
  }
  if (menu.hasMore) notices.push('Only the first page of Swiggy menu categories was checked.');

  return { ...result, notices };
}
