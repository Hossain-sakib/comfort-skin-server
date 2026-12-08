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

## Update an existing installation

For the currently installed Comfort Skin app, open **comfortskinbd.com → Developer → Terminal**. Run the commands below in the same terminal session. They unpack the release separately and check the expected app and release files before copying the update. The app's database, uploads, startup settings, and environment variables stay in their existing locations.

```sh
cs_app="$HOME/websites/comfortskinbd.com/comfort-skin-live"
cs_stage=$(mktemp -d) &&
curl -fsSL 'https://codeload.github.com/Hossain-sakib/comfort-skin-server/tar.gz/refs/heads/codex/hostnin-deploy' -o "$cs_stage/release.tar.gz" &&
mkdir "$cs_stage/release" &&
tar -xzf "$cs_stage/release.tar.gz" -C "$cs_stage/release" --strip-components=1 &&
test -f "$cs_app/passenger.cjs" &&
test -f "$cs_stage/release/dist/src/server.js" &&
test -f "$cs_stage/release/storefront/index.html" &&
cmp "$cs_stage/release/package-lock.json" "$cs_app/package-lock.json" &&
cp -a "$cs_stage/release/dist/." "$cs_app/dist/" &&
cp -a "$cs_stage/release/migrations/." "$cs_app/migrations/" &&
cp -a "$cs_stage/release/storefront/assets/." "$cs_app/storefront/assets/" &&
cp -a "$cs_stage/release/storefront/brand/." "$cs_app/storefront/brand/" &&
cp "$cs_stage/release/storefront/index.html" "$cs_app/storefront/index.html"
```

This update uses the installed runtime dependencies. If `cmp` reports a difference, check the installed version before copying files. After the copy succeeds, restart the **comfortskinbd.com** Node.js app and follow the verification steps below.

The restart loads the updated API. An updated homepage and active brand collections can appear before the running API starts returning the published catalog previews. After restarting, check `/api/products` and `/sitemap.xml` on the domain.

## Publish the catalog previews

Choose **Catalog → Products → Publish catalog previews** in the staff dashboard, or run this command in the **comfortskinbd.com** Terminal after copying the update. It uses the live Comfort Skin database and imports the 26 identified styles and their brand collections.

```sh
cd "$HOME/websites/comfortskinbd.com/comfort-skin-live" &&
NODE_ENV=production DATABASE_PATH="$HOME/comfort-skin-data/comfort-skin.sqlite" \
npx --yes node@24 dist/src/seed-catalog-drafts.js --publish-preview
```

The preview shows each style and its pack prices. Add the original product photos in **Products** and enter actual sizes in **Variants** before activating the SKUs. Repeating the command preserves edited listings and inventory and respects previews a staff member has unpublished.

## App settings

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

1. Use the [administrator setup instructions](https://github.com/Hossain-sakib/comfort-skin-server/tree/codex/comfort-skin-launch#same-origin-hosting-with-passenger) to create the first staff account if needed.
2. In `/admin`, review the 26 Jockey, Tommy Hilfiger, and Calvin Klein listings. Each starts with a ৳100 single and a ৳300 box of three. Its opening inventory allocates the 10,000 pieces to 5,002 singles and 1,666 boxes. Use **Import photographed styles** if you want to create private drafts. Add the original photos and confirmed sizes and adjust allocations in **Inventory** before activating the applicable variants.
3. In **Marketing → Campaign banners**, upload approved desktop and mobile images. Publish the home campaign with its headline, destination, and image descriptions.
4. Check `/api/checkout/settings` for the configured verification methods. Test delivery with each sender shoppers can select, then confirm the order, stock reservation, and account history. Cash on delivery and manual payment are available. bKash, Nagad, and Rocket require the approved merchant integration.
