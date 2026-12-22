# CampusBite

A responsive campus food community prototype built with React, Vite, Express and local JSON persistence. BatchBite demonstrates simulated surplus meal group pricing; Food Buddy demonstrates student meetups at public restaurants. All inventory, student verification, checkout and reservations are demonstration data. Phase 1 adds disabled-by-default delegated Swiggy account-linking foundations; Phase 2 adds explicitly labeled mock-backed restaurant discovery and menu browsing. No live Swiggy data or order placement is enabled.

## Requirements

- Node.js 20 or newer and npm
- VS Code (optional)

## Run locally

From the project root in a VS Code terminal:

```powershell
npm install
npm --prefix server install
npm --prefix client install
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`). The Express API runs at `http://localhost:4000`. For a production frontend build, run `npm run build`; to run only the API, use `npm --prefix server start`.

The API writes state to `server/data/db.json`. To reset saved demo state, stop the server and restore that file to `{ "students": [], "groups": [], "orders": [], "sessions": [] }`.

## Demo accounts

Create an account in the app using an email and a password of at least 10 characters. Passwords are stored as scrypt hashes and API access uses an expiring bearer session. This is account authentication only: the app does not verify email addresses, college enrollment, or student identity. Profile preferences are saved to the local JSON store.

## Hackathon demos

### BatchBite

BatchBite keeps its existing local-surplus ordering and simulated group-payment paths unchanged. It also offers a separate group flow that uses Swiggy restaurant/menu results to collect member selections and prepare one organizer-scoped Swiggy cart. The Swiggy flow is mock-only: it does not place an order or collect or split payments.

To demonstrate an individual order, select a meal, choose a quantity, review the calculated total and confirm. The order gets an ID and is saved under My Orders.

To demonstrate a shared group order:

1. Select **Start a Group**, enter a name and your quantity. The created group shows an invite code and a copyable link.
2. Open the link in a second browser/profile signed into a different account, or enter the code from BatchBite / My Groups. The join screen shows the meal, organizer, current members, and price before joining.
3. Select the second student’s quantity and join. Prices update as the total reaches each tier. For biryani: 1–4 meals ₹120, 5–9 ₹100, 10–19 ₹85 and 20+ ₹70 per meal. These prices are sample data.
4. The organiser finalises the group. That closes membership and locks each member’s personal amount.
5. Each student pays their own share from their account using **Pay My Share**. The payment dashboard shows paid and pending amounts. The group becomes Confirmed only after every member pays.

To demonstrate the Swiggy group-cart preparation:

1. In BatchBite, choose **Start a restaurant group**, search for an open restaurant and create the group.
2. Share its `SG-` invite code. Other signed-in students can join and select dishes, variants and add-ons from that restaurant's menu.
3. The organizer can prepare and refresh the consolidated cart. Review the mock cart total; no Swiggy order or payment is placed.

The UI clearly labels mock restaurant, menu, availability, pricing and cart data as illustrative, not live Swiggy data. Swiggy groups are stored separately from local-surplus groups. To check API validation, group permissions, cart aggregation and the existing surplus flows, run `npm --prefix server test`.

### Food Buddy

1. Open Food Buddy and browse or filter open public restaurant tables.
2. Join a table to see the participant count update. Rejoining is prevented; leave is available from Your Tables.
3. Use **Plan a meal** or **Create table** to create an open session with a cuisine, budget, time and capacity. Choose either the existing manual restaurant entry or search Swiggy Food restaurant listings in the same form.
4. Swiggy selections are validated by the API against the signed-in student's current search results and stored with their public restaurant details and Swiggy restaurant ID. In mock mode, results and session labels are explicitly illustrative; live discovery remains fail-closed.
5. Swiggy `OPEN` status refers to Swiggy delivery availability only. It does not confirm dine-in availability or book a table. Reservation simulation remains unchanged and explicitly places no restaurant booking. Food Buddy sessions never store Swiggy tokens or account addresses.

### Smart Meal Matching

