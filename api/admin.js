 'use strict';

const safe = (value, max = 500) => String(value ?? '').trim().slice(0, max);
const json = (res, status, body) => res.status(status).json(body);

async function supa(path, key, options = {}) {
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  return fetch(`${base}${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return { message: text }; }
}

// How long the proof link inside status emails stays valid.
const EMAIL_PROOF_LINK_DAYS = 7;

// Creates a temporary link to a file in the PRIVATE payment-proofs bucket.
// Returns null when there is no file or Supabase refuses.
async function signedProofUrl(key, proofPath, expiresInSeconds) {
  if (!proofPath) return null;
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const encoded = String(proofPath).split('/').map(encodeURIComponent).join('/');
  try {
    const signed = await fetch(`${base}/storage/v1/object/sign/payment-proofs/${encoded}`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    const data = await readJson(signed);
    if (!signed.ok || !data?.signedURL) {
      console.error('Could not sign proof link:', signed.status, data?.message || '');
      return null;
    }
    return `${base}/storage/v1${String(data.signedURL).startsWith('/') ? data.signedURL : `/${data.signedURL}`}`;
  } catch (error) {
    console.error('Proof link request failed:', error.message);
    return null;
  }
}

// Testimonial screenshots live in the PUBLIC testimonial-images bucket.
function withTestimonialImage(row) {
  if (!row) return row;
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  return { ...row, image_url: row.image_path ? `${base}/storage/v1/object/public/testimonial-images/${encodeURIComponent(row.image_path)}` : null };
}

async function deleteTestimonialImage(base, key, path) {
  try {
    await fetch(`${base}/storage/v1/object/testimonial-images/${encodeURIComponent(path)}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
  } catch (error) {
    console.error('Could not delete old testimonial image:', error.message);
  }
}

function fullName(order) {
  return [order.first_name, order.last_name].map(v => safe(v, 100)).filter(Boolean).join(' ');
}

function templateForStatus(status) {
  // Configure these as Vercel Environment Variables using the numeric Brevo
  // template IDs shown in Brevo (not the template's position in a list).
  const map = {
    paid: process.env.BREVO_PAID_TEMPLATE_ID,
    rejected: process.env.BREVO_REJECTED_TEMPLATE_ID,
  };
  const raw = map[status];
  if (!raw) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function statusEventType(status) {
  return `status_${status}`;
}

async function recordEmailEvent(key, order, status, outcome, messageId = null, errorMessage = null) {
  try {
    const response = await supa('/rest/v1/email_events', key, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        order_id: order.id,
        event_type: statusEventType(status),
        recipient: order.email,
        provider_message_id: messageId,
        outcome: safe(errorMessage ? `${outcome}: ${errorMessage}` : outcome, 500),
      }),
    });
    if (!response.ok) {
      console.error('Could not record email event:', response.status, await response.text());
    }
  } catch (error) {
    // Do not roll back an already-saved order just because logging failed.
    console.error('Email-event logging failed:', error.message);
  }
}

