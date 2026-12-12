-- Shop phase 4: the storefront editor (banners, collections, the order of the home page sections, Google
-- search text), customer reviews with star ratings, "tell me when it is back" requests, and marketing
-- (campaign links, WhatsApp opt-in, customer lists).

-- ---------------------------------------------------------- new rights ----
--   storefront  edit banners, collections, home page and search text
--   marketing   campaign results, customer phone lists, back-in-stock requests
alter table public.shop_staff drop constraint shop_staff_perms_check;
alter table public.shop_staff add constraint shop_staff_perms_check
  check (perms <@ array['prices', 'discounts', 'reports', 'see_costs', 'storefront', 'marketing']::text[]);
update public.shop_staff set perms = perms || array['storefront'] where role = 'manager' and not ('storefront' = any (perms));

create or replace function public.shop_my_access() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('role', private.shop_role(),
    'perms', coalesce((select jsonb_agg(p) from unnest(array['prices', 'discounts', 'reports', 'see_costs', 'storefront', 'marketing']) p
                        where private.has_shop_perm(p)), '[]'::jsonb))
$$;

create or replace function public.shop_set_staff_perms(p_user uuid, p_perms text[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old text[];
begin
  perform private.require_shop(array['owner']);
  if p_perms is null or not (p_perms <@ array['prices', 'discounts', 'reports', 'see_costs', 'storefront', 'marketing']::text[]) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select perms into v_old from public.shop_staff where user_id = p_user and role = 'manager' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002', hint = 'Only managers have extra rights.'; end if;
  update public.shop_staff set perms = (select coalesce(array_agg(distinct p order by p), '{}') from unnest(p_perms) p)
   where user_id = p_user;
  perform private.log_audit('shop_staff_perms', 'app_user', p_user::text,
    jsonb_build_object('name', (select display_name from public.shop_staff where user_id = p_user), 'from', v_old, 'to', p_perms));
end $$;

create or replace function public.shop_set_staff(p_email text, p_role text, p_name text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid;
begin
  perform private.require_shop(array['owner']);
  select id into v_user from public.app_users where lower(email) = lower(trim(p_email));
  if v_user is null then raise exception 'not_found' using errcode = 'P0002', hint = 'Ask them to create a Zaujyn login first.'; end if;
  if v_user = auth.uid() then raise exception 'invalid_input' using errcode = '22023', hint = 'You cannot change your own role.'; end if;
  if p_role is null then
    delete from public.shop_staff where user_id = v_user;
  elsif p_role in ('owner', 'manager', 'packer', 'accountant') then
    insert into public.shop_staff (user_id, role, display_name, perms)
    values (v_user, p_role, coalesce(nullif(trim(p_name), ''), (select coalesce(full_name, email) from public.app_users where id = v_user)),
            case when p_role = 'manager' then array['prices', 'discounts', 'storefront'] else '{}' end)
    on conflict (user_id) do update
      set display_name = excluded.display_name, is_active = true,
          perms = case when excluded.role <> 'manager' then '{}'::text[]
                       when public.shop_staff.role = 'manager' then public.shop_staff.perms
                       else array['prices', 'discounts', 'storefront'] end,
          role = excluded.role;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform private.log_audit('shop_staff_set', 'app_user', v_user::text,
    jsonb_build_object('role', p_role, 'name', (select coalesce(full_name, email) from public.app_users where id = v_user)));
end $$;

-- ------------------------------------------------- home page and search ----
-- The order of the sections on the shop's front page (only the ones listed are shown).
alter table public.shop_settings
  add column home_sections text[] not null default array['banners', 'categories', 'perks', 'deals', 'collections', 'new', 'all']
    check (home_sections <@ array['banners', 'categories', 'perks', 'deals', 'collections', 'new', 'all']::text[]
           and cardinality(home_sections) <= 7 and 'all' = any (home_sections)),
  add column seo_title       text check (length(seo_title) <= 70),
  add column seo_description text check (length(seo_description) <= 170),
  add column reviews_enabled      boolean not null default true,
  add column reviews_auto_publish boolean not null default false;
grant update (reviews_enabled, reviews_auto_publish) on public.shop_settings to authenticated;

-- home page order and Google text: owner, or a manager with the storefront right
create function public.shop_set_storefront(p_sections text[], p_seo_title text, p_seo_description text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not private.has_shop_perm('storefront') then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_sections is null or cardinality(p_sections) <> (select count(distinct s) from unnest(p_sections) s)
     or not (p_sections <@ array['banners', 'categories', 'perks', 'deals', 'collections', 'new', 'all']::text[])
     or not ('all' = any (p_sections)) or length(coalesce(p_seo_title, '')) > 70 or length(coalesce(p_seo_description, '')) > 170 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.shop_settings
     set home_sections = p_sections, seo_title = nullif(trim(p_seo_title), ''), seo_description = nullif(trim(p_seo_description), ''),
         updated_at = now();
end $$;

-- product text for Google (falls back to the name and description when empty)
alter table public.shop_products
  add column seo_title       text check (length(seo_title) <= 70),
  add column seo_description text check (length(seo_description) <= 170),
  add column rating_avg      numeric(2, 1),
  add column rating_count    int not null default 0;
grant insert (seo_title, seo_description), update (seo_title, seo_description) on public.shop_products to authenticated;

-- --------------------------------------------------------------- banners ----
-- The big slides at the top of the shop. A banner can run between two times.
create table public.shop_banners (
  id          uuid primary key default gen_random_uuid(),
  title_en    text not null check (length(title_en) between 2 and 90),
  title_ur    text check (length(title_ur) <= 90),
  subtitle_en text check (length(subtitle_en) <= 200),
  subtitle_ur text check (length(subtitle_ur) <= 200),
  button_en   text check (length(button_en) <= 30),
  button_ur   text check (length(button_ur) <= 30),
  link        text check (link ~ '^/shop(/[a-z0-9/-]*)?(\?[A-Za-z0-9=&%_.+-]*)?$' and length(link) <= 200),
  image_path  text check (image_path ~ '^banners/[A-Za-z0-9/_.-]{1,200}$'),
  theme       text not null default 'gold' check (theme in ('gold', 'navy', 'rose', 'green', 'sky')),
  starts_at   timestamptz,
  ends_at     timestamptz,
  sort        int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
alter table public.shop_banners enable row level security;
create policy shop_banners_anon_read on public.shop_banners for select to anon
  using (is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()));
create policy shop_banners_read on public.shop_banners for select to authenticated
  using ((is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()))
         or private.has_shop_perm('storefront'));
create policy shop_banners_insert on public.shop_banners for insert to authenticated with check (private.has_shop_perm('storefront'));
create policy shop_banners_update on public.shop_banners for update to authenticated
  using (private.has_shop_perm('storefront')) with check (private.has_shop_perm('storefront'));
create policy shop_banners_delete on public.shop_banners for delete to authenticated using (private.has_shop_perm('storefront'));
grant select on public.shop_banners to anon, authenticated;
grant insert (title_en, title_ur, subtitle_en, subtitle_ur, button_en, button_ur, link, image_path, theme, starts_at, ends_at, sort, is_active),
      update (title_en, title_ur, subtitle_en, subtitle_ur, button_en, button_ur, link, image_path, theme, starts_at, ends_at, sort, is_active, updated_at),
      delete on public.shop_banners to authenticated;

-- ----------------------------------------------------------- collections ----
-- Hand-picked groups of products ("Bridal picks", "Eid gifts") shown on the home page and at /shop?col=<slug>.
create table public.shop_collections (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9-]{1,60}$'),
  name_en        text not null check (length(name_en) between 2 and 60),
  name_ur        text check (length(name_ur) <= 60),
  description_en text check (length(description_en) <= 300),
  description_ur text check (length(description_ur) <= 300),
  show_on_home   boolean not null default true,
  sort           int not null default 0,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create table public.shop_collection_items (
  collection_id uuid not null references public.shop_collections (id) on delete cascade,
  product_id    uuid not null references public.shop_products (id) on delete cascade,
  sort          int not null default 0,
  primary key (collection_id, product_id)
);
create index shop_collection_items_product_idx on public.shop_collection_items (product_id);
alter table public.shop_collections enable row level security;
alter table public.shop_collection_items enable row level security;
create policy shop_collections_anon_read on public.shop_collections for select to anon using (is_active);
create policy shop_collections_read on public.shop_collections for select to authenticated
  using (is_active or private.has_shop_perm('storefront'));
create policy shop_collections_insert on public.shop_collections for insert to authenticated with check (private.has_shop_perm('storefront'));
create policy shop_collections_update on public.shop_collections for update to authenticated
  using (private.has_shop_perm('storefront')) with check (private.has_shop_perm('storefront'));
create policy shop_collections_delete on public.shop_collections for delete to authenticated using (private.has_shop_perm('storefront'));
create policy shop_collection_items_anon_read on public.shop_collection_items for select to anon
  using (exists (select 1 from public.shop_collections c where c.id = collection_id and c.is_active));
create policy shop_collection_items_read on public.shop_collection_items for select to authenticated
  using (exists (select 1 from public.shop_collections c where c.id = collection_id and c.is_active) or private.has_shop_perm('storefront'));
create policy shop_collection_items_insert on public.shop_collection_items for insert to authenticated with check (private.has_shop_perm('storefront'));
create policy shop_collection_items_update on public.shop_collection_items for update to authenticated
  using (private.has_shop_perm('storefront')) with check (private.has_shop_perm('storefront'));
create policy shop_collection_items_delete on public.shop_collection_items for delete to authenticated using (private.has_shop_perm('storefront'));
grant select on public.shop_collections, public.shop_collection_items to anon, authenticated;
grant insert (slug, name_en, name_ur, description_en, description_ur, show_on_home, sort, is_active),
      update (slug, name_en, name_ur, description_en, description_ur, show_on_home, sort, is_active, updated_at),
      delete on public.shop_collections to authenticated;
grant insert (collection_id, product_id, sort), update (sort), delete on public.shop_collection_items to authenticated;

-- --------------------------------------------------------------- reviews ----
-- Only a customer whose order was delivered can review what they bought (one review per product per
-- order). Reviews wait for the shop to publish them unless the owner turns on auto-publish.
create table public.shop_reviews (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.shop_products (id) on delete cascade,
  order_id    uuid not null references public.shop_orders (id) on delete cascade,
  customer_id uuid references public.shop_customers (id) on delete set null,
  rating      int not null check (rating between 1 and 5),
  body        text check (length(body) <= 1000),
  name        text not null check (length(name) between 1 and 40),
  city        text check (length(city) <= 60),
  status      text not null default 'pending' check (status in ('pending', 'published', 'hidden')),
  reply       text check (length(reply) <= 600),
  replied_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (order_id, product_id)
);
create index shop_reviews_product_idx on public.shop_reviews (product_id, status, created_at desc);
create index shop_reviews_status_idx on public.shop_reviews (status, created_at desc);
create index shop_reviews_customer_idx on public.shop_reviews (customer_id);
alter table public.shop_reviews enable row level security;
create policy shop_reviews_anon_read on public.shop_reviews for select to anon using (status = 'published');
create policy shop_reviews_read on public.shop_reviews for select to authenticated
  using (status = 'published' or private.has_shop_role(array['owner', 'manager']));
-- what the public may see (no order or customer link); staff use shop_admin_reviews()
grant select (id, product_id, rating, body, name, city, status, reply, replied_at, created_at) on public.shop_reviews to anon, authenticated;

-- the stars shown on product cards: published reviews only
create function private.shop_rating_sync() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid := coalesce(new.product_id, old.product_id);
begin
  update public.shop_products p
     set rating_count = x.n, rating_avg = case when x.n > 0 then round(x.a, 1) end
    from (select count(*)::int as n, avg(rating)::numeric as a from public.shop_reviews where product_id = v_id and status = 'published') x
   where p.id = v_id and (p.rating_count is distinct from x.n or p.rating_avg is distinct from case when x.n > 0 then round(x.a, 1) end);
  if tg_op = 'UPDATE' and old.product_id <> new.product_id then
    update public.shop_products p
       set rating_count = x.n, rating_avg = case when x.n > 0 then round(x.a, 1) end
      from (select count(*)::int as n, avg(rating)::numeric as a from public.shop_reviews where product_id = old.product_id and status = 'published') x
     where p.id = old.product_id;
  end if;
  return null;
end $$;
create trigger shop_reviews_rating after insert or update or delete on public.shop_reviews
  for each row execute function private.shop_rating_sync();

-- the items of a delivered order the customer can review (order number + the secret in the order link)
create function public.shop_order_reviews(p_order_no text, p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_on boolean;
begin
  select * into o from public.shop_orders where order_no = upper(trim(coalesce(p_order_no, ''))) and access_token = p_token;
  if o.id is null then return null; end if;
  select reviews_enabled into v_on from public.shop_settings;
  return jsonb_build_object(
    'can_review', v_on and o.status = 'delivered',
    'name', split_part(trim(o.customer_name), ' ', 1),
    'items', coalesce((select jsonb_agg(x order by x.name) from (
               select distinct on (p.id) p.id as product_id, p.name_en as name, p.name_ur, p.slug,
                      (select storage_path from public.shop_product_images im where im.product_id = p.id order by im.sort limit 1) as image,
                      (select jsonb_build_object('rating', r.rating, 'body', r.body, 'name', r.name, 'status', r.status)
                         from public.shop_reviews r where r.order_id = o.id and r.product_id = p.id) as review
                 from public.shop_order_items i join public.shop_products p on p.id = i.product_id
                where i.order_id = o.id and i.qty > i.returned_qty
                order by p.id) x), '[]'::jsonb));
end $$;

create function public.shop_submit_review(p_order_no text, p_token text, p_product uuid, p_rating int,
                                          p_body text default null, p_name text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; s public.shop_settings; v_body text := nullif(trim(coalesce(p_body, '')), '');
  v_name text := nullif(trim(coalesce(p_name, '')), ''); v_status text;
begin
  select * into o from public.shop_orders where order_no = upper(trim(coalesce(p_order_no, ''))) and access_token = p_token;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into s from public.shop_settings;
  if not s.reviews_enabled or o.status <> 'delivered' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_rating is null or p_rating not between 1 and 5 or length(coalesce(v_body, '')) > 1000 or length(coalesce(v_name, '')) > 40 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.shop_order_items where order_id = o.id and product_id = p_product and qty > returned_qty) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.shop_reviews where order_id = o.id and product_id = p_product) then
    raise exception 'already_reviewed' using errcode = 'P0001';
  end if;
  v_status := case when s.reviews_auto_publish then 'published' else 'pending' end;
  insert into public.shop_reviews (product_id, order_id, customer_id, rating, body, name, city, status)
  values (p_product, o.id, o.customer_id, p_rating, v_body,
          left(coalesce(v_name, split_part(trim(o.customer_name), ' ', 1)), 40), initcap(lower(trim(o.city))), v_status);
  return jsonb_build_object('status', v_status);
end $$;

-- staff: the review queue with the order it came from
create function public.shop_admin_reviews(p_status text default 'pending', p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_status not in ('pending', 'published', 'hidden', 'all') or coalesce(p_limit, 0) not between 1 and 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from public.shop_reviews group by status) x),
    'items', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
               select r.id, r.rating, r.body, r.name, r.city, r.status, r.reply, r.replied_at, r.created_at,
                      p.name_en as product, p.slug, o.order_no, o.phone
                 from public.shop_reviews r join public.shop_products p on p.id = r.product_id
                 join public.shop_orders o on o.id = r.order_id
                where p_status = 'all' or r.status = p_status
                order by r.created_at desc limit p_limit) x));