Open **Smart Meals** while signed in to rank currently available CampusBite surplus meals by budget, food preference, cuisine, dietary preference and recommendation goal. The same form also searches Swiggy restaurant listings, filters out restaurants not marked `OPEN` for delivery, and loads menu recommendations after a restaurant is selected. Swiggy dish recommendations use returned menu IDs, prices and stock; vegetarian preferences require an explicit vegetarian classification. Missing nutrition, ingredient, allergen and dish-level cuisine data is not inferred. Surplus and Swiggy results are shown separately, and mock Swiggy results are labeled illustrative. Current mock/live transport limits still apply: no live Swiggy discovery is enabled.

Students can save Swiggy restaurants and dishes from Smart Meals. These favorites are stored per CampusBite student alongside—but separately from—the existing surplus offer favorites, appear in Home's **Saved** filter, and are refreshed against current discovery results when available. Removed or unavailable Swiggy items remain identifiable and are shown with an unavailable or unverified status rather than silently deleted.

### My Orders

The existing **My Orders** view keeps CampusBite simulated orders in their own section and adds a separate Swiggy Food order-history section. History loads when the view opens and can be refreshed on demand. Order details and tracking are fetched only when requested; order details omit customer delivery addresses, contact details and payment metadata. Swiggy order IDs and statuses are displayed as returned and are never merged with CampusBite order IDs.

In mock mode, Swiggy history, details and tracking are illustrative mock MCP responses, not real Swiggy account data. The backend does not persist Swiggy order payloads. Live access remains fail-closed until per-student delegated OAuth token wiring, real address handling and Swiggy partner approval are in place. No new order placement or payment functionality is included.

## API

Base URL: `http://localhost:4000/api`. JSON request/response bodies. Apart from health and registration/login, requests require `Authorization: Bearer <session-token>`. Errors use `{ "error": "..." }`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Demo API health |
| POST | `/auth/register`, `/students/register` | Create a demo account (`name,email,password,college?`) |
| POST | `/auth/login`, `/students/login` | Sign in (`email,password`) |
| GET | `/auth/me` | Read current account |
| POST | `/auth/logout` | Revoke current session |
| GET | `/offers` | Demonstration surplus offers and price tiers |
| GET | `/restaurants?q=...&offset=...` | Search restaurants through the Swiggy Food adapter; list response remains an array |
| GET | `/restaurants/:restaurantId` | Restaurant details and first menu page |
| GET | `/restaurants/:restaurantId/menu?page=...&pageSize=...` | Paginated menu categories and dishes |
| GET | `/menu?restaurantId=...` | Retrieve a restaurant menu |
| GET | `/menu?query=...&restaurantId=...` | Search dishes, optionally scoped to a restaurant |
| GET/PUT | `/students/profile` | Read or save profile preferences |
| GET/POST | `/groups` | List groups / create group (`offerId,name,student,quantity`) |
| GET | `/groups/:id` | Group details |
| POST | `/groups/:id/join` | Join with `{student,quantity}` |
| POST | `/groups/:id/leave` | Leave with `{student}` |
| PATCH | `/groups/:id/quantity` | Update member quantity (`student,quantity`) |
| GET | `/groups/:id/price` | Current quantity, price, total and next tier |
| POST | `/groups/:id/confirm` | Compatibility alias that finalizes a group; each member then pays through the BatchBite payment flow |
| GET | `/orders`, `/orders/:id` | Order history / details |
| PATCH | `/orders/:id/status` | Simulate an allowed order status change |
| GET | `/swiggy/orders?activeOnly=true&orderCount=5` | On-demand Swiggy Food history, using `get_food_orders` only when advertised at runtime |
| GET | `/swiggy/orders/:orderId` | Fetch details for an order present in the signed-in student's Swiggy history |
| GET | `/swiggy/orders/:orderId/tracking` | Fetch advertised tracking and delivery-status tools for an active Swiggy order |
| GET/POST | `/sessions` | Browse / create public dining sessions; creation accepts optional `providerType` (`manual` by default, or `swiggy` with `swiggyRestaurantId` from `/restaurants`) |
| POST | `/sessions/:id/join`, `/sessions/:id/leave` | Join or leave with `{student}` |
| GET | `/sessions/:id/participants` | Session participant list |
| POST | `/sessions/:id/reserve` | Simulated reservation confirmation |
| GET | `/recommendations?budget=150&preference=Veg` | Transparent rule-based meal suggestions |
| POST | `/smart-meals/recommend` | Return CampusBite surplus recommendations plus separate open Swiggy restaurants and (after selection) menu recommendations |
| GET | `/favorites` | Read the current account's saved offers |
| POST/DELETE | `/favorites/:offerId` | Save or remove an offer |
| GET | `/favorites/swiggy` | Read the signed-in student's Swiggy restaurant/dish favorites and refresh their availability |
| POST | `/favorites/swiggy` | Save a validated Swiggy restaurant or dish from discovery |
| DELETE | `/favorites/swiggy/:favoriteId` | Remove the signed-in student's Swiggy favorite |
| GET | `/connections` | Read saved Food Buddy connections |
| GET | `/swiggy/status` | Read mock/live MCP foundation status |
| GET | `/swiggy/tools` | Discover tools currently advertised by the configured MCP transport |
| POST | `/swiggy/tools/call` | Call an advertised tool in mock mode; live tool calls remain disabled |
| GET | `/swiggy/addresses?page=1&pageSize=10` | Read the signed-in student's Swiggy addresses (up to 10 per page) |
| PUT | `/swiggy/addresses/selected` | Select an address after verifying it belongs to the signed-in student's Swiggy account |
| DELETE | `/swiggy/addresses/selected` | Clear the signed-in student's selected Swiggy address |
| GET | `/swiggy/oauth/status` | Read only the signed-in student's Swiggy connection state |
| POST | `/swiggy/oauth/connect` | Start delegated OAuth and return an authorization URL (no token) |
| GET | `/swiggy/oauth/callback` | Complete the one-time PKCE callback; no CampusBite bearer header is used |
| POST | `/swiggy/oauth/refresh` | Refresh the signed-in student's encrypted, rotating token pair |
| DELETE | `/swiggy/oauth/disconnect` | Revoke remotely when possible and remove the local connection |

