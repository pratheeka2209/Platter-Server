import crypto from 'node:crypto';
import express from 'express';

function orderError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function requiredTool(result, name) {
  if (!result.available) {
    throw orderError(
      `The Swiggy MCP server does not currently advertise ${name}.`,
      501,
      'SWIGGY_ORDER_TOOL_UNAVAILABLE'
    );
  }
  return result.data;
}

function orderIdOf(order) {
  if (typeof order?.orderId === 'string' && order.orderId.length > 0) return order.orderId;
  if (typeof order?.orderId === 'number' && Number.isFinite(order.orderId)) {
    return String(order.orderId);
  }
  return null;
}

function orderHistoryEntry(order) {
  const orderId = orderIdOf(order);
  if (!orderId) {
    throw orderError('Swiggy returned an invalid order history response.', 502, 'SWIGGY_ORDER_RESPONSE_INVALID');
  }
  return {
    orderId,
    ...(typeof order.restaurantId === 'string' ? { restaurantId: order.restaurantId } : {}),
    ...(typeof order.restaurantName === 'string' ? { restaurantName: order.restaurantName } : {}),
    ...(typeof order.restaurantAreaName === 'string' ? { restaurantAreaName: order.restaurantAreaName } : {}),
    ...(typeof order.orderTotal === 'string' || typeof order.orderTotal === 'number'
      ? { orderTotal: order.orderTotal }
      : {}),
    ...(typeof order.orderStatus === 'string' ? { orderStatus: order.orderStatus } : {}),
    ...(typeof order.orderDeliveryStatus === 'string'
      ? { orderDeliveryStatus: order.orderDeliveryStatus }
      : {}),
    ...(typeof order.orderType === 'string' ? { orderType: order.orderType } : {}),
    ...(typeof order.orderedItems === 'string' ? { orderedItems: order.orderedItems } : {}),
    ...(typeof order.orderedTime === 'string' ? { orderedTime: order.orderedTime } : {}),
    ...(typeof order.isActiveOrder === 'boolean' ? { isActiveOrder: order.isActiveOrder } : {})
  };
}

function publicOrderDetails(order, orderId, isActiveOrder, statusMessage) {
  if (!order || typeof order !== 'object' || Array.isArray(order) ||
      (order.order_id !== undefined && String(order.order_id) !== orderId) ||
      !Array.isArray(order.order_items)) {
    throw orderError('Swiggy returned invalid order details.', 502, 'SWIGGY_ORDER_RESPONSE_INVALID');
  }

  const items = order.order_items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw orderError('Swiggy returned invalid order details.', 502, 'SWIGGY_ORDER_RESPONSE_INVALID');
    }
    return {
      ...(typeof item.item_id === 'string' ? { itemId: item.item_id } : {}),
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      ...(typeof item.quantity === 'string' || typeof item.quantity === 'number'
        ? { quantity: item.quantity }
        : {}),
      ...(typeof item.total === 'string' || typeof item.total === 'number'
        ? { total: item.total }
        : {}),
      ...(typeof item.final_price === 'string' || typeof item.final_price === 'number'
        ? { finalPrice: item.final_price }
        : {}),
      ...(Array.isArray(item.variants)
        ? { variants: item.variants.filter(variant => variant && typeof variant.name === 'string')
          .map(variant => ({ name: variant.name, ...(typeof variant.price === 'number' ? { price: variant.price } : {}) })) }
        : {}),
      ...(Array.isArray(item.addons)
        ? { addons: item.addons.filter(addon => addon && typeof addon.name === 'string')
          .map(addon => ({ name: addon.name, ...(typeof addon.price === 'number' ? { price: addon.price } : {}) })) }
        : {})
    };
  });

  return {
    orderId,
    restaurant: {
      ...(typeof order.restaurant_id === 'string' ? { id: order.restaurant_id } : {}),
      ...(typeof order.restaurant_name === 'string' ? { name: order.restaurant_name } : {}),
      ...(typeof order.restaurant_address === 'string' ? { address: order.restaurant_address } : {}),
      ...(typeof order.restaurant_locality === 'string' ? { locality: order.restaurant_locality } : {}),
      ...(typeof order.restaurant_area_name === 'string' ? { areaName: order.restaurant_area_name } : {}),
      ...(Array.isArray(order.restaurant_cuisine)
        ? { cuisines: order.restaurant_cuisine.filter(cuisine => typeof cuisine === 'string') }
        : {})
    },
    items,
    ...(typeof order.order_time === 'string' ? { orderTime: order.order_time } : {}),
    ...(typeof order.confirmed_time === 'string' ? { confirmedTime: order.confirmed_time } : {}),
    ...(typeof order.order_status === 'string' ? { orderStatus: order.order_status } : {}),
    ...(typeof order.post_status === 'string' ? { deliveryStatus: order.post_status } : {}),
    ...(typeof order.order_type === 'string' ? { orderType: order.order_type } : {}),
    ...(typeof order.order_total === 'string' || typeof order.order_total === 'number'
      ? { orderTotal: order.order_total }
      : {}),
    ...(typeof order.item_total === 'string' || typeof order.item_total === 'number'
      ? { itemTotal: order.item_total }
      : {}),
    ...(typeof isActiveOrder === 'boolean' ? { isActiveOrder } : {}),
    ...(typeof statusMessage === 'string' ? { statusMessage } : {})
  };
}

