import { MockMcpTransport } from './MockMcpTransport.js';
import { isLiveReadOnlyTool, SwiggyMcpClient } from './mcpClient.js';

const MOCK_ADDRESS_ID = 'mock-campus-address';
const ADDRESS_PAGE_SIZE = 10;
const MAX_ADDRESS_PAGES = 100;

function invalidArgument(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function addressError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function invalidToolResponse() {
  return Object.assign(new Error('The Swiggy Food tool returned an unexpected response.'), {
    status: 502,
    code: 'SWIGGY_FOOD_RESPONSE_INVALID'
  });
}

function normalizeAddress(address) {
  if (!address || typeof address !== 'object' || Array.isArray(address) ||
      typeof address.id !== 'string' || !address.id.trim() || address.id.length > 200 ||
      typeof address.addressLine !== 'string' || !address.addressLine.trim()) {
    throw addressError('Swiggy returned an invalid address list.', 502, 'SWIGGY_ADDRESS_RESPONSE_INVALID');
  }
  return {
    id: address.id.trim(),
    addressLine: address.addressLine.trim().replace(/\s+/g, ' ').slice(0, 500),
    ...(typeof address.addressCategory === 'string' && address.addressCategory.trim()
      ? { addressCategory: address.addressCategory.trim().slice(0, 80) }
      : {}),
    ...(typeof address.addressTag === 'string' && address.addressTag.trim()
      ? { addressTag: address.addressTag.trim().slice(0, 80) }
      : {})
  };
}

function normalizeAddressPage(data, requestedPage, requestedPageSize) {
  const pagination = data?.pagination;
  if (!data || !Array.isArray(data.addresses) || !pagination ||
      !Number.isSafeInteger(pagination.page) || pagination.page !== requestedPage ||
      !Number.isSafeInteger(pagination.pageSize) || pagination.pageSize < 1 ||
      pagination.pageSize > ADDRESS_PAGE_SIZE ||
      !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      !Number.isSafeInteger(pagination.totalPages) || pagination.totalPages < 0 ||
      typeof pagination.hasMore !== 'boolean' ||
      pagination.pageSize !== requestedPageSize ||
      data.addresses.length > pagination.pageSize ||
      (pagination.hasMore && pagination.page >= pagination.totalPages)) {
    throw addressError('Swiggy returned an invalid address list.', 502, 'SWIGGY_ADDRESS_RESPONSE_INVALID');
  }
  return {
    addresses: data.addresses.map(normalizeAddress),
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: pagination.total,
      totalPages: pagination.totalPages,
      hasMore: pagination.hasMore
    }
  };
}

function schemaSupportsAddressId(schema) {
  if (!schema || typeof schema !== 'object') return false;
  if (schema.properties?.addressId || schema.required?.includes('addressId')) return true;
  return ['allOf', 'anyOf', 'oneOf'].some(key =>
    Array.isArray(schema[key]) && schema[key].some(schemaSupportsAddressId)
  );
}

function schemaRequiresLocation(schema) {
  if (!schema || typeof schema !== 'object') return false;
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (required.includes('addressId') ||
      (required.includes('latitude') && required.includes('longitude'))) return true;
  return ['allOf', 'anyOf', 'oneOf'].some(key =>
    Array.isArray(schema[key]) && schema[key].some(schemaRequiresLocation)
  );
}

function locationArguments(location = {}, { required = false, mockDefault = false } = {}) {
  const addressId = typeof location.addressId === 'string' ? location.addressId.trim() : '';
  const latitude = location.latitude === undefined ? undefined : Number(location.latitude);
  const longitude = location.longitude === undefined ? undefined : Number(location.longitude);

  if (addressId) return { addressId };
  if (latitude !== undefined || longitude !== undefined) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      throw invalidArgument('Provide a valid latitude and longitude pair.');
    }
    return { latitude, longitude };
  }
  if (required && mockDefault) return { addressId: MOCK_ADDRESS_ID };
  if (required) throw invalidArgument('Provide an addressId or latitude and longitude.');
  return {};
}

