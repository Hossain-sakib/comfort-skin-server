# Comfort Skin API

Express and TypeScript power the Bangladesh storefront and operations workspace. Node.js 24 or later provides SQLite. Currency values are integer paisa. Delivery addresses use Bangladesh divisions, districts, and mobile numbers. The client presents campaign scheduling in Asia/Dhaka.

## Server layout

- `src/auth/` handles account and staff sign-in, sessions, and checkout contact verification.
- `src/catalog/` serves products, variants, collections, and categories to the storefront.
- `src/commerce/` handles orders, wholesale, reservations, and stock movements.
- `src/backoffice/` provides management routes, promotions, and sales reporting.
- `src/marketing/` manages Meta Pixel settings and exposes only the enabled public Pixel ID.
- `src/integrations/` contains the email and SMS delivery adapters.
- `src/app.ts` connects the feature routers. `src/server.ts` opens the database and starts the API.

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

Use **Catalog → Products → Import photographed styles** with an administrator or inventory account to prepare 26 men's trunk listings across Jockey, Tommy Hilfiger, and Calvin Klein. The same importer is available from the command above for local review. Each new listing starts as a draft with an inactive single-piece SKU priced at ৳100 and an inactive three-piece box priced at ৳300. The opening allocation is 5,002 singles and 1,666 boxes per style, totaling 10,000 pieces.

For a fresh local database, create its first administrator with `npm run admin:create` using the same `DATABASE_PATH`. Upload the real product photos, confirm sizes for each SKU, and review the opening allocation in **Operations → Inventory**. Activate the category, the brand collections you want public, and the ready products and variants. Repeated imports skip styles that staff have already imported.

To make the identified styles browseable before activating the SKUs, choose **Publish catalog previews** in **Catalog → Products** or run `node dist/src/seed-catalog-drafts.js --publish-preview` with the existing `DATABASE_PATH`. Visitors can view styles and pack prices. Checkout requires an active variant.

## Environment

| Variable | Purpose |
|---|---|
| `HOST`, `PORT` | TCP listener defaults to 127.0.0.1 and 4000. `PORT` also accepts a hosting-managed absolute Unix socket path. |
| `DATABASE_PATH` | SQLite file in persistent storage outside the public site directory. |
| `STOREFRONT_DIR` | Optional path to the compiled React storefront. The Passenger entry defaults to `./storefront`. |
| `UPLOAD_DIR` | Persistent storage for uploaded media. Defaults to a directory beside workspace data. |
| `ALLOWED_ORIGINS` | Comma-separated trusted frontend origins for cross-origin operation. Prefer a same-origin API proxy. |
| `COOKIE_SECURE` | Use HTTPS in production. The default is secure in production. |
| `CONTACT_VERIFICATION_REQUIRED` | Set `true` to test the production checkout flow locally. Production always requires verification. |
| `CONTACT_OTP_SECRET` | Random server secret of at least 32 characters. Required when either code delivery provider is configured. |
| `RESERVATION_MINUTES` | Reservation duration for unprocessed and unpaid orders. |
| `SHIPPING_FEE_MINOR` | Flat demo shipping fee in paisa. |
| `DEMO_PASSWORD` | Local fixture password used during seed only. |
| `COMFORT_SKIN_ADMIN_NAME`, `COMFORT_SKIN_ADMIN_EMAIL`, `COMFORT_SKIN_ADMIN_PASSWORD` | One-time inputs to `npm run admin:create` on an empty account database. |

Use `npm run build` then `npm start` for the compiled API. Startup applies unapplied SQL migrations. The health route is `GET /api/health`. Route only the Comfort Skin domain's `/api` path to the app. The frontend build needs an SPA fallback for other paths. Keep the SQLite file and its WAL on a local persistent volume, and back it up with its SQLite backup mechanism along with the media directory. The app is designed for one site with a transactional SQLite database.

## Same-origin hosting with Passenger

For an existing installation, run `bash update-existing.sh --source <server-commit> <client-commit>` with Node.js 24, then restart the Node.js app in Hostnin. The script builds from the two pinned source releases and checks that the hosting lockfile matches the release’s production dependencies before publishing. Development-only lockfile changes are handled by the staging build.

For a fresh installation, build this repository and the client repository with Node.js 24. In the dedicated Comfort Skin application root, place `passenger.cjs`, `package.json`, `package-lock.json`, `migrations/`, and the compiled server `dist/`. Copy the contents of the client `dist/` into `storefront/`. In the hosting panel, use Node.js 24, production mode, the Comfort Skin domain root as the URL, and `passenger.cjs` as the startup file. Install runtime dependencies with `npm ci --omit=dev`.

