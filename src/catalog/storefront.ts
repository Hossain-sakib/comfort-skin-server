import { readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express, { Router } from 'express';
import { all, one } from '../db.ts';
import { findGroupedSlug, findPublicProduct, publicProductQuery } from './catalog.ts';

const origin = 'https://comfortskinbd.com';
const logo = `${origin}/brand/comfort-skin-logo.webp`;
const home = {
  title: 'Comfort Skin Bangladesh | Shop the Collection',
  description: 'Shop the Comfort Skin collection in Bangladesh. Choose a three-piece Boxer box from Jockey, Tommy Hilfiger or Calvin Klein, or request a wholesale quote.',
};
const pages: Record<string, { title: string; description: string }> = {
  '/': home,
  '/shop': { title: 'Shop | Comfort Skin Bangladesh', description: 'Browse the Comfort Skin collection by category and brand.' },
  '/size-guide': { title: 'Men’s Trunk Size Guide | Comfort Skin', description: 'Measure your waist and find the right fit for your Comfort Skin order.' },
  '/wholesale': { title: 'Wholesale Men’s Trunks | Comfort Skin Bangladesh', description: 'Apply for trade pricing and request quotes on men’s trunks by size and SKU.' },
  '/privacy': { title: 'Privacy Policy | Comfort Skin', description: 'How Comfort Skin uses account, order and delivery information.' },
  '/returns': { title: 'Returns and Exchanges | Comfort Skin', description: 'Contact Comfort Skin about damaged, incorrect or returnable orders.' },
  '/shipping': { title: 'Shipping and Delivery | Comfort Skin', description: 'Delivery and order tracking in Bangladesh.' },
  '/terms': { title: 'Terms of Sale | Comfort Skin', description: 'Comfort Skin order, pricing and delivery terms.' },
  '/help': { title: 'Delivery and Returns | Comfort Skin', description: 'Get help with delivery in Bangladesh, order tracking, returns and exchanges.' },
};
const privatePaths = ['/admin', '/account', '/cart', '/checkout', '/orders', '/track', '/wholesale/portal', '/wholesale/apply', '/api'];
const groups = 'SELECT slug, name, description FROM collections WHERE active = 1 UNION SELECT slug, name, description FROM categories WHERE active = 1';
const encode = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function publicPhoto(photo: string | undefined, fallback: string) {
  if (!photo) return fallback;
  try {
    const url = new URL(photo, origin);
    return url.protocol === 'https:' ? url.href : fallback;
  } catch {
    return fallback;
  }
}

type Metadata = {
  title: string;
  description: string;
  image: string;
  indexable: boolean;
  missing: boolean;
  product?: boolean;
  structuredData?: object[];
};

function breadcrumbs(items: Array<[name: string, path: string]>) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [['Home', '/'] as const, ...items].map(([name, path], index) => ({
      '@type': 'ListItem', position: index + 1, name, item: origin + path,
    })),
  };
}

function productData(product: NonNullable<ReturnType<typeof findPublicProduct>>, path: string, description: string, image: string) {
  const variants = product.variants.filter(variant => variant.pack === (product.slug === 'boxer' ? 3 : 1));
  const lowestPrice = Math.min(...variants.map(variant => variant.price));
  const matching = variants.filter(variant => variant.price === lowestPrice);
  const brand = ['Jockey', 'Tommy Hilfiger', 'Calvin Klein'].find(name => product.name.toLowerCase().startsWith(name.toLowerCase() + ' '));
  return {
    '@type': 'Product', name: product.name, description, image, url: origin + path,
    ...(brand && { brand: { '@type': 'Brand', name: brand } }),
    ...(!product.preview && matching.length > 0 && { offers: {
      '@type': 'Offer', url: origin + path, priceCurrency: 'BDT', price: (lowestPrice / 100).toFixed(2),
      availability: matching.some(variant => variant.availability > 0) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    } }),
  };
}

