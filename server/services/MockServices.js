export class RestaurantService {
  constructor(discovery) {
    this.discovery = discovery;
  }

  list(studentId, options) {
    return this.discovery.searchRestaurants(studentId, options);
  }

  details(studentId, restaurantId, options) {
    return this.discovery.getRestaurantMenu(studentId, restaurantId, options);
  }
}

export class MenuService {
  constructor(discovery) {
    this.discovery = discovery;
  }

  list(studentId, restaurantId, options) {
    return this.discovery.getRestaurantMenu(studentId, restaurantId, options);
  }

  search(studentId, options) {
    return this.discovery.searchDishes(studentId, options);
  }
}

export class FoodOrderService { async create(order){return {id:order.id,status:'simulated-confirmed',...order}} }
export class ReservationService { async reserve(session){return {id:`RSV-${Date.now()}`,status:'simulated-confirmed',restaurant:session.restaurant,participants:session.members}} }