Let Hostnin supply `PORT`. The same startup file can listen on the hosting socket and on the numeric TCP port used for local testing.

Set `DATABASE_PATH`, `UPLOAD_DIR`, and `ALLOWED_ORIGINS` in the app environment. Keep the database and uploads in a persistent location outside the public document root and the release directory. Use HTTPS with secure cookies. A fresh installation starts with an empty public catalog. To create the first staff account, run `node dist/src/admin-create.js` once with the administrator environment variables and the same `DATABASE_PATH`. Supply the password privately for that command and clear it after use.

After restarting the app, verify `/`, `/admin`, and `/api/health` on the Comfort Skin domain. Check an unknown API path returns a JSON 404 and a public browser has a valid HTTPS certificate.

The same-origin storefront includes page titles, descriptions, canonical URLs and social metadata in the initial HTML. `/sitemap.xml` lists public pages and published products and collections. `/robots.txt` points to the sitemap and omits staff and account routes.

## Checkout verification

Shoppers confirm either an email address or a Bangladesh mobile number with one short-lived code. The account and order are created together after successful checkout. Returning shoppers sign in with a code sent to their account contact. Staff continue to use password sign-in at `/admin`. Email is optional for phone checkout. A mobile number is also used for courier delivery when the shopper verifies by email.

Configure one or both delivery methods on the Comfort Skin app. Checkout offers only configured methods. To offer customers a choice, configure both.

| Method | Hosting environment variables |
|---|---|
| Email | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, optionally `SMTP_PORT`, `SMTP_SECURE`, and `EMAIL_FROM`. The default sender is `shop@comfortskinbd.com`. |
| SMS | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM`. The sender must be approved for the intended Bangladesh recipients. |

Generate the OTP secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` on a trusted machine and save it with the other app settings. Use separate credentials for this store. Code requests and guesses are limited, and a shopper may have up to three retail orders awaiting shipment at once. Deployment is possible before sending is configured, with verification-dependent checkout unavailable until a sender is set up.

## Operations

Provider credentials can be added, updated and removed in Dashboard → Payment methods or Shipping methods. For a file-backed deployment, the first dashboard save creates a private `<database-path>.provider-key` beside the SQLite database if no provider secret was configured. Keep this file or the existing `PROVIDER_CREDENTIALS_SECRET` with secure server backups. Dashboard credentials are stored encrypted and are never returned by the API. An API adapter is required for automatic payment processing or courier booking.


- Reserve stock when retail and wholesale orders are placed. Shipment issues the reservation. Eligible cancellation and expiry release it. Returns require an explicit restock decision and use the same movement ledger.
- Order fulfillment and payment statuses are separate. Cash on delivery requires delivery before collection can be recorded. Record manual payment before shipping. Finance can record full or partial refunds and export reconciliation data.
- Live mobile payment providers are disabled. To add bKash, Nagad, or Rocket, extend the payment-provider interface in `src/commerce/orders.ts` and add the provider's verified callback handler. Validate the provider's signature against the raw request, verify the order, currency and amount, persist each provider event ID uniquely, and reconcile in the same transaction as payment state. Configure provider credentials on the host.
- A printable invoice is available from the order details. Reports export CSV for sales, inventory, trade orders, and receivables. Marketing can schedule banners, upload images, and set product- or collection-level discount eligibility.
- The sales overview reports daily booked orders, collections, and refunds in Asia/Dhaka. Collection and refund figures use the payment event date.

## Check

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

The API acceptance suite creates and cleans up an isolated database. It covers guest orders, order tracking, stock reservation and concurrency, COD reconciliation, returns, receiving, wholesale price restrictions and minimums, banner scheduling and expiry, discount validation, and CSV export.

### Meta Conversions API

The owner can save the dataset ID and access token in **Dashboard → Meta marketing**. Tokens are encrypted using `META_CREDENTIALS_SECRET` (at least 32 characters), with the existing `CONTACT_OTP_SECRET` as a fallback. Keep the selected secret stable. After changing it, re-enter the access token. Use a code from Meta Events Manager’s **Test events** page to send a synthetic connection event.

## Product data and media storage

Keep the SQLite database and the sibling `uploads/` directory in the same persistent backup. Set `UPLOAD_DIR` only when you need a different persistent location. On startup, existing tracked uploads from the legacy `data/uploads/` directory are copied if needed. Packaged product photos referenced by the catalog are copied into `uploads/catalog/` and registered in the same Media Library as new uploads. Their storefront URLs are preserved.
