
const crypto = require("crypto");

const PAYMENT_METHODS = new Set(["gcash", "gotyme", "bpi", "paypal"]);
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const safe = (value, max = 500) =>
  String(value ?? "").trim().slice(0, max);

// Returns the customer-facing reference ("Ref # 20261108-A1B2C3") and a
// storage-safe key ("20261108-A1B2C3"). The display reference contains a space
// and "#", which break Storage URLs ("#" starts a URL fragment), so it must
// never be used inside a file path.
function makeOrderRef() {
  const key =
    new Date().toISOString().slice(0, 10).replace(/-/g, "") +
    "-" +
    crypto.randomBytes(3).toString("hex").toUpperCase();
  return { ref: "Ref # " + key, key };
}

// Encode each path segment so object paths are always sent literally.
const storagePath = (path) => String(path).split("/").map(encodeURIComponent).join("/");

function config() {
  const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!base || !key) {
    throw new Error("Supabase server configuration is missing.");
  }

  return { base, key };
}

async function supa(path, options = {}) {
  const { base, key } = config();

  return fetch(`${base}${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
}

async function readResponse(response) {
  return response.json().catch(() => ({}));
}

async function insertRow(table, data) {
  const response = await supa(`/rest/v1/${table}`, {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${table} insert failed (${response.status}): ${detail}`);
  }
}

function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[character]);
}

// Centered email header: logo (PNG, since Gmail doesn't show SVG), a small label and a short line.
function emailHeader(label, line) {
  const base = (process.env.SITE_URL || "https://support.michelleannalopez.com").replace(/\/$/, "");
  return `<div style="text-align:center;padding:8px 0 22px;border-bottom:1px solid #eadb9c;margin-bottom:8px;"><img src="${base}/assets/logo.png" alt="Digitally Anne" width="180" style="display:inline-block;width:180px;max-width:60%;height:auto;border:0;"><p style="margin:16px 0 4px;font-size:12px;font-weight:bold;letter-spacing:3px;color:#9a7410;">${label}</p><p style="margin:0;font-family:Georgia,serif;font-size:18px;color:#35291f;">${line}</p></div>`;
}

async function sendConfirmationEmail(order) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  if (!apiKey || !senderEmail) {
    return { sent: false, reason: "missing_brevo_api_key_or_sender_email" };
  }

  const amount = Number(order.amount_php).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const customerName = [order.first_name, order.last_name].filter(Boolean).join(" ") || order.email;
  const orderType = order.checkout_type === "support"
    ? "Support"
    : order.checkout_type === "products"
      ? "Products"
      : order.checkout_type === "product"
        ? "Product"
        : safe(order.checkout_type, 80);

  // Preserve the existing Moolah received  🎉email. The Paid and Rejected emails
  // use their separate Brevo templates in api/admin.js.
  const htmlContent = `<div style="background:#fffbea;padding:24px 0;"><div style="max-width:560px;margin:0 auto;padding:0 22px;font-family:Arial,Helvetica,sans-serif;color:#35291f;font-size:15px;line-height:1.6;">${emailHeader("SUBMISSION RECEIVED", "Thank you, I’ve got it!")}<h2 style="font-family:Georgia,serif;font-weight:normal;">Got it! Your submission is in 💛</h2><p>Hi ${htmlEscape(customerName)},</p><p>Thank you so much! I’ve received your details and payment proof, and I’ll check the payment by hand shortly.</p><p><strong>Reference:</strong> ${htmlEscape(order.order_ref)}<br><strong>Item:</strong> ${htmlEscape(order.product_name || orderType)}<br><strong>Amount:</strong> PHP ${amount}<br><strong>Payment method:</strong> ${htmlEscape(safe(order.payment_method, 20).toUpperCase())}</p><p>This isn’t a payment confirmation yet. I’ll email you again as soon as your payment is verified. Keep your reference handy in case you need to reach me.</p><p>Thank you for supporting Digitally Anne! 💛</p><p>Warmly,<br>Anne<br>Digitally Anne</p></div></div>`;

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: process.env.BREVO_SENDER_NAME || "Digitally Anne" },
        to: [{ email: order.email, name: customerName }],
        subject: `${order.checkout_type === "support" ? "Got your support 💛" : "Got your order 🎉"} · ${safe(order.order_ref, 100)}`,
        htmlContent,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Brevo order-received email failed:", response.status, result);
      return { sent: false, reason: `brevo_http_${response.status}` };
    }
    return { sent: true, messageId: result.messageId || null };
  } catch (error) {
    console.error("Brevo order-received request failed:", error.message);
    return { sent: false, reason: "brevo_request_failed" };
  }
}

