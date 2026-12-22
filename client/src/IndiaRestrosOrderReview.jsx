import { ArrowLeft, ArrowRight, MapPin, ShoppingBag, Users } from 'lucide-react';

const money = value => `₹${Number(value || 0).toLocaleString('en-IN')}`;

export default function IndiaRestrosOrderReview({ order, onBack, onOrderGroup, onClear }) {
  if (!order?.restaurant || !Array.isArray(order.items) || order.items.length === 0) {
    return <main className="page-main ir-review-page">
      <div className="page-title"><span className="section-kicker">ORDER REVIEW · INDIARESTROS</span><h1>Your order</h1></div>
      <section className="ir-review-empty"><p>No restaurant items are waiting for review.</p><button className="bb-outline" type="button" onClick={onBack}><ArrowLeft size={15}/> Back to restaurants</button></section>
    </main>;
  }

  const total = order.items.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);

  return <main className="page-main ir-review-page">
    <div className="page-title">
      <span className="section-kicker">ORDER REVIEW · INDIARESTROS</span>
      <h1>Review your order</h1>
      <p>Check your selected menu items before choosing how to order.</p>
    </div>
    <section className="ir-review-card" aria-labelledby="ir-review-restaurant">
      <div className="ir-review-restaurant">
        <div>
          <span className="section-kicker">SELECTED RESTAURANT</span>
          <h2 id="ir-review-restaurant">{order.restaurant.name}</h2>
          <p><MapPin size={14}/>{order.restaurant.address || [order.restaurant.locality, order.restaurant.city].filter(Boolean).join(', ') || 'Address not listed'}</p>
          {order.location?.label && <small>Order location: {order.location.label}</small>}
        </div>
        <button className="bb-outline" type="button" onClick={onBack}><ArrowLeft size={15}/> Back to restaurants</button>
      </div>
      <div className="ir-review-items">
        {order.items.map(item => <article className="ir-review-item" key={item.id}>
          <span><b>{item.quantity} × {item.name}</b><small>{money(item.price)} each</small></span>
          <strong>{money(Number(item.price) * item.quantity)}</strong>
        </article>)}
      </div>
      <div className="ir-review-total"><span>Total from listed menu prices</span><strong>{money(total)}</strong></div>
      <p className="ir-review-disclaimer">Prices and menu availability are based on the IndiaRestros listing and are not restaurant-confirmed.</p>
      <div className="ir-review-choices">
        <article className="ir-review-choice">
          <span className="ir-review-choice-icon"><ShoppingBag size={18}/></span>
          <h3>Order Solo</h3>
          <p>Review your individual items and total.</p>
          <p className="ir-review-unavailable" role="status">Solo ordering for IndiaRestros menu items is not available yet. No compatible order endpoint is configured, so this order cannot be submitted.</p>
          <button type="button" className="ir-order-link" disabled aria-disabled="true">Solo ordering unavailable</button>
        </article>
        <article className="ir-review-choice">
          <span className="ir-review-choice-icon"><Users size={18}/></span>
          <h3>Order Group</h3>
          <p>Create a BatchBite group or join an existing one. Your restaurant and compatible selected items will be carried forward.</p>
          <button type="button" className="ir-order-link" onClick={onOrderGroup}>Continue to BatchBite <ArrowRight size={15}/></button>
        </article>
      </div>
      <button className="ir-review-clear" type="button" onClick={onClear}>Clear this order</button>
    </section>
  </main>;
}
