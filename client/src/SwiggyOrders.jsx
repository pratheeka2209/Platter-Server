import React, { useCallback, useEffect, useState } from 'react';
import { Clock3, MapPin, PackageCheck, RefreshCw, ShoppingBag } from 'lucide-react';
import SwiggyAddressSelector from './SwiggyAddressSelector.jsx';
import './swiggy-orders.css';

function showValue(value) {
  return value === undefined || value === null || value === '' ? 'Not provided' : value;
}

function orderDate(value) {
  if (typeof value !== 'string' || !value) return 'Date not provided';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

async function request(api, token, path = '') {
  const response = await fetch(`${api}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Could not retrieve Swiggy order information.');
    error.code = body.code;
    error.status = response.status;
    throw error;
  }
  return body;
}

function errorText(error) {
  if (error.code === 'SWIGGY_ACCOUNT_NOT_CONNECTED') {
    return 'No Swiggy account is linked to this CampusBite student. Account linking and live order access are not available in this environment.';
  }
  if (error.code === 'SWIGGY_ACCOUNT_EXPIRED') {
    return 'The linked Swiggy session has expired. Reconnect the Swiggy account before viewing its orders.';
  }
  if (error.code === 'SWIGGY_OAUTH_REAUTH_REQUIRED') {
    return 'The linked Swiggy session needs to be reconnected before viewing orders.';
  }
  if (error.code === 'SWIGGY_ADDRESS_SELECTION_REQUIRED') {
    return 'Select a Swiggy delivery address above before loading order history.';
  }
  if (error.status === 401) return 'Your CampusBite session has expired. Sign in again.';
  return error.message;
}

export default function SwiggyOrders({ api, addressApi, token }) {
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [tracking, setTracking] = useState(null);
  const [trackingOrderId, setTrackingOrderId] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingRefreshUntil, setTrackingRefreshUntil] = useState(0);
  const [trackingClock, setTrackingClock] = useState(Date.now());
  const [trackingStoppedOrderId, setTrackingStoppedOrderId] = useState('');
  const [trackingEtaDisabledOrderId, setTrackingEtaDisabledOrderId] = useState('');
  const [actionError, setActionError] = useState('');

  const loadOrders = useCallback(async (manual = false) => {
    setError('');
    setActionError('');
    setSelectedOrderId('');
    setDetails(null);
    setTracking(null);
    setTrackingOrderId('');
    setTrackingRefreshUntil(0);
    setTrackingStoppedOrderId('');
    setTrackingEtaDisabledOrderId('');
    if (manual) setRefreshing(true);
    else setLoading(true);
    try {
      setHistory(await request(api, token));
    } catch (requestError) {
      setHistory(null);
      setError(errorText(requestError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, token]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    const remaining = trackingRefreshUntil - Date.now();
    if (remaining <= 0) {
      if (trackingClock < trackingRefreshUntil) setTrackingClock(Date.now());
      return undefined;
    }
    const timer = window.setTimeout(
      () => setTrackingClock(Date.now()),
      Math.min(remaining, 1000)
    );
    return () => window.clearTimeout(timer);
  }, [trackingRefreshUntil, trackingClock]);

  async function showDetails(order) {
    setSelectedOrderId(order.orderId);
    setDetails(null);
    setTracking(null);
    setActionError('');
    setDetailsLoading(true);
    try {
      setDetails(await request(api, token, `/${encodeURIComponent(order.orderId)}`));
    } catch (requestError) {
      setActionError(errorText(requestError));
    } finally {
      setDetailsLoading(false);
    }
  }

  async function refreshTracking(order) {
    if (trackingStoppedOrderId === order.orderId ||
        (trackingOrderId === order.orderId && trackingRefreshUntil > Date.now())) return;
    setSelectedOrderId(order.orderId);
    setTrackingOrderId(order.orderId);
    setTracking(null);
    setActionError('');
    setTrackingLoading(true);
    try {
      const trackingOnly = trackingEtaDisabledOrderId === order.orderId;
      const result = await request(
        api,
        token,
        `/${encodeURIComponent(order.orderId)}/tracking${trackingOnly ? '?trackingOnly=true' : ''}`
      );
      setTracking(result);
      if (result.deliveryStatus?.disabled) {
        setTrackingEtaDisabledOrderId(order.orderId);
      }
      if (result.deliveryStatus?.cancelled || result.deliveryStatus?.delivered) {
        setTrackingStoppedOrderId(order.orderId);
        setTrackingRefreshUntil(0);
      } else if (!result.deliveryStatus?.disabled &&
          Number.isFinite(result.deliveryStatus?.pollIntervalSec) &&
          result.deliveryStatus.pollIntervalSec > 0) {
        setTrackingRefreshUntil(Date.now() + result.deliveryStatus.pollIntervalSec * 1000);
        setTrackingClock(Date.now());
      } else {
        setTrackingRefreshUntil(0);
      }
    } catch (requestError) {
      setActionError(errorText(requestError));
    } finally {
      setTrackingLoading(false);
    }
  }

  return (
    <section className="swiggy-orders-section" aria-labelledby="swiggy-orders-heading">
      <div className="swiggy-orders-heading">
        <div>
          <span className="section-kicker">SWIGGY FOOD ORDERS</span>
          <h2 id="swiggy-orders-heading">Swiggy order history</h2>
        </div>
        <button
          type="button"
          className="bb-outline"
          onClick={() => loadOrders(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw size={14} /> {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <SwiggyAddressSelector
        api={addressApi}
        token={token}
        onSelectionChange={() => loadOrders(true)}
      />

      {history?.illustrative && (
        <p className="swiggy-orders-mock-notice" role="note">
          Illustrative mock orders only — these are not real Swiggy orders or account data.
        </p>
      )}
      {!history?.illustrative && history?.mode === 'live' && (
        <p className="swiggy-orders-source">Swiggy Food account orders</p>
      )}

      {loading && <p className="bb-loading" role="status">Loading Swiggy order history…</p>}
      {error && (
        <div className="bb-empty swiggy-orders-error" role="alert">
          <ShoppingBag size={24} />
          <p>{error}</p>
          <button type="button" className="bb-outline" onClick={() => loadOrders(true)}>
            Try again
          </button>
        </div>
      )}

      {!loading && !error && history?.orders?.length === 0 && (
        <div className="bb-empty">
          <ShoppingBag size={24} />
          <h3>No Swiggy orders found</h3>
          <p>There are no Swiggy orders available for this account.</p>
        </div>
      )}

      {!loading && !error && history?.orders?.length > 0 && (
        <div className="bb-orders">
          {history.orders.map(order => (
            <React.Fragment key={`swiggy:${order.orderId}`}>
              <article className="bb-order swiggy-order">
                <span className="bb-order-icon"><PackageCheck size={20} /></span>
                <div className="bb-order-main">
                  <b>{showValue(order.restaurantName)}</b>
                  <small>
                    SWIGGY FOOD · Order ID {order.orderId}
                    {order.restaurantAreaName ? ` · ${order.restaurantAreaName}` : ''}
                  </small>
                  <small>{showValue(order.orderedItems)}</small>
                  <small><Clock3 size={12} /> {orderDate(order.orderedTime)}</small>
                  <small>Status: {showValue(order.orderStatus)}</small>
                  {order.orderDeliveryStatus && order.orderDeliveryStatus !== order.orderStatus && (
                    <small>Delivery status: {order.orderDeliveryStatus}</small>
                  )}
                  {order.orderType && <small>{order.orderType}</small>}
                </div>
                {order.orderTotal !== undefined && <strong>{order.orderTotal}</strong>}
                <div className="swiggy-order-actions">
                  <button type="button" className="bb-outline" onClick={() => showDetails(order)}>
                    Order details
                  </button>
                  {order.isActiveOrder === true && (
                    <button
                      type="button"
                      className="bb-outline"
                      onClick={() => refreshTracking(order)}
                      disabled={(trackingLoading && trackingOrderId === order.orderId) ||
                        trackingStoppedOrderId === order.orderId ||
                        (trackingOrderId === order.orderId && trackingRefreshUntil > trackingClock)}
                    >
                      {trackingLoading && trackingOrderId === order.orderId
                        ? 'Tracking…'
                        : trackingStoppedOrderId === order.orderId
                          ? 'Tracking complete'
                          : trackingOrderId === order.orderId && trackingRefreshUntil > trackingClock
                            ? `Refresh in ${Math.ceil((trackingRefreshUntil - trackingClock) / 1000)}s`
                            : trackingOrderId === order.orderId ? 'Refresh tracking' : 'Track order'}
                    </button>
                  )}
                </div>
              </article>

              {selectedOrderId === order.orderId && detailsLoading && (
                <p className="bb-loading" role="status">Loading Swiggy order details…</p>
              )}
              {selectedOrderId === order.orderId && details?.order && (
                <div className="swiggy-order-panel">
                  <h3>Order details · {details.order.orderId}</h3>
                  <p className="swiggy-order-restaurant">
                    <MapPin size={14} /> {showValue(details.order.restaurant.name)}
                    {details.order.restaurant.areaName ? ` · ${details.order.restaurant.areaName}` : ''}
                  </p>
                  {details.order.restaurant.cuisines?.length > 0 && (
                    <p className="swiggy-order-muted">{details.order.restaurant.cuisines.join(', ')}</p>
                  )}
                  {details.order.restaurant.address && (
                    <p className="swiggy-order-muted">{details.order.restaurant.address}</p>
                  )}
                  <p>Status: {showValue(details.order.orderStatus)}</p>
                  {details.order.deliveryStatus && <p>Delivery status: {details.order.deliveryStatus}</p>}
                  <p>Order date: {orderDate(details.order.orderTime)}</p>
                  <ul>
                    {details.order.items.map((item, index) => (
                      <li key={item.itemId || `${details.order.orderId}:${index}`}>
                        <span>
                          {showValue(item.name)} × {showValue(item.quantity)}
                          {item.variants?.map(variant => ` · ${variant.name}`).join('')}
                          {item.addons?.map(addon => ` · ${addon.name}`).join('')}
                        </span>
                        {item.total !== undefined && <b>{item.total}</b>}
                      </li>
                    ))}
                  </ul>
                  {details.order.itemTotal !== undefined && <p>Items total: {details.order.itemTotal}</p>}
                  {details.order.orderTotal !== undefined && <p className="swiggy-order-total">Order total: {details.order.orderTotal}</p>}
                  {details.order.statusMessage && <small>{details.order.statusMessage}</small>}
                </div>
              )}

              {selectedOrderId === order.orderId && trackingOrderId === order.orderId && tracking && (
                <div className="swiggy-order-panel">
                  <h3>Delivery tracking · {tracking.orderId}</h3>
                  {!tracking.trackingAvailable && (
                    <p>Tracking tools are not currently advertised by the Swiggy MCP server.</p>
                  )}
                  {tracking.illustrative && (
                    <p className="swiggy-orders-mock-notice">Illustrative mock tracking — not real delivery updates.</p>
                  )}
                  {tracking.tracking?.orderStatus && <p>Status: {tracking.tracking.orderStatus}</p>}
                  {tracking.tracking?.etaText && <p>ETA: {tracking.tracking.etaText}</p>}
                  {tracking.tracking?.progressPercentage && <p>Progress: {tracking.tracking.progressPercentage}</p>}
                  {tracking.tracking?.subtitle && <p>{tracking.tracking.subtitle}</p>}
                  {tracking.deliveryStatus?.statusText && <p>Delivery status: {tracking.deliveryStatus.statusText}</p>}
                  {!tracking.deliveryStatus?.etaText &&
                    typeof tracking.deliveryStatus?.deliveryBy === 'number' && (
                    <p>Expected delivery: {new Date(tracking.deliveryStatus.deliveryBy).toLocaleString()}</p>
                  )}
                  {tracking.deliveryStatus?.etaText && <p>ETA: {tracking.deliveryStatus.etaText}</p>}
                  {trackingEtaDisabledOrderId === tracking.orderId && (
                    <p>Live ETA updates are disabled for this account.</p>
                  )}
                  {tracking.deliveryStatus?.delivered && <p>Swiggy reports this delivery as delivered.</p>}
                  {tracking.deliveryStatus?.cancelled && <p>Swiggy reports this order as cancelled.</p>}
                  {trackingEtaDisabledOrderId === tracking.orderId && (
                    <p>Further refreshes will use Swiggy order tracking without polling the disabled ETA status tool.</p>
                  )}
                  {typeof tracking.deliveryStatus?.pollIntervalSec === 'number' && (
                    <small>Swiggy recommends waiting at least {tracking.deliveryStatus.pollIntervalSec} seconds before the next status refresh.</small>
                  )}
                  {tracking.statusMessage && <small>{tracking.statusMessage}</small>}
                  <button
                    type="button"
                    className="bb-outline"
                    onClick={() => refreshTracking(order)}
                    disabled={trackingLoading}
                  >
                    <RefreshCw size={13} /> Refresh tracking
                  </button>
                </div>
              )}
            </React.Fragment>
          ))}
        </div>
      )}

      {actionError && <p className="bb-inline-error" role="alert">{actionError}</p>}
    </section>
  );
}
