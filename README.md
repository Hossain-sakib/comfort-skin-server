# Comfort Skin API

Express and TypeScript power the Bangladesh storefront and operations workspace. Node.js 24 or later provides SQLite. Currency values are integer paisa. Delivery addresses use Bangladesh divisions, districts, and mobile numbers. The client presents campaign scheduling in Asia/Dhaka.

## Local demo

```sh
npm ci
cp .env.example .env
npm run migrate
npm run seed
npm run dev
```

Set a local `DEMO_PASSWORD` with at least 12 characters in the ignored `.env` before seeding. The API runs at `http://127.0.0.1:4000/api` by default. Start the linked [Comfort Skin client](https://github.com/Hossain-sakib/comfort-skin-client) on port 5173.

The shared demo password applies to these local demonstration accounts.

| Email local part | Role |
|---|---|
| admin | Administrator |
| inventory | Inventory staff |
| orders | Order staff |
| finance | Finance staff |
| marketing | Marketing staff |
| customer | Retail customer |
| buyer | Wholesale applicant |
| pending | Second wholesale applicant |

Use the suffix `@comfort-skin.demo`. For wholesale, sign in as an applicant, submit business details, then use an order staff account to create a price list and approve the application. Eligibility, order minimums, and price tiers are enforced by the API.

The seed is for local or private demos and refuses to run with `NODE_ENV=production`. It creates two marked demo styles, variant stock, sample campaigns and discount `DEMO10`. Re-running it preserves existing SKU stock and account passwords. Generated imagery and the catalog specifications need merchandise approval before use with real customers.

## Review the photographed catalog locally

```sh
DATABASE_PATH=./data/catalog-review.sqlite npm run seed:catalog-drafts
```

This optional command creates 26 inactive men’s trunk listings based on the photographed colors and waistband designs, with brand collections for Jockey, Tommy Hilfiger, and Calvin Klein. The drafts start without photos or sellable variants. Re-running the command preserves staff edits, including changes to draft names and URL slugs. It is disabled in production.

Point the local API at the same database and use an administrator, inventory, or marketing account to review the drafts under **Catalog → Products**. For a fresh review database, create its first administrator with `npm run admin:create` using the same `DATABASE_PATH`. Add verified photos and merchandise details before activating the category, any brand collections you want public, and the applicable products and variants.

## Environment

| Variable | Purpose |
|---|---|
| `HOST`, `PORT` | API listener. Defaults to 127.0.0.1 and 4000. |
| `DATABASE_PATH` | SQLite file in persistent storage outside the public site directory. |
| `STOREFRONT_DIR` | Optional path to the compiled React storefront. The Passenger entry defaults to `./storefront`. |
| `UPLOAD_DIR` | Persistent storage for uploaded media. Defaults to a directory beside workspace data. |
| `ALLOWED_ORIGINS` | Comma-separated trusted frontend origins for cross-origin operation. Prefer a same-origin API proxy. |
| `COOKIE_SECURE` | Use HTTPS in production. The default is secure in production. |
| `RESERVATION_MINUTES` | Reservation duration for unprocessed and unpaid orders. |
| `SHIPPING_FEE_MINOR` | Flat demo shipping fee in paisa. |
| `DEMO_PASSWORD` | Local fixture password used during seed only. |
| `COMFORT_SKIN_ADMIN_NAME`, `COMFORT_SKIN_ADMIN_EMAIL`, `COMFORT_SKIN_ADMIN_PASSWORD` | One-time inputs to `npm run admin:create` on an empty account database. |

Use `npm run build` then `npm start` for the compiled API. Startup applies unapplied SQL migrations. The health route is `GET /api/health`. Route only the Comfort Skin domain's `/api` path to the app. The frontend build needs an SPA fallback for other paths. Keep the SQLite file and its WAL on a local persistent volume, and back it up with its SQLite backup mechanism along with the media directory. The app is designed for one site with a transactional SQLite database.

## Same-origin hosting with Passenger

Build this repository and the client repository with Node.js 24. In the dedicated Comfort Skin application root, place `passenger.cjs`, `package.json`, `package-lock.json`, `migrations/`, and the compiled server `dist/`. Copy the contents of the client `dist/` into `storefront/`. In the hosting panel, use Node.js 24, production mode, the Comfort Skin domain root as the URL, and `passenger.cjs` as the startup file. Install runtime dependencies with `npm ci --omit=dev`.

Set `DATABASE_PATH`, `UPLOAD_DIR`, and `ALLOWED_ORIGINS` in the app environment. Keep the database and uploads in a persistent location outside the public document root and the release directory. Use HTTPS with secure cookies. A fresh installation starts with an empty public catalog. To create the first staff account, run `node dist/src/admin-create.js` once with the administrator environment variables and the same `DATABASE_PATH`. Supply the password privately for that command and clear it after use.

After restarting the app, verify `/`, `/admin`, and `/api/health` on the Comfort Skin domain. Check an unknown API path returns a JSON 404 and a public browser has a valid HTTPS certificate.

## Operations

- Reserve stock when retail and wholesale orders are placed. Shipment issues the reservation. Eligible cancellation and expiry release it. Returns require an explicit restock decision and use the same movement ledger.
- Order fulfillment and payment statuses are separate. Cash on delivery requires delivery before collection can be recorded. Record manual payment before shipping. Finance can record full or partial refunds and export reconciliation data.
- Live mobile payment providers are disabled. To add bKash, Nagad, or Rocket, extend the payment-provider interface in `src/commerce.ts` and add the provider's verified callback handler. Validate the provider's signature against the raw request, verify the order, currency and amount, persist each provider event ID uniquely, and reconcile in the same transaction as payment state. Configure provider credentials on the host.
- A printable invoice is available from the order details. Reports export CSV for sales, inventory, trade orders, and receivables. Marketing can schedule banners, upload images, and set product- or collection-level discount eligibility.

## Check

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

The API acceptance suite creates and cleans up an isolated database. It covers guest orders, order tracking, stock reservation and concurrency, COD reconciliation, returns, receiving, wholesale price restrictions and minimums, banner scheduling and expiry, discount validation, and CSV export.