async function sendStatusTemplate(key, order, status) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const templateId = templateForStatus(status);

  if (!apiKey || !senderEmail || !templateId) {
    const reason = !apiKey
      ? 'BREVO_API_KEY is missing'
      : !senderEmail
        ? 'BREVO_SENDER_EMAIL is missing'
        : `Brevo template ID for status "${status}" is missing or invalid`;
    await recordEmailEvent(key, order, status, 'failed', null, reason);
    return { sent: false, reason };
  }

  const amount = `PHP ${Number(order.amount_php || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  // Private link to the customer's proof, plus a plain-language note for the
  // admin dashboard explaining why it was or wasn't included.
  const proofUrl = await signedProofUrl(key, order.proof_path, EMAIL_PROOF_LINK_DAYS * 24 * 60 * 60);
  const proof = proofUrl
    ? { included: true, note: 'Proof link included in the email.' }
    : !order.proof_path
      ? { included: false, note: 'No proof link: this order has no uploaded proof (e.g. PayPal).' }
      : /^Ref/i.test(order.proof_path)
        ? { included: false, note: 'No proof link: this proof was uploaded by the old checkout and is not where the order says, so a link could not be made.' }
        : { included: false, note: 'No proof link: the proof file was not found in Storage. Check the payment-proofs bucket and Vercel logs.' };

  const params = {
    first_name: safe(order.first_name, 100),
    customer_name: fullName(order) || safe(order.email, 254),
    order_reference: safe(order.order_ref, 100),
    amount,
    payment_method: safe(order.payment_method, 30).toUpperCase(),
    status,
    admin_note: safe(order.admin_notes, 1000),
    product_name: safe(order.product_name, 200),
    // Temporary private link to the customer's own uploaded proof. Empty when
    // the order has no proof (e.g. PayPal) so the template can hide it.
    proof_url: proofUrl || '',
    proof_link_days: String(EMAIL_PROOF_LINK_DAYS),
  };

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: senderEmail,
          name: process.env.BREVO_SENDER_NAME || 'Digitally Anne',
        },
        to: [{ email: order.email, name: fullName(order) || order.email }],
        templateId,
        params,
      }),
    });

    const result = await readJson(response);
    if (!response.ok) {
      const reason = `Brevo HTTP ${response.status}: ${safe(result?.message || result?.code || 'send failed', 300)}`;
      console.error('Brevo status email failed:', reason);
      await recordEmailEvent(key, order, status, 'failed', null, reason);
      return { sent: false, reason, proof };
    }

    const messageId = result?.messageId || null;
    await recordEmailEvent(key, order, status, proof.included ? 'sent (proof link included)' : 'sent (no proof link)', messageId);
    return { sent: true, messageId, proof };
  } catch (error) {
    console.error('Brevo request failed:', error.message);
    await recordEmailEvent(key, order, status, 'failed', null, error.message);
    return { sent: false, reason: 'Brevo request failed' };
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });

  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !serviceKey) return json(res, 500, { error: 'Server storage not configured' });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return json(res, 401, { error: 'Sign in required' });

  try {
    const who = await fetch(`${base}/auth/v1/user`, {
      headers: {
        apikey: process.env.SUPABASE_ANON_KEY || serviceKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!who.ok) return json(res, 401, { error: 'Session expired' });
    const user = await who.json();

    const adminResponse = await supa(
      `/rest/v1/admin_profiles?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      serviceKey,
    );
    const admins = await readJson(adminResponse);
    if (!adminResponse.ok || !Array.isArray(admins) || !admins.length) {
      return json(res, 403, { error: 'Admin access not granted. Add your authenticated user to admin_profiles.' });
    }

    const body = req.body || {};
    const action = safe(body.action, 40);

    if (action === 'orders') {
      const response = await supa('/rest/v1/orders?select=*&order=created_at.desc&limit=200', serviceKey);
      return json(res, response.status, await readJson(response));
    }

    if (action === 'products') {
      const response = await supa('/rest/v1/products?select=*&order=created_at.desc', serviceKey);
      return json(res, response.status, await readJson(response));
    }

    if (action === 'save_product') {
      const input = body.product || {};
      const product = {
        slug: safe(input.slug, 100).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        name: safe(input.name, 150),
        description: safe(input.description, 3000),
        price_php: Number(input.price_php),
        image_url: safe(input.image_url, 1000) || null,
        published: !!input.published,
        archived: !!input.archived,
        updated_at: new Date().toISOString(),
      };
      if (!product.name || !product.slug || !Number.isFinite(product.price_php) || product.price_php < 0) {
        return json(res, 400, { error: 'Name, slug and valid price are required' });
      }
      let path = '/rest/v1/products';
      let method = 'POST';
      if (input.id) {
        path += `?id=eq.${encodeURIComponent(input.id)}`;
        method = 'PATCH';
      }
      const response = await supa(path, serviceKey, {
        method,
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(product),
      });
      const saved = await readJson(response);
      if (!response.ok) {
        const duplicate = response.status === 409 || saved?.code === '23505';
        return json(res, response.status, {
          error: duplicate ? 'That URL slug is already used by another product.' : (saved?.message || 'Could not save product'),
        });
      }
      return json(res, 200, saved);
    }

    if (action === 'update_status') {
      const id = safe(body.id, 60);
      const status = safe(body.status, 30);
      const note = safe(body.note, 1000);
      // Must match the orders_status_check constraint in Supabase.
      const allowedStatuses = ['received', 'paid', 'rejected'];
      if (!id || !allowedStatuses.includes(status)) return json(res, 400, { error: 'Invalid order ID or status' });

      const oldResponse = await supa(
        `/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=*`,
        serviceKey,
      );
      const oldOrders = await readJson(oldResponse);
      if (!oldResponse.ok) return json(res, oldResponse.status, oldOrders);
      if (!Array.isArray(oldOrders) || !oldOrders.length) return json(res, 404, { error: 'Order not found' });
      const oldOrder = oldOrders[0];
      const statusChanged = oldOrder.status !== status;

      const updateResponse = await supa(
        `/rest/v1/orders?id=eq.${encodeURIComponent(id)}`,
        serviceKey,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ status, admin_notes: note, updated_at: new Date().toISOString() }),
        },
      );
      const updatedRows = await readJson(updateResponse);
      if (!updateResponse.ok) return json(res, updateResponse.status, updatedRows);
      const updatedOrder = Array.isArray(updatedRows) ? updatedRows[0] : null;
      if (!updatedOrder) return json(res, 500, { error: 'Order status was not returned after update' });

      if (statusChanged) {
        const historyResponse = await supa('/rest/v1/order_status_history', serviceKey, {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            order_id: id,
            old_status: oldOrder.status,
            new_status: status,
            note,
            changed_by: user.email || null,
          }),
        });
        if (!historyResponse.ok) console.error('Status history write failed:', historyResponse.status, await historyResponse.text());
      }

      // Send only when the status actually transitions into one of these states.
      // Initial checkout confirmation remains handled by api/submit-checkout.js.
      let email = { sent: false, skipped: true, reason: 'No email configured for this status transition' };
      const emailStatuses = ['paid', 'rejected'];
      if (statusChanged && emailStatuses.includes(status)) {
        email = await sendStatusTemplate(serviceKey, updatedOrder, status);
      }

      return json(res, 200, {
        ok: true,
        order: updatedOrder,
        email,
        message: email.sent
          ? 'Order updated and status email accepted by Brevo.'
          : email.skipped
            ? 'Order updated. No status email was triggered.'
            : 'Order updated, but the status email failed. Check email_events and Vercel logs.',
      });
    }

    if (action === 'proof_url') {
      const id = safe(body.id, 60);
      const response = await supa(`/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=proof_path`, serviceKey);
      const rows = await readJson(response);
      if (!response.ok) return json(res, response.status, rows);
      if (!Array.isArray(rows) || !rows.length || !rows[0].proof_path) {
        return json(res, 404, { error: 'No proof file attached' });
      }
      const url = await signedProofUrl(serviceKey, rows[0].proof_path, 120);
      if (!url) return json(res, 502, { error: 'Could not create private proof link' });
      return json(res, 200, { url });
    }

    // ---------- Testimonials ----------
    if (action === 'testimonials') {
      const response = await supa('/rest/v1/testimonials?select=*&order=sort_order.asc,created_at.desc', serviceKey);
      const rows = await readJson(response);
      if (!response.ok) return json(res, response.status, { error: rows?.message || 'Could not load testimonials. Did you run the testimonials migration?' });
      return json(res, 200, rows.map(withTestimonialImage));
    }

    if (action === 'save_testimonial') {
      const input = body.testimonial || {};
      const id = safe(input.id, 60);
      const sourceUrl = safe(input.source_url, 1000);
      const row = {
        author_name: safe(input.author_name, 120),
        author_role: safe(input.author_role, 160) || null,
        quote: safe(input.quote, 4000) || null,
        source_url: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null,
        published: !!input.published,
        sort_order: Number.isFinite(Number(input.sort_order)) ? Math.trunc(Number(input.sort_order)) : 0,
        updated_at: new Date().toISOString(),
      };
      if (!row.author_name) return json(res, 400, { error: 'Please enter the name of the person giving the testimonial.' });

      // Look up the existing row (for its current image) when editing.
      let existing = null;
      if (id) {
        const found = await readJson(await supa(`/rest/v1/testimonials?id=eq.${encodeURIComponent(id)}&select=id,image_path`, serviceKey));
        existing = Array.isArray(found) ? found[0] : null;
        if (!existing) return json(res, 404, { error: 'Testimonial not found' });
      }

      let imagePath = existing ? existing.image_path : null;
      let oldImageToDelete = null;
      if (input.image && input.image.data) {
        const types = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
        const ext = types[String(input.image.type || '')];
        if (!ext) return json(res, 400, { error: 'Upload a JPG, PNG or WebP image.' });
        const raw = Buffer.from(String(input.image.data), 'base64');
        if (!raw.length || raw.length > 3 * 1024 * 1024) return json(res, 413, { error: 'Image must be 3 MB or smaller.' });
        const newPath = `${require('crypto').randomBytes(12).toString('hex')}.${ext}`;
        const upload = await fetch(`${base}/storage/v1/object/testimonial-images/${newPath}`, {
          method: 'POST',
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': input.image.type, 'x-upsert': 'false' },
          body: raw,
        });
        if (!upload.ok) {
          console.error('Testimonial image upload failed:', upload.status, await upload.text());
          return json(res, 502, { error: 'Could not upload the image. Did you run the testimonials migration (it creates the testimonial-images bucket)?' });
        }
        oldImageToDelete = imagePath;
        imagePath = newPath;
      } else if (input.remove_image) {
        oldImageToDelete = imagePath;
        imagePath = null;
      }
      row.image_path = imagePath;

      if (!row.quote && !row.image_path) {
        return json(res, 400, { error: 'Add the testimonial text, a screenshot, or both.' });
      }

      const response = await supa(id ? `/rest/v1/testimonials?id=eq.${encodeURIComponent(id)}` : '/rest/v1/testimonials', serviceKey, {
        method: id ? 'PATCH' : 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      const saved = await readJson(response);
      if (!response.ok) return json(res, response.status, { error: saved?.message || 'Could not save testimonial' });
      if (oldImageToDelete) await deleteTestimonialImage(base, serviceKey, oldImageToDelete);
      return json(res, 200, withTestimonialImage(Array.isArray(saved) ? saved[0] : saved));
    }

    if (action === 'delete_testimonial') {
      const id = safe(body.id, 60);
      if (!id) return json(res, 400, { error: 'Missing testimonial ID' });
      const response = await supa(`/rest/v1/testimonials?id=eq.${encodeURIComponent(id)}`, serviceKey, {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' },
      });
      const deleted = await readJson(response);
      if (!response.ok) return json(res, response.status, { error: deleted?.message || 'Could not delete testimonial' });
      const row = Array.isArray(deleted) ? deleted[0] : null;
      if (row && row.image_path) await deleteTestimonialImage(base, serviceKey, row.image_path);
      return json(res, 200, { ok: true });
    }

    return json(res, 400, { error: 'Unknown admin action' });
  } catch (error) {
    console.error('Admin API failed:', error);
    return json(res, 500, { error: 'Admin request failed' });
  }
};
