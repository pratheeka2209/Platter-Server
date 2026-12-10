import { inspectDb } from './store.js';
import {
  getSmartMealRecommendations,
  getSwiggyMealRecommendations
} from './mealRecommendationService.js';

const budgetBands = new Set(['under-100', '100-150', '150-200', '200-300', 'custom']);
const foodPreferences = new Set(['vegetarian', 'non-vegetarian', 'both']);
const cuisines = new Set(['south-indian', 'north-indian', 'chinese', 'fast-food', 'any']);
const dietaryPreferences = new Set(['none', 'healthy', 'low-calorie', 'high-protein']);
const goals = new Set(['cheapest', 'best-value', 'most-suitable', 'discounts']);
const invalid = message => ({ error: message });
const cuisineSearchTerms = {
  'south-indian': 'south indian',
  'north-indian': 'north indian',
  chinese: 'chinese',
  'fast-food': 'fast food'
};

function publicRestaurant(restaurant) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    cuisines: Array.isArray(restaurant.cuisines) ? restaurant.cuisines : [],
    ...(Number.isFinite(restaurant.avgRating) ? { avgRating: restaurant.avgRating } : {}),
    ...(typeof restaurant.totalRatings === 'string' ? { totalRatings: restaurant.totalRatings } : {}),
    ...(typeof restaurant.costForTwo === 'string' ? { costForTwo: restaurant.costForTwo } : {}),
    ...(typeof restaurant.areaName === 'string' ? { areaName: restaurant.areaName } : {}),
    ...(Number.isFinite(restaurant.distanceKm) ? { distanceKm: restaurant.distanceKm } : {}),
    ...(Number.isFinite(restaurant.deliveryTimeMinutes)
      ? { deliveryTimeMinutes: restaurant.deliveryTimeMinutes }
      : {}),
    ...(typeof restaurant.deliveryTimeRange === 'string'
      ? { deliveryTimeRange: restaurant.deliveryTimeRange }
      : {}),
    ...(typeof restaurant.veg === 'boolean' ? { veg: restaurant.veg } : {}),
    ...(typeof restaurant.offer === 'string' ? { offer: restaurant.offer } : {}),
    ...(typeof restaurant.imageUrl === 'string' ? { imageUrl: restaurant.imageUrl } : {}),
    availabilityStatus: restaurant.availabilityStatus
  };
}

function validatePreferences(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid('Preferences must be provided as a JSON object.');
  if (!budgetBands.has(body.budgetBand)) return invalid('Choose a valid budget range.');
  if (body.budgetBand === 'custom' && (!Number.isFinite(body.customBudget) || body.customBudget < 1 || body.customBudget > 100000)) {
    return invalid('Custom budget must be between ₹1 and ₹100000.');
  }
  if (!foodPreferences.has(body.foodPreference)) return invalid('Choose a valid food preference.');
  if (!cuisines.has(body.cuisine)) return invalid('Choose a valid cuisine.');
  if (!dietaryPreferences.has(body.dietaryPreference)) return invalid('Choose a valid dietary preference.');
  if (!goals.has(body.goal)) return invalid('Choose a valid recommendation goal.');
  if (body.swiggyQuery !== undefined &&
      (typeof body.swiggyQuery !== 'string' || body.swiggyQuery.trim().length > 120)) {
    return invalid('Swiggy search must be no more than 120 characters.');
  }
  if (body.swiggyRestaurantId !== undefined &&
      (typeof body.swiggyRestaurantId !== 'string' || body.swiggyRestaurantId.trim().length > 200)) {
    return invalid('Choose a valid Swiggy restaurant.');
  }
  return {
    budgetBand: body.budgetBand,
    customBudget: body.budgetBand === 'custom' ? body.customBudget : null,
    foodPreference: body.foodPreference,
    cuisine: body.cuisine,
    dietaryPreference: body.dietaryPreference,
    goal: body.goal,
    swiggyQuery: typeof body.swiggyQuery === 'string' ? body.swiggyQuery.trim() : '',
    swiggyRestaurantId: typeof body.swiggyRestaurantId === 'string'
      ? body.swiggyRestaurantId.trim()
      : ''
  };
}

function swiggyUnavailableMessage() {
  return 'Swiggy discovery is currently unavailable. CampusBite surplus recommendations are still shown.';
}

function isExpectedSwiggyError(error) {
  return [400, 404, 409, 502, 503].includes(error.status);
}

export function createSmartMealController({ getAvailableMeals, foodDiscovery, restaurantService, menuService }) {
  return async function smartMealController(req, res, next) {
    try {
      const preferences = validatePreferences(req.body);
      if (preferences.error) return res.status(400).json({ error: preferences.error });

      const [meals, favoriteData] = await Promise.all([
        getAvailableMeals(),
        inspectDb(db => ({
          surplusIds: db.favorites
            .filter(item => item.studentId === req.user.id && item.offerId)
            .map(item => item.offerId),
          swiggyDishIds: db.favorites
            .filter(item => item.studentId === req.user.id &&
              item.providerType === 'swiggy' && item.itemType === 'dish')
            .map(item => `swiggy-dish:${item.restaurantId}:${item.swiggyItemId}`)
        }))
      ]);
      const result = getSmartMealRecommendations({
        meals,
        preferences,
        favoriteIds: favoriteData.surplusIds
      });
      const response = {
        ...result,
        swiggyMode: foodDiscovery.config.mode,
        swiggyQuery: preferences.swiggyQuery || cuisineSearchTerms[preferences.cuisine] || 'popular restaurants',
        swiggyRestaurants: [],
        swiggyRecommendations: [],
        swiggyMenuHasMore: false,
        swiggyError: ''
      };

      try {
        const searchQuery = response.swiggyQuery;
        const search = await restaurantService.list(req.user.id, { query: searchQuery });
        response.swiggyRestaurants = search.restaurants
          .filter(restaurant =>
            typeof restaurant.id === 'string' &&
            typeof restaurant.name === 'string' &&
            restaurant.availabilityStatus === 'OPEN'
          )
          .map(publicRestaurant);

        if (preferences.swiggyRestaurantId) {
          const restaurant = response.swiggyRestaurants.find(item =>
            item.id === preferences.swiggyRestaurantId
          );
          if (!restaurant) {
            response.swiggyError = 'That Swiggy restaurant is no longer listed as open for delivery. Choose another restaurant.';
          } else {
            const menu = await menuService.list(req.user.id, restaurant.id, { page: 1, pageSize: 8 });
            if (menu.restaurant?.id !== restaurant.id || menu.restaurant?.isOpen === false) {
              response.swiggyError = 'The selected restaurant menu is no longer available. Choose another open restaurant.';
            } else {
              const recommendations = getSwiggyMealRecommendations({
                menu,
                restaurant,
                preferences,
                favoriteIds: favoriteData.swiggyDishIds
              });
              response.swiggyRecommendations = recommendations.recommendations;
              response.notices = [...new Set([...response.notices, ...recommendations.notices])];
              response.swiggyMenuHasMore = Boolean(menu.hasMore);
            }
          }
        } else if (response.swiggyRestaurants.length === 0) {
          response.swiggyError = 'No Swiggy restaurants currently listed as open for delivery matched this search.';
        }
      } catch (error) {
        if (!isExpectedSwiggyError(error)) throw error;
        response.swiggyError = swiggyUnavailableMessage();
      }

      res.json(response);
    } catch (error) {
      next(error);
    }
  };
}
