# Digitally Anne Universal Checkout — V11 Consolidated Preview

This folder consolidates the newer yellow/cream storefront design with the existing admin and checkout capabilities: authenticated admin access, order review, product management, private proof links, Supabase-backed records, and distinct Brevo emails for Paid and Rejected transitions.

## What is included

- `index.html`: yellow/cream welcome page, illustrated portrait, and email/password admin login popup (no Google OAuth button).
- `admin.html`: admin dashboard with order totals, Payments & Orders, Products, Add Product, private admin notes, and proof links.
- `catalog.html`, `product.html`, `products.html`, `support.html`, `checkout.html`: public catalog and customer checkout pages. The thank-you state launches a small confetti effect and shows a conditional email notice based on the API `email_sent` result.
- `api/submit-checkout.js`: creates orders using server-side Supabase credentials, uploads payment proof to the private `payment-proofs` bucket, and sends the initial order-received email.
- `api/admin.js`: verifies Supabase session and `admin_profiles` allowlist; lists orders/products; saves products; updates order statuses; emails the Paid or Rejected template only when status actually changes; records send outcomes in `email_events`.
- `api/products.js`: exposes only published, non-archived products from the same Supabase project.
- `supabase/schema.sql`: full schema for a brand-new checkout database (do not rerun this blindly over an existing database).
- `supabase/migrations/`: additive/normalizing SQL for an existing checkout database.

## Important design behavior

- A new order is saved as `received` by default. Existing statuses `pending_payment` and `under_review` are normalized to `received` by the order-status migration; existing `paid` and `rejected` rows remain unchanged. Order records and IDs are not deleted.
- Only a real status transition into `paid` or `rejected` triggers the corresponding Brevo template. Saving an unchanged status does not resend the status email. `received` does not trigger a status email.
- The initial order-received email is separate from Paid/Rejected status emails.
- Published, non-archived products appear in the public catalogue. Draft/unpublished and archived products do not.
- `config.js` contains only the public Supabase URL and publishable/anon key. Never put the service-role key or Brevo API key in browser files or GitHub.

## Required Vercel environment variables

Configure the same Supabase project that already contains your existing orders. For Preview testing, each required variable must have **Preview** selected; keep the existing Production selections too. Save variables and redeploy the Preview deployment after editing them.

