# Comfort Skin deployment build

This branch packages the compiled storefront, API, migrations, and startup file for Hostnin. Source is on the `codex/comfort-skin-launch` branches of the [client](https://github.com/Hossain-sakib/comfort-skin-client/tree/codex/comfort-skin-launch) and [server](https://github.com/Hossain-sakib/comfort-skin-server/tree/codex/comfort-skin-launch).

## Prepare the Comfort Skin app

Open **comfortskinbd.com → Developer → Terminal** in Hostnin. Extract the deployment archive into a dedicated folder inside the site's directory.

```sh
cs_app="$HOME/websites/comfortskinbd.com/comfort-skin-live"
cs_archive=$(mktemp) &&
curl -fsSL 'https://codeload.github.com/Hossain-sakib/comfort-skin-server/tar.gz/refs/heads/codex/hostnin-deploy' -o "$cs_archive" &&
tar -tzf "$cs_archive" >/dev/null &&
mkdir "$cs_app" &&
tar -xzf "$cs_archive" -C "$cs_app" --strip-components=1 &&
install -d -m 700 "$HOME/comfort-skin-data"
```

For an existing installation, extract a new release separately. Stop the app and back up the SQLite database and uploads before swapping the release directory. Keep `DATABASE_PATH` and `UPLOAD_DIR` pointing at the persistent data.

In the **Node.js** page for Comfort Skin, create an app with these settings.

| Setting | Value |
|---|---|
| Node.js | 24 |
| Application mode | Production |
| Application root | `comfort-skin-live` under the `comfortskinbd.com` site directory |
| Application URL | `https://comfortskinbd.com/` |
| Startup file | `passenger.cjs` |
| Start command, if requested by the panel | `npm start` |

Use **Run NPM Install** in the panel or `npm ci --omit=dev` inside the app's active Node.js 24 environment. Enable a valid HTTPS certificate for the domain. Leave `PORT` managed by Hostnin so the app uses its assigned Unix socket.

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
