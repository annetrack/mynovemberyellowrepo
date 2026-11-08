-- Run once in the Supabase SQL Editor (same project as the checkout).
-- Additive and safe to re-run: creates the testimonials table and the
-- public image bucket used by the admin "Testimonials" tab.

create table if not exists public.testimonials (
  id uuid primary key default gen_random_uuid(),
  author_name text not null,
  author_role text,                -- e.g. "Podcast manager" or business name
  quote text,                      -- testimonial text (optional if an image is uploaded)
  image_path text,                 -- file in the testimonial-images bucket (optional)
  source_url text,                 -- e.g. link to the LinkedIn recommendation (optional)
  published boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint testimonials_has_content check (coalesce(nullif(trim(quote), ''), image_path) is not null)
);

create index if not exists testimonials_published_sort_idx
  on public.testimonials (published, sort_order, created_at desc);

-- No public policies: the site reads and writes through the Vercel API
-- with the server-only service key, like the other tables.
alter table public.testimonials enable row level security;

-- Testimonial screenshots are meant to be shown publicly, so this bucket is
-- public. File names are random. Do NOT put payment proofs here.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('testimonial-images', 'testimonial-images', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
