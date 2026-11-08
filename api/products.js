'use strict';

// Public, read-only product API.
// GET /api/products            -> array of published, non-archived products
// GET /api/products?slug=abc   -> a single product object (404 if not found)

const FIELDS = 'id,slug,name,description,price_php,image_url,created_at';

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!base || !key) {
    return res.status(500).json({ error: 'Catalogue storage is not configured.' });
  }

  try {
    const slug = String((req.query && req.query.slug) || '').trim().toLowerCase().slice(0, 100);

    let path = `/rest/v1/products?select=${FIELDS}&published=eq.true&archived=eq.false`;
    path += slug
      ? `&slug=eq.${encodeURIComponent(slug)}&limit=1`
      : '&order=created_at.desc';

    const response = await fetch(`${base}${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });

    const text = await response.text();
    let data = [];
    try { data = text ? JSON.parse(text) : []; } catch { data = []; }

    if (!response.ok || !Array.isArray(data)) {
      console.error('Products query failed:', response.status, text.slice(0, 300));
      return res.status(502).json({ error: 'Could not load products.' });
    }

    // Short cache so newly published products show up quickly.
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');

    if (slug) {
      if (!data.length) return res.status(404).json({ error: 'Product not found.' });
      return res.status(200).json(data[0]);
    }

    return res.status(200).json(data);
  } catch (error) {
    console.error('Products error:', error.message);
    return res.status(500).json({ error: 'Could not load products.' });
  }
};