- `SUPABASE_URL` — URL for the existing Supabase project with the orders/products/admin_profiles tables.
- `SUPABASE_ANON_KEY` — used server-side to validate Supabase Auth access tokens (the app's public browser key is in `config.js`).
- `SUPABASE_SERVICE_ROLE_KEY` — server-only secret; keep it out of `config.js` and GitHub.
- `BREVO_API_KEY` — server-only Brevo API key.
- `BREVO_SENDER_EMAIL` — verified sender email configured in Brevo.
- `BREVO_SENDER_NAME` — optional, defaults to `Digitally Anne`.
- `BREVO_PAID_TEMPLATE_ID` — the actual numeric Brevo template ID for payment confirmation.
- `BREVO_REJECTED_TEMPLATE_ID` — the actual numeric Brevo template ID for rejected payments.

The initial order-received email is sent as a transactional HTML email and does not require the Paid/Rejected template IDs. Do not paste secret values into chat.

## Supabase setup for an EXISTING checkout database

1. Back up the database before running migrations.
2. Confirm `config.js` uses the same Supabase project as the Production version whose existing orders you need to preserve.
3. In the Supabase SQL Editor for that same project, review and run each migration in `supabase/migrations/` once:
   - `20261026_email_events.sql`
   - `20261026_private_payment_bucket.sql`
   - `20261026_order_statuses.sql`
4. Check that `public.admin_profiles` contains your existing authenticated admin user's UUID/email. Do not create a second Supabase user just for Preview.
5. Confirm the Storage bucket `payment-proofs` is **private**. The server APIs upload files with the service-role key and provide short-lived signed URLs to the authenticated admin.

The order-status migration changes old non-final states (such as `under_review`, `pending_payment`, and `cancelled`) to `received`, while preserving `paid` and `rejected`. Review that mapping before running it if you rely on the distinction between cancelled and received orders.

## Safe GitHub/Vercel rollout

1. Keep `main` unchanged. Work on the existing branch `feature/admin-dashboard-v5`.
2. Upload the **extracted folder contents** to that branch, not the ZIP file itself. Keep `config.js` if it points to your intended Supabase project; never upload `.env` or secrets.
3. Commit to the feature branch and wait for its Vercel Preview deployment.
4. Check the deployment source/branch. A Preview URL built from `NEWEST` or `main` is not the same as the updated feature branch.
5. Configure Preview environment variables and redeploy Preview. Make sure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set for Preview, plus the Brevo variables above.
6. Run the test checklist below with a clearly identified test order, not a real customer's payment. Do not promote to Production until the checks pass.

## Test checklist

- [ ] Home page loads with the yellow/cream UI and the admin login opens as a modal.
- [ ] Authorized email/password admin login opens `/admin` and shows the dashboard.
- [ ] An unauthorized account is denied admin access.
- [ ] Admin dashboard loads the existing orders from the intended Supabase project.
- [ ] A new test order is stored with status `received` and its proof uploads to the private bucket.
- [ ] The order-received email is visible in Brevo logs.
- [ ] Changing a test order from `received` to `paid` sends the Paid Brevo template.
- [ ] Changing a test order from `received` to `rejected` sends the Rejected Brevo template.
- [ ] Saving without changing a status does not send another status email.
- [ ] A product saved as Draft does not appear publicly; publishing it makes it appear in `/catalog.html` after the API's short cache window.
- [ ] Admin product list, public catalog, and checkout all use the same Supabase project.
- [ ] Vercel logs show no configuration/API errors.

This archive has been statically inspected and syntax-checked. It has not been live-tested with your actual Vercel, Supabase, or Brevo accounts; complete the checks above before accepting real payments.


## V9 thank-you page update

- After the order API confirms it saved the order, the thank-you state shows a small confetti effect (respecting reduced-motion preferences).
- If `email_sent` is true, it asks the customer to check their inbox and spam/promotions folder.
- If `email_sent` is false, it clearly says the order was saved but the confirmation email could not be sent and tells the customer to keep the order reference.
- This is a UI improvement; it does not by itself fix missing Brevo credentials or resend emails for earlier orders.


## V10 authentication redirect and password reset fix

- The homepage Forgot password flow now requests a redirect to `/reset-password.html` rather than `/admin`.
- Added `reset-password.html`, which establishes the Supabase recovery session, asks the account owner to enter and confirm a new password, and calls `auth.updateUser({ password })`.
- Magic-link callbacks that land on the homepage are routed to `/admin` after the browser client establishes a session. Password recovery is routed to the dedicated reset page.
- Supabase Dashboard configuration is still required: set **Authentication → URL Configuration → Site URL** to the stable Production website URL (not localhost), and add the current Preview deployment URL ending in `/**` to **Redirect URLs**. Use the exact Preview URL shown in Vercel. Supabase's allowlist must contain the redirect target or it may fall back to Site URL.
- Do not reuse the old localhost link. Request a new reset/magic link after the URL settings are corrected. Keep URL fragments containing access tokens private.


## V11 support copy, referral pathway, and button contrast

- Homepage now offers three clear paths: support the next experiment, browse products/services, or refer Anne to someone who could use CRM, GoHighLevel, booking, workflow, or automation help.
- Support page explains contributions in terms of continued learning, tools/testing, and turning experiments into useful work—without implying a contribution buys a specific deliverable.
- Added suggested support amounts: ₱150 (“Buy me a coffee”), ₱500 (“Fuel an experiment”), and ₱1,000 (“Back a bigger build”), plus editable custom amount. These are suggested, not required amounts.
- Added `referrals.html` with referral-fit examples, a copyable intro note, a privacy reminder to ask before sharing another person's details, and a transparent statement that any referral thank-you arrangement is discussed and agreed upfront. No fixed percentage is promised.
- Updated default buttons to a deep amber/brown with light text; hover changes to yellow with dark text for contrast.
- No new database tables or API endpoints are required for the referral page. It copies text locally; it does not send or retain third-party referral details.


## V12 referral sharing actions

- Referral page now includes copy, WhatsApp share, and email-draft actions.
- WhatsApp share opens a prefilled message and lets the visitor choose the recipient; it does not send automatically or capture referral data.
- Email opens a prefilled draft in the visitor's email client with the recipient left blank.
- This build does not embed a chatbot widget. To add the user's existing GoHighLevel chat widget, add the exact widget embed script from the GHL site/widget settings; don't invent a widget URL or use an API key in browser code.
- Vercel is the recommended preview/hosting path for this repository; Netlify is not needed unless the user intentionally maintains a separate Netlify deployment.
- Archive includes the project in a named root folder. When uploading to GitHub, upload the *contents* of this folder to the branch root so `index.html`, `vercel.json`, `api/`, `assets/`, and `supabase/` sit at the repository root.


## V13 bug-fix release (Nov 8, 2026)

- **Fixed payment-proof uploads.** The order reference (`Ref # 20261108-ABC123`) was used in the Storage path, and the `#` cut the URL off, so every proof went to the same object `Ref `. After the first upload, GCash/GoTyme/BPI checkouts failed with "Could not securely store your payment proof." Proofs are now stored under `20261108-ABC123/<random>.ext`, and paths are URL-encoded. The customer-facing reference format is unchanged.
- **Fixed admin status saving.** `api/admin.js` only accepted the old statuses (`pending_payment`, `under_review`, `cancelled`), so saving a note on a Received order, or moving an order back to Received, failed with "Invalid order ID or status". The allowlist now matches the database: `received`, `paid`, `rejected`.
- Editing an archived product no longer un-archives it on save.
- Duplicate product slugs now show a clear message instead of "Request failed (HTTP 409)".
- Checkout and product pages ignore repeat clicks while an order is submitting, so one customer can't create duplicate orders by mistake.
- Support amount survives "Edit details" plus a page refresh (it used to fall back to ₱500).
- Order-received email subject changed from "Payment received" to "We received your order", because the email itself says payment is not confirmed yet.
- WebP proofs can now be selected in the file picker (the server already accepted them).
- Password-recovery links that fall back to the homepage now open the reset page instead of `/admin`.
- Referral share links point the friend to the homepage instead of the "refer Anne" page.
- `supabase-js` pinned to `2.118.0` (was a floating `@2`). Added basic security headers; `/admin` and the reset page are `noindex`. Removed the empty `products.html`; `/products` redirects to `/catalog`.

- Admin page no longer flashes the sign-in form for signed-in admins: it shows "Loading your workspace…" and opens straight on Payments & orders. Orders are fetched once instead of twice, so it also loads faster. The sign-in form appears only when you are signed out.

- Paid and Rejected Brevo emails now receive `params.proof_url`, a private link to the customer's uploaded proof that expires after 7 days (`params.proof_link_days`). It is empty for orders without a proof, such as PayPal. Change `EMAIL_PROOF_LINK_DAYS` in `api/admin.js` to adjust.

- New thank-you screen after checkout: "Submission received!" with a What's next? box (checkout.html, product.html, assets/styles.css). If the confirmation email fails, the first step changes to tell the customer to save their reference.

- New **order summary email** (separate from the order-received email) for product and cart orders: lists each item, its price and link, the total, reference, payment method and status. Contributions do not get it. Works with no setup using a built-in design. Optional: set `BREVO_ORDER_SUMMARY_TEMPLATE_ID` in Vercel to use your own Brevo template (params: `first_name`, `customer_name`, `order_reference`, `items` [name, quantity, price, url], `item_count`, `total`, `payment_method`, `status`). Logged in `email_events` as `order_summary`.

- **Faster checkout:** large screenshots are shrunk in the browser before upload (e.g. 3.3 MB → ~0.5 MB, still readable; PDFs unchanged, max 3 MB); serverless functions run in Seoul (`icn1`, same region as Supabase `ap-northeast-2`); record-keeping writes and emails now run in parallel.
- After **Save status**, the admin message says whether the proof link was included in the email, or why not. `email_events.outcome` also records `sent (proof link included)` or `sent (no proof link)`.

- Product links in the order summary email open a **view-only product page** (`/p/slug?view=details`): image, name, price and description with line breaks kept, and no payment form. Set `SITE_URL` in Vercel (e.g. `https://yourdomain.com`) so email links always use your custom domain.

- **Testimonials:** new **Admin → Testimonials** tab. Add a testimonial as text, a screenshot, or both, with an optional link to the original (e.g. LinkedIn) and a display order. Tick "Show on website" to publish; published testimonials appear on the referrals page within about a minute, and the section stays hidden until at least one is published. **One-time setup:** run `supabase/migrations/20261108_testimonials.sql` in the Supabase SQL Editor (creates the `testimonials` table and the public `testimonial-images` bucket). New files: `api/testimonials.js`, the migration.

- Admin tabs are highlighted when selected and remembered in the address, so `/admin#testimonials` opens straight to Testimonials (bookmarkable). Plain `/admin` still opens Payments & orders.

- **Positioning and copy refresh:** the Share my work page (referrals.html) now has a numbered **How I can help** ladder (01 micro-apps, 02 light automations and follow-ups, 03 advanced automations and GoHighLevel), **Who I usually work with**, a sideways-scrolling **What clients and collaborators say** row (arrows stay greyed out until there is more than one testimonial to scroll to), a clearer share message, and a "Need help with your own systems?" call to action linking to `/p/strategycall`. The homepage leads with services and **HighLevel Certified Admin**, the STEP 1 label is gone, and the tagline is the same on every page ("Micro-apps · Automations · GoHighLevel"). Supporter checkouts say "Send your support"; checkout, product and email copy now speak in Anne's own voice ("I").
- **Uniform fonts:** Fraunces for headings and DM Sans for text on every page, the admin included.

- **New logo:** the Allura script "Digitally Anne" wordmark with an amber swoosh replaces the old "A" mark in every page header (admin and password reset included). Files in `assets/`: `logo.svg` / `logo.png` (header), `logo-light.svg` / `.png` (for dark backgrounds), `logo-full.svg` / `.png` (with "GHL CERTIFIED ADMIN"), and `logo-full-dark.svg` / `.png`. The letters are outlined shapes, so they look the same everywhere; the PNGs are 2400 px wide with transparent backgrounds.
- **Favicon:** gold "DA" tile with brown letters: `favicon.svg`, `favicon.ico`, `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `site.webmanifest`.
- **Link previews:** sharing any page on Messenger, WhatsApp, Facebook, LinkedIn or X shows `assets/og-image.jpg` (1200x630: Anne's photo, the logo and the homepage headline).
- **SEO (no visible copy changed):** canonical addresses on `https://support.michelleannalopez.com`, meta descriptions on every page, Open Graph and Twitter tags, structured data on the homepage (person, business and website), `robots.txt`, and a live `/sitemap.xml` (`api/sitemap.js`) that lists published products automatically. Product pages set their own title, description and canonical address. Checkout, admin and password reset are marked noindex. Fonts now load directly in each page instead of through a CSS @import, which makes pages render sooner.

- **Small updates:** the strategy-call buttons on the Share my work page open the booking calendar (`workwith.michelleannalopez.com`) in a new tab; the page's footer is one line ("More about my work: My GoHighLevel journey · LinkedIn"), with the journey link now going to `ghlcertifiedadmin.michelleannalopez.com`; tighter spacing at the bottom of that page; the catalog footer reads "Real tools, ready to use. More on the way."; and the ↗ arrows are removed from every button and link.

**Existing orders:** proofs uploaded by the old version under `Ref ` may be missing or point to the wrong file. Check Storage for an object named `Ref ` and ask affected customers to resend proof if needed.

## V14 · Premium look (Option A + effects)
- Frosted floating header (rounded on phones), warm glow background, buttons and cards that lift on hover.
- Highlighter on key words in page titles; HighLevel Certified Admin seal on homepage and referrals.
- Fade-in on scroll (assets/effects.js, off when a visitor turns motion off) and a moving service band on homepage and referrals.
- Richer catalog cards: yellow cover, serif price, check mark when selected.
- Copy: support page "one-person lab" intro + discovery-call line; homepage caption "Right-sized systems"; support card "Support my lab"; referrals 01 "built around one main goal"; checkout footer tagline.
- Emails: logo header on both order emails ("SUBMISSION RECEIVED" and "PAYMENT CONFIRMATION").
- Lighter homepage photo (WebP, ~84 KB instead of 2.2 MB) and small support avatar; developer comments removed from pages.
