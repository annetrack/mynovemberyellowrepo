"use strict";

const json = (res, status, body) => res.status(status).json(body);

module.exports = async function productsHandler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { error: "GET only" });
  }

  const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    console.error("Product catalogue unavailable: missing server Supabase configuration.");
    return json(res, 500, {
      error: "The product catalogue is not configured for this deployment. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel, then redeploy.",
    });
  }

  try {
    const slug = String(req.query?.slug || "").trim().slice(0, 100).toLowerCase();
    const query = new URLSearchParams({
      select: "id,slug,name,description,price_php,image_url",
      published: "eq.true",
      archived: "eq.false",
      order: "created_at.desc",
    });
    if (slug) {
      query.delete("order");
      query.set("slug", `eq.${slug}`);
      query.set("limit", "1");
    }

    const response = await fetch(`${base}/rest/v1/products?${query.toString()}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      },
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; }
    catch { data = null; }

    if (!response.ok) {
      console.error("Product catalogue query failed:", response.status, text.slice(0, 500));
      return json(res, 502, { error: "Could not load the product catalogue. Check the Supabase products table and Vercel logs." });
    }
    if (!Array.isArray(data)) {
      console.error("Product catalogue returned a non-array response.");
      return json(res, 502, { error: "The product catalogue returned an unexpected response." });
    }
    return json(res, 200, slug ? (data[0] || null) : data);
  } catch (error) {
    console.error("Product catalogue request failed:", error.message);
    return json(res, 502, { error: "Could not load the product catalogue. Please try again." });
  }
};