export class SwiggyFoodDiscovery {
  constructor({
    config,
    logger,
    transportFactory,
    liveTransportFactory,
    oauthService,
    inspectDb,
    transact
  }) {
    this.config = config;
    this.logger = logger;
    this.transportFactory = transportFactory || (studentId => new MockMcpTransport({ studentId }));
    this.liveTransportFactory = liveTransportFactory;
    this.oauthService = oauthService;
    this.inspectDb = inspectDb;
    this.transact = transact;
    this.clients = new Map();
  }

  getClient(studentId) {
    if (!studentId) throw invalidArgument('A signed-in CampusBite student is required.');
    let client = this.clients.get(studentId);
    if (!client) {
      client = new SwiggyMcpClient({
        mode: this.config.mode,
        liveUrl: this.config.liveUrl,
        transportFactory: () => this.transportFactory(studentId),
        liveTransportFactory: this.liveTransportFactory
          ? (url, options) => this.liveTransportFactory(studentId, url, options)
          : undefined,
        accessTokenProvider: this.oauthService
          ? options => this.oauthService.getAccessToken(studentId, options)
          : undefined,
        logger: this.logger,
        maxArgumentsBytes: this.config.maxArgumentsBytes
      });
      this.clients.set(studentId, client);
    }
    return client;
  }

  assertLiveToolAllowed(name) {
    if (this.config.mode === 'live' && !this.config.oauth.enabled) {
      throw Object.assign(
        new Error('Swiggy MCP access is unavailable until delegated OAuth is approved and configured.'),
        { status: 503, code: 'SWIGGY_OAUTH_UNAVAILABLE' }
      );
    }
    if (this.config.mode === 'live' && !isLiveReadOnlyTool(name)) {
      throw Object.assign(
        new Error('This Swiggy operation is not enabled for live access in this phase.'),
        { status: 503, code: 'SWIGGY_LIVE_OPERATION_NOT_ENABLED' }
      );
    }
  }

  async prepareToolArguments(studentId, name, args, catalogue) {
    if (this.config.mode !== 'live') return args;
    const tool = catalogue.tools.find(item => item.name === name);
    if (!tool) return args;
    if (schemaSupportsAddressId(tool.inputSchema)) {
      const selectedAddress = await this.requireSelectedAddress(studentId);
      const {
        addressId: ignoredAddressId,
        latitude: ignoredLatitude,
        longitude: ignoredLongitude,
        ...safeArguments
      } = args;
      return { ...safeArguments, addressId: selectedAddress.id };
    }
    if (schemaRequiresLocation(tool.inputSchema)) {
      throw addressError(
        'This Swiggy operation requires location input that CampusBite cannot safely provide.',
        503,
        'SWIGGY_ADDRESS_LOCATION_UNSUPPORTED'
      );
    }
    return args;
  }

  async call(studentId, name, args) {
    this.assertLiveToolAllowed(name);
    const client = this.getClient(studentId);
    const catalogue = await client.listTools();
    const safeArguments = await this.prepareToolArguments(studentId, name, args, catalogue);
    return client.callTool({ name, arguments: safeArguments });
  }

  async callAdvertisedTool(studentId, name, args) {
    this.assertLiveToolAllowed(name);
    const client = this.getClient(studentId);
    const catalogue = await client.listTools({ forceRefresh: true });
    if (!catalogue.tools.some(tool => tool.name === name)) {
      return { available: false };
    }
    const safeArguments = await this.prepareToolArguments(studentId, name, args, catalogue);
    return {
      available: true,
      data: await client.callTool({ name, arguments: safeArguments })
    };
  }