// Separate "what's in your cart" email, sent only for product orders.
// If BREVO_ORDER_SUMMARY_TEMPLATE_ID is set, your Brevo template is used
// (params.items is a list you can loop over). Otherwise a built-in design is sent.
async function sendOrderSummaryEmail(order, items, siteUrl, productSlugs) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  if (!apiKey || !senderEmail) {
    return { sent: false, reason: "missing_brevo_api_key_or_sender_email" };
  }

  const peso = (value) => "PHP " + Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const customerName = [order.first_name, order.last_name].filter(Boolean).join(" ") || order.email;
  const lines = items.map((item) => {
    const slug = productSlugs.get(item.product_id);
    return {
      name: safe(item.product_name, 200),
      quantity: item.quantity,
      price: peso(item.unit_price_php * item.quantity),
      // Every item links to the catalog page.
      url: "https://support.michelleannalopez.com/catalog",
    };
  });
  const params = {
    first_name: safe(order.first_name, 100),
    customer_name: safe(customerName, 200),
    order_reference: safe(order.order_ref, 100),
    items: lines,
    item_count: String(lines.length),
    total: peso(order.amount_php),
    payment_method: safe(order.payment_method, 20).toUpperCase(),
    status: "Received · Awaiting verification",
  };

  const message = {
    sender: { email: senderEmail, name: process.env.BREVO_SENDER_NAME || "Digitally Anne" },
    to: [{ email: order.email, name: customerName }],
  };

  const templateId = Number(process.env.BREVO_ORDER_SUMMARY_TEMPLATE_ID);
  if (Number.isInteger(templateId) && templateId > 0) {
    message.templateId = templateId;
    message.params = params;
  } else {
    const rows = lines.map((line) => `<tr><td style="padding:10px 0;border-bottom:1px solid #eadb9c;">${line.url ? `<a href="${htmlEscape(line.url)}" style="color:#35291f;">${htmlEscape(line.name)}</a>` : htmlEscape(line.name)}</td><td style="padding:10px 0;border-bottom:1px solid #eadb9c;text-align:right;white-space:nowrap;">${htmlEscape(line.price)}</td></tr>`).join("");
    message.subject = `Your order summary · ${params.order_reference}`;
    const header = emailHeader("PAYMENT CONFIRMATION", "Thank you for your order!");
    message.htmlContent = `<div style="background:#fffbea;padding:24px 0;"><div style="max-width:560px;margin:0 auto;padding:0 22px;font-family:Arial,Helvetica,sans-serif;color:#35291f;font-size:15px;line-height:1.6;">${header}<h2 style="font-family:Georgia,serif;font-weight:normal;">Here's what's in your order</h2><p>Hi ${htmlEscape(params.first_name || customerName)},</p><p>Thanks for choosing Digitally Anne! Here's a summary of the item${lines.length === 1 ? "" : "s"} you selected.</p><table style="width:100%;border-collapse:collapse;margin:16px 0;">${rows}<tr><td style="padding:12px 0;font-weight:bold;">Total</td><td style="padding:12px 0;text-align:right;font-weight:bold;white-space:nowrap;">${htmlEscape(params.total)}</td></tr></table><p><strong>Reference:</strong> ${htmlEscape(params.order_reference)}<br><strong>Payment method:</strong> ${htmlEscape(params.payment_method)}<br><strong>Status:</strong> ${htmlEscape(params.status)}</p><p>I'll email you again once your payment has been verified.</p><p>Warmly,<br>Anne<br>Digitally Anne</p></div></div>`;
  }

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify(message),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Brevo order-summary email failed:", response.status, result);
      return { sent: false, reason: `brevo_http_${response.status}` };
    }
    return { sent: true, messageId: result.messageId || null };
  } catch (error) {
    console.error("Brevo order-summary request failed:", error.message);
    return { sent: false, reason: "brevo_request_failed" };
  }
}

