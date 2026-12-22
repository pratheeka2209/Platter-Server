import { useEffect, useMemo, useState } from 'react';
import './swiggy-batchbite.css';

const money = value => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const itemId = item => item.menu_item_id;

function variantGroups(item) {
  if (Array.isArray(item.variantsV2)) {
    return item.variantsV2.map(group => ({
      id: group.groupId,
      name: group.name || 'Choose a variant',
      options: group.variations || []
    }));
  }
  if (Array.isArray(item.variations)) {
    const groups = new Map();
    for (const option of item.variations) {
      if (!option.groupId) continue;
      if (!groups.has(option.groupId)) groups.set(option.groupId, []);
      groups.get(option.groupId).push(option);
    }
    return [...groups].map(([id, options]) => ({
      id,
      name: 'Choose a variant',
      options
    }));
  }
  return [];
}

function initialDraft(item) {
  const variantSelections = variantGroups(item).map(group => {
    const option = group.options.find(candidate => candidate.default === 1) || group.options[0];
    return { groupId: group.id, variationId: option?.id || '' };
  });
  return { quantity: 1, variantSelections, addons: [] };
}

export default function SwiggyBatchbiteGroup({ page, api, token, flow, setFlow, onChanged }) {
  const [group, setGroup] = useState(null);
  const [restaurants, setRestaurants] = useState([]);
  const [restaurantQuery, setRestaurantQuery] = useState('');
  const [selectedRestaurantId, setSelectedRestaurantId] = useState('');
  const [groupName, setGroupName] = useState('');
  const [dishQuery, setDishQuery] = useState('');
  const [dishes, setDishes] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [foodMode, setFoodMode] = useState('mock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request(path, options = {}) {
    const response = await fetch(api + path, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not complete the Swiggy group request.');
    setFoodMode(data.mode || response.headers.get('x-campusbite-food-mode') || 'mock');
    return data;
  }

  async function searchRestaurants(event) {
    event?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const base = api.replace('/batchbite', '');
      const response = await fetch(`${base}/nearby/restaurants`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => []);
      if (!response.ok) throw new Error(data.error || 'Could not load nearby restaurants.');
      const query = restaurantQuery.trim().toLowerCase();
      const results = (Array.isArray(data) ? data : [])
        .filter(restaurant => !query || `${restaurant.name} ${restaurant.cuisine} ${restaurant.area} ${restaurant.address}`.toLowerCase().includes(query))
        .map(restaurant => ({ ...restaurant, areaName: restaurant.area || 'Anna University, Chennai', availabilityStatus: 'LISTED', sourceType: 'indiarestros' }));
      setRestaurants(results);
      setSelectedRestaurantId(current => results.some(restaurant => restaurant.id === current)
        ? current
        : results[0]?.id || '');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadGroup(path) {
    setBusy(true);
    setError('');
    try {
      setGroup(await request(path));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!flow) {
      setGroup(null);
      setDishes([]);
      setError('');
      return;
    }
    setGroup(null);
    setDishes([]);
    setDrafts({});
    setError('');
    if (flow.groupId) {
      loadGroup(`/swiggy/groups/${encodeURIComponent(flow.groupId)}`);
    } else if (flow.inviteCode) {
      loadGroup(`/swiggy/groups/invite/${encodeURIComponent(flow.inviteCode)}`);
    } else if (flow.create) {
      searchRestaurants();
    }
  }, [flow, api, token]);

  const ownSelections = useMemo(
    () => group?.members?.find(member => member.isViewer)?.selections || [],
    [group]
  );
  const canEdit = Boolean(group?.viewerMember && group.status === 'Open');

  async function createGroup(event) {
    event.preventDefault();
    if (!selectedRestaurantId) {
      setError('Choose an open restaurant from the discovery results.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const restaurant = restaurants.find(item => item.id === selectedRestaurantId);
      const created = await request('/swiggy/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: groupName.trim(),
          restaurantId: selectedRestaurantId,
          restaurantName: restaurant?.name,
          sourceType: restaurant?.sourceType
        })
      });
      setGroup(created);
      await onChanged?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function joinGroup() {
    if (!group) return;
    setBusy(true);
    setError('');
    try {
      setGroup(await request(`/swiggy/groups/${encodeURIComponent(group.id)}/join`, {
        method: 'POST',
        body: JSON.stringify({})
      }));
      await onChanged?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function searchDishes(event) {
    event.preventDefault();
    if (!group || !dishQuery.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await request(
        `/swiggy/groups/${encodeURIComponent(group.id)}/menu?q=${encodeURIComponent(dishQuery.trim())}`
      );
      setDishes(result.items);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveSelections(items) {
    setBusy(true);
    setError('');
    try {
      const updated = await request(`/swiggy/groups/${encodeURIComponent(group.id)}/selections`, {
        method: 'PUT',
        body: JSON.stringify({ items })
      });
      setGroup(updated);
      await onChanged?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function changeDraft(dish, update) {
    const key = itemId(dish);
    setDrafts(current => ({
      ...current,
      [key]: { ...(current[key] || initialDraft(dish)), ...update }
    }));
  }

  function addDish(dish) {
    const draft = drafts[itemId(dish)] || initialDraft(dish);
    const items = [
      ...ownSelections.map(({ menu_item_id, query, quantity, variantSelections, addons }) =>
        ({ menu_item_id, query, quantity, variantSelections, addons })
      ),
      {
        menu_item_id: dish.menu_item_id,
        query: dish.name,
        quantity: draft.quantity,
        variantSelections: draft.variantSelections,
        addons: draft.addons
      }
    ];
    saveSelections(items);
  }

  function removeSelection(index) {
    const items = ownSelections
      .filter((_, itemIndex) => itemIndex !== index)
      .map(({ menu_item_id, query, quantity, variantSelections, addons }) =>
        ({ menu_item_id, query, quantity, variantSelections, addons })
      );
    saveSelections(items);
  }

  function changeSelectionQuantity(index, quantity) {
    const items = ownSelections.map(({ menu_item_id, query, quantity: current, variantSelections, addons }, itemIndex) => ({
      menu_item_id,
      query,
      quantity: itemIndex === index ? Number(quantity) : current,
      variantSelections,
      addons
    }));
    saveSelections(items);
  }

  async function prepareCheckout() {
    setBusy(true);
    setError('');
    try {
      setGroup(await request(`/swiggy/groups/${encodeURIComponent(group.id)}/prepare-checkout`, {
        method: 'POST',
        body: JSON.stringify({})
      }));
      await onChanged?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function leaveGroup() {
    if (!group) return;
    setBusy(true);
    setError('');
    try {
      await request(`/swiggy/groups/${encodeURIComponent(group.id)}/leave`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      await onChanged?.();
      setFlow(null);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyInvite() {
    const link = `${location.origin}${group.inviteLink}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      setError(link);
    }
  }

  if (!flow && page !== 'BatchBite') return null;

  return (
    <>
      {page === 'BatchBite' && !flow && (
        <div className="bb-swiggy-entry">
          <div>
            <b>Want to order from a restaurant together?</b>
            <small>Choose a restaurant and let your group build one Swiggy cart.</small>
          </div>
          <button type="button" className="bb-swiggy-primary" onClick={() => setFlow({ create: true })}>
            Start a restaurant group
          </button>
        </div>
      )}

      {flow && (
        <div className="swiggy-bb-overlay" onMouseDown={event => event.target === event.currentTarget && setFlow(null)}>
          <section className="swiggy-bb-dialog" role="dialog" aria-modal="true" aria-labelledby="swiggy-bb-title">
            <button type="button" className="swiggy-bb-close" onClick={() => setFlow(null)} aria-label="Close">×</button>
            <span className="section-kicker">BATCHBITE · GROUP RESTAURANT ORDER</span>
            <h2 id="swiggy-bb-title">{group?.name || 'Start a group restaurant order'}</h2>
            {foodMode === 'mock' && (
              <p className="swiggy-bb-notice" role="note">
                Restaurant choices come from IndiaRestros. Its menu listings do not confirm stock or place a restaurant order.
              </p>
            )}
            {error && <p className="swiggy-bb-error" role="alert">{error}</p>}

            {flow.create && !group && (
              <form className="swiggy-bb-create" onSubmit={createGroup}>
                <label>
                  Restaurant search
                  <span className="swiggy-bb-search">
                    <input value={restaurantQuery} maxLength={120} onChange={event => setRestaurantQuery(event.target.value)} />
                    <button type="button" disabled={busy} onClick={() => searchRestaurants()}>Search</button>
                  </span>
                </label>
                <label>
                  Restaurant
                  <select value={selectedRestaurantId} onChange={event => setSelectedRestaurantId(event.target.value)} required>
                    <option value="">Choose a restaurant</option>
                    {restaurants.map(restaurant => (
                      <option key={restaurant.id} value={restaurant.id}>
                        {restaurant.name} · {restaurant.areaName}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Group name
                  <input value={groupName} onChange={event => setGroupName(event.target.value)} maxLength={48} minLength={2} required />
                </label>
                <button className="bb-swiggy-primary" disabled={busy || restaurants.length === 0}>
                  {busy ? 'Creating…' : 'Create group'}
                </button>
              </form>
            )}

            {group && (
              <>
                <div className="swiggy-bb-restaurant">
                  <img src={group.restaurant.imageUrl || ''} alt="" />
                  <div>
                    <b>{group.restaurant.name}</b>
                    <small>{group.restaurant.areaName} · {group.members.length} group member{group.members.length === 1 ? '' : 's'}</small>
                    <small>Organised by {group.organizer}</small>
                  </div>
                </div>
                <div className="swiggy-bb-invite">
                  <span>Invite code: <b>{group.inviteCode}</b></span>
                  <button type="button" onClick={copyInvite}>Copy invite link</button>
                </div>

                {!group.viewerMember && group.status === 'Open' && (
                  <button type="button" className="bb-swiggy-primary" disabled={busy} onClick={joinGroup}>Join group</button>
                )}

                {group.viewerMember && group.status === 'Open' && (
                  <>
                    <form className="swiggy-bb-dish-search" onSubmit={searchDishes}>
                      <label htmlFor="swiggy-bb-dish-query">Find available dishes at this restaurant</label>
                      <span>
                        <input id="swiggy-bb-dish-query" value={dishQuery} maxLength={120} onChange={event => setDishQuery(event.target.value)} placeholder="Search the restaurant menu" />
                        <button className="bb-swiggy-primary" disabled={busy || !dishQuery.trim()}>Search menu</button>
                      </span>
                    </form>

                    {dishes.length > 0 && (
                      <div className="swiggy-bb-dishes">
                        {dishes.map(dish => {
                          const draft = drafts[itemId(dish)] || initialDraft(dish);
                          const groups = variantGroups(dish);
                          return (
                            <article className="swiggy-bb-dish" key={dish.menu_item_id}>
                              <div className="swiggy-bb-dish-heading">
                                <span><b>{dish.name}</b><small>{group.restaurant.sourceType==='indiarestros'?`Menu price ${money(dish.price)} · Availability not provided`:`Menu price ${money(dish.price)} · ${dish.inStock} available`}</small></span>
                              </div>
                              {groups.map(group => (
                                <label key={group.id} className="swiggy-bb-option">
                                  {group.name}
                                  <select
                                    value={draft.variantSelections.find(option => option.groupId === group.id)?.variationId || ''}
                                    onChange={event => {
                                      const current = draft.variantSelections.filter(option => option.groupId !== group.id);
                                      changeDraft(dish, { variantSelections: [...current, { groupId: group.id, variationId: event.target.value }] });
                                    }}
                                  >
                                    <option value="">Choose</option>
                                    {group.options.map(option => (
                                      <option key={option.id} value={option.id} disabled={option.inStock === 0}>
                                        {option.name}{option.price !== undefined ? ` · ${money(option.price)}` : ''}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ))}
                              {(dish.addons || []).map(group => (
                                <fieldset className="swiggy-bb-addons" key={group.groupId}>
                                  <legend>{group.groupName} {group.maxAddons ? `(up to ${group.maxAddons})` : ''}</legend>
                                  {group.choices.map(choice => {
                                    const checked = draft.addons.some(addon => addon.groupId === group.groupId && addon.id === choice.id);
                                    return (
                                      <label key={choice.id}>
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={event => {
                                            const addons = draft.addons.filter(addon => !(addon.groupId === group.groupId && addon.id === choice.id));
                                            if (event.target.checked) addons.push({ groupId: group.groupId, id: choice.id, quantity: 1 });
                                            changeDraft(dish, { addons });
                                          }}
                                        />
                                        {choice.name} · {money(choice.price)}
                                      </label>
                                    );
                                  })}
                                </fieldset>
                              ))}
                              {group.restaurant.sourceType==='indiarestros' ? <p className="swiggy-bb-notice">IndiaRestros lists this menu item. It does not provide current stock, and no order can be placed from this listing.</p> : <div className="swiggy-bb-dish-actions">
                                <label>Quantity
                                  <input
                                    type="number"
                                    min="1"
                                    max={Math.min(100, Number(dish.inStock) || 100)}
                                    value={draft.quantity}
                                    onChange={event => changeDraft(dish, { quantity: Number(event.target.value) })}
                                  />
                                </label>
                                <button type="button" className="bb-swiggy-primary" disabled={busy || Number(dish.inStock) < 1} onClick={() => addDish(dish)}>
                                  Add to my selections
                                </button>
                              </div>}
                            </article>
                          );
                        })}
                      </div>
                    )}

                    <div className="swiggy-bb-members">
                      <h3>Group selections</h3>
                      {group.members.map(member => (
                        <section key={member.name} className="swiggy-bb-member">
                          <b>{member.name}{member.isViewer ? ' · You' : ''}</b>
                          {member.selections.length
                            ? member.selections.map((selection, index) => (
                              <div className="swiggy-bb-selection" key={`${selection.menu_item_id}-${index}`}>
                                <span>{selection.quantity} × {selection.name}</span>
                                {member.isViewer ? (
                                  <>
                                    <input
                                      aria-label={`Quantity for ${selection.name}`}
                                      type="number"
                                      min="1"
                                      max="100"
                                      value={selection.quantity}
                                      disabled={busy}
                                      onChange={event => changeSelectionQuantity(index, event.target.value)}
                                    />
                                    <button type="button" disabled={busy} onClick={() => removeSelection(index)}>Remove</button>
                                  </>
                                ) : <small>Selection by member</small>}
                              </div>
                            ))
                            : <small>No dishes selected yet.</small>}
                        </section>
                      ))}
                    </div>

                    {group.checkout && (
                      <section className="swiggy-bb-checkout">
                        <h3>Swiggy cart prepared · {group.checkout.mode}</h3>
                        {group.checkout.priceChanges?.length > 0 && (
                          <p>Menu prices changed since selection. Review the refreshed cart total below.</p>
                        )}
                        {group.checkout.cart.items.map((item, index) => (
                          <div key={`${item.menu_item_id}-${index}`}>
                            <span>{item.quantity} × {item.name}</span>
                            <b>{money(item.total)}</b>
                          </div>
                        ))}
                        <strong>Swiggy cart total: {money(group.checkout.cart.pricing.to_pay)}</strong>
                      </section>
                    )}

                    {group.viewerOrganizer && (
                      <button type="button" className="bb-swiggy-primary swiggy-bb-checkout-button" disabled={busy || !group.members.some(member => member.selections.length)} onClick={prepareCheckout}>
                        {busy ? 'Refreshing Swiggy cart…' : 'Prepare and refresh Swiggy cart'}
                      </button>
                    )}
                    <p className="swiggy-bb-no-order">This prepares a cart only. It does not place an order or collect or split payments.</p>
                    <button type="button" className="swiggy-bb-leave" disabled={busy} onClick={leaveGroup}>
                      {group.viewerOrganizer ? 'Cancel group' : 'Leave group'}
                    </button>
                  </>
                )}
              </>
            )}
            <div className="swiggy-bb-footer">
              <button type="button" onClick={() => setFlow(null)}>Close</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
