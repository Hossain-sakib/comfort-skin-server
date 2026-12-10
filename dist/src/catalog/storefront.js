import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import express, { Router } from 'express';
import { all, one } from "../db.js";
import { findGroupedSlug, findPublicProduct, publicProductQuery } from "./catalog.js";
const origin = 'https://comfortskinbd.com';
const logo = `${origin}/brand/comfort-skin-logo.webp`;
const home = {
    title: 'Comfort Skin Bangladesh | Export-Quality Men’s Trunks',
    description: 'Explore export-quality men’s trunks in Bangladesh. Browse Jockey, Tommy Hilfiger and Calvin Klein singles and three-piece boxes.',
};
const pages = {
    '/': home,
    '/shop': { title: 'Shop Men’s Trunks | Comfort Skin Bangladesh', description: 'Browse export-quality men’s trunks. Filter by brand, colour and pack size.' },
    '/size-guide': { title: 'Men’s Trunk Size Guide | Comfort Skin', description: 'Measure your waist and find the right fit for your Comfort Skin order.' },
    '/wholesale': { title: 'Wholesale Men’s Trunks | Comfort Skin Bangladesh', description: 'Apply for trade pricing and request quotes on men’s trunks by size and SKU.' },
    '/privacy': { title: 'Privacy Policy | Comfort Skin', description: 'How Comfort Skin uses account, order and delivery information.' },
    '/returns': { title: 'Returns and Exchanges | Comfort Skin', description: 'Contact Comfort Skin about damaged, incorrect or returnable orders.' },
    '/shipping': { title: 'Shipping and Delivery | Comfort Skin', description: 'Delivery and order tracking in Bangladesh.' },
    '/terms': { title: 'Terms of Sale | Comfort Skin', description: 'Comfort Skin order, pricing and delivery terms.' },
    '/help': { title: 'Delivery and Returns | Comfort Skin', description: 'Get help with delivery in Bangladesh, order tracking, returns and exchanges.' },
};
const privatePaths = ['/admin', '/account', '/cart', '/checkout', '/orders', '/track', '/wholesale/portal', '/api'];
const groups = 'SELECT slug, name, description FROM collections WHERE active = 1 UNION SELECT slug, name, description FROM categories WHERE active = 1';
const encode = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
function publicPhoto(photo, fallback) {
    if (!photo)
        return fallback;
    try {
        const url = new URL(photo, origin);
        return url.protocol === 'https:' ? url.href : fallback;
    }
    catch {
        return fallback;
    }
}
function getMetadata(db, path, production) {
    const display = pages[path];
    const image = `${origin}/brand/comfort-skin-ribbon.webp`;
    if (display)
        return { ...display, image, indexable: production, missing: false };
    const [route, slug] = path.slice(1).split('/');
    if (slug && /^[\w-]+$/.test(slug) && path === `/${route}/${slug}`) {
        if (route === 'products') {
            const product = findPublicProduct(db, slug, !production);
            if (product) {
                return { title: `${product.name} | Comfort Skin`, description: product.description || `See pack and size details for ${product.name}.`,
                    image: publicPhoto(product.images[0]?.url, image),
                    indexable: production, missing: false };
            }
        }
        if (route === 'collections') {
            const collection = one(db, `SELECT name, description FROM (${groups}) WHERE slug = ? LIMIT 1`, slug);
            if (collection)
                return { title: `${collection.name} | Comfort Skin Bangladesh`, description: collection.description || `Browse ${collection.name} export-quality trunks in single pairs and three-piece boxes.`, image, indexable: production, missing: false };
        }
        if (route === 'products' || route === 'collections')
            return { ...home, title: 'Page unavailable | Comfort Skin', image, indexable: false, missing: true };
    }
    return { ...home, image, indexable: false, missing: false };
}
export function createStorefrontRouter(db, directory, production) {
    const router = Router();
    const template = readFileSync(join(directory, 'index.html'), 'utf8');
    router.get('/robots.txt', (_req, res) => res.type('text').send(production
        ? ['User-agent: *', ...privatePaths.map((path) => `Disallow: ${path}`), `Sitemap: ${origin}/sitemap.xml`, ''].join('\n')
        : 'User-agent: *\nDisallow: /\n'));
    router.get('/sitemap.xml', (_req, res) => {
        const products = all(db, `SELECT slug FROM (${publicProductQuery(false)}) ORDER BY slug`);
        const collections = all(db, `SELECT DISTINCT slug FROM (${groups}) ORDER BY slug`);
        const paths = production ? [...Object.keys(pages), ...products.map(({ slug }) => `/products/${encodeURIComponent(slug)}`),
            ...collections.map(({ slug }) => `/collections/${encodeURIComponent(slug)}`)] : [];
        res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${encode(origin + path)}</loc></url>`).join('')}</urlset>`);
    });
    router.use(express.static(directory, { index: false }));
    router.get('/{*path}', (req, res, next) => {
        if (extname(req.path) || !req.accepts('html'))
            return next();
        if (!template.includes('<!-- page-metadata -->'))
            return res.type('html').send(template);
        const path = req.path.replace(/\/$/, '') || '/';
        const oldProduct = path.match(/^\/products\/([\w-]+)$/)?.[1];
        const grouped = oldProduct ? findGroupedSlug(db, oldProduct) : undefined;
        if (grouped)
            return res.redirect(301, `/products/${encodeURIComponent(grouped.slug)}?color=${encodeURIComponent(grouped.appearance)}`);
        const metadata = getMetadata(db, path, production);
        const title = encode(metadata.title);
        const description = encode(metadata.description.replace(/\s+/g, ' ').trim().slice(0, 160));
        const canonical = encode(origin + path);
        const social = [
            metadata.indexable ? `<link rel="canonical" href="${canonical}">` : '<meta name="robots" content="noindex,follow">',
            '<meta property="og:type" content="website">', '<meta property="og:site_name" content="Comfort Skin">',
            `<meta property="og:title" content="${title}">`, `<meta property="og:description" content="${description}">`,
            `<meta property="og:url" content="${canonical}">`, `<meta property="og:image" content="${encode(metadata.image)}">`,
            '<meta name="twitter:card" content="summary_large_image">',
        ];
        if (path === '/')
            social.push(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Comfort Skin', url: origin, logo }).replaceAll('<', '\\u003c')}</script>`);
        const html = template.replace(/<title>.*?<\/title>/s, () => `<title>${title}</title>`)
            .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${description}">`)
            .replace('<!-- page-metadata -->', () => social.join('\n    '));
        res.set('Cache-Control', 'no-cache').status(metadata.missing ? 404 : 200).type('html').send(html);
    });
    return router;
}
