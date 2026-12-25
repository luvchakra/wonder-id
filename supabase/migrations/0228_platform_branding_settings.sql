-- Platform — Branding in the vendor console (owner request, 2026-12-25:
-- "create a section for branding ... change the name of the application
-- ... logo should be configurable in that section, and the entire
-- application, emails, etc. should take the logo from there. Then the
-- colors should also be stored over there").
--
-- platform_branding (0038) gains the brand's words, contact details and
-- colours. Every new column is nullable: null means "use the built-in
-- WonderID value" (modules/ui/brand.ts), so nothing changes until a
-- platform administrator saves a value. product_name loses its
-- 'WonderAgent' placeholder default for the same reason: nothing ever read
-- it, the app has always shown WonderID, and the untouched placeholder is
-- cleared so reading it now changes nothing.
--
-- platform_brand_assets holds the uploaded logo, dark-background logo and
-- icon (PNG, JPEG or WebP, at most 512 KB; never SVG, which can carry
-- script). /brand/custom/<kind> serves them, so e-mails can link the logo.
--
-- WonderID's own vendor settings, not an organization's data, so no
-- tenant_id. No client policy: only the service role reads or writes them,
-- from modules/platform-admin/branding.ts and modules/ui/brandSettings.ts
-- (same pattern as platform_turnstile_settings, 0227).
--
-- Additive: new nullable columns, one new table.

alter table platform_branding alter column product_name drop not null;
alter table platform_branding alter column product_name drop default;
update platform_branding set product_name = null where product_name = 'WonderAgent';

alter table platform_branding
  add column tagline text check (char_length(tagline) <= 120),
  add column statement text check (char_length(statement) <= 160),
  add column descriptor text check (char_length(descriptor) <= 80),
  add column company_name text check (char_length(company_name) <= 120),
  add column support_email text check (char_length(support_email) <= 254),
  add column color_primary text check (color_primary ~ '^#[0-9a-fA-F]{6}$'),
  add column color_accent text check (color_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column color_secondary text check (color_secondary ~ '^#[0-9a-fA-F]{6}$'),
  add column color_navy text check (color_navy ~ '^#[0-9a-fA-F]{6}$'),
  add column updated_by uuid;

alter table platform_branding add constraint platform_branding_product_name_length check (char_length(product_name) between 1 and 40);
alter table platform_branding add constraint platform_branding_sender_length check (char_length(default_email_sender) <= 80);

create table platform_brand_assets (
  kind text primary key check (kind in ('logo', 'logo_dark', 'icon')),
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  data bytea not null check (octet_length(data) between 1 and 524288),
  width integer not null check (width between 1 and 10000),
  height integer not null check (height between 1 and 10000),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table platform_brand_assets enable row level security;
revoke all on platform_brand_assets from anon, authenticated;
revoke all on platform_branding from anon, authenticated;