  async getAddresses(studentId, { page = 1, pageSize = ADDRESS_PAGE_SIZE } = {}) {
    if (!Number.isSafeInteger(page) || page < 1 ||
        !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > ADDRESS_PAGE_SIZE) {
      throw invalidArgument('Address page must be positive and pageSize must be between 1 and 10.');
    }
    const result = await this.callAdvertisedTool(studentId, 'get_addresses', { page, pageSize });
    if (!result.available) {
      throw addressError(
        'The Swiggy MCP server does not currently advertise get_addresses.',
        501,
        'SWIGGY_ADDRESS_TOOL_UNAVAILABLE'
      );
    }
    return normalizeAddressPage(result.data, page, pageSize);
  }

  async findOwnedAddress(studentId, addressId) {
    let page = await this.getAddresses(studentId, { page: 1, pageSize: ADDRESS_PAGE_SIZE });
    const totalPages = page.pagination.totalPages;
    if (totalPages > MAX_ADDRESS_PAGES) {
      throw addressError('Swiggy returned too many address pages to validate safely.', 502, 'SWIGGY_ADDRESS_RESPONSE_INVALID');
    }
    const expectedTotal = page.pagination.total;
    for (let currentPage = 1; currentPage <= totalPages; currentPage++) {
      if (currentPage > 1) {
        page = await this.getAddresses(studentId, {
          page: currentPage,
          pageSize: ADDRESS_PAGE_SIZE
        });
        if (page.pagination.total !== expectedTotal ||
            page.pagination.totalPages !== totalPages) {
          throw addressError(
            'The Swiggy address list changed during validation. Refresh and try again.',
            409,
            'SWIGGY_ADDRESS_LIST_CHANGED'
          );
        }
      }
      const match = page.addresses.find(address => address.id === addressId);
      if (match) return match;
    }
    return null;
  }

  async getAddressSelection(studentId) {
    if (typeof this.inspectDb !== 'function') {
      throw addressError('Swiggy address selection is unavailable.', 503, 'SWIGGY_ADDRESS_STORAGE_UNAVAILABLE');
    }
    return this.inspectDb(db =>
      (db.swiggyAddressSelections || []).find(item => item.studentId === studentId) || null
    );
  }

  async getSelectedAddress(studentId) {
    const selection = await this.getAddressSelection(studentId);
    if (!selection) return null;
    const address = await this.findOwnedAddress(studentId, selection.addressId);
    if (address) return address;
    await this.clearSelectedAddress(studentId);
    return null;
  }

  async requireSelectedAddress(studentId) {
    const address = await this.getSelectedAddress(studentId);
    if (!address) {
      throw addressError(
        'Select a Swiggy delivery address before using this feature.',
        409,
        'SWIGGY_ADDRESS_SELECTION_REQUIRED'
      );
    }
    return address;
  }

  async selectAddress(studentId, addressId) {
    if (typeof addressId !== 'string' || !addressId.trim() || addressId.length > 200) {
      throw invalidArgument('Provide a valid Swiggy addressId.');
    }
    if (typeof this.transact !== 'function') {
      throw addressError('Swiggy address selection is unavailable.', 503, 'SWIGGY_ADDRESS_STORAGE_UNAVAILABLE');
    }
    const address = await this.findOwnedAddress(studentId, addressId.trim());
    if (!address) {
      throw addressError(
        'That address is not available in this student’s Swiggy account.',
        404,
        'SWIGGY_ADDRESS_NOT_FOUND'
      );
    }
    await this.transact(db => {
      db.swiggyAddressSelections = Array.isArray(db.swiggyAddressSelections)
        ? db.swiggyAddressSelections.filter(item => item.studentId !== studentId)
        : [];
      db.swiggyAddressSelections.push({ studentId, addressId: address.id });
    });
    return address;
  }

  async clearSelectedAddress(studentId) {
    if (typeof this.transact !== 'function') {
      throw addressError('Swiggy address selection is unavailable.', 503, 'SWIGGY_ADDRESS_STORAGE_UNAVAILABLE');
    }
    await this.transact(db => {
      db.swiggyAddressSelections = (db.swiggyAddressSelections || [])
        .filter(item => item.studentId !== studentId);
    });
    return null;
  }

