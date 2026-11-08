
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
  const htmlContent = `<div style="font-family:Arial,sans-serif;color:#35291f;line-height:1.6"><h2>We received the moolah!  💸</h2><p>Hi ${htmlEscape(customerName)},</p><p>Thank you for supporting Digitally Anne! 💛 We’ve received your submission and payment details. Your transaction is now pending manual verification.</p><p><strong>Reference:</strong> ${htmlEscape(order.order_ref)}<br><strong>Item:</strong> ${htmlEscape(order.product_name || orderType)}<br><strong>Amount:</strong> PHP ${amount}<br><strong>Payment method:</strong> ${htmlEscape(safe(order.payment_method, 20).toUpperCase())}</p><p>This email is not payment confirmation. We’ll update you after reviewing the payment.</p><p>Thank you for supporting Digitally Anne! 💛</p><p>Warmly,<br>Anne<br>Digitally Anne</p></div>`;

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
        subject: `We received your order 🎉 · ${safe(order.order_ref, 100)}`,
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

async function recordEmailEvent(orderId, recipient, mailResult) {
  try {
    await insertRow("email_events", {
      order_id: orderId,
      event_type: "order_received",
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

    const requestedIds = Array.isArray(body.product_ids)
      ? [...new Set(body.product_ids.map((id) => safe(id, 60)))]
      : [];

    if (requestedIds.length > 30) {
      return res.status(400).json({ error: "Please select fewer products." });
    }

    if (requestedIds.length) {
      const ids = requestedIds.map(encodeURIComponent).join(",");
      const response = await supa(
        `/rest/v1/products?select=id,name,price_php&published=eq.true&archived=eq.false&id=in.(${ids})`
      );
      const products = await readResponse(response);

      if (!response.ok || !Array.isArray(products) || products.length !== requestedIds.length) {
        return res.status(400).json({
          error: "One or more selected products are unavailable. Please refresh the catalogue.",
        });
      }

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
        `/rest/v1/products?select=id,name,price_php&published=eq.true&archived=eq.false&${filter}&limit=1`
      );
      const products = await readResponse(response);

      if (!response.ok || !Array.isArray(products) || !products.length) {
        return res.status(400).json({
          error: "This product is unavailable or no longer published.",
        });
      }

      const product = products[0];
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
    try {
      if (items.length) {
        await insertRow(
          "order_items",
          items.map((item) => ({ ...item, order_id: savedOrder.id }))
        );
      }
    } catch (error) {
      console.error("Order items write failed:", error.message);
      warnings.push("order_items");
    }

    try {
      await insertRow("payment_submissions", {
        order_id: savedOrder.id,
        payment_method: method,
        proof_path: proofPath,
        transaction_id: order.paypal_transaction_id,
      });
    } catch (error) {
      console.error("Payment submission write failed:", error.message);
      warnings.push("payment_submissions");
    }

    try {
      await insertRow("order_status_history", {
        order_id: savedOrder.id,
        old_status: null,
        new_status: "received",
        note: "Checkout submitted by customer; payment proof awaiting manual review.",
        changed_by: "system",
      });
    } catch (error) {
      console.error("Order status history write failed:", error.message);
      warnings.push("order_status_history");
    }

    const mailResult = await sendConfirmationEmail(order);
    await recordEmailEvent(savedOrder.id, email, mailResult);

    if (!mailResult.sent) {
      warnings.push("confirmation_email");
    }

    return res.status(201).json({
      ok: true,
      order_ref: orderRef,
      status: "received",
      email_sent: mailResult.sent,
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
