# Digitally Anne Universal Checkout V2

A separate checkout app for Digitally Anne. It is **not connected to GoHighLevel**. The customer-facing homepage uses a warm yellow/cream theme; products are managed from `/admin` and published product pages are shared as `/p/<slug>`.

## Project files
- `index.html`: minimal welcome page with only Support Anne and Pay for Products & Services choices
- `support.html`: support intake page before payment
- `catalog.html`: customer-facing multi-select catalogue with live order summary
- `checkout.html`: staged details/payment checkout for support and multi-item orders
- `product.html`: product/support checkout, payment selection, QR enlargement, proof upload, thank-you state
- `admin.html`: Supabase Auth-based product/order admin UI
- `api/products.js`: public published catalogue endpoint
- `api/submit-checkout.js`: server-side product price validation, private proof upload, order storage, initial Brevo transactional email
- `api/admin.js`: admin-only order/product actions, signed proof URLs, status updates and status email
- `supabase/schema.sql`: tables and RLS setup
- `assets/`: extracted V1 portrait and actual GCash/GoTyme/BPI QR images

## Before testing/deploying
1. Create a **new** Supabase project for V2. Do not reuse or modify the GHL app.
2. Run `supabase/schema.sql` in the new project's SQL editor.
3. Create a **private** Storage bucket named `payment-proofs`. Never make it public.
4. In Supabase Auth, create your admin user. Then insert that user's ID/email into `public.admin_profiles` (see SQL below).
5. Edit `config.js` with the new Supabase project URL and anon key. These are public browser values only; never put the service-role key in `config.js`.
6. Add the server-side environment variables in Vercel: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, `BREVO_PAID_TEMPLATE_ID`, and `BREVO_REJECTED_TEMPLATE_ID`. Never expose the service-role key or Brevo key to the browser.
7. In Vercel, import this folder into a **new** project/repository. Keep the existing GHL project untouched.
8. Set the Brevo sender to your verified sender, e.g. `Digitally Anne <moolah@m.michelleannalopez.com>`.

After creating your Supabase Auth user, run this in the new Supabase SQL editor using that user's actual ID and email:
```sql
insert into public.admin_profiles (user_id, email) values ('YOUR_AUTH_USER_UUID', 'your-admin-email@example.com');
```

## Important behavior
- Public catalogue only shows published, non-archived products. Admin product edits are persisted in Supabase. Customers can select multiple products in `/catalog.html`; the order summary updates before checkout. Support uses `/support.html`. Direct single-product URLs can use `/p/<slug>`.
- Product prices are read and validated server-side from the published product record; the browser cannot set a product's price. Support contributions use the customer-entered amount.
- QR images enlarge when tapped/clicked. GCash, GoTyme, and BPI proof uploads accept JPG, PNG, or PDF up to 3 MB and are stored in a private bucket. Admin can open a short-lived signed proof URL.
- Orders are not automatically marked paid. They enter `received` and need manual verification. The order-received email explicitly says this is not payment confirmation. Status changes to `paid` or `rejected` can send the matching Brevo transactional email.
- PayPal remains an external PayPal.Me flow; this app does not verify PayPal transactions with an API.

## Manual smoke-test checklist
- [ ] Add a draft product in `/admin`; confirm it does not appear publicly.
- [ ] Publish it; confirm it appears on the homepage and `/p/<slug>` opens.
- [ ] Submit a test order with dummy details and a test proof file.
- [ ] Confirm the order, item, proof path and status history in the new Supabase project.
- [ ] Confirm the proof bucket is private and the admin's signed URL works.
- [ ] Confirm Brevo receives the order-received email and admin status updates send status email.
- [ ] Confirm product price cannot be changed by editing the browser request.
- [ ] Confirm no GHL webhook URL or GHL credentials are present in this project.

This is a deployable implementation draft, not a claim that a live production deployment has been verified. Complete the checklist with test data before accepting real payments.


