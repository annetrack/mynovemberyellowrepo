// lib/notify-owner.js
// Internal "New order" alert sent to the owner's Gmail via Brevo.
// Brevo is only the sender; the email lands in the inbox you set in Admin → Settings.
//
// Where the recipient comes from (first one found wins):
//   1. Supabase table app_settings, key "owner_notify_email" (set from the admin dashboard)
//   2. Vercel env OWNER_NOTIFY_EMAIL (backup)
// Several addresses can be separated by commas.
//
// Vercel environment variables used:
//   BREVO_API_KEY        (already set)
//   BREVO_SENDER_EMAIL   (already set, must be verified in Brevo)
//   BREVO_SENDER_NAME    (already set)
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (already set)
//   OWNER_NOTIFY_EMAIL   (optional backup if the admin setting is empty)
//   SITE_URL             (already set, e.g. https://shop.yourbrand.com)
//   ADMIN_URL            (optional, defaults to SITE_URL + "/admin.html")

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function peso(amount) {
  const n = Number(amount) || 0;
  return "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function manilaTime(date = new Date()) {
  return date.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * Builds the subject + HTML for the owner alert.
 * @param {object} o
 * @param {"order"|"donation"} [o.type]
 * @param {string} o.orderReference   e.g. "DA-#1042"
 * @param {string} o.customerName
 * @param {string} o.customerEmail
 * @param {string} [o.customerPhone]
 * @param {string} o.paymentMethod    e.g. "GCash"
 * @param {number} o.total
 * @param {Array<{name:string, quantity?:number, price?:number}>} [o.items]
 * @param {string} [o.proofUrl]       optional signed link to the payment proof
 */
function buildOwnerEmail(o) {
  const isDonation = o.type === "donation";
  const siteUrl = (process.env.SITE_URL || "").replace(/\/$/, "");
  const adminUrl = process.env.ADMIN_URL || `${siteUrl}/admin.html`;
  const items = Array.isArray(o.items) ? o.items : [];

  const label = isDonation ? "New donation" : "New order";
  const emoji = isDonation ? "💛" : "🛒";
  const subject = `${emoji} ${label} ${o.orderReference} · ${peso(o.total)} · ${o.customerName || "Customer"}`;

  const itemRows = items.length
    ? items
        .map(
          (it) => `
          <tr>
            <td style="padding:8px 0;border-bottom:1px solid #f0e6c8;">${esc(it.name)}${
              it.quantity && it.quantity > 1 ? ` <span style="color:#8a7a52;">× ${esc(it.quantity)}</span>` : ""
            }</td>
            <td style="padding:8px 0;border-bottom:1px solid #f0e6c8;text-align:right;white-space:nowrap;">${
              it.price != null ? peso((Number(it.price) || 0) * (Number(it.quantity) || 1)) : ""
            }</td>
          </tr>`
        )
        .join("")
    : "";

  const row = (k, v) =>
    v
      ? `<tr><td style="padding:6px 0;color:#8a7a52;width:120px;vertical-align:top;">${k}</td><td style="padding:6px 0;">${v}</td></tr>`
      : "";

  const htmlContent = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#fff8e1;font-family:Arial,Helvetica,sans-serif;color:#3b2f12;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff8e1;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #f0e6c8;border-radius:14px;overflow:hidden;">
        <tr>
          <td style="background:#e6b91e;padding:18px 22px;">
            <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#65501b;">Internal alert</div>
            <div style="font-size:22px;font-weight:bold;color:#3b2f12;margin-top:4px;">${emoji} ${label}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 22px 6px;">
            <div style="font-size:30px;font-weight:bold;">${peso(o.total)}</div>
            <div style="color:#8a7a52;font-size:13px;margin-top:2px;">${esc(o.orderReference)} · ${esc(manilaTime())}</div>
            <div style="display:inline-block;margin-top:10px;background:#fff3c4;color:#65501b;font-size:12px;font-weight:bold;padding:4px 10px;border-radius:20px;">Pending review</div>
          </td>
        </tr>
        <tr>
          <td style="padding:12px 22px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;">
              ${row("Name", esc(o.customerName))}
              ${row("Email", o.customerEmail ? `<a href="mailto:${esc(o.customerEmail)}" style="color:#3b2f12;">${esc(o.customerEmail)}</a>` : "")}
              ${row("Phone", esc(o.customerPhone))}
              ${row("Paid via", esc(o.paymentMethod))}
            </table>
          </td>
        </tr>
        ${
          itemRows
            ? `<tr><td style="padding:4px 22px 12px;">
                 <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#8a7a52;margin-bottom:4px;">${isDonation ? "Details" : "Items"}</div>
                 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;">
                   ${itemRows}
                   <tr><td style="padding:10px 0;font-weight:bold;">Total</td><td style="padding:10px 0;text-align:right;font-weight:bold;">${peso(o.total)}</td></tr>
                 </table>
               </td></tr>`
            : ""
        }
        <tr>
          <td style="padding:8px 22px 24px;">
            <a href="${esc(adminUrl)}" style="display:inline-block;background:#3b2f12;color:#ffffff;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 18px;border-radius:10px;">Review in admin →</a>
            ${
              o.proofUrl
                ? `<a href="${esc(o.proofUrl)}" style="display:inline-block;margin-left:8px;color:#65501b;font-size:14px;padding:12px 4px;">View payment proof</a>`
                : ""
            }
            <div style="color:#8a7a52;font-size:12px;margin-top:14px;">Tip: hit Reply to email the customer directly.</div>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, htmlContent };
}

/**
 * Sends the owner alert. Never throws, so a failed alert can't break checkout.
 * Returns true if Brevo accepted the email.
 */
async function getNotifyEmails() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let raw = "";
  if (url && key) {
    try {
      const res = await fetch(
        `${url.replace(/\/$/, "")}/rest/v1/app_settings?key=eq.owner_notify_email&select=value`,
        { headers: { apikey: key, authorization: `Bearer ${key}` } }
      );
      if (res.ok) {
        const rows = await res.json();
        raw = (rows[0] && rows[0].value) || "";
      }
    } catch (err) {
      console.error("notifyOwner: could not read app_settings", err);
    }
  }
  if (!raw) raw = process.env.OWNER_NOTIFY_EMAIL || "";
  return raw
    .split(",")
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

async function notifyOwner(order) {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn("notifyOwner skipped: BREVO_API_KEY not set");
    return false;
  }

  try {
    const recipients = await getNotifyEmails();
    if (!recipients.length) {
      console.warn("notifyOwner skipped: no notification email set in Admin → Settings");
      return false;
    }
    const { subject, htmlContent } = buildOwnerEmail(order);
    const body = {
      sender: {
        email: process.env.BREVO_SENDER_EMAIL,
        name: `${process.env.BREVO_SENDER_NAME || "Shop"} Orders`,
      },
      to: recipients.map((email) => ({ email })),
      subject,
      htmlContent,
      tags: ["owner-notification"],
    };
    if (order.customerEmail) {
      body.replyTo = { email: order.customerEmail, name: order.customerName || order.customerEmail };
    }

    const res = await fetch(BREVO_URL, {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      console.error("notifyOwner failed:", res.status, await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("notifyOwner error:", err);
    return false;
  }
}

module.exports = { notifyOwner, buildOwnerEmail, getNotifyEmails };
