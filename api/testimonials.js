'use strict';

// Public, read-only testimonials API.
// GET /api/testimonials -> published testimonials, in your chosen order.

const FIELDS = 'id,author_name,author_role,quote,image_path,source_url,sort_order,created_at';

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return res.status(500).json({ error: 'Testimonials are not configured.' });

  try {
    const response = await fetch(
      `${base}/rest/v1/testimonials?select=${FIELDS}&published=eq.true&order=sort_order.asc,created_at.desc&limit=50`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    const text = await response.text();
    let rows = [];
    try { rows = text ? JSON.parse(text) : []; } catch { rows = []; }

    if (!response.ok || !Array.isArray(rows)) {
      console.error('Testimonials query failed:', response.status, text.slice(0, 300));
      return res.status(502).json({ error: 'Could not load testimonials.' });
    }

    // Short cache so newly published testimonials appear within a minute.
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(rows.map(({ image_path, ...row }) => ({
      ...row,
      image_url: image_path ? `${base}/storage/v1/object/public/testimonial-images/${encodeURIComponent(image_path)}` : null,
    })));
  } catch (error) {
    console.error('Testimonials error:', error.message);
    return res.status(500).json({ error: 'Could not load testimonials.' });
  }
};
