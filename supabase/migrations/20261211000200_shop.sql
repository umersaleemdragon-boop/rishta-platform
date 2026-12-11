-- Zaujyn Shop: the owner's own products (wedding items, clothes, jewellery, gifts, kids' toys).
-- * Customers browse and order without an account. Cash on delivery is the only live payment
--   method; bank transfer, Easypaisa, JazzCash and card are switched off until a payment
--   provider is connected (see docs/shop-payments.md). Online payments will only ever be
--   marked paid by a server-side webhook (shop_payments), never by the browser.
-- * Prices, stock and totals are always worked out here, never trusted from the browser.
-- * Shop staff are separate from rishta staff: owner (everything, incl. costs and accounts),
--   manager (products, stock counts, orders; no costs/accounts), packer (orders only).
--   The rishta super_admin is always a shop owner.
-- * Buying cost, freight and profit are visible to the shop owner only.

-- ------------------------------------------------------------------ roles ----
create table public.shop_staff (
  user_id      uuid primary key references public.app_users (id) on delete cascade,
  role         text not null check (role in ('owner', 'manager', 'packer')),
  display_name text not null,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);
alter table public.shop_staff enable row level security;

create function private.shop_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when exists (select 1 from public.staff_members s
                  where s.user_id = (select auth.uid()) and s.is_active and s.role = 'super_admin') then 'owner'
    else (select role from public.shop_staff where user_id = (select auth.uid()) and is_active)
  end
$$;
create function private.has_shop_role(p_roles text[]) returns boolean
language sql stable as $$ select coalesce(private.shop_role() = any (p_roles), false) $$;
create function private.require_shop(p_roles text[]) returns void
language plpgsql stable as $$
begin
  if not private.has_shop_role(p_roles) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
end $$;
revoke all on function private.shop_role(), private.has_shop_role(text[]), private.require_shop(text[]) from public;
grant execute on function private.shop_role(), private.has_shop_role(text[]), private.require_shop(text[]) to authenticated;

create function public.shop_my_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$ select private.shop_role() $$;
revoke all on function public.shop_my_role() from public, anon;
grant execute on function public.shop_my_role() to authenticated;

create policy shop_staff_read on public.shop_staff for select to authenticated
  using (user_id = (select auth.uid()) or private.has_shop_role(array['owner']));

-- ------------------------------------------------------------- settings ----
create table public.shop_settings (
  id                     boolean primary key default true check (id),
  is_open                boolean not null default true,
  shipping_fee_pkr       int not null default 250 check (shipping_fee_pkr between 0 and 100000),
  free_shipping_over_pkr int check (free_shipping_over_pkr is null or free_shipping_over_pkr > 0),
  cod_enabled            boolean not null default true,
  cod_fee_pkr            int not null default 0 check (cod_fee_pkr between 0 and 100000),
  -- online methods stay false until a provider and its webhook are set up (server side)
  bank_transfer_enabled  boolean not null default false,
  easypaisa_enabled      boolean not null default false,
  jazzcash_enabled       boolean not null default false,
  card_enabled           boolean not null default false,
  whatsapp               text check (whatsapp is null or whatsapp ~ '^[0-9+ -]{7,20}$'),
  notice_en              text check (length(notice_en) <= 300),
  notice_ur              text check (length(notice_ur) <= 300),
  low_stock_at           int not null default 3 check (low_stock_at between 0 and 1000),
  updated_at             timestamptz not null default now()
);
insert into public.shop_settings (id) values (true);
alter table public.shop_settings enable row level security;
create policy shop_settings_read on public.shop_settings for select to anon, authenticated using (true);
create policy shop_settings_update on public.shop_settings for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
grant select on public.shop_settings to anon, authenticated;
-- the online-payment switches can only be changed by the database owner (after a provider is live)
grant update (is_open, shipping_fee_pkr, free_shipping_over_pkr, cod_enabled, cod_fee_pkr, whatsapp,
              notice_en, notice_ur, low_stock_at, updated_at) on public.shop_settings to authenticated;

