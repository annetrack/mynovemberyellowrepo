'use strict';

// GET /sitemap.xml (rewritten here by vercel.json)
// Lists the public pages plus every published product page, so Google
// finds new products automatically.

const SITE = 'https://support.michelleannalopez.com';
const STATIC_PAGES = [
  { path: '/', priority: '1.0' },
  { path: '/catalog', priority: '0.9' },
  { path: '/referrals', priority: '0.7' },
  { path: '/support', priority: '0.6' },
];

const xmlEscape = (value) => String(value).replace(/[<>&'"]/g, (c) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
})[c]);

module.exports = async function handler(req, res) {
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let products = [];

  if (base && key) {
    try {
      const response = await fetch(
        `${base}/rest/v1/products?select=slug,updated_at&published=eq.true&archived=eq.false&order=updated_at.desc`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      const rows = await response.json().catch(() => []);
      if (response.ok && Array.isArray(rows)) products = rows.filter((row) => row.slug);
    } catch (error) {
      console.error('Sitemap product lookup failed:', error.message);
    }
  }

  const urls = [
    ...STATIC_PAGES.map((page) => `  <url><loc>${SITE}${page.path}</loc><priority>${page.priority}</priority></url>`),
    ...products.map((product) => `  <url><loc>${SITE}/p/${xmlEscape(encodeURIComponent(product.slug))}</loc>${product.updated_at ? `<lastmod>${xmlEscape(String(product.updated_at).slice(0, 10))}</lastmod>` : ''}<priority>0.8</priority></url>`),
  ];

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
};
