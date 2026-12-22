import React, { useState } from 'react';
import { BadgePercent, Heart, MapPin, Sparkles } from 'lucide-react';
import { fallbackFoodImage } from './food-images.js';
import { fetchSmartMeals } from './smartMealService.js';
import './SmartMealMatching.css';

function initialPreferences(profile) {
  const budget = Number(profile?.budget) || 150;
  let budgetBand = 'custom';
  if (budget < 100) budgetBand = 'under-100';
  else if (budget <= 150) budgetBand = '100-150';
  else if (budget <= 200) budgetBand = '150-200';
  else if (budget <= 300) budgetBand = '200-300';

  return {
    budgetBand,
    customBudget: budget,
    foodPreference: profile?.preference === 'Veg'
      ? 'vegetarian'
      : profile?.preference === 'Non-veg' ? 'non-vegetarian' : 'both',
    cuisine: 'any',
    dietaryPreference: 'none',
    goal: 'most-suitable'
  };
}

export default function SmartMealMatching({
  api,
  token,
  profile,
  swiggyFavorites = [],
  onToggleSwiggyFavorite = () => {}
}) {
  const [preferences, setPreferences] = useState(() => initialPreferences(profile));
  const [recommendations, setRecommendations] = useState(null);
  const [swiggyQuery, setSwiggyQuery] = useState('');
  const [swiggyRestaurants, setSwiggyRestaurants] = useState([]);
  const [swiggyRecommendations, setSwiggyRecommendations] = useState([]);
  const [swiggyRestaurantId, setSwiggyRestaurantId] = useState('');
  const [swiggyMode, setSwiggyMode] = useState('');
  const [swiggyError, setSwiggyError] = useState('');
  const [swiggyMenuHasMore, setSwiggyMenuHasMore] = useState(false);
  const [notices, setNotices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function clearResults() {
    setRecommendations(null);
    setSwiggyRestaurants([]);
    setSwiggyRecommendations([]);
    setSwiggyRestaurantId('');
    setSwiggyError('');
    setSwiggyMenuHasMore(false);
    setNotices([]);
    setError('');
  }

  function update(field, value) {
    setPreferences(current => ({ ...current, [field]: value }));
    clearResults();
  }

  async function requestRecommendations(selectedRestaurantId = '') {
    setBusy(true);
    setError('');
    setRecommendations(null);
    setNotices([]);
    try {
      const result = await fetchSmartMeals(api, token, {
        ...preferences,
        customBudget: preferences.budgetBand === 'custom' ? Number(preferences.customBudget) : null,
        swiggyQuery,
        ...(selectedRestaurantId ? { swiggyRestaurantId: selectedRestaurantId } : {})
      });
      setRecommendations(result.recommendations || []);
      setSwiggyRestaurants(result.swiggyRestaurants || []);
      setSwiggyRecommendations(result.swiggyRecommendations || []);
      setSwiggyRestaurantId(selectedRestaurantId);
      setSwiggyMode(result.swiggyMode || '');
      setSwiggyError(result.swiggyError || '');
      setSwiggyMenuHasMore(Boolean(result.swiggyMenuHasMore));
      setNotices(result.notices || []);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function findMeals(event) {
    event.preventDefault();
    requestRecommendations();
  }

  function toggleRestaurantFavorite(restaurant) {
    const saved = swiggyFavorites.find(favorite =>
      favorite.itemType === 'restaurant' && favorite.restaurantId === restaurant.id
    );
    onToggleSwiggyFavorite(saved || {
      type: 'restaurant',
      restaurantId: restaurant.id,
      name: restaurant.name
    });
  }

  function toggleDishFavorite(meal) {
    const saved = swiggyFavorites.find(favorite =>
      favorite.itemType === 'dish' &&
      favorite.restaurantId === meal.swiggyRestaurantId &&
      favorite.swiggyItemId === meal.swiggyItemId
    );
    onToggleSwiggyFavorite(saved || {
      type: 'dish',
      restaurantId: meal.swiggyRestaurantId,
      swiggyItemId: meal.swiggyItemId,
      name: meal.name,
      restaurantName: meal.restaurant
    });
  }

  const favoriteRestaurants = swiggyFavorites;

  return (
    <main className="page-main smart-meal-page">
      <header className="smart-meal-heading">
        <span className="section-kicker"><Sparkles size={14} /> PERSONALIZED PICKS</span>
        <h1>Find Your Perfect Meal</h1>
        <p>Compare CampusBite surplus meals with dishes from open Swiggy Food restaurant listings. Preference matches use only information the providers supply.</p>
      </header>

      <form className="smart-meal-form" onSubmit={findMeals}>
        <label>
          Budget
          <select value={preferences.budgetBand} onChange={event => update('budgetBand', event.target.value)}>
            <option value="under-100">Below ₹100</option>
            <option value="100-150">₹100–₹150</option>
            <option value="150-200">₹150–₹200</option>
            <option value="200-300">₹200–₹300</option>
            <option value="custom">Custom budget</option>
          </select>
        </label>
        {preferences.budgetBand === 'custom' && (
          <label>
            Maximum budget (₹)
            <input
              type="number"
              min="1"
              max="100000"
              required
              value={preferences.customBudget}
              onChange={event => update('customBudget', event.target.value)}
            />
          </label>
        )}
        <label>
          Food preference
          <select value={preferences.foodPreference} onChange={event => update('foodPreference', event.target.value)}>
            <option value="vegetarian">Vegetarian</option>
            <option value="non-vegetarian">Non-Vegetarian</option>
            <option value="both">Both</option>
          </select>
        </label>
        <label>
          Preferred cuisine
          <select value={preferences.cuisine} onChange={event => update('cuisine', event.target.value)}>
            <option value="south-indian">South Indian</option>
            <option value="north-indian">North Indian</option>
            <option value="chinese">Chinese</option>
            <option value="fast-food">Fast Food</option>
            <option value="any">Any</option>
          </select>
        </label>
        <label>
          Dietary preference
          <select value={preferences.dietaryPreference} onChange={event => update('dietaryPreference', event.target.value)}>
            <option value="none">No specific preference</option>
            <option value="healthy">Healthy meals</option>
            <option value="low-calorie">Low calorie</option>
            <option value="high-protein">High protein</option>
          </select>
        </label>
        <label>
          Recommendation goal
          <select value={preferences.goal} onChange={event => update('goal', event.target.value)}>
            <option value="cheapest">Cheapest meals</option>
            <option value="best-value">Best value for money</option>
            <option value="most-suitable">Most suitable meals</option>
            <option value="discounts">Meals with discounts</option>
          </select>
        </label>
        <label>
          Swiggy restaurant or cuisine (optional)
          <input
            type="search"
            maxLength="120"
            placeholder="e.g. dosa, Campus Spice Kitchen"
            value={swiggyQuery}
            onChange={event => {
              setSwiggyQuery(event.target.value);
              clearResults();
            }}
          />
        </label>
        <button className="btn-primary smart-meal-submit" type="submit" disabled={busy}>
          <Sparkles size={16} /> {busy ? 'Finding your matches…' : 'Find My Perfect Meal'}
        </button>
      </form>

      {error && <p className="smart-meal-error" role="alert">{error}</p>}
      {busy && <p className="smart-meal-status" role="status">Checking CampusBite offers and Swiggy restaurant/menu availability…</p>}
      {notices.map(notice => <p className="smart-meal-notice" key={notice}>{notice}</p>)}

      {recommendations !== null && recommendations.length === 0 &&
        swiggyRecommendations.length === 0 && swiggyRestaurants.length === 0 && !busy && (
        <div className="smart-meal-empty">
          <span>🍽️</span>
          <h2>No matching meals right now</h2>
          <p>Try a different budget or preference. Only currently available CampusBite meals are considered.</p>
        </div>
      )}

      {recommendations?.length > 0 && (
        <section className="smart-meal-results" aria-live="polite">
          <div className="smart-meal-results-heading">
            <div><span className="section-kicker">RANKED FOR YOU</span><h2>Your meal matches</h2></div>
            <span>{recommendations.length} available {recommendations.length === 1 ? 'meal' : 'meals'}</span>
          </div>
          <div className="smart-meal-grid">
            {recommendations.map(({ meal, price, discountAmount, discountPercent, matchScore, reasons, cuisineUnknown, dietaryUnknown }) => (
              <article className="smart-meal-card" key={`campusbite:${meal.id}`}>
                <div className="smart-meal-image">
                  {meal.image
                    ? <img src={meal.image} alt={meal.name} onError={fallbackFoodImage} />
                    : <div className="smart-meal-image-placeholder">🍽️</div>}
                  <span className="smart-meal-score">{matchScore}% match</span>
                </div>
                <div className="smart-meal-card-content">
                  <span className="smart-meal-provider-label">CAMPUSBITE SURPLUS</span>
                  <div className="smart-meal-restaurant"><MapPin size={13} /> {meal.restaurant}</div>
                  <h3>{meal.name}</h3>
                  <div className="smart-meal-price-line">
                    <strong>₹{price}</strong>
                    {discountAmount > 0 && <del>₹{meal.original}</del>}
                    {discountAmount > 0 && <span className="smart-meal-discount"><BadgePercent size={13} /> {discountPercent}% off</span>}
                  </div>
                  <p className="smart-meal-stock">{meal.available} available</p>
                  <div className="smart-meal-reasons">
                    <b>Why it fits</b>
                    <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                    {cuisineUnknown && <small>Cuisine isn’t listed for this meal.</small>}
                    {dietaryUnknown && <small>Nutrition/dietary details aren’t listed for this meal.</small>}
                    {meal.isFavorite && <small><Heart size={12} /> Saved in your favorites</small>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {recommendations !== null && (
        <section className="smart-meal-results swiggy-meal-results" aria-live="polite">
          <div className="smart-meal-results-heading">
            <div><span className="section-kicker">SWIGGY FOOD DISCOVERY</span><h2>Restaurant picks</h2></div>
            <span>{swiggyMode === 'mock' ? 'Illustrative mock data' : 'Swiggy Food'}</span>
          </div>
          {swiggyMode === 'mock' && <p className="smart-meal-notice">Illustrative mock Swiggy restaurants and menu results—not live Swiggy data.</p>}
          <p className="smart-meal-source-note">Restaurants are filtered to Swiggy delivery status OPEN. That status does not confirm dine-in availability.</p>
          {swiggyError && <p className="smart-meal-notice" role="status">{swiggyError}</p>}
          {swiggyRestaurants.length > 0 && (
            <div className="smart-meal-grid">
              {swiggyRestaurants.map(restaurant => {
                const saved = favoriteRestaurants.find(favorite =>
                  favorite.itemType === 'restaurant' && favorite.restaurantId === restaurant.id
                );
                return (
                  <article className="smart-meal-card swiggy-restaurant-card" key={restaurant.id}>
                    <div className="smart-meal-image">
                      {restaurant.imageUrl
                        ? <img src={restaurant.imageUrl} alt={restaurant.name} onError={fallbackFoodImage} />
                        : <div className="smart-meal-image-placeholder">🍽️</div>}
                      <span className="smart-meal-score">Delivery OPEN</span>
                    </div>
                    <div className="smart-meal-card-content">
                      <span className="smart-meal-provider-label">SWIGGY FOOD · {swiggyMode === 'mock' ? 'MOCK' : 'LISTING'}</span>
                      <h3>{restaurant.name}</h3>
                      <p className="smart-meal-stock">{restaurant.cuisines.join(', ') || 'Cuisine not provided'}{restaurant.areaName ? ` · ${restaurant.areaName}` : ''}</p>
                      <p className="smart-meal-stock">
                        {restaurant.avgRating !== undefined ? `★ ${restaurant.avgRating}${restaurant.totalRatings ? ` (${restaurant.totalRatings})` : ''} · ` : ''}
                        {restaurant.costForTwo || ''}
                        {restaurant.distanceKm !== undefined ? ` · ${restaurant.distanceKm} km` : ''}
                      </p>
                      {restaurant.deliveryTimeRange && <p className="smart-meal-stock">{restaurant.deliveryTimeRange} delivery listing</p>}
                      <div className="smart-meal-actions">
                        <button className="btn-primary" type="button" disabled={busy} onClick={() => requestRecommendations(restaurant.id)}>
                          {swiggyRestaurantId === restaurant.id ? 'Refresh dishes' : 'See available dishes'}
                        </button>
                        <button
                          className={'smart-meal-favorite'+(saved?' saved':'')}
                          type="button"
                          aria-label={saved ? 'Remove restaurant from favorites' : 'Save restaurant to favorites'}
                          aria-pressed={Boolean(saved)}
                          onClick={() => toggleRestaurantFavorite(restaurant)}
                        >
                          <Heart size={16} fill={saved?'currentColor':'none'} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {swiggyRecommendations.length > 0 && (
            <>
              <div className="smart-meal-results-heading swiggy-dish-heading">
                <div><span className="section-kicker">AVAILABLE MENU ITEMS</span><h2>{swiggyRestaurants.find(item => item.id === swiggyRestaurantId)?.name || 'Selected restaurant'}</h2></div>
                <span>{swiggyRecommendations.length} available {swiggyRecommendations.length === 1 ? 'dish' : 'dishes'}</span>
              </div>
              {swiggyMenuHasMore && <p className="smart-meal-source-note">More restaurant menu categories are available; these matches use the returned menu page.</p>}
              <div className="smart-meal-grid">
                {swiggyRecommendations.map(({ meal, price, matchScore, reasons, cuisineUnknown, dietaryUnknown }) => {
                  const saved = favoriteRestaurants.find(favorite =>
                    favorite.itemType === 'dish' &&
                    favorite.restaurantId === meal.swiggyRestaurantId &&
                    favorite.swiggyItemId === meal.swiggyItemId
                  );
                  return (
                    <article className="smart-meal-card swiggy-dish-card" key={meal.id}>
                      <div className="smart-meal-image">
                        {meal.image
                          ? <img src={meal.image} alt={meal.name} onError={fallbackFoodImage} />
                          : <div className="smart-meal-image-placeholder">🍽️</div>}
                        <span className="smart-meal-score">{matchScore}% match</span>
                      </div>
                      <div className="smart-meal-card-content">
                        <span className="smart-meal-provider-label">SWIGGY FOOD · {swiggyMode === 'mock' ? 'ILLUSTRATIVE MOCK' : 'MENU'}</span>
                        <div className="smart-meal-restaurant"><MapPin size={13} /> {meal.restaurant}</div>
                        <h3>{meal.name}</h3>
                        <div className="smart-meal-price-line"><strong>₹{price}</strong></div>
                        <p className="smart-meal-stock">{meal.available} in Swiggy menu stock</p>
                        <div className="smart-meal-reasons">
                          <b>Why it fits</b>
                          <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                          {cuisineUnknown && <small>Dish-level cuisine isn’t provided.</small>}
                          {dietaryUnknown && <small>Nutrition/dietary details aren’t provided by Swiggy.</small>}
                        </div>
                        <button
                          className={'smart-meal-favorite'+(saved?' saved':'')}
                          type="button"
                          aria-label={saved ? 'Remove dish from favorites' : 'Save dish to favorites'}
                          aria-pressed={Boolean(saved)}
                          onClick={() => toggleDishFavorite(meal)}
                        >
                          <Heart size={16} fill={saved?'currentColor':'none'} /> {saved ? 'Saved' : 'Save dish'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
          {swiggyRestaurantId && swiggyRecommendations.length === 0 && !swiggyError && (
            <p className="smart-meal-source-note">No currently available Swiggy dishes matched these preferences in the returned menu page.</p>
          )}
        </section>
      )}
    </main>
  );
}
