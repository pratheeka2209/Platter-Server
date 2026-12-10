const WEIGHTS = {
  budget: 20,
  foodPreference: 20,
  cuisine: 15,
  dietaryPreference: 15,
  discount: 10,
  goal: 15,
  favorite: 5
};

const normalize = value => String(value || '').trim().toLowerCase().replace(/[-_]/g, ' ');

function priceRange(preferences) {
  switch (preferences.budgetBand) {
    case 'under-100': return { min: 0, max: 100, includeMin: true, includeMax: false };
    case '100-150': return { min: 100, max: 150, includeMin: true, includeMax: true };
    case '150-200': return { min: 150, max: 200, includeMin: false, includeMax: true };
    case '200-300': return { min: 200, max: 300, includeMin: false, includeMax: true };
    case 'custom': return { min: 0, max: preferences.customBudget, includeMin: true, includeMax: true };
    default: return null;
  }
}

function inPriceRange(price, range) {
  return Number.isFinite(price) && price > 0
    && (range.includeMin ? price >= range.min : price > range.min)
    && (range.includeMax ? price <= range.max : price < range.max);
}

function foodPreferenceMatches(category, preference) {
  const value = normalize(category);
  if (preference === 'vegetarian') return value === 'veg' || value === 'vegetarian';
  if (preference === 'non-vegetarian') return value === 'non veg' || value === 'non vegetarian';
  return true;
}

function cuisineFor(meal) {
  return typeof meal.cuisine === 'string' && meal.cuisine.trim() ? normalize(meal.cuisine) : null;
}

function dietaryTagsFor(meal) {
  return Array.isArray(meal.dietaryTags)
    ? meal.dietaryTags.filter(tag => typeof tag === 'string').map(normalize)
    : null;
}

function discountFor(meal, price) {
  const original = Number(meal.original);
  if (!Number.isFinite(original) || original <= price) return { amount: 0, percent: 0 };
  const amount = original - price;
  return { amount, percent: Math.round((amount / original) * 100) };
}

function goalScore(goal, meal, price, discountPercent, context, matchedPreferences) {
  const priceValue = context.maxPrice === context.minPrice
    ? 1
    : 1 - ((price - context.minPrice) / (context.maxPrice - context.minPrice));
  const discountValue = context.maxDiscount === 0 ? 0 : discountPercent / context.maxDiscount;

  if (goal === 'cheapest') return priceValue;
  if (goal === 'best-value') return discountValue * 0.7 + priceValue * 0.3;
  if (goal === 'discounts') return discountPercent / 100;
  return matchedPreferences.length ? matchedPreferences.filter(Boolean).length / matchedPreferences.length : 1;
}