end $$;

-- publish / hide / reply; the owner can also delete
create function public.shop_admin_review_set(p_id uuid, p_status text, p_reply text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_reply text := nullif(trim(coalesce(p_reply, '')), '');
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_status = 'deleted' then
    perform private.require_shop(array['owner']);
    delete from public.shop_reviews where id = p_id;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
    return;
  end if;
  if p_status not in ('pending', 'published', 'hidden') or length(coalesce(v_reply, '')) > 600 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.shop_reviews
     set status = p_status, reply = v_reply,
         replied_at = case when v_reply is distinct from reply then (case when v_reply is null then null else now() end) else replied_at end,
         updated_at = now()
   where id = p_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- ------------------------------------------------- back-in-stock requests ----
create table public.shop_stock_alerts (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.shop_products (id) on delete cascade,
  variant_id  uuid references public.shop_variants (id) on delete cascade,
  phone       text not null check (phone ~ '^03[0-9]{9}$'),
  name        text check (length(name) <= 60),
  ip          text,
  created_at  timestamptz not null default now(),
  notified_at timestamptz,
  unique nulls not distinct (product_id, variant_id, phone)
);
create index shop_stock_alerts_open_idx on public.shop_stock_alerts (product_id) where notified_at is null;
create index shop_stock_alerts_variant_idx on public.shop_stock_alerts (variant_id);
alter table public.shop_stock_alerts enable row level security;   -- no direct access; functions only

create function public.shop_request_stock_alert(p_product uuid, p_variant uuid, p_phone text, p_name text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_phone text := private.pk_phone(p_phone); v_ip text := private.request_ip(); v_name text := nullif(trim(coalesce(p_name, '')), '');
begin
  if v_phone !~ '^03[0-9]{9}$' or length(coalesce(v_name, '')) > 60 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if not exists (select 1 from public.shop_products where id = p_product and is_listed)
     or (p_variant is not null and not exists (select 1 from public.shop_variants where id = p_variant and product_id = p_product and is_active)) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.shop_stock_alerts where phone = v_phone and created_at > now() - interval '24 hours') >= 10
     or (v_ip is not null and (select count(*) from public.shop_stock_alerts where ip = v_ip and created_at > now() - interval '1 hour') >= 20) then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;
  insert into public.shop_stock_alerts (product_id, variant_id, phone, name, ip)
  values (p_product, p_variant, v_phone, v_name, v_ip)
  on conflict (product_id, variant_id, phone) do update
    set notified_at = null, name = coalesce(excluded.name, public.shop_stock_alerts.name), created_at = now(), ip = excluded.ip;
end $$;

-- staff with the marketing right: who is waiting, per product / option, with what is in stock now
create function public.shop_admin_stock_alerts() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not private.has_shop_perm('marketing') then raise exception 'not_authorized' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x order by x.in_stock desc, x.waiting desc, x.name), '[]'::jsonb) from (
    select a.product_id, a.variant_id, p.name_en || coalesce(' (' || nullif(concat_ws(' / ', v.option1, v.option2), '') || ')', '') as name,
           p.slug, coalesce(v.stock, private.shop_units(p.id)) as stock, coalesce(v.stock, private.shop_units(p.id)) > 0 as in_stock,
           count(*) as waiting,
           jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'phone', a.phone, 'at', a.created_at) order by a.created_at) as people
      from public.shop_stock_alerts a join public.shop_products p on p.id = a.product_id
      left join public.shop_variants v on v.id = a.variant_id
     where a.notified_at is null
     group by a.product_id, a.variant_id, p.id, p.name_en, p.slug, v.option1, v.option2, v.stock) x);