## UI and authentication
The homepage uses the approved yellow/cream theme and opens an in-page email/password login modal. Google sign-in is not included. After sign-in, the admin API verifies the authenticated user against `public.admin_profiles`; signing in alone does not grant admin access.

## Welcome page update

The homepage now uses the Digitally Anne yellow welcome design and the revised introduction. The portrait asset `assets/anne-yellow-cutout.png` has a transparent background. Existing checkout pages, API routes, Supabase schema, and Brevo integration have been retained.


## Version 5 updates (2026-10-26)
- Admin dashboard summary cards for total, received, paid, and rejected orders.
- Payment status choices are now Received, Paid, and Rejected. New checkout submissions start at Received.
- Admin notes remain editable and are saved with the order.
- Email templates are triggered only when the status transitions into Paid or Rejected.
- Removed Google sign-in buttons; admin uses Supabase email/password authentication.

### Existing Supabase database migration
Run `supabase/migrations/20261026_order_statuses.sql` once in the Supabase SQL Editor before testing the new statuses. Back up important data first. The migration maps legacy `pending_payment`, `under_review`, and `cancelled` statuses to `received`.

### Hosting note
This project uses Vercel serverless endpoints under `/api`. Deploying the frontend to Netlify alone does not automatically run those Vercel API endpoints. For the integrated checkout/admin workflow, deploy this project to Vercel (or separately port the API endpoints to Netlify Functions and configure routing).


## Preview/Production deployment checklist (before testing)

The static browser config in `config.js` may contain only the Supabase project URL and public/publishable key. Never put `SUPABASE_SERVICE_ROLE_KEY` or `BREVO_API_KEY` in `config.js` or any HTML file.

Set the following in **Vercel → Project → Settings → Environment Variables** for each environment you will test (Preview and/or Production):

- `SUPABASE_URL` — the URL for the existing V2 Supabase project that contains your orders.
- `SUPABASE_ANON_KEY` — the public/anon key for that same project (used to validate Supabase Auth sessions).
- `SUPABASE_SERVICE_ROLE_KEY` — the service-role/secret key for that same project (server-side only).
- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and `BREVO_SENDER_NAME`.
- `BREVO_PAID_TEMPLATE_ID` — numeric ID of the Paid confirmation template.
- `BREVO_REJECTED_TEMPLATE_ID` — numeric ID of the Rejected notice template.

Redeploy after changing environment variables. A Git commit by itself cannot create missing Vercel variables.

### Supabase setup for an existing database

1. Confirm `config.js`, `SUPABASE_URL`, and the server-side keys refer to the **same** Supabase project where existing orders are stored. Do not create a new project to fix an environment mismatch.
2. Back up your database before applying `supabase/migrations/20261026_order_statuses.sql`. It normalizes statuses to `received`, `paid`, and `rejected`, preserving `paid` and `rejected`. Run it once.
3. Check whether the private bucket `payment-proofs` already exists. If it does not, run `supabase/migrations/20261026_private_payment_bucket.sql` once in the same project. It ensures the bucket is private and permits the proof file types supported by this app.
4. Check that your authenticated admin user is in `public.admin_profiles`. Never expose service-role credentials to the browser.

### Email behavior

- Initial order receipt uses the existing server-side HTML email and requires `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and optionally `BREVO_SENDER_NAME`. This remains separate from the Paid/Rejected Brevo templates.
- Admin status email is sent only when a status actually changes into `paid` or `rejected`. Saving the same status again does not resend.
- The admin response now displays whether Brevo accepted the request or which configuration/API error occurred. Brevo accepting a request is not the same as final inbox delivery; check Brevo logs for delivery/bounce/spam details.

### Safe test order

Use a test address and a small test order in Preview. Verify order save, private proof upload, the initial receipt email, status change to Paid, status change to Rejected, and no repeat email when saving an unchanged status. Do not promote to Production until each flow is verified.