async function recordEmailEvent(orderId, recipient, mailResult, eventType = "order_received") {
  try {
    await insertRow("email_events", {
      order_id: orderId,
      event_type: eventType,
      recipient,
      provider_message_id: mailResult.messageId || null,
      outcome: mailResult.sent
        ? "sent"
        : `not_sent_${safe(mailResult.reason || "unknown", 100)}`,
    });
  } catch (error) {
    console.error("Email event logging failed:", error.message);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  let base;
  let key;

  try {
    ({ base, key } = config());
  } catch {
    console.error("Checkout storage is not configured: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.");
    return res.status(500).json({
      error: "Checkout storage is not configured for this deployment. In Vercel, set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the Preview or Production environment you are testing, then redeploy.",
    });
  }

  let proofPath = null;
  let orderSaved = false;

  try {
    const body = req.body || {};
    const first = safe(body.first_name, 100);
    const last = safe(body.last_name, 100);
    const email = safe(body.email, 254).toLowerCase();
    const method = safe(body.payment_method, 20).toLowerCase();

    if (!first) {
      return res.status(400).json({ error: "Please enter your first name." });
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    if (!PAYMENT_METHODS.has(method)) {
      return res.status(400).json({ error: "Choose a supported payment method." });
    }

    let amount = Number(body.amount);
    let productId = null;
    let productName = "Support Anne";
    let checkoutType = "support";
    let items = [];
    const productSlugs = new Map();

    const requestedIds = Array.isArray(body.product_ids)
      ? [...new Set(body.product_ids.map((id) => safe(id, 60)))]
      : [];

    if (requestedIds.length > 30) {
      return res.status(400).json({ error: "Please select fewer products." });
    }

    if (requestedIds.length) {
      const ids = requestedIds.map(encodeURIComponent).join(",");
      const response = await supa(
        `/rest/v1/products?select=id,slug,name,price_php&published=eq.true&archived=eq.false&id=in.(${ids})`
      );
      const products = await readResponse(response);

      if (!response.ok || !Array.isArray(products) || products.length !== requestedIds.length) {
        return res.status(400).json({
          error: "One or more selected products are unavailable. Please refresh the catalogue.",
        });
      }

      products.forEach((product) => productSlugs.set(product.id, product.slug));
      items = products.map((product) => ({
        product_id: product.id,
        product_name: product.name,
        quantity: 1,
        unit_price_php: Number(product.price_php),
      }));

      amount = items.reduce((sum, item) => sum + item.unit_price_php, 0);
      productId = items.length === 1 ? items[0].product_id : null;
      productName = items.map((item) => item.product_name).join(", ").slice(0, 500);
      checkoutType = "products";
    } else if (body.product_id || body.product_slug) {
      const filter = body.product_id
        ? `id=eq.${encodeURIComponent(safe(body.product_id, 60))}`
        : `slug=eq.${encodeURIComponent(safe(body.product_slug, 100).toLowerCase())}`;

      const response = await supa(
        `/rest/v1/products?select=id,slug,name,price_php&published=eq.true&archived=eq.false&${filter}&limit=1`
      );
      const products = await readResponse(response);

      if (!response.ok || !Array.isArray(products) || !products.length) {
        return res.status(400).json({
          error: "This product is unavailable or no longer published.",
        });
      }

      const product = products[0];
      productSlugs.set(product.id, product.slug);
      productId = product.id;
      productName = product.name;
      amount = Number(product.price_php);
      items = [{
        product_id: product.id,
        product_name: product.name,
        quantity: 1,
        unit_price_php: amount,
      }];
      checkoutType = "product";
    }

    if (!Number.isFinite(amount) || amount < 1 || amount > 10000000) {
      return res.status(400).json({ error: "Enter a valid amount." });
    }

    if (method !== "paypal" && !(body.proof_file && body.proof_file.data)) {
      return res.status(400).json({
        error: "Please attach your payment proof before submitting.",
      });
    }

    if (method === "paypal" && !body.paypal_confirmed) {
      return res.status(400).json({
        error: "Confirm that you completed your PayPal payment.",
      });
    }

    const { ref: orderRef, key: orderKey } = makeOrderRef();
    const proof = body.proof_file;

    if (proof && proof.data) {
      const mime = String(proof.type || "");

      if (!ALLOWED_MIME_TYPES.has(mime)) {
        return res.status(400).json({
          error: "Upload a JPG, PNG, WebP, or PDF proof file.",
        });
      }

      const raw = Buffer.from(String(proof.data), "base64");

      if (!raw.length || raw.length > 3 * 1024 * 1024) {
        return res.status(413).json({
          error: "Proof file must be 3 MB or smaller.",
        });
      }

      const extension = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "application/pdf": "pdf",
      }[mime];

      proofPath = `${orderKey}/${crypto.randomBytes(12).toString("hex")}.${extension}`;

      const upload = await fetch(
        `${base}/storage/v1/object/payment-proofs/${storagePath(proofPath)}`,
        {
          method: "POST",
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            "Content-Type": mime,
            "x-upsert": "false",
          },
          body: raw,
        }
      );

      if (!upload.ok) {
        console.error("Proof upload failed:", upload.status, await upload.text());
        return res.status(502).json({
          error: "Could not securely store your payment proof. Please try again.",
        });
      }
    }

    const now = new Date().toISOString();
    const order = {
      order_ref: orderRef,
      first_name: first,
      last_name: last,
      email,
      phone: safe(body.phone, 50) || null,
      checkout_type: checkoutType,
      product_id: productId,
      product_name: productName,
      payment_method: method,
      amount_php: amount,
      paypal_transaction_id:
        method === "paypal" ? safe(body.paypal_transaction_id, 150) || null : null,
      proof_path: proofPath,
      status: "received",
      created_at: now,
      updated_at: now,
    };

    const orderResponse = await supa("/rest/v1/orders", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(order),
    });

    const inserted = await readResponse(orderResponse);

    if (!orderResponse.ok) {
      console.error("Order insert failed:", orderResponse.status, inserted);

      if (proofPath) {
        await fetch(`${base}/storage/v1/object/payment-proofs/${storagePath(proofPath)}`, {
          method: "DELETE",
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        }).catch(() => {});
      }

      return res.status(502).json({
        error: "Could not save your order. Please try again.",
      });
    }

    const savedOrder = Array.isArray(inserted) ? inserted[0] : inserted;

    if (!savedOrder || !savedOrder.id) {
      console.error("Order response did not include an order ID.");
      return res.status(502).json({
        error: "Order saving could not be confirmed. Please contact support before trying again.",
      });
    }

    orderSaved = true;
    const warnings = [];

    // The order is saved. Log any follow-up failures without asking the customer
    // to resubmit and accidentally create a duplicate order.
    // Speed: the record-keeping writes and the emails run at the same time
    // instead of one after another. The two emails stay in order (received
    // first, then the summary) so they arrive in a sensible sequence.
    const record = (label, task) => task.catch((error) => {
      console.error(`${label} write failed:`, error.message);
      warnings.push(label);
    });

    const writes = Promise.all([
      items.length
        ? record("order_items", insertRow("order_items", items.map((item) => ({ ...item, order_id: savedOrder.id }))))
        : Promise.resolve(),
      record("payment_submissions", insertRow("payment_submissions", {
        order_id: savedOrder.id,
        payment_method: method,
        proof_path: proofPath,
        transaction_id: order.paypal_transaction_id,
      })),
      record("order_status_history", insertRow("order_status_history", {
        order_id: savedOrder.id,
        old_status: null,
        new_status: "received",
        note: "Checkout submitted by customer; payment proof awaiting manual review.",
        changed_by: "system",
      })),
    ]);

    let summaryResult = { sent: false, skipped: true };
    const emails = (async () => {
      const result = await sendConfirmationEmail(order);
      const logs = [recordEmailEvent(savedOrder.id, email, result)];
      if (items.length) {
        const host = req.headers["x-forwarded-host"] || req.headers.host;
        // Links in emails use SITE_URL (your custom domain, e.g. https://digitallyanne.com)
        // when set in Vercel; otherwise the address the customer ordered from.
        const siteUrl = (process.env.SITE_URL || "").replace(/\/$/, "") || (host ? `https://${host}` : "");
        summaryResult = await sendOrderSummaryEmail(order, items, siteUrl, productSlugs);
        logs.push(recordEmailEvent(savedOrder.id, email, summaryResult, "order_summary"));
        if (!summaryResult.sent) warnings.push("order_summary_email");
      }
      await Promise.all(logs);
      return result;
    })();

    const [, mailResult] = await Promise.all([writes, emails]);

    if (!mailResult.sent) {
      warnings.push("confirmation_email");
    }

    return res.status(201).json({
      ok: true,
      order_ref: orderRef,
      status: "received",
      email_sent: mailResult.sent,
      summary_email_sent: summaryResult.sent,
      warnings,
      message: mailResult.sent
        ? "Your order was received. Check your email for confirmation."
        : "Your order was received, but the confirmation email could not be sent. Please save your order reference.",
    });
  } catch (error) {
    console.error("Checkout error:", error.message);

    if (!orderSaved && proofPath) {
      await fetch(`${base}/storage/v1/object/payment-proofs/${storagePath(proofPath)}`, {
        method: "DELETE",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
      }).catch(() => {});
    }

    return res.status(500).json({
      error: orderSaved
        ? "Your order may already be saved. Please contact support with your order reference rather than submitting again."
        : "Something went wrong while submitting your checkout.",
    });
  }
};
