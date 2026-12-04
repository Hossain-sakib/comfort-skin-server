# Comfort Skin build for Hostnin

This branch contains the production build of the storefront and API. The app serves both at the website root. The source stays on the `codex/comfort-skin-launch` branches of the [client](https://github.com/Hossain-sakib/comfort-skin-client/tree/codex/comfort-skin-launch) and [server](https://github.com/Hossain-sakib/comfort-skin-server/tree/codex/comfort-skin-launch) repositories.

## App settings

- Create a dedicated Node.js app for `comfortskinbd.com` using Node.js 24 and production mode.
- Set the app URL to `https://comfortskinbd.com/` and the startup file to `passenger.cjs`. If the panel asks for a start command instead, use `npm start`.
- Install dependencies in the app's Node.js environment with `npm ci --omit=dev`.
- Set `DATABASE_PATH` and `UPLOAD_DIR` to writable, persistent absolute paths outside the public document root and the app release directory. Set `ALLOWED_ORIGINS` to `https://comfortskinbd.com`. Production uses secure session cookies.
- Check that `/`, `/admin`, and `/api/health` respond over HTTPS. A fresh database starts with an empty public catalog.

Administrator setup and database backup instructions are in the [server README](https://github.com/Hossain-sakib/comfort-skin-server/blob/codex/comfort-skin-launch/README.md).
