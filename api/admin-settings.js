// api/admin-settings.js
// GET  /api/admin-settings          -> { owner_notify_email: "..." }
// POST /api/admin-settings          body { owner_notify_email: "a@gmail.com, b@gmail.com" }
// Requires the admin's Supabase login token: header  Authorization: Bearer <access_token>
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (already set)
//      ADMIN_EMAILS (recommended: your admin login email; comma-separated if more than one)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function getAdminUser(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const res = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json();
  const allow = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length && !allow.includes(String(user.email || "").toLowerCase())) return null;
  return user;
}

function db(path, init = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  try {
    const admin = await getAdminUser(req);
    if (!admin) return res.status(401).json({ error: "Not authorized" });

    if (req.method === "GET") {
      const r = await db("app_settings?key=eq.owner_notify_email&select=value");
      const rows = r.ok ? await r.json() : [];
      return res.status(200).json({ owner_notify_email: (rows[0] && rows[0].value) || "" });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      const emails = String(body.owner_notify_email || "")
        .split(",")
        .map((e) => e.trim())
        .filter(Boolean);

      if (!emails.length) return res.status(400).json({ error: "Add at least one email." });
      if (emails.length > 5) return res.status(400).json({ error: "Up to 5 emails only." });
      const bad = emails.find((e) => !EMAIL_RE.test(e));
      if (bad) return res.status(400).json({ error: `Not a valid email: ${bad}` });

      const value = emails.join(", ");
      const r = await db("app_settings?on_conflict=key", {
        method: "POST",
        headers: { prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ key: "owner_notify_email", value, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) {
        console.error("admin-settings save failed:", r.status, await r.text());
        return res.status(500).json({ error: "Could not save. Try again." });
      }
      return res.status(200).json({ ok: true, owner_notify_email: value });
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    console.error("admin-settings error:", err);
    return res.status(500).json({ error: "Server error" });
  }
};
