'use strict';
/* global __dirname, console, process */

process.chdir(__dirname);
process.env.NODE_ENV ??= 'production';
process.env.STOREFRONT_DIR ??= './storefront';

import('./dist/src/server.js').catch((error) => {
  console.error('Comfort Skin could not start', error);
  process.exitCode = 1;
});