function publicTrackingEntry(order, orderId) {
  if (!order || typeof order !== 'object' || String(order.orderId) !== orderId) {
    throw orderError('Swiggy returned invalid tracking information.', 502, 'SWIGGY_ORDER_RESPONSE_INVALID');
  }
  return {
    orderId,
    ...(typeof order.title === 'string' ? { title: order.title } : {}),
    ...(typeof order.subtitle === 'string' ? { subtitle: order.subtitle } : {}),
    ...(typeof order.etaText === 'string' ? { etaText: order.etaText } : {}),
    ...(typeof order.orderStatus === 'string' ? { orderStatus: order.orderStatus } : {}),
    ...(typeof order.progressPercentage === 'string'
      ? { progressPercentage: order.progressPercentage }
      : {})
  };
}

function publicDeliveryStatus(data, orderId) {
  if (!data || typeof data !== 'object' || String(data.orderId) !== orderId) {
    throw orderError('Swiggy returned invalid delivery status.', 502, 'SWIGGY_ORDER_RESPONSE_INVALID');
  }
  return {
    orderId,
    ...(typeof data.deliveryBy === 'number' || data.deliveryBy === null
      ? { deliveryBy: data.deliveryBy }
      : {}),
    ...(typeof data.serverNow === 'number' ? { serverNow: data.serverNow } : {}),
    ...(typeof data.etaText === 'string' ? { etaText: data.etaText } : {}),
    ...(typeof data.cancelled === 'boolean' ? { cancelled: data.cancelled } : {}),
    ...(typeof data.delivered === 'boolean' ? { delivered: data.delivered } : {}),
    ...(typeof data.disabled === 'boolean' ? { disabled: data.disabled } : {}),
    ...(typeof data.statusText === 'string' ? { statusText: data.statusText } : {}),
    ...(typeof data.pollIntervalSec === 'number' ? { pollIntervalSec: data.pollIntervalSec } : {})
  };
}