  async getFoodOrders(studentId, { activeOnly, orderCount } = {}) {
    const result = await this.callAdvertisedTool(studentId, 'get_food_orders', {
      ...(this.config.mode === 'mock' ? { addressId: MOCK_ADDRESS_ID } : {}),
      ...(activeOnly === undefined ? {} : { activeOnly }),
      ...(orderCount === undefined ? {} : { orderCount })
    });
    if (!result.available) return result;
    if (!result.data || !Array.isArray(result.data.orders)) throw invalidToolResponse();
    return result;
  }

  async getFoodOrderDetails(studentId, orderId) {
    const result = await this.callAdvertisedTool(studentId, 'get_food_order_details', { orderId });
    if (!result.available) return result;
    if (!result.data?.order || typeof result.data.order !== 'object') throw invalidToolResponse();
    return result;
  }

  async trackFoodOrder(studentId, orderId) {
    const result = await this.callAdvertisedTool(studentId, 'track_food_order', { orderId });
    if (!result.available) return result;
    if (!result.data || !Array.isArray(result.data.orders)) throw invalidToolResponse();
    return result;
  }

  async getFoodDeliveryStatus(studentId, orderId) {
    const result = await this.callAdvertisedTool(studentId, 'get_food_delivery_status', { orderId });
    if (!result.available) return result;
    if (!result.data || typeof result.data !== 'object' ||
        String(result.data.orderId) !== String(orderId)) {
      throw invalidToolResponse();
    }
    return result;
  }

  async searchRestaurants(studentId, options = {}) {
    const query = typeof options.query === 'string' && options.query.trim()
      ? options.query.trim()
      : 'popular restaurants';
    const data = await this.call(studentId, 'search_restaurants', {
      query,
      offset: options.offset ?? 0,
      ...locationArguments(options)
    });
    if (!data || !Array.isArray(data.restaurants) || !Array.isArray(data.dishes)) {
      throw invalidToolResponse();
    }
    return data;
  }

  async getRestaurantMenu(studentId, restaurantId, options = {}) {
    if (typeof restaurantId !== 'string' || !restaurantId.trim()) {
      throw invalidArgument('A restaurantId is required.');
    }
    const data = await this.call(studentId, 'get_restaurant_menu', {
      restaurantId: restaurantId.trim(),
      page: options.page ?? 1,
      pageSize: options.pageSize ?? 5,
      ...locationArguments(options, {
        required: this.config.mode !== 'live',
        mockDefault: this.config.mode === 'mock'
      })
    });
    if (!data || !data.restaurant || !Array.isArray(data.categories)) {
      throw invalidToolResponse();
    }
    return data;
  }

  async searchDishes(studentId, options = {}) {
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    if (!query) throw invalidArgument('A dish search query is required.');
    const restaurantId = typeof options.restaurantId === 'string'
      ? options.restaurantId.trim()
      : '';
    const data = await this.call(studentId, 'search_menu', {
      query,
      offset: options.offset ?? 0,
      ...(restaurantId ? { restaurantIdOfAddedItem: restaurantId } : {}),
      ...(options.vegFilter === 1 ? { vegFilter: 1 } : {}),
      ...locationArguments(options)
    });
    if (!data || !Array.isArray(data.items)) throw invalidToolResponse();
    return data;
  }

  async updateFoodCart(studentId, options = {}) {
    const data = await this.call(studentId, 'update_food_cart', {
      restaurantId: options.restaurantId,
      restaurantName: options.restaurantName,
      cartItems: options.cartItems,
      ...locationArguments(options)
    });
    if (!data || !data.data || typeof data.data !== 'object') throw invalidToolResponse();
    return data.data;
  }

  async getFoodCart(studentId, options = {}) {
    const data = await this.call(studentId, 'get_food_cart', {
      restaurantName: options.restaurantName,
      ...locationArguments(options, { required: true, mockDefault: this.config.mode === 'mock' })
    });
    if (!data || !data.data || typeof data.data !== 'object') throw invalidToolResponse();
    return data.data;
  }
}