-- ------------------------------------------------------------- catalogue ----
create table public.shop_categories (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique check (slug ~ '^[a-z0-9-]{1,60}$'),
  name_en    text not null check (length(name_en) between 1 and 60),
  name_ur    text check (length(name_ur) <= 60),
  sort       int not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.shop_categories (slug, name_en, name_ur, sort) values
  ('wedding',   'Wedding items', 'شادی کا سامان', 1),
  ('clothes',   'Clothes',       'کپڑے',          2),
  ('jewellery', 'Jewellery',     'زیورات',        3),
  ('gifts',     'Gifts',         'تحائف',         4),
  ('toys',      'Kids'' toys',   'بچوں کے کھلونے', 5);
alter table public.shop_categories enable row level security;
-- (anon cannot call private.* helpers, so visitors get their own simple policies)
create policy shop_categories_anon_read on public.shop_categories for select to anon using (is_active);
create policy shop_categories_read on public.shop_categories for select to authenticated
  using (is_active or private.has_shop_role(array['owner', 'manager']));
create policy shop_categories_insert on public.shop_categories for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_categories_update on public.shop_categories for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_categories to anon, authenticated;
grant insert, update on public.shop_categories to authenticated;

create table public.shop_products (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9-]{1,90}$'),
  sku            text unique check (length(sku) <= 40),
  category_id    uuid references public.shop_categories (id),
  name_en        text not null check (length(name_en) between 2 and 120),
  name_ur        text check (length(name_ur) <= 120),
  description_en text check (length(description_en) <= 4000),
  description_ur text check (length(description_ur) <= 4000),
  price_pkr      int not null check (price_pkr between 0 and 10000000),
  compare_at_pkr int check (compare_at_pkr is null or compare_at_pkr between 1 and 10000000),
  stock          int not null default 0 check (stock >= 0),
  max_per_order  int not null default 10 check (max_per_order between 1 and 100),
  is_listed      boolean not null default false,
  is_featured    boolean not null default false,
  weight_grams   int check (weight_grams is null or weight_grams between 0 and 1000000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index shop_products_category_idx on public.shop_products (category_id);
create index shop_products_listed_idx on public.shop_products (is_listed, created_at desc);
alter table public.shop_products enable row level security;
create policy shop_products_anon_read on public.shop_products for select to anon using (is_listed);
create policy shop_products_read on public.shop_products for select to authenticated
  using (is_listed or private.has_shop_role(array['owner', 'manager', 'packer']));
create policy shop_products_insert on public.shop_products for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_products_update on public.shop_products for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_products_delete on public.shop_products for delete to authenticated
  using (private.has_shop_role(array['owner']));
grant select on public.shop_products to anon, authenticated;
-- stock only changes through stock-in / adjustments / orders (so every unit is accounted for)
grant insert (slug, sku, category_id, name_en, name_ur, description_en, description_ur, price_pkr, compare_at_pkr,
              max_per_order, is_listed, is_featured, weight_grams) on public.shop_products to authenticated;
grant update (slug, sku, category_id, name_en, name_ur, description_en, description_ur, price_pkr, compare_at_pkr,
              max_per_order, is_listed, is_featured, weight_grams, updated_at) on public.shop_products to authenticated;
grant delete on public.shop_products to authenticated;

-- cost side of each product: owner only
create table public.shop_product_costs (
  product_id      uuid primary key references public.shop_products (id) on delete cascade,
  avg_unit_cost   numeric(12, 2) not null default 0,   -- weighted average landed cost per unit
  last_unit_cost  numeric(12, 2),                      -- last buying price per unit
  last_landed     numeric(12, 2),                      -- last buying price + freight + other per unit
  supplier        text check (length(supplier) <= 120),
  notes           text check (length(notes) <= 1000),
  updated_at      timestamptz not null default now()
);
alter table public.shop_product_costs enable row level security;
create policy shop_costs_read on public.shop_product_costs for select to authenticated
  using (private.has_shop_role(array['owner']));
create policy shop_costs_write on public.shop_product_costs for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
grant select on public.shop_product_costs to authenticated;
grant update (supplier, notes, updated_at) on public.shop_product_costs to authenticated;

create function private.shop_product_created() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.shop_product_costs (product_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger shop_product_created after insert on public.shop_products
  for each row execute function private.shop_product_created();

create table public.shop_product_images (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.shop_products (id) on delete cascade,
  storage_path text not null unique,
  sort         smallint not null default 0,
  created_at   timestamptz not null default now()
);
create index shop_product_images_product_idx on public.shop_product_images (product_id, sort);
alter table public.shop_product_images enable row level security;
create policy shop_images_anon_read on public.shop_product_images for select to anon
  using (exists (select 1 from public.shop_products p where p.id = product_id and p.is_listed));
create policy shop_images_read on public.shop_product_images for select to authenticated
  using (private.has_shop_role(array['owner', 'manager', 'packer'])
         or exists (select 1 from public.shop_products p where p.id = product_id and p.is_listed));
create policy shop_images_insert on public.shop_product_images for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_images_update on public.shop_product_images for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_images_delete on public.shop_product_images for delete to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_product_images to anon, authenticated;
grant insert, update, delete on public.shop_product_images to authenticated;

-- product photos are meant to be public: a public bucket lets browsers and Cloudflare cache them
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('shop-images', 'shop-images', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "shop images: staff upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'shop-images' and private.has_shop_role(array['owner', 'manager']));
create policy "shop images: staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'shop-images' and private.has_shop_role(array['owner', 'manager']));

-- ------------------------------------------------------------- couriers ----
create table public.shop_couriers (
  code         text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name         text not null check (length(name) between 2 and 60),
  tracking_url text check (tracking_url is null or tracking_url ~ '^https://[^ ]+\{n\}'),  -- {n} = tracking number
  is_active    boolean not null default true,
  sort         int not null default 0
);
insert into public.shop_couriers (code, name, sort) values
  ('tcs', 'TCS', 1), ('leopards', 'Leopards Courier', 2), ('mnp', 'M&P', 3), ('trax', 'Trax', 4),
  ('postex', 'PostEx', 5), ('callcourier', 'Call Courier', 6), ('blueex', 'BlueEx', 7),
  ('pakpost', 'Pakistan Post', 8), ('own', 'Own delivery', 9);
alter table public.shop_couriers enable row level security;
create policy shop_couriers_read on public.shop_couriers for select to anon, authenticated using (true);
create policy shop_couriers_insert on public.shop_couriers for insert to authenticated
  with check (private.has_shop_role(array['owner']));
create policy shop_couriers_update on public.shop_couriers for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
grant select on public.shop_couriers to anon, authenticated;
grant insert, update on public.shop_couriers to authenticated;

-- --------------------------------------------------------------- orders ----
create sequence public.shop_order_no_seq start 100001;

create table public.shop_orders (
  id               uuid primary key default gen_random_uuid(),
  order_no         text not null unique,
  access_token     text not null,
  user_id          uuid references public.app_users (id) on delete set null,
  status           text not null default 'pending'
                   check (status in ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_method   text not null check (payment_method in ('cod', 'bank_transfer', 'easypaisa', 'jazzcash', 'card')),
  payment_status   text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'refunded')),
  customer_name    text not null check (length(customer_name) between 2 and 80),
  phone            text not null check (phone ~ '^[0-9]{10,13}$'),
  phone_alt        text check (phone_alt is null or phone_alt ~ '^[0-9]{10,13}$'),
  city             text not null check (length(city) between 2 and 60),
  address          text not null check (length(address) between 10 and 300),
  customer_note    text check (length(customer_note) <= 500),
  subtotal_pkr     int not null,
  shipping_pkr     int not null default 0,
  cod_fee_pkr      int not null default 0,
  discount_pkr     int not null default 0,
  total_pkr        int not null,
  courier          text references public.shop_couriers (code),
  tracking_no      text check (length(tracking_no) <= 60),
  courier_cost_pkr int check (courier_cost_pkr is null or courier_cost_pkr between 0 and 1000000),  -- what the courier billed us
  staff_note       text check (length(staff_note) <= 1000),
  cancel_reason    text check (length(cancel_reason) <= 300),
  ip               text,
  confirmed_at     timestamptz,
  shipped_at       timestamptz,
  delivered_at     timestamptz,
  closed_at        timestamptz,
  paid_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index shop_orders_status_idx on public.shop_orders (status, created_at desc);
create index shop_orders_phone_idx on public.shop_orders (phone, created_at desc);
create index shop_orders_user_idx on public.shop_orders (user_id);
create index shop_orders_created_idx on public.shop_orders (created_at desc);
alter table public.shop_orders enable row level security;
create policy shop_orders_staff_read on public.shop_orders for select to authenticated
  using (private.has_shop_role(array['owner', 'manager', 'packer']));
grant select (id, order_no, user_id, status, payment_method, payment_status, customer_name, phone, phone_alt, city,
              address, customer_note, subtotal_pkr, shipping_pkr, cod_fee_pkr, discount_pkr, total_pkr, courier,
              tracking_no, courier_cost_pkr, staff_note, cancel_reason, confirmed_at, shipped_at, delivered_at,
              closed_at, paid_at, created_at, updated_at) on public.shop_orders to authenticated;

create table public.shop_order_items (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.shop_orders (id) on delete cascade,
  product_id     uuid references public.shop_products (id) on delete set null,
  name           text not null,
  sku            text,
  unit_price_pkr int not null,
  qty            int not null check (qty > 0),
  unit_cost      numeric(12, 2) not null default 0   -- landed cost at the time of sale (owner only)
);
create index shop_order_items_order_idx on public.shop_order_items (order_id);
create index shop_order_items_product_idx on public.shop_order_items (product_id);
alter table public.shop_order_items enable row level security;
create policy shop_items_staff_read on public.shop_order_items for select to authenticated
  using (private.has_shop_role(array['owner', 'manager', 'packer']));
grant select (id, order_id, product_id, name, sku, unit_price_pkr, qty) on public.shop_order_items to authenticated;

create table public.shop_order_events (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.shop_orders (id) on delete cascade,
  status     text not null,
  note       text,
  actor_id   uuid,
  created_at timestamptz not null default now()
);
create index shop_order_events_order_idx on public.shop_order_events (order_id, created_at);
alter table public.shop_order_events enable row level security;
create policy shop_events_staff_read on public.shop_order_events for select to authenticated
  using (private.has_shop_role(array['owner', 'manager', 'packer']));
grant select on public.shop_order_events to authenticated;

-- every unit in or out (owner only: carries costs)
create table public.shop_stock_moves (
  id            bigint generated always as identity primary key,
  product_id    uuid not null references public.shop_products (id) on delete cascade,
  kind          text not null check (kind in ('purchase', 'sale', 'restock', 'adjust')),
  qty           int not null check (qty <> 0),
  unit_cost     numeric(12, 2),
  freight_total numeric(12, 2) not null default 0,
  other_total   numeric(12, 2) not null default 0,
  supplier      text check (length(supplier) <= 120),
  note          text check (length(note) <= 300),
  order_id      uuid references public.shop_orders (id) on delete set null,
  actor_id      uuid,
  created_at    timestamptz not null default now()
);
create index shop_stock_moves_product_idx on public.shop_stock_moves (product_id, created_at desc);
create index shop_stock_moves_order_idx on public.shop_stock_moves (order_id);
create index shop_stock_moves_created_idx on public.shop_stock_moves (created_at desc);
alter table public.shop_stock_moves enable row level security;
create policy shop_moves_owner_read on public.shop_stock_moves for select to authenticated
  using (private.has_shop_role(array['owner']));
grant select on public.shop_stock_moves to authenticated;

create table public.shop_expenses (
  id         uuid primary key default gen_random_uuid(),
  spent_on   date not null default current_date,
  category   text not null check (category in ('packaging', 'advertising', 'courier', 'rent', 'salary', 'utilities', 'other')),
  amount_pkr int not null check (amount_pkr between 1 and 100000000),
  note       text check (length(note) <= 300),
  actor_id   uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index shop_expenses_spent_idx on public.shop_expenses (spent_on desc);
alter table public.shop_expenses enable row level security;
create policy shop_expenses_owner_read on public.shop_expenses for select to authenticated
  using (private.has_shop_role(array['owner']));
create policy shop_expenses_owner_insert on public.shop_expenses for insert to authenticated
  with check (private.has_shop_role(array['owner']));
create policy shop_expenses_owner_delete on public.shop_expenses for delete to authenticated
  using (private.has_shop_role(array['owner']));
grant select, delete on public.shop_expenses to authenticated;
grant insert (spent_on, category, amount_pkr, note) on public.shop_expenses to authenticated;

-- Future online payments. Rows are written ONLY by a server-side webhook (service role) after the
-- provider's signature is checked; browsers can never insert or mark a payment as paid.
create table public.shop_payments (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.shop_orders (id) on delete cascade,
  method       text not null check (method in ('bank_transfer', 'easypaisa', 'jazzcash', 'card')),
  provider     text not null,
  provider_ref text not null,
  amount_pkr   int not null,
  status       text not null check (status in ('initiated', 'succeeded', 'failed', 'refunded')),
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  unique (provider, provider_ref)
);
create index shop_payments_order_idx on public.shop_payments (order_id);
alter table public.shop_payments enable row level security;
create policy shop_payments_owner_read on public.shop_payments for select to authenticated
  using (private.has_shop_role(array['owner']));
grant select (id, order_id, method, provider, provider_ref, amount_pkr, status, created_at) on public.shop_payments to authenticated;

create table private.shop_lookup_fails (
  id  bigint generated always as identity primary key,
  ip  text not null,
  at  timestamptz not null default now()
);
create index shop_lookup_fails_ip_at on private.shop_lookup_fails (ip, at);

-- ------------------------------------------------------------- helpers ----
create function private.request_ip() returns text
language sql stable as $$
  select nullif(trim(split_part(coalesce(
           nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
           nullif(current_setting('request.headers', true), '')::json ->> 'x-real-ip',
           nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1)), '')
$$;

create function private.pk_phone(p text) returns text
language sql immutable as $$
  -- 0300-1234567 / +92 300 1234567 / 923001234567 -> 03001234567
  select case
    when d ~ '^92[0-9]{10}$' then '0' || substr(d, 3)
    when d ~ '^3[0-9]{9}$' then '0' || d
    else d end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

create function private.shop_event(p_order uuid, p_status text, p_note text default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.shop_order_events (order_id, status, note, actor_id) values (p_order, p_status, p_note, auth.uid())
$$;

create function private.shop_order_json(o public.shop_orders) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'order_no', o.order_no, 'token', o.access_token, 'status', o.status, 'payment_method', o.payment_method,
    'payment_status', o.payment_status, 'customer_name', o.customer_name, 'city', o.city,
    'phone_last4', right(o.phone, 4),
    'subtotal_pkr', o.subtotal_pkr, 'shipping_pkr', o.shipping_pkr, 'cod_fee_pkr', o.cod_fee_pkr,
    'discount_pkr', o.discount_pkr, 'total_pkr', o.total_pkr,
    'courier', (select name from public.shop_couriers where code = o.courier), 'tracking_no', o.tracking_no,
    'tracking_url', (select replace(tracking_url, '{n}', o.tracking_no) from public.shop_couriers
                      where code = o.courier and o.tracking_no is not null and tracking_url is not null),
    'cancel_reason', o.cancel_reason, 'created_at', o.created_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'unit_price_pkr', i.unit_price_pkr,
                         'slug', p.slug) order by i.name)
                         from public.shop_order_items i left join public.shop_products p on p.id = i.product_id
                        where i.order_id = o.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'at', e.created_at) order by e.created_at)
                          from public.shop_order_events e where e.order_id = o.id), '[]'::jsonb))