end $$;

create function public.shop_admin_stock_alerts_done(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not private.has_shop_perm('marketing') then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.shop_stock_alerts set notified_at = now() where id = any (p_ids) and notified_at is null;
  get diagnostics n = row_count;
  perform private.log_audit('shop_stock_alerts_done', 'shop_stock_alert', null, jsonb_build_object('count', n));
  return n;
end $$;

-- --------------------------------------------------------------- marketing ----
-- Where website orders came from (campaign links like ?utm_source=facebook&utm_campaign=eid) and whether
-- the customer agreed to get offers on WhatsApp.
alter table public.shop_orders
  add column utm_source   text check (length(utm_source) <= 60),
  add column utm_medium   text check (length(utm_medium) <= 60),
  add column utm_campaign text check (length(utm_campaign) <= 60);
grant select (utm_source, utm_medium, utm_campaign) on public.shop_orders to authenticated;
alter table public.shop_customers
  add column marketing_opt_in boolean not null default false,
  add column opt_in_at        timestamptz;
grant update (marketing_opt_in) on public.shop_customers to authenticated;
-- staff can tick "agreed to WhatsApp offers" on a customer; remember when they agreed
create function private.shop_opt_in_at() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.marketing_opt_in and not coalesce(old.marketing_opt_in, false) then new.opt_in_at := coalesce(new.opt_in_at, now()); end if;
  if not new.marketing_opt_in then new.opt_in_at := null; end if;
  return new;
end $$;
create trigger shop_customers_opt_in_at before update of marketing_opt_in on public.shop_customers
  for each row execute function private.shop_opt_in_at();
revoke all on function private.shop_opt_in_at() from public, anon, authenticated;

create function private.shop_utm(p text) returns text
language sql immutable as $$
  select case when x ~ '^[a-z0-9][a-z0-9 _.+-]{0,59}$' then x end
    from (select lower(left(trim(coalesce(p, '')), 60)) as x) y
$$;

create or replace function public.shop_place_order(p_items jsonb, p_customer jsonb, p_payment text default 'cod', p_code text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.shop_settings; v_ip text := private.request_ip();
  v_phone text := private.pk_phone(p_customer ->> 'phone');
  v_alt text := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
  v_name text := trim(coalesce(p_customer ->> 'name', ''));
  v_city text := trim(coalesce(p_customer ->> 'city', ''));
  v_addr text := trim(coalesce(p_customer ->> 'address', ''));
  v_note text := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
  v_utm jsonb := case when jsonb_typeof(p_customer -> 'utm') = 'object' then p_customer -> 'utm' else '{}'::jsonb end;
  v_order public.shop_orders; v_sub int; v_ship int; v_cod int := 0; v_customer uuid; d jsonb; k jsonb;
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
     or length(coalesce(v_note, '')) > 500 or length(coalesce(p_code, '')) > 40 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  v_customer := private.shop_customer_for(v_phone, v_name, v_city, v_addr, false);

  if (select count(*) from public.shop_orders where phone = v_phone and status in ('pending', 'confirmed')) >= 3
     or (select count(*) from public.shop_orders where phone = v_phone and created_at > now() - interval '24 hours') >= 5
     or (v_ip is not null and (select count(*) from public.shop_orders where ip = v_ip and created_at > now() - interval '1 hour') >= 10) then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  insert into public.shop_orders (order_no, access_token, user_id, customer_id, payment_method, customer_name, phone, phone_alt,
                                  city, address, customer_note, subtotal_pkr, total_pkr, ip, utm_source, utm_medium, utm_campaign)
  values ('ZS-' || nextval('public.shop_order_no_seq'), encode(extensions.gen_random_bytes(12), 'hex'), auth.uid(), v_customer,
          p_payment, v_name, v_phone, v_alt, v_city, v_addr, v_note, 0, 0, v_ip,
          private.shop_utm(v_utm ->> 'source'), private.shop_utm(v_utm ->> 'medium'), private.shop_utm(v_utm ->> 'campaign'))
  returning * into v_order;

  v_sub := private.shop_add_items(v_order.id, p_items, false);
  d := private.shop_delivery(v_city, v_sub, private.shop_order_grams(v_order.id));
  if p_payment = 'cod' and not (d ->> 'cod_allowed')::boolean then
    raise exception 'cod_not_available' using errcode = 'P0001';
  end if;
  k := private.shop_discount(p_code, v_sub, (d ->> 'fee')::int, v_phone, true);
  if k ->> 'status' not in ('none', 'ok') then
    raise exception 'code_not_valid' using errcode = 'P0001', hint = k ->> 'status';
  end if;
  v_ship := case when (k ->> 'free_shipping')::boolean then 0 else (d ->> 'fee')::int end;
  if p_payment = 'cod' then v_cod := (d ->> 'cod_fee')::int; end if;
  update public.shop_orders
     set subtotal_pkr = v_sub, shipping_pkr = v_ship, cod_fee_pkr = v_cod, discount_pkr = (k ->> 'amount')::int,
         discount_id = (k ->> 'discount_id')::uuid, discount_code = k ->> 'code',
         total_pkr = v_sub + v_ship + v_cod - (k ->> 'amount')::int
   where id = v_order.id
  returning * into v_order;
  -- "send me offers on WhatsApp" ticked at checkout (unticking is done by the shop on request)
  if p_customer ->> 'opt_in' = 'true' then
    update public.shop_customers set marketing_opt_in = true, opt_in_at = coalesce(opt_in_at, now())
     where id = v_customer and not marketing_opt_in;
  end if;
  perform private.shop_event(v_order.id, 'pending');
  return private.shop_order_json(v_order);
end $$;

-- campaign results, WhatsApp list size, waiting back-in-stock requests and reviews for a period
create function public.shop_admin_marketing(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz;
begin
  if not private.has_shop_perm('marketing') then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then raise exception 'invalid_input' using errcode = '22023'; end if;
  a := p_from::timestamp at time zone 'Asia/Karachi';
  b := (p_to + 1)::timestamp at time zone 'Asia/Karachi';
  return jsonb_build_object(
    'campaigns', (select coalesce(jsonb_agg(x order by x.revenue desc, x.orders desc), '[]'::jsonb) from (
                    select coalesce(utm_source, '(direct)') as source, coalesce(utm_medium, '') as medium, coalesce(utm_campaign, '') as campaign,
                           count(*) as orders, count(*) filter (where status not in ('cancelled', 'returned')) as sold,
                           count(*) filter (where status = 'delivered') as delivered, count(*) filter (where status = 'returned') as returned,
                           coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue
                      from public.shop_orders where created_at >= a and created_at < b and source = 'website'
                     group by 1, 2, 3) x),
    'by_source', (select coalesce(jsonb_agg(x order by x.orders desc), '[]'::jsonb) from (
                    select coalesce(utm_source, '(direct)') as source, count(*) as orders,
                           coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue
                      from public.shop_orders where created_at >= a and created_at < b and source = 'website' group by 1) x),
    'customers', (select count(*) from public.shop_customers),
    'opted_in', (select count(*) from public.shop_customers where marketing_opt_in and not is_blocked),
    'new_opt_ins', (select count(*) from public.shop_customers where opt_in_at >= a and opt_in_at < b),
    'alerts_waiting', (select count(*) from public.shop_stock_alerts where notified_at is null),
    'alerts_ready', (select count(*) from public.shop_stock_alerts al left join public.shop_variants v on v.id = al.variant_id
                      where al.notified_at is null and coalesce(v.stock, private.shop_units(al.product_id)) > 0),
    'reviews', (select jsonb_build_object('pending', count(*) filter (where status = 'pending'),
                                          'published', count(*) filter (where status = 'published'),
                                          'avg', round(avg(rating) filter (where status = 'published'), 1))
                  from public.shop_reviews)
  );
end $$;

-- a customer list for WhatsApp offers (phone numbers: the export is written to the activity log)
create function public.shop_admin_customer_list(p_segment text default 'all', p_opted_only boolean default true, p_city text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; v_city text := nullif(lower(trim(coalesce(p_city, ''))), '');
begin
  if not private.has_shop_perm('marketing') then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_segment is null or p_segment not in ('all', 'recent', 'lapsed', 'repeat', 'never') or length(coalesce(v_city, '')) > 60 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(x order by x.last_order_at desc nulls last, x.name), '[]'::jsonb) into v from (
    select c.id, c.name, c.phone, c.city, c.marketing_opt_in as opted_in, s.orders, s.delivered, s.spent, s.last_order_at
      from public.shop_customers c
      left join lateral (select count(*) filter (where o.status <> 'cancelled') as orders,
                                count(*) filter (where o.status = 'delivered') as delivered,
                                coalesce(sum(o.total_pkr) filter (where o.status = 'delivered'), 0) as spent,
                                max(o.created_at) filter (where o.status <> 'cancelled') as last_order_at
                           from public.shop_orders o where o.customer_id = c.id) s on true
     where not c.is_blocked and (not p_opted_only or c.marketing_opt_in)
       and (v_city is null or lower(trim(c.city)) = v_city)
       and case p_segment
             when 'recent' then s.last_order_at >= now() - interval '90 days'
             when 'lapsed' then s.last_order_at < now() - interval '90 days'
             when 'repeat' then s.delivered >= 2
             when 'never' then s.delivered = 0
             else true end
     limit 5000) x;
  perform private.log_audit('shop_customer_list', 'shop_customer', null,
    jsonb_build_object('segment', p_segment, 'opted_only', p_opted_only, 'city', v_city, 'count', jsonb_array_length(v)));
  return v;
end $$;

-- ---------------------------------------------------------- activity log ----
-- rating numbers are kept by the system (not a staff change), so they are not logged
create or replace function private.shop_track() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb := '{}'; n jsonb := '{}'; ch jsonb := '{}'; k text;
  v_skip text[] := array['updated_at', 'created_at', 'id', 'stock', 'rating_avg', 'rating_count'];
begin
  if private.shop_role() is null then return null; end if;   -- only staff actions (not customers placing orders)
  if tg_table_name = 'shop_customers' then
    if tg_op = 'INSERT' then return null; end if;
    v_skip := v_skip || array['name', 'city', 'address'];
  end if;
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if not (k = any (v_skip)) and (o -> k) is distinct from (n -> k) then
        ch := ch || jsonb_build_object(k, jsonb_build_array(o -> k, n -> k));
      end if;
    end loop;
    if ch = '{}'::jsonb then return null; end if;
  end if;
  insert into public.audit_log (actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'shop_' || lower(tg_op), tg_table_name,
          coalesce(n ->> 'id', o ->> 'id', n ->> 'code', o ->> 'code', n ->> 'product_id', o ->> 'product_id'),
          jsonb_build_object('name', coalesce(n ->> 'name_en', o ->> 'name_en', n ->> 'name', o ->> 'name', n ->> 'code', o ->> 'code',
                                              n ->> 'title_en', o ->> 'title_en', n ->> 'title', o ->> 'title',
                                              n ->> 'option1', o ->> 'option1', n ->> 'category', o ->> 'category',
                                              n ->> 'kind', o ->> 'kind'),
                             'changed', ch)
          || case when tg_op = 'UPDATE' then '{}'::jsonb
                  else jsonb_build_object('row', (case when tg_op = 'INSERT' then n else o end)
                                                 - array['description_en', 'description_ur', 'created_at', 'updated_at', 'actor_id',
                                                         'body', 'order_id', 'customer_id']) end);
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['shop_banners', 'shop_collections', 'shop_collection_items', 'shop_reviews'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.shop_track()',
                   t || '_track', t);
  end loop;
end $$;

-- ------------------------------------------------------------- grants ----
revoke all on function public.shop_order_reviews(text, text), public.shop_submit_review(text, text, uuid, int, text, text),
  public.shop_request_stock_alert(uuid, uuid, text, text) from public;
grant execute on function public.shop_order_reviews(text, text), public.shop_submit_review(text, text, uuid, int, text, text),
  public.shop_request_stock_alert(uuid, uuid, text, text) to anon, authenticated;
revoke all on function public.shop_set_storefront(text[], text, text), public.shop_admin_reviews(text, int),
  public.shop_admin_review_set(uuid, text, text), public.shop_admin_stock_alerts(), public.shop_admin_stock_alerts_done(uuid[]),
  public.shop_admin_marketing(date, date), public.shop_admin_customer_list(text, boolean, text) from public, anon;
grant execute on function public.shop_set_storefront(text[], text, text), public.shop_admin_reviews(text, int),
  public.shop_admin_review_set(uuid, text, text), public.shop_admin_stock_alerts(), public.shop_admin_stock_alerts_done(uuid[]),
  public.shop_admin_marketing(date, date), public.shop_admin_customer_list(text, boolean, text) to authenticated;
revoke all on function private.shop_rating_sync(), private.shop_utm(text) from public, anon, authenticated;