BatchBite uses its own routes under `/api/batchbite` so the existing prototype APIs remain available:

`POST /orders/individual` and `POST /groups` require a unique `Idempotency-Key` header. A retry with the same key and same request returns the original result; reusing a key for different input is rejected.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/batchbite/offers` | Demo meals, individual prices, stock and group tiers |
| POST | `/api/batchbite/orders/individual` | Create a simulated individual order (`offerId,student,quantity`) |
| GET | `/api/batchbite/orders?student=NAME` | Student’s individual orders and paid group shares |
| GET | `/api/batchbite/groups?student=NAME` | Groups the student belongs to |
| POST | `/api/batchbite/groups` | Create an open group (`offerId,name,student,quantity`) |
| GET | `/api/batchbite/groups/invite/:code` | Look up a group by its invite code |
| GET | `/api/batchbite/groups/:id` | Group, member, tier and payment dashboard data |
| POST | `/api/batchbite/groups/:id/join` | Join an open group (`student,quantity`) |
| PATCH | `/api/batchbite/groups/:id/quantity` | Update a member quantity before finalisation |
| POST | `/api/batchbite/groups/:id/leave` | Leave an open group (`student`); organiser leave cancels it |
| POST | `/api/batchbite/groups/:id/finalise` | Organiser closes group and locks member amounts (`student`) |
| POST | `/api/batchbite/groups/:id/pay` | Pay only the named member’s own share (`student`) |
| POST | `/api/batchbite/groups/:id/cancel` | Organiser cancels an open group (`student`) |
| GET | `/api/batchbite/swiggy/groups` | List Swiggy restaurant groups for the signed-in member |
| POST | `/api/batchbite/swiggy/groups` | Create a group for a discovered open restaurant |
| GET | `/api/batchbite/swiggy/groups/invite/:code` | Preview a Swiggy group invite |
| POST | `/api/batchbite/swiggy/groups/:id/join` | Join an open Swiggy group |
| GET | `/api/batchbite/swiggy/groups/:id/menu?q=...` | Search dishes for the group's restaurant |
| PUT | `/api/batchbite/swiggy/groups/:id/selections` | Save the authenticated member's dish selections |
| POST | `/api/batchbite/swiggy/groups/:id/prepare-checkout` | Organizer builds a consolidated cart and reads its authoritative total |

## BatchBite tests

From the project root, run:

```powershell
npm --prefix server test
```

The integration tests start isolated API processes with temporary JSON stores and cover account/profile access, CampusBite and Swiggy order history/details/tracking, Swiggy order privacy, unavailable runtime tools and empty/error states, surplus and Swiggy favorites, recommendation scoring and unavailable-item filtering, missing nutrition metadata, stock races, individual ordering, group tiers/finalization/payments/cancellation, Swiggy group membership and organizer-only cart preparation, Food Buddy membership and waitlist promotion, reservations, and authorization.

## Architecture and Swiggy discovery

The React app calls the Node REST API; it does not call MCP directly. JSON updates are serialized and written through a temporary file followed by an atomic rename. Restaurant discovery, menu search, and read-only order history/detail/tracking calls pass through the `server/swiggy/` adapter. Mock mode advertises illustrative versions of documented Food tools, including `get_addresses`; the server discovers the runtime catalogue with `tools/list` rather than assuming a tool count. Live calls use the authenticated CampusBite student's delegated OAuth token. The selected address ID is stored per student and revalidated against that student's current Swiggy address list before it is sent to any tool whose runtime schema accepts/requires an address. Order tool arguments and payload projections follow Swiggy's official references for [`get_food_orders`](https://mcp.swiggy.com/builders/docs/reference/food/get_food_orders/), [`get_food_order_details`](https://mcp.swiggy.com/builders/docs/reference/food/get_food_order_details/), [`track_food_order`](https://mcp.swiggy.com/builders/docs/reference/food/track_food_order/) and [`get_food_delivery_status`](https://mcp.swiggy.com/builders/docs/reference/food/get_food_delivery_status/). Mock IDs, addresses, prices, restaurants, availability, carts and orders are illustrative fixtures, never live Swiggy data. Swiggy BatchBite groups are persisted separately from local-surplus groups in `swiggyGroups`; Swiggy order responses are not persisted. CampusBite surplus listings and order history remain separate.

Live access remains disabled by default and has not been verified merely by setting an environment flag. Before any production connection, independently confirm Swiggy partner approval and exact HTTPS callback allowlisting, configure the encryption key and OAuth settings, and use an explicitly authorized test student's linked account and selected address. Live access is limited to the supported read-only discovery and order-history operations; arbitrary live tool calls, cart mutation, checkout, order placement and payments remain blocked. OAuth state is one-use and short-lived; access and rotating refresh tokens are encrypted with AES-256-GCM and associated with one CampusBite student. Tokens are never returned to the browser.

For upstream HTTP 429 responses, the MCP client retries at most once and only when a valid `Retry-After` delay is no longer than five seconds and the request is read-only. Missing, invalid or longer delays are returned without retry; transaction operations are never automatically retried.

## Environment

Copy `server/.env.example` to `server/.env` to configure the API port and allowed client origins. Set `VITE_API_URL` in the client environment if the API is hosted somewhere other than `http://localhost:4000/api`. `SWIGGY_MCP_MODE=mock` is the safe default. Do not switch to live mode until Swiggy has independently approved the integration and allowlisted the exact HTTPS callback, the required OAuth/encryption configuration is valid, and an authorized test account is ready. `SWIGGY_OAUTH_APPROVED=true` is only a local guard setting; it is not evidence of Swiggy approval. Provide a dedicated base64-encoded 32-byte `SWIGGY_TOKEN_ENCRYPTION_KEY` through the server's secret manager. Never put access/refresh tokens in `.env`, the database in plaintext, the browser or client environment variables.