$$;

-- ------------------------------------------------------- customer side ----
-- p_items: [{"product_id": "...", "qty": 2}, ...]
-- p_customer: {"name","phone","phone_alt","city","address","note"}
create function public.shop_place_order(p_items jsonb, p_customer jsonb, p_payment text default 'cod') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.shop_settings; v_ip text := private.request_ip();
  v_phone text := private.pk_phone(p_customer ->> 'phone');
  v_alt text := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
  v_name text := trim(coalesce(p_customer ->> 'name', ''));
  v_city text := trim(coalesce(p_customer ->> 'city', ''));
  v_addr text := trim(coalesce(p_customer ->> 'address', ''));
  v_note text := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
  v_order public.shop_orders; v_sub int := 0; v_ship int; v_cod int := 0;
  r record;
begin
  select * into s from public.shop_settings;
  if not s.is_open then raise exception 'shop_closed' using errcode = 'P0001'; end if;
  if p_payment is distinct from 'cod' and not (
       (p_payment = 'bank_transfer' and s.bank_transfer_enabled) or (p_payment = 'easypaisa' and s.easypaisa_enabled)
    or (p_payment = 'jazzcash' and s.jazzcash_enabled) or (p_payment = 'card' and s.card_enabled)) then
    raise exception 'payment_method_unavailable' using errcode = 'P0001';
  end if;
  if p_payment = 'cod' and not s.cod_enabled then raise exception 'payment_method_unavailable' using errcode = 'P0001'; end if;
  if length(v_name) not between 2 and 80 or v_phone !~ '^03[0-9]{9}$' or length(v_city) not between 2 and 60
     or length(v_addr) not between 10 and 300 or (v_alt is not null and v_alt !~ '^0[0-9]{9,12}$')
     or length(coalesce(v_note, '')) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where coalesce(e ->> 'product_id', '') !~ '^[0-9a-f-]{36}$'
                    or coalesce(e ->> 'qty', '') !~ '^[0-9]{1,3}$' or (e ->> 'qty')::int < 1) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- fake-order protection: a few open orders per number, a few orders per day per number / connection
  if (select count(*) from public.shop_orders where phone = v_phone and status in ('pending', 'confirmed')) >= 3
     or (select count(*) from public.shop_orders where phone = v_phone and created_at > now() - interval '24 hours') >= 5
     or (v_ip is not null and (select count(*) from public.shop_orders where ip = v_ip and created_at > now() - interval '1 hour') >= 10) then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  insert into public.shop_orders (order_no, access_token, user_id, payment_method, customer_name, phone, phone_alt,
                                  city, address, customer_note, subtotal_pkr, total_pkr, ip)
  values ('ZS-' || nextval('public.shop_order_no_seq'), encode(extensions.gen_random_bytes(12), 'hex'), auth.uid(),
          p_payment, v_name, v_phone, v_alt, v_city, v_addr, v_note, 0, 0, v_ip)
  returning * into v_order;

  for r in
    select p.*, x.qty as want, coalesce(c.avg_unit_cost, 0) as cost
      from (select (e ->> 'product_id')::uuid as product_id, sum((e ->> 'qty')::int) as qty
              from jsonb_array_elements(p_items) e group by 1) x
      join public.shop_products p on p.id = x.product_id
      left join public.shop_product_costs c on c.product_id = p.id
     order by p.id
       for update of p
  loop
    if not r.is_listed then raise exception 'product_unavailable' using errcode = 'P0001', hint = r.name_en; end if;
    if r.want < 1 or r.want > r.max_per_order then raise exception 'invalid_input' using errcode = '22023', hint = r.name_en; end if;
    if r.stock < r.want then raise exception 'out_of_stock' using errcode = 'P0001', hint = r.name_en; end if;
    update public.shop_products set stock = stock - r.want where id = r.id;
    insert into public.shop_order_items (order_id, product_id, name, sku, unit_price_pkr, qty, unit_cost)
    values (v_order.id, r.id, r.name_en, r.sku, r.price_pkr, r.want, r.cost);
    insert into public.shop_stock_moves (product_id, kind, qty, unit_cost, order_id, actor_id)
    values (r.id, 'sale', -r.want, r.cost, v_order.id, auth.uid());
    v_sub := v_sub + r.price_pkr * r.want;
  end loop;
  if (select count(*) from public.shop_order_items where order_id = v_order.id)
     <> (select count(distinct e ->> 'product_id') from jsonb_array_elements(p_items) e) then
    raise exception 'product_unavailable' using errcode = 'P0001';
  end if;

  v_ship := case when s.free_shipping_over_pkr is not null and v_sub >= s.free_shipping_over_pkr then 0 else s.shipping_fee_pkr end;
  if p_payment = 'cod' then v_cod := s.cod_fee_pkr; end if;
  update public.shop_orders
     set subtotal_pkr = v_sub, shipping_pkr = v_ship, cod_fee_pkr = v_cod, total_pkr = v_sub + v_ship + v_cod
   where id = v_order.id
  returning * into v_order;
  perform private.shop_event(v_order.id, 'pending');
  return private.shop_order_json(v_order);