export function createSwiggyFoodOrdersRouter({ config, foodDiscovery, oauthService, logger }) {
  const router = express.Router();

  async function ensureAccess(studentId) {
    if (config.mode === 'mock') return;

    const connection = await oauthService.getStatus(studentId);
    if (!connection.connected) {
      throw orderError('No Swiggy account is linked to this CampusBite student.', 409, 'SWIGGY_ACCOUNT_NOT_CONNECTED');
    }
  }

  async function loadHistory(studentId, options = {}) {
    await ensureAccess(studentId);
    const result = await foodDiscovery.getFoodOrders(studentId, options);
    const data = requiredTool(result, 'get_food_orders');
    return {
      orders: data.orders.map(orderHistoryEntry),
      ...(typeof data.statusMessage === 'string' ? { statusMessage: data.statusMessage } : {})
    };
  }

  async function findOwnedOrder(studentId, orderId) {
    if (!orderId || orderId.length > 200) {
      throw orderError('Provide a valid Swiggy order ID.', 400, 'SWIGGY_ORDER_ID_INVALID');
    }
    const history = await loadHistory(studentId);
    const order = history.orders.find(item => item.orderId === orderId);
    if (!order) throw orderError('Swiggy order not found for this account.', 404, 'SWIGGY_ORDER_NOT_FOUND');
    return order;
  }

  function sendError(res, error, correlationId) {
    const status = Number.isInteger(error?.status) ? error.status : 502;
    if (status >= 500) {
      logger?.warn('swiggy_order_request_failed', {
        correlationId,
        mode: config.mode,
        status,
        error: error?.code || error?.name || 'SwiggyOrderError'
      });
    }
    const message = status >= 500
      ? status === 503
        ? 'Swiggy order history and tracking are unavailable in this environment.'
        : status === 501
          ? error.message
          : 'Swiggy could not retrieve order information. Try again.'
      : error.message;
    return res.status(status).json({
      error: message,
      ...(typeof error?.code === 'string' ? { code: error.code } : {})
    });
  }

  router.get('/', async (req, res) => {
    const correlationId = crypto.randomUUID();
    try {
      const activeOnly = req.query.activeOnly === undefined
        ? undefined
        : req.query.activeOnly === 'true'
          ? true
          : req.query.activeOnly === 'false'
            ? false
            : null;
      if (activeOnly === null) {
        return res.status(400).json({ error: 'activeOnly must be true or false.' });
      }
      let orderCount;
      if (req.query.orderCount !== undefined) {
        orderCount = Number(req.query.orderCount);
        if (!Number.isSafeInteger(orderCount) || orderCount < 1 || orderCount > 15) {
          return res.status(400).json({ error: 'orderCount must be a whole number between 1 and 15.' });
        }
      }
      const history = await loadHistory(req.user.id, { activeOnly, orderCount });
      res.setHeader('x-correlation-id', correlationId);
      res.json({
        provider: 'swiggy',
        mode: config.mode,
        illustrative: config.mode === 'mock',
        ...history
      });
    } catch (error) {
      res.setHeader('x-correlation-id', correlationId);
      sendError(res, error, correlationId);
    }
  });

  router.get('/:orderId', async (req, res) => {
    const correlationId = crypto.randomUUID();
    try {
      const orderId = req.params.orderId;
      const ownedOrder = await findOwnedOrder(req.user.id, orderId);
      const result = await foodDiscovery.getFoodOrderDetails(req.user.id, orderId);
      const data = requiredTool(result, 'get_food_order_details');
      res.setHeader('x-correlation-id', correlationId);
      res.json({
        provider: 'swiggy',
        mode: config.mode,
        illustrative: config.mode === 'mock',
        order: publicOrderDetails(data.order, orderId, ownedOrder.isActiveOrder, data.statusMessage)
      });
    } catch (error) {
      res.setHeader('x-correlation-id', correlationId);
      sendError(res, error, correlationId);
    }
  });

  router.get('/:orderId/tracking', async (req, res) => {
    const correlationId = crypto.randomUUID();
    try {
      const orderId = req.params.orderId;
      const trackingOnly = req.query.trackingOnly === undefined
        ? false
        : req.query.trackingOnly === 'true'
          ? true
          : req.query.trackingOnly === 'false'
            ? false
            : null;
      if (trackingOnly === null) {
        throw orderError('trackingOnly must be true or false.', 400, 'SWIGGY_TRACKING_OPTION_INVALID');
      }
      const ownedOrder = await findOwnedOrder(req.user.id, orderId);
      if (ownedOrder.isActiveOrder !== true) {
        throw orderError('Tracking is only available for orders Swiggy currently marks as active.', 409, 'SWIGGY_ORDER_NOT_ACTIVE');
      }

      const trackingResult = await foodDiscovery.trackFoodOrder(req.user.id, orderId);
      const deliveryResult = trackingOnly
        ? { available: false }
        : await foodDiscovery.getFoodDeliveryStatus(req.user.id, orderId);
      const trackingData = trackingResult.available
        ? trackingResult.data
        : null;
      const deliveryData = deliveryResult.available
        ? deliveryResult.data
        : null;
      const tracking = trackingData?.orders
        .map(item => publicTrackingEntry(item, orderId))
        .find(item => item.orderId === orderId) || null;

      res.setHeader('x-correlation-id', correlationId);
      res.json({
        provider: 'swiggy',
        mode: config.mode,
        illustrative: config.mode === 'mock',
        orderId,
        trackingAvailable: Boolean(trackingResult.available || deliveryResult.available),
        ...(tracking ? { tracking } : {}),
        ...(typeof trackingData?.statusMessage === 'string'
          ? { statusMessage: trackingData.statusMessage }
          : {}),
        ...(deliveryData ? { deliveryStatus: publicDeliveryStatus(deliveryData, orderId) } : {})
      });
    } catch (error) {
      res.setHeader('x-correlation-id', correlationId);
      sendError(res, error, correlationId);
    }
  });

  return router;
}