function scoreMeal(meal, preferences, context) {
  const price = Number(meal.individualPrice ?? meal.tiers?.[0]?.price);
  const range = priceRange(preferences);
  if (!inPriceRange(price, range) || Number(meal.available) <= 0) return null;
  if (!foodPreferenceMatches(meal.category, preferences.foodPreference)) return null;

  const cuisine = cuisineFor(meal);
  const dietaryTags = dietaryTagsFor(meal);
  const wantedCuisine = preferences.cuisine === 'any' ? null : normalize(preferences.cuisine);
  const wantedDiet = preferences.dietaryPreference === 'none' ? null : normalize(preferences.dietaryPreference);
  const cuisineMatch = wantedCuisine && cuisine ? cuisine === wantedCuisine : null;
  const dietaryMatch = wantedDiet && dietaryTags ? dietaryTags.includes(wantedDiet) : null;
  const foodMatch = preferences.foodPreference === 'both' ? null : foodPreferenceMatches(meal.category, preferences.foodPreference);
  const discount = discountFor(meal, price);
  const isFavorite = context.favoriteIds.has(meal.id);
  const matches = [foodMatch, cuisineMatch, dietaryMatch].filter(value => value !== null);
  const matchedPreferences = [true, ...matches];
  const selectedFactors = [
    { key: 'budget', value: 1 },
    ...(foodMatch === null ? [] : [{ key: 'foodPreference', value: foodMatch ? 1 : 0 }]),
    ...(cuisineMatch === null ? [] : [{ key: 'cuisine', value: cuisineMatch ? 1 : 0 }]),
    ...(dietaryMatch === null ? [] : [{ key: 'dietaryPreference', value: dietaryMatch ? 1 : 0 }]),
    { key: 'discount', value: discount.percent / 100 },
    { key: 'goal', value: goalScore(preferences.goal, meal, price, discount.percent, context, matchedPreferences) },
    { key: 'favorite', value: isFavorite ? 1 : 0 }
  ];
  const possible = selectedFactors.reduce((sum, factor) => sum + WEIGHTS[factor.key], 0);
  const earned = selectedFactors.reduce((sum, factor) => sum + WEIGHTS[factor.key] * factor.value, 0);
  const reasons = ['Fits your selected budget.'];

  if (foodMatch) reasons.push(`Matches your ${preferences.foodPreference === 'vegetarian' ? 'vegetarian' : 'non-vegetarian'} preference.`);
  if (cuisineMatch) {
    reasons.push(meal.cuisineSource === 'restaurant'
      ? 'The restaurant lists your preferred cuisine.'
      : 'Matches your preferred cuisine.');
  }
  if (dietaryMatch) reasons.push(`Matches your ${preferences.dietaryPreference.replace('-', ' ')} preference.`);
  if (discount.amount > 0) reasons.push(`Discount available: ₹${discount.amount} off.`);
  if (preferences.goal === 'best-value' && (discount.percent >= 15 || context.minPrice === price)) reasons.push('Offers good value for money.');
  if (preferences.goal === 'discounts' && discount.amount > 0) reasons.push('Ranks well for available discounts.');
  if (preferences.goal === 'cheapest' && price === context.minPrice) reasons.push('Among the lowest-priced matching meals.');
  if (isFavorite) reasons.push('You saved this meal before.');

  return {
    meal: { ...meal, isFavorite },
    price,
    discount,
    matchScore: Math.round((earned / possible) * 100),
    reasons,
    cuisineUnknown: Boolean(wantedCuisine && !cuisine),
    dietaryUnknown: Boolean(wantedDiet && !dietaryTags)
  };
}

export function recommendMeals(meals, preferences, favoriteIds = []) {
  const range = priceRange(preferences);
  if (!range) return [];
  const favoriteSet = new Set(favoriteIds);
  const candidates = meals.filter(meal => {
    const price = Number(meal.individualPrice ?? meal.tiers?.[0]?.price);
    return Number.isFinite(Number(meal.available))
      && Number(meal.available) > 0
      && inPriceRange(price, range)
      && foodPreferenceMatches(meal.category, preferences.foodPreference);
  });
  if (!candidates.length) return [];

  const prices = candidates.map(meal => Number(meal.individualPrice ?? meal.tiers?.[0]?.price));
  const discounts = candidates.map(meal => discountFor(meal, Number(meal.individualPrice ?? meal.tiers?.[0]?.price)).percent);
  const context = {
    minPrice: Math.min(...prices),
    maxPrice: Math.max(...prices),
    maxDiscount: Math.max(...discounts),
    favoriteIds: favoriteSet
  };

  return candidates
    .map(meal => scoreMeal(meal, preferences, context))
    .filter(Boolean)
    .map(result => ({
      ...result,
      matchScore: Math.max(0, Math.min(100, result.matchScore)),
      discountAmount: result.discount.amount,
      discountPercent: result.discount.percent
    }))
    .sort((a, b) => b.matchScore - a.matchScore || a.price - b.price || a.meal.name.localeCompare(b.meal.name));
}

export function recommendationNotices(meals, preferences) {
  const notices = [];
  if (preferences.cuisine !== 'any' && meals.some(meal => !cuisineFor(meal))) {
    notices.push('Cuisine labels are missing for some current offers. Unlabelled meals are not treated as cuisine matches.');
  }
  if (preferences.dietaryPreference !== 'none' && meals.some(meal => !dietaryTagsFor(meal))) {
    notices.push('Nutrition and dietary labels are missing for some current offers. Unlabelled meals are not treated as dietary matches.');
  }
  return notices;
}
