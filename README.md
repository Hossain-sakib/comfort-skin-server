# Comfort Skin deployment build

This branch packages the compiled storefront, API, migrations, and startup file for Hostnin. Source is on the `codex/comfort-skin-launch` branches of the [client](https://github.com/Hossain-sakib/comfort-skin-client/tree/codex/comfort-skin-launch) and [server](https://github.com/Hossain-sakib/comfort-skin-server/tree/codex/comfort-skin-launch).

## Prepare the Comfort Skin app

Open **comfortskinbd.com → Developer → Terminal** in Hostnin. Clone into a dedicated folder in the account home.

```sh
git clone --depth 1 --branch codex/hostnin-deploy https://github.com/Hossain-sakib/comfort-skin-server.git "$HOME/comfort-skin-live"
install -d -m 700 "$HOME/comfort-skin-data"
```

If this branch is already cloned, stop the Comfort Skin app before updating the checkout. Back up its database with the SQLite backup mechanism and back up its uploaded files. Update the release with `git -C "$HOME/comfort-skin-live" pull --ff-only`.

In the **Node.js** page for Comfort Skin, create an app with these settings.

| Setting | Value |
|---|---|
| Node.js | 24 |
| Application mode | Production |
| Application root | `comfort-skin-live` under the hosting account home |
| Application URL | `https://comfortskinbd.com/` |
| Startup file | `passenger.cjs` |
| Start command, if requested by the panel | `npm start` |

Use **Run NPM Install** in the panel or `npm ci --omit=dev` inside the app's active Node.js 24 environment. Enable a valid HTTPS certificate for the domain.

## Environment variables

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `ALLOWED_ORIGINS` | `https://comfortskinbd.com` |
| `DATABASE_PATH` | Absolute home path ending in `/comfort-skin-data/comfort-skin.sqlite` |
| `UPLOAD_DIR` | Absolute home path ending in `/comfort-skin-data/uploads` |
| `SHIPPING_FEE_MINOR` | Delivery fee in paisa. The default is `8000` (৳80). |

Checkout requires one verified contact. Configure both senders if shoppers should be able to choose either channel. Set a private random `CONTACT_OTP_SECRET` of at least 32 characters whenever a delivery method is configured. You can generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Enter credentials privately in the Comfort Skin app settings.

| Code delivery | Variables |
|---|---|
| Email | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, and provider-specific `SMTP_PORT` and `SMTP_SECURE`. The default `EMAIL_FROM` is `shop@comfortskinbd.com`. |
| Mobile | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM`. The sender must support Bangladesh. |

## Start and verify

Start or restart the Comfort Skin app. Check `/`, `/admin`, and `/api/health` over HTTPS. The app applies SQL migrations on startup and starts with an empty catalog on a fresh database.

Use the [administrator setup instructions](https://github.com/Hossain-sakib/comfort-skin-server/tree/codex/comfort-skin-launch#same-origin-hosting-with-passenger) to create the first staff account. Sign in at `/admin` to add product images, prices, variants, and stock. Verify test orders with both configured code delivery methods before making products available. Cash on delivery and manual payment are available. bKash, Nagad, and Rocket require the approved merchant integration.