function getMetadata(db: DatabaseSync, path: string, production: boolean): Metadata {
  const display = Object.hasOwn(pages, path) ? pages[path] : undefined;
  const fallback = `${origin}/brand/comfort-skin-ribbon.webp`;
  const image = path === '/' ? `${origin}/catalog/brand-studio-jockey.webp` : fallback;
  if (display) return {
    ...display, image, indexable: production, missing: false,
    structuredData: path === '/' ? [
      { '@type': 'Organization', '@id': origin + '/#organization', name: 'Comfort Skin', url: origin, logo },
      { '@type': 'WebSite', name: 'Comfort Skin', url: origin, inLanguage: 'en-BD', publisher: { '@id': origin + '/#organization' } },
    ] : [breadcrumbs([[display.title.split(' | ', 1)[0] ?? display.title, path]])],
  };

  const [route, slug] = path.slice(1).split('/');
  if (slug && /^[\w-]+$/.test(slug) && path === `/${route}/${slug}`) {
    if (route === 'products') {
      const product = findPublicProduct(db, slug, !production);
      if (product) {
        const description = product.description
          || product.information?.find(block => block.type === 'text')?.text
          || `Shop ${product.name} at Comfort Skin in Bangladesh.`;
        const productImage = publicPhoto(product.images[0]?.url, image);
        return {
          title: `${product.name} | Comfort Skin`, description, image: productImage,
          indexable: production, missing: false, product: true,
          structuredData: [productData(product, path, description, productImage),
            breadcrumbs([['Shop', '/shop'], [product.name, path]])],
        };
      }
    }
    if (route === 'collections') {
      const collection = one<{ name: string; description: string }>(db, `SELECT name, description FROM (${groups}) WHERE slug = ? LIMIT 1`, slug);
      if (collection) return { title: `${collection.name} | Comfort Skin Bangladesh`, description: collection.description || `Browse ${collection.name} at Comfort Skin in Bangladesh.`, image, indexable: production, missing: false, structuredData: [breadcrumbs([['Shop', '/shop'], [collection.name, path]])] };
    }
    if (route === 'products' || route === 'collections') return { ...home, title: 'Page unavailable | Comfort Skin', image, indexable: false, missing: true };
  }
  const privatePage = privatePaths.some(prefix => path === prefix || path.startsWith(prefix + '/'));
  return { ...home, title: privatePage ? 'Comfort Skin' : 'Page unavailable | Comfort Skin', image, indexable: false, missing: !privatePage };
}

export function createStorefrontRouter(db: DatabaseSync, directory: string, production: boolean) {
  const router = Router();
  const template = readFileSync(join(directory, 'index.html'), 'utf8');
  router.get('/robots.txt', (_req, res) => res.type('text').send(production
    ? ['User-agent: *', ...privatePaths.map((path) => `Disallow: ${path}`), `Sitemap: ${origin}/sitemap.xml`, ''].join('\n')
    : 'User-agent: *\nDisallow: /\n'));
  router.get('/sitemap.xml', (_req, res) => {
    const products = all<{ slug: string }>(db, `SELECT slug FROM (${publicProductQuery(false)}) ORDER BY slug`);
    const collections = all<{ slug: string }>(db, `SELECT DISTINCT slug FROM (${groups}) ORDER BY slug`);
    const paths = production ? [...Object.keys(pages), ...products.map(({ slug }) => `/products/${encodeURIComponent(slug)}`),
      ...collections.map(({ slug }) => `/collections/${encodeURIComponent(slug)}`)] : [];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${encode(origin + path)}</loc></url>`).join('')}</urlset>`);
  });
  router.use(express.static(directory, {
    index: false,
    setHeaders(response, filePath) {
      const asset = relative(directory, filePath).replaceAll('\\', '/');
      if (production && /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(asset)) {
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  router.get('/{*path}', (req, res, next) => {
    if (extname(req.path) || !req.accepts('html')) return next();
    if (!template.includes('<!-- page-metadata -->')) return res.type('html').send(template);
    const path = req.path.replace(/\/$/, '') || '/';
    const oldProduct = path.match(/^\/products\/([\w-]+)$/)?.[1];
    const grouped = oldProduct ? findGroupedSlug(db, oldProduct) : undefined;
    if (grouped) return res.redirect(301, `/products/${encodeURIComponent(grouped.slug)}?color=${encodeURIComponent(grouped.appearance)}`);
    const metadata = getMetadata(db, path, production);
    const title = encode(metadata.title);
    const description = encode(metadata.description.replace(/\s+/g, ' ').trim().slice(0, 160));
    const canonical = encode(origin + path);
    const searchPage = typeof req.query.q === 'string' && req.query.q.trim() !== '' && (path === '/shop' || path.startsWith('/collections/'));
    const indexable = metadata.indexable && !searchPage;
    const social = [
      metadata.indexable ? `<link rel="canonical" href="${canonical}">` : '<meta name="robots" content="noindex,follow">',
      ...(metadata.indexable && searchPage ? ['<meta name="robots" content="noindex,follow">'] : []),
      `<meta property="og:type" content="${metadata.product ? 'product' : 'website'}">`,
      '<meta property="og:site_name" content="Comfort Skin">', '<meta property="og:locale" content="en_BD">',
      `<meta property="og:title" content="${title}">`, `<meta property="og:description" content="${description}">`,
      `<meta property="og:url" content="${canonical}">`, `<meta property="og:image" content="${encode(metadata.image)}">`,
      '<meta name="twitter:card" content="summary_large_image">',
    ];
    if (indexable && metadata.structuredData?.length) {
      const graph = { '@context': 'https://schema.org', '@graph': metadata.structuredData };
      social.push(`<script type="application/ld+json">${JSON.stringify(graph).replaceAll('<', '\\u003c')}</script>`);
    }
    const html = template.replace(/<title>.*?<\/title>/s, () => `<title>${title}</title>`)
      .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${description}">`)
      .replace('<!-- page-metadata -->', () => social.join('\n    '));
    res.set('Cache-Control', 'no-cache').status(metadata.missing ? 404 : 200).type('html').send(html);
  });
  return router;
}