end $$;

create function public.shop_order_status(p_order_no text, p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare o public.shop_orders;
begin
  select * into o from public.shop_orders where order_no = upper(trim(p_order_no)) and access_token = p_token;
  if o.id is null then return null; end if;
  return private.shop_order_json(o);
end $$;

-- find an order with its number + the phone it was placed with (10 wrong tries a day per connection)
create function public.shop_track_order(p_order_no text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_ip text := coalesce(private.request_ip(), 'unknown');
begin
  if (select count(*) from private.shop_lookup_fails where ip = v_ip and at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  select * into o from public.shop_orders
   where order_no = upper(trim(p_order_no)) and phone = private.pk_phone(p_phone);
  if o.id is null then
    insert into private.shop_lookup_fails (ip) values (v_ip);
    return null;
  end if;
  return private.shop_order_json(o);
end $$;

create function public.shop_my_orders() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(private.shop_order_json(o) order by o.created_at desc), '[]'::jsonb)
    from (select * from public.shop_orders where user_id = auth.uid() order by created_at desc limit 50) o
$$;

create function private.shop_restock(p_order uuid, p_kind text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  for r in select * from public.shop_order_items where order_id = p_order and product_id is not null loop
    update public.shop_products set stock = stock + r.qty where id = r.product_id;
    insert into public.shop_stock_moves (product_id, kind, qty, unit_cost, order_id, actor_id, note)
    values (r.product_id, 'restock', r.qty, r.unit_cost, p_order, auth.uid(), p_kind);
  end loop;
end $$;

-- the customer can cancel while the order is still waiting for confirmation
create function public.shop_cancel_order(p_order_no text, p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders;
begin
  select * into o from public.shop_orders where order_no = upper(trim(p_order_no)) and access_token = p_token for update;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if o.status <> 'pending' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  perform private.shop_restock(o.id, 'cancelled by customer');
  update public.shop_orders set status = 'cancelled', cancel_reason = 'Cancelled by customer', closed_at = now(), updated_at = now()
   where id = o.id returning * into o;
  perform private.shop_event(o.id, 'cancelled', 'customer');
  return private.shop_order_json(o);
end $$;

-- ---------------------------------------------------------- staff side ----
-- Allowed moves: pending -> confirmed|cancelled; confirmed -> packed|cancelled; packed -> shipped|cancelled;
-- shipped -> delivered|returned. Packers may only pack and ship.
create function public.shop_admin_update_order(
  p_order uuid, p_status text default null, p_courier text default null, p_tracking text default null,
  p_courier_cost int default null, p_staff_note text default null, p_reason text default null, p_restock boolean default true
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_role text := private.shop_role();
begin
  perform private.require_shop(array['owner', 'manager', 'packer']);
  select * into o from public.shop_orders where id = p_order for update;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  if p_status is not null and p_status <> o.status then
    if not ((o.status = 'pending' and p_status in ('confirmed', 'cancelled'))
         or (o.status = 'confirmed' and p_status in ('packed', 'cancelled'))
         or (o.status = 'packed' and p_status in ('shipped', 'cancelled'))
         or (o.status = 'shipped' and p_status in ('delivered', 'returned'))) then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    if v_role = 'packer' and p_status not in ('packed', 'shipped') then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    if p_status = 'shipped' and coalesce(p_courier, o.courier) is null then
      raise exception 'invalid_input' using errcode = '22023', hint = 'Choose the courier.';
    end if;
    if p_status = 'cancelled' then
      perform private.shop_restock(o.id, 'cancelled');
    elsif p_status = 'returned' and p_restock then
      perform private.shop_restock(o.id, 'returned');
    end if;
    update public.shop_orders set
      status = p_status,
      confirmed_at = case when p_status = 'confirmed' then now() else confirmed_at end,
      shipped_at   = case when p_status = 'shipped' then now() else shipped_at end,
      delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
      closed_at    = case when p_status in ('delivered', 'cancelled', 'returned') then now() else closed_at end,
      -- cash on delivery is collected when the parcel is delivered
      payment_status = case when p_status = 'delivered' and payment_method = 'cod' then 'paid' else payment_status end,
      paid_at        = case when p_status = 'delivered' and payment_method = 'cod' then now() else paid_at end,
      cancel_reason  = case when p_status in ('cancelled', 'returned') then nullif(trim(coalesce(p_reason, '')), '') else cancel_reason end
     where id = o.id;
    perform private.shop_event(o.id, p_status, nullif(trim(coalesce(p_reason, '')), ''));
  end if;

  if p_courier is not null or p_tracking is not null or p_courier_cost is not null or p_staff_note is not null then
    if p_courier_cost is not null and v_role = 'packer' then raise exception 'not_authorized' using errcode = '42501'; end if;
    update public.shop_orders set
      courier = coalesce(nullif(p_courier, ''), courier),
      tracking_no = coalesce(nullif(trim(p_tracking), ''), tracking_no),
      courier_cost_pkr = coalesce(p_courier_cost, courier_cost_pkr),
      staff_note = coalesce(p_staff_note, staff_note)
     where id = o.id;
  end if;
  update public.shop_orders set updated_at = now() where id = o.id;
  perform private.log_audit('shop_order_updated', 'shop_order', o.order_no,
    jsonb_build_object('status', p_status, 'courier', p_courier, 'tracking', p_tracking));
end $$;

-- Stock bought: updates the weighted-average landed cost (buying price + freight + other costs per unit).
create function public.shop_stock_in(
  p_product uuid, p_qty int, p_unit_cost numeric, p_freight_total numeric default 0, p_other_total numeric default 0,
  p_supplier text default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.shop_products; c public.shop_product_costs; v_landed numeric; v_avg numeric;
begin
  perform private.require_shop(array['owner']);
  if p_qty is null or p_qty not between 1 and 100000 or p_unit_cost is null or p_unit_cost < 0
     or coalesce(p_freight_total, 0) < 0 or coalesce(p_other_total, 0) < 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into p from public.shop_products where id = p_product for update;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.shop_product_costs (product_id) values (p.id) on conflict do nothing;
  select * into c from public.shop_product_costs where product_id = p.id for update;
  v_landed := round(p_unit_cost + (coalesce(p_freight_total, 0) + coalesce(p_other_total, 0)) / p_qty, 2);
  v_avg := round((p.stock * c.avg_unit_cost + p_qty * v_landed) / (p.stock + p_qty), 2);
  update public.shop_products set stock = stock + p_qty, updated_at = now() where id = p.id;
  update public.shop_product_costs set avg_unit_cost = v_avg, last_unit_cost = p_unit_cost, last_landed = v_landed,
         supplier = coalesce(nullif(trim(p_supplier), ''), supplier), updated_at = now()
   where product_id = p.id;
  insert into public.shop_stock_moves (product_id, kind, qty, unit_cost, freight_total, other_total, supplier, note, actor_id)
  values (p.id, 'purchase', p_qty, p_unit_cost, coalesce(p_freight_total, 0), coalesce(p_other_total, 0),
          nullif(trim(p_supplier), ''), nullif(trim(p_note), ''), auth.uid());
  return jsonb_build_object('stock', p.stock + p_qty, 'landed_unit_cost', v_landed, 'avg_unit_cost', v_avg);
end $$;

-- Counted stock differs (damaged, lost, found): record the difference with a reason.
create function public.shop_adjust_stock(p_product uuid, p_delta int, p_note text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_stock int;
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_delta is null or p_delta = 0 or abs(p_delta) > 100000 or length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Write the reason.';
  end if;
  update public.shop_products set stock = stock + p_delta, updated_at = now() where id = p_product and stock + p_delta >= 0
  returning stock into v_stock;
  if v_stock is null then raise exception 'invalid_input' using errcode = '22023', hint = 'Stock cannot go below 0.'; end if;
  insert into public.shop_stock_moves (product_id, kind, qty, unit_cost, note, actor_id)
  values (p_product, 'adjust', p_delta, (select avg_unit_cost from public.shop_product_costs where product_id = p_product),
          trim(p_note), auth.uid());
  return v_stock;
end $$;

create function public.shop_admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_owner boolean; v_low int;
begin
  perform private.require_shop(array['owner', 'manager', 'packer']);
  v_owner := private.has_shop_role(array['owner']);
  select low_stock_at into v_low from public.shop_settings;
  return jsonb_build_object(
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                    from (select status, count(*) n from public.shop_orders group by status) x),
    'today_orders', (select count(*) from public.shop_orders where created_at >= date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi'),
    'today_sales_pkr', case when v_owner then (select coalesce(sum(total_pkr), 0) from public.shop_orders
                          where status not in ('cancelled', 'returned')
                            and created_at >= date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi') end,
    'month_sales_pkr', case when v_owner then (select coalesce(sum(total_pkr), 0) from public.shop_orders
                          where status not in ('cancelled', 'returned')
                            and created_at >= date_trunc('month', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi') end,
    'cod_to_collect_pkr', case when v_owner then (select coalesce(sum(total_pkr), 0) from public.shop_orders
                          where status = 'shipped' and payment_status = 'unpaid') end,
    'products_listed', (select count(*) from public.shop_products where is_listed),
    'low_stock', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name_en, 'stock', stock) order by stock), '[]'::jsonb)
                    from (select id, name_en, stock from public.shop_products where is_listed and stock <= v_low order by stock limit 20) x)
  );
end $$;

-- Owner's accounts for a period (Pakistan dates). Sales = orders placed in the period that are not
-- cancelled or returned. Cost of goods = landed cost of the units sold (at the time of sale).
create function public.shop_admin_accounts(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz; v jsonb;
begin
  perform private.require_shop(array['owner']);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  a := p_from::timestamp at time zone 'Asia/Karachi';
  b := (p_to + 1)::timestamp at time zone 'Asia/Karachi';
  with o as (select * from public.shop_orders where created_at >= a and created_at < b),
       sold as (select * from o where status not in ('cancelled', 'returned')),
       items as (select i.* from public.shop_order_items i join sold on sold.id = i.order_id)
  select jsonb_build_object(
    'orders', (select count(*) from o),
    'orders_sold', (select count(*) from sold),
    'orders_cancelled', (select count(*) from o where status = 'cancelled'),
    'orders_returned', (select count(*) from o where status = 'returned'),
    'items_sold', (select coalesce(sum(qty), 0) from items),
    'product_sales_pkr', (select coalesce(sum(subtotal_pkr), 0) from sold),
    'shipping_charged_pkr', (select coalesce(sum(shipping_pkr + cod_fee_pkr), 0) from sold),
    'discounts_pkr', (select coalesce(sum(discount_pkr), 0) from sold),
    'revenue_pkr', (select coalesce(sum(total_pkr), 0) from sold),
    'cost_of_goods_pkr', (select coalesce(round(sum(unit_cost * qty)), 0) from items),
    'courier_cost_pkr', (select coalesce(sum(courier_cost_pkr), 0) from o where status not in ('cancelled')),
    'expenses_pkr', (select coalesce(sum(amount_pkr), 0) from public.shop_expenses where spent_on between p_from and p_to),
    'expenses_by_category', (select coalesce(jsonb_object_agg(category, total), '{}'::jsonb)
                               from (select category, sum(amount_pkr) total from public.shop_expenses
                                      where spent_on between p_from and p_to group by category) x),
    'cash_received_pkr', (select coalesce(sum(total_pkr), 0) from public.shop_orders
                           where payment_status = 'paid' and paid_at >= a and paid_at < b),
    'cod_pending_pkr', (select coalesce(sum(total_pkr), 0) from public.shop_orders where status = 'shipped' and payment_status = 'unpaid'),
    'purchases_pkr', (select coalesce(round(sum(qty * unit_cost + freight_total + other_total)), 0) from public.shop_stock_moves
                       where kind = 'purchase' and created_at >= a and created_at < b),
    'freight_pkr', (select coalesce(round(sum(freight_total)), 0) from public.shop_stock_moves
                     where kind = 'purchase' and created_at >= a and created_at < b),
    'stock_value_pkr', (select coalesce(round(sum(p.stock * c.avg_unit_cost)), 0)
                          from public.shop_products p join public.shop_product_costs c on c.product_id = p.id),
    'stock_units', (select coalesce(sum(stock), 0) from public.shop_products),
    'top_products', (select coalesce(jsonb_agg(t order by t.revenue desc), '[]'::jsonb) from (
                       select i.name, sum(i.qty) qty, sum(i.qty * i.unit_price_pkr) revenue,
                              round(sum(i.qty * (i.unit_price_pkr - i.unit_cost))) profit
                         from items i group by i.name order by 3 desc limit 10) t)
  ) into v;
  v := v || jsonb_build_object(
    'gross_profit_pkr', (v ->> 'product_sales_pkr')::numeric - (v ->> 'discounts_pkr')::numeric - (v ->> 'cost_of_goods_pkr')::numeric,
    'net_profit_pkr', (v ->> 'revenue_pkr')::numeric - (v ->> 'cost_of_goods_pkr')::numeric
                      - (v ->> 'courier_cost_pkr')::numeric - (v ->> 'expenses_pkr')::numeric);
  return v;
end $$;

-- add / change / remove a shop team member by the email they log in with
create function public.shop_set_staff(p_email text, p_role text, p_name text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid;
begin
  perform private.require_shop(array['owner']);
  select id into v_user from public.app_users where lower(email) = lower(trim(p_email));
  if v_user is null then raise exception 'not_found' using errcode = 'P0002', hint = 'Ask them to create a Zaujyn login first.'; end if;
  if v_user = auth.uid() then raise exception 'invalid_input' using errcode = '22023', hint = 'You cannot change your own role.'; end if;
  if p_role is null then
    delete from public.shop_staff where user_id = v_user;
  elsif p_role in ('owner', 'manager', 'packer') then
    insert into public.shop_staff (user_id, role, display_name)
    values (v_user, p_role, coalesce(nullif(trim(p_name), ''), (select coalesce(full_name, email) from public.app_users where id = v_user)))
    on conflict (user_id) do update set role = excluded.role, display_name = excluded.display_name, is_active = true;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform private.log_audit('shop_staff_set', 'app_user', v_user::text, jsonb_build_object('role', p_role));
end $$;

create function public.shop_admin_staff() returns table (user_id uuid, role text, display_name text, email text, is_active boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.user_id, s.role, s.display_name, u.email, s.is_active
    from public.shop_staff s join public.app_users u on u.id = s.user_id
   where private.has_shop_role(array['owner'])
   order by s.created_at
$$;

-- ------------------------------------------------------------- grants ----
revoke all on function public.shop_place_order(jsonb, jsonb, text), public.shop_order_status(text, text),
  public.shop_track_order(text, text), public.shop_cancel_order(text, text) from public;
grant execute on function public.shop_place_order(jsonb, jsonb, text), public.shop_order_status(text, text),
  public.shop_track_order(text, text), public.shop_cancel_order(text, text) to anon, authenticated;
revoke all on function public.shop_my_orders(), public.shop_admin_update_order(uuid, text, text, text, int, text, text, boolean),
  public.shop_stock_in(uuid, int, numeric, numeric, numeric, text, text), public.shop_adjust_stock(uuid, int, text),
  public.shop_admin_dashboard(), public.shop_admin_accounts(date, date), public.shop_set_staff(text, text, text),
  public.shop_admin_staff() from public, anon;
grant execute on function public.shop_my_orders(), public.shop_admin_update_order(uuid, text, text, text, int, text, text, boolean),
  public.shop_stock_in(uuid, int, numeric, numeric, numeric, text, text), public.shop_adjust_stock(uuid, int, text),
  public.shop_admin_dashboard(), public.shop_admin_accounts(date, date), public.shop_set_staff(text, text, text),
  public.shop_admin_staff() to authenticated;
revoke all on function private.request_ip(), private.pk_phone(text), private.shop_event(uuid, text, text),
  private.shop_order_json(public.shop_orders), private.shop_restock(uuid, text), private.shop_product_created() from public, anon, authenticated;
revoke all on sequence public.shop_order_no_seq from public, anon, authenticated;
