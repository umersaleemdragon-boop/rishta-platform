-- Shop phase 2: timed sales, discount codes, delivery charges by city (and weight, and where cash on
-- delivery is allowed), suppliers and purchase orders, and stock tools (reorder levels, stock count,
-- stock report, price import by SKU).

-- ------------------------------------------------------------ timed sales ----
-- A product can be put on sale for a percentage, optionally between two times. The sale applies to
-- every option of the product. The checkout always works the price out on the server.
alter table public.shop_products
  add column sale_percent   int check (sale_percent is null or sale_percent between 1 and 90),
  add column sale_starts_at timestamptz,
  add column sale_ends_at   timestamptz,
  add column reorder_level  int check (reorder_level is null or reorder_level between 0 and 100000),
  add constraint shop_products_sale_window check (sale_ends_at is null or sale_starts_at is null or sale_ends_at > sale_starts_at);
grant insert (sale_percent, sale_starts_at, sale_ends_at, reorder_level),
      update (sale_percent, sale_starts_at, sale_ends_at, reorder_level) on public.shop_products to authenticated;

create function private.shop_sale_price(p_base int, p_pct int, p_starts timestamptz, p_ends timestamptz) returns int
language sql stable as $$
  select case when p_pct is not null and (p_starts is null or p_starts <= now()) and (p_ends is null or p_ends > now())
              then p_base - round(p_base * p_pct / 100.0)::int else p_base end
$$;

-- ------------------------------------------------------- delivery charges ----
alter table public.shop_settings
  add column per_kg_pkr int not null default 0 check (per_kg_pkr between 0 and 100000);
grant update (per_kg_pkr) on public.shop_settings to authenticated;

-- A delivery zone is a list of cities with their own charges. Cities not in any zone use the shop settings.
create table public.shop_delivery_zones (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(name) between 2 and 60),
  cities        text[] not null default '{}' check (cardinality(cities) <= 500),
  fee_pkr       int not null check (fee_pkr between 0 and 100000),
  free_over_pkr int check (free_over_pkr is null or free_over_pkr between 1 and 100000000),
  cod_fee_pkr   int check (cod_fee_pkr is null or cod_fee_pkr between 0 and 100000),
  cod_allowed   boolean not null default true,
  per_kg_pkr    int check (per_kg_pkr is null or per_kg_pkr between 0 and 100000),
  days_en       text check (length(days_en) <= 60),
  days_ur       text check (length(days_ur) <= 60),
  sort          int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
alter table public.shop_delivery_zones enable row level security;
create policy shop_zones_read on public.shop_delivery_zones for select to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
create policy shop_zones_insert on public.shop_delivery_zones for insert to authenticated
  with check (private.has_shop_role(array['owner']));
create policy shop_zones_update on public.shop_delivery_zones for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
create policy shop_zones_delete on public.shop_delivery_zones for delete to authenticated
  using (private.has_shop_role(array['owner']));
grant select, delete on public.shop_delivery_zones to authenticated;
grant insert (name, cities, fee_pkr, free_over_pkr, cod_fee_pkr, cod_allowed, per_kg_pkr, days_en, days_ur, sort, is_active),
      update (name, cities, fee_pkr, free_over_pkr, cod_fee_pkr, cod_allowed, per_kg_pkr, days_en, days_ur, sort, is_active)
  on public.shop_delivery_zones to authenticated;

create function private.shop_city_key(p text) returns text
language sql immutable as $$ select regexp_replace(lower(trim(coalesce(p, ''))), '\s+', ' ', 'g') $$;

-- delivery for a city, an items total and a weight: {fee, cod_fee, cod_allowed, zone, days_en, days_ur}
create function private.shop_delivery(p_city text, p_sub int, p_grams int) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.shop_settings; z public.shop_delivery_zones; v_fee int; v_kg int;
begin
  select * into s from public.shop_settings;
  select * into z from public.shop_delivery_zones
   where is_active and private.shop_city_key(p_city) = any (select private.shop_city_key(c) from unnest(cities) c)
   order by sort, created_at limit 1;
  v_kg := ceil(greatest(coalesce(p_grams, 0) - 1000, 0) / 1000.0)::int;
  if z.id is not null then
    v_fee := case when z.free_over_pkr is not null and p_sub >= z.free_over_pkr then 0
                  else z.fee_pkr + v_kg * coalesce(z.per_kg_pkr, s.per_kg_pkr) end;
    return jsonb_build_object('fee', v_fee, 'cod_fee', coalesce(z.cod_fee_pkr, s.cod_fee_pkr), 'cod_allowed', z.cod_allowed,
                              'zone', z.name, 'days_en', z.days_en, 'days_ur', z.days_ur);
  end if;
  v_fee := case when s.free_shipping_over_pkr is not null and p_sub >= s.free_shipping_over_pkr then 0
                else s.shipping_fee_pkr + v_kg * s.per_kg_pkr end;
  return jsonb_build_object('fee', v_fee, 'cod_fee', s.cod_fee_pkr, 'cod_allowed', true, 'zone', null, 'days_en', null, 'days_ur', null);
end $$;

-- --------------------------------------------------------- discount codes ----
create table public.shop_discounts (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  kind             text not null check (kind in ('percent', 'fixed', 'free_shipping')),
  value            int not null default 0 check (value between 0 and 10000000),
  max_discount_pkr int check (max_discount_pkr is null or max_discount_pkr between 1 and 10000000),
  min_order_pkr    int not null default 0 check (min_order_pkr between 0 and 100000000),
  starts_at        timestamptz,
  ends_at          timestamptz,
  max_uses         int check (max_uses is null or max_uses between 1 and 1000000),
  once_per_phone   boolean not null default true,
  is_active        boolean not null default true,
  note             text check (length(note) <= 300),
  created_at       timestamptz not null default now(),
  check (kind <> 'percent' or value between 1 and 90),
  check (kind <> 'fixed' or value >= 1),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
alter table public.shop_discounts enable row level security;
create policy shop_discounts_read on public.shop_discounts for select to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
create policy shop_discounts_insert on public.shop_discounts for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_discounts_update on public.shop_discounts for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_discounts to authenticated;
grant insert (code, kind, value, max_discount_pkr, min_order_pkr, starts_at, ends_at, max_uses, once_per_phone, is_active, note),
      update (kind, value, max_discount_pkr, min_order_pkr, starts_at, ends_at, max_uses, once_per_phone, is_active, note)
  on public.shop_discounts to authenticated;

alter table public.shop_orders
  add column discount_id   uuid references public.shop_discounts (id) on delete set null,
  add column discount_code text;
create index shop_orders_discount_idx on public.shop_orders (discount_id);
grant select (discount_id, discount_code) on public.shop_orders to authenticated;

-- What a code gives for this order: {status: ok|invalid|not_started|expired|min_order|used_up|used,
-- discount_id, code, amount, free_shipping, min_order}. p_lock while placing the order.
create function private.shop_discount(p_code text, p_sub int, p_ship int, p_phone text, p_lock boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.shop_discounts; v_code text := upper(trim(coalesce(p_code, ''))); v_amt int;
begin
  if v_code = '' then return jsonb_build_object('status', 'none', 'amount', 0, 'free_shipping', false); end if;
  if p_lock then
    select * into d from public.shop_discounts where code = v_code and is_active for update;
  else
    select * into d from public.shop_discounts where code = v_code and is_active;
  end if;
  if d.id is null then return jsonb_build_object('status', 'invalid', 'amount', 0, 'free_shipping', false); end if;
  if d.starts_at is not null and d.starts_at > now() then
    return jsonb_build_object('status', 'not_started', 'amount', 0, 'free_shipping', false, 'code', d.code);
  end if;
  if d.ends_at is not null and d.ends_at <= now() then
    return jsonb_build_object('status', 'expired', 'amount', 0, 'free_shipping', false, 'code', d.code);
  end if;
  if p_sub < d.min_order_pkr then
    return jsonb_build_object('status', 'min_order', 'amount', 0, 'free_shipping', false, 'code', d.code, 'min_order', d.min_order_pkr);
  end if;
  if d.max_uses is not null and (select count(*) from public.shop_orders where discount_id = d.id and status <> 'cancelled') >= d.max_uses then
    return jsonb_build_object('status', 'used_up', 'amount', 0, 'free_shipping', false, 'code', d.code);
  end if;
  if d.once_per_phone and p_phone is not null
     and exists (select 1 from public.shop_orders where discount_id = d.id and phone = p_phone and status <> 'cancelled') then
    return jsonb_build_object('status', 'used', 'amount', 0, 'free_shipping', false, 'code', d.code);
  end if;
  v_amt := case d.kind when 'percent' then least(floor(p_sub * d.value / 100.0)::int, coalesce(d.max_discount_pkr, p_sub))
                       when 'fixed' then least(d.value, p_sub)
                       else 0 end;
  return jsonb_build_object('status', 'ok', 'discount_id', d.id, 'code', d.code, 'kind', d.kind, 'amount', v_amt,
                            'free_shipping', d.kind = 'free_shipping', 'saves', v_amt + case when d.kind = 'free_shipping' then p_ship else 0 end);
end $$;

-- ------------------------------------------------------------- pricing ----
-- items total and weight without touching stock (for the checkout preview)
create function private.shop_cart_sum(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_sub int := 0; v_grams int := 0; r record;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'product_id', '') !~ '^[0-9a-f-]{36}$'
                    or (nullif(e ->> 'variant_id', '') is not null and e ->> 'variant_id' !~ '^[0-9a-f-]{36}$')
                    or coalesce(e ->> 'qty', '') !~ '^[0-9]{1,3}$' or (e ->> 'qty')::int < 1) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for r in
    select p.id, p.is_listed, p.weight_grams, x.qty,
           private.shop_sale_price(coalesce(v.price_pkr, p.price_pkr), p.sale_percent, p.sale_starts_at, p.sale_ends_at) as price
      from (select (e ->> 'product_id')::uuid as product_id, nullif(e ->> 'variant_id', '')::uuid as variant_id,
                   sum((e ->> 'qty')::int)::int as qty from jsonb_array_elements(p_items) e group by 1, 2) x
      left join public.shop_products p on p.id = x.product_id
      left join public.shop_variants v on v.id = x.variant_id and v.product_id = x.product_id and v.is_active
  loop
    if r.id is null or not r.is_listed then raise exception 'product_unavailable' using errcode = 'P0001'; end if;
    v_sub := v_sub + r.price * r.qty;
    v_grams := v_grams + coalesce(r.weight_grams, 0) * r.qty;
  end loop;
  return jsonb_build_object('sub', v_sub, 'grams', v_grams);
end $$;

create function private.shop_order_grams(p_order uuid) returns int
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(coalesce(p.weight_grams, 0) * i.qty), 0)::int
    from public.shop_order_items i left join public.shop_products p on p.id = i.product_id where i.order_id = p_order
$$;

-- The checkout preview: what the order will cost for this city, payment and code.
create function public.shop_quote(p_items jsonb, p_city text default null, p_payment text default 'cod',
                                  p_code text default null, p_phone text default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c jsonb; d jsonb; k jsonb; v_cod int; v_ship int; v_phone text := nullif(private.pk_phone(p_phone), '');
begin
  if length(coalesce(p_city, '')) > 60 or length(coalesce(p_code, '')) > 40 then raise exception 'invalid_input' using errcode = '22023'; end if;
  c := private.shop_cart_sum(p_items);
  d := private.shop_delivery(p_city, (c ->> 'sub')::int, (c ->> 'grams')::int);
  k := private.shop_discount(p_code, (c ->> 'sub')::int, (d ->> 'fee')::int, case when v_phone ~ '^03[0-9]{9}$' then v_phone end, false);
  v_ship := case when (k ->> 'free_shipping')::boolean then 0 else (d ->> 'fee')::int end;
  v_cod := case when coalesce(p_payment, 'cod') = 'cod' then (d ->> 'cod_fee')::int else 0 end;
  return jsonb_build_object(
    'subtotal_pkr', (c ->> 'sub')::int, 'shipping_pkr', v_ship, 'cod_fee_pkr', v_cod,
    'discount_pkr', (k ->> 'amount')::int,
    'total_pkr', (c ->> 'sub')::int + v_ship + v_cod - (k ->> 'amount')::int,
    'cod_allowed', (d ->> 'cod_allowed')::boolean, 'zone', d ->> 'zone', 'days_en', d ->> 'days_en', 'days_ur', d ->> 'days_ur',
    'code_status', k ->> 'status', 'code', k ->> 'code', 'min_order', k -> 'min_order');
end $$;

-- prices in shop_add_items now follow the timed sale
create or replace function private.shop_add_items(p_order uuid, p_items jsonb, p_staff boolean) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_sub int := 0; v_price int; v_vname text;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where jsonb_typeof(e) <> 'object'
                    or coalesce(e ->> 'product_id', '') !~ '^[0-9a-f-]{36}$'
                    or (nullif(e ->> 'variant_id', '') is not null and e ->> 'variant_id' !~ '^[0-9a-f-]{36}$')
                    or coalesce(e ->> 'qty', '') !~ '^[0-9]{1,3}$' or (e ->> 'qty')::int < 1
                    or (p_staff and nullif(e ->> 'unit_price_pkr', '') is not null and e ->> 'unit_price_pkr' !~ '^[0-9]{1,8}$')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform 1 from public.shop_products
   where id in (select (e ->> 'product_id')::uuid from jsonb_array_elements(p_items) e) order by id for update;
  perform 1 from public.shop_variants
   where id in (select nullif(e ->> 'variant_id', '')::uuid from jsonb_array_elements(p_items) e) order by id for update;

  for r in
    select p.id, p.name_en, p.sku, p.price_pkr, p.is_listed, p.max_per_order, p.sale_percent, p.sale_starts_at, p.sale_ends_at,
           v.id as vid, v.product_id as vpid, v.option1, v.option2, v.sku as vsku, v.price_pkr as vprice, v.is_active as vactive,
           x.variant_id as want_variant, x.qty as want, x.price as given, coalesce(c.avg_unit_cost, 0) as cost,
           exists (select 1 from public.shop_variants w where w.product_id = x.product_id) as has_options
      from (select (e ->> 'product_id')::uuid as product_id, nullif(e ->> 'variant_id', '')::uuid as variant_id,
                   case when p_staff then nullif(e ->> 'unit_price_pkr', '')::int end as price, sum((e ->> 'qty')::int)::int as qty
              from jsonb_array_elements(p_items) e group by 1, 2, 3) x
      left join public.shop_products p on p.id = x.product_id
      left join public.shop_variants v on v.id = x.variant_id
      left join public.shop_product_costs c on c.product_id = x.product_id
     order by x.product_id, x.variant_id
  loop
    if r.id is null or (not r.is_listed and not p_staff) then
      raise exception 'product_unavailable' using errcode = 'P0001', hint = coalesce(r.name_en, '');
    end if;
    if r.has_options and r.vid is null then
      raise exception 'choose_option' using errcode = 'P0001', hint = r.name_en;
    end if;
    if (r.want_variant is not null and r.vid is null)
       or (r.vid is not null and (r.vpid <> r.id or (not r.vactive and not p_staff))) then
      raise exception 'product_unavailable' using errcode = 'P0001', hint = r.name_en;
    end if;
    if not p_staff and r.want > r.max_per_order then
      raise exception 'invalid_input' using errcode = '22023', hint = r.name_en;
    end if;
    if r.vid is not null then
      update public.shop_variants set stock = stock - r.want where id = r.vid and stock >= r.want;
    else
      update public.shop_products set stock = stock - r.want where id = r.id and stock >= r.want;
    end if;
    if not found then raise exception 'out_of_stock' using errcode = 'P0001', hint = r.name_en; end if;
    v_price := coalesce(r.given, private.shop_sale_price(coalesce(r.vprice, r.price_pkr), r.sale_percent, r.sale_starts_at, r.sale_ends_at));
    v_vname := case when r.vid is not null then concat_ws(' / ', r.option1, r.option2) end;
    insert into public.shop_order_items (order_id, product_id, variant_id, name, variant_name, sku, unit_price_pkr, qty, unit_cost)
    values (p_order, r.id, r.vid, r.name_en, v_vname, coalesce(r.vsku, r.sku), v_price, r.want, r.cost);
    insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, order_id, actor_id)
    values (r.id, r.vid, 'sale', -r.want, r.cost, p_order, auth.uid());
    v_sub := v_sub + v_price * r.want;
  end loop;
  return v_sub;
end $$;

-- the website order now uses delivery zones and discount codes
drop function public.shop_place_order(jsonb, jsonb, text);
create function public.shop_place_order(p_items jsonb, p_customer jsonb, p_payment text default 'cod', p_code text default null)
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
                                  city, address, customer_note, subtotal_pkr, total_pkr, ip)
  values ('ZS-' || nextval('public.shop_order_no_seq'), encode(extensions.gen_random_bytes(12), 'hex'), auth.uid(), v_customer,
          p_payment, v_name, v_phone, v_alt, v_city, v_addr, v_note, 0, 0, v_ip)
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
  perform private.shop_event(v_order.id, 'pending');
  return private.shop_order_json(v_order);
end $$;
grant execute on function public.shop_place_order(jsonb, jsonb, text, text), public.shop_quote(jsonb, text, text, text, text)
  to anon, authenticated;

-- staff orders without a typed delivery charge use the delivery zones too
create or replace function public.shop_admin_create_order(
  p_items jsonb, p_customer jsonb, p_source text default 'whatsapp', p_shipping_pkr int default null,
  p_discount_pkr int default 0, p_payment text default 'cod', p_paid boolean default false,
  p_status text default 'confirmed', p_exchange_for uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_phone text := private.pk_phone(p_customer ->> 'phone');
  v_alt text := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
  v_name text := trim(coalesce(p_customer ->> 'name', ''));
  v_city text := trim(coalesce(p_customer ->> 'city', ''));
  v_addr text := trim(coalesce(p_customer ->> 'address', ''));
  v_note text := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
  v_order public.shop_orders; v_sub int; v_ship int; v_cod int := 0; v_total int; d jsonb;
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_paid and not private.has_shop_role(array['owner']) then raise exception 'not_authorized' using errcode = '42501'; end if;
  if length(v_name) not between 2 and 80 or v_phone !~ '^0[0-9]{9,12}$' or length(v_city) not between 2 and 60
     or length(v_addr) not between 10 and 300 or (v_alt is not null and v_alt !~ '^0[0-9]{9,12}$')
     or length(coalesce(v_note, '')) > 500
     or p_source is null or p_source not in ('whatsapp', 'phone', 'facebook', 'instagram', 'shop', 'exchange', 'other')
     or p_payment is null or p_payment not in ('cod', 'bank_transfer', 'easypaisa', 'jazzcash')
     or p_status is null or p_status not in ('pending', 'confirmed')
     or coalesce(p_shipping_pkr, 0) not between 0 and 100000 or coalesce(p_discount_pkr, 0) not between 0 and 10000000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_exchange_for is not null and not exists (select 1 from public.shop_orders where id = p_exchange_for) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  insert into public.shop_orders (order_no, access_token, customer_id, payment_method, customer_name, phone, phone_alt,
                                  city, address, customer_note, subtotal_pkr, total_pkr, source, status, confirmed_at,
                                  exchange_for_order_id, created_by)
  values ('ZS-' || nextval('public.shop_order_no_seq'), encode(extensions.gen_random_bytes(12), 'hex'),
          private.shop_customer_for(v_phone, v_name, v_city, v_addr, true), p_payment, v_name, v_phone, v_alt, v_city,
          v_addr, v_note, 0, 0, case when p_exchange_for is not null then 'exchange' else p_source end, p_status,
          case when p_status = 'confirmed' then now() end, p_exchange_for, auth.uid())
  returning * into v_order;

  v_sub := private.shop_add_items(v_order.id, p_items, true);
  d := private.shop_delivery(v_city, v_sub, private.shop_order_grams(v_order.id));
  v_ship := coalesce(p_shipping_pkr, (d ->> 'fee')::int);
  if p_payment = 'cod' and not p_paid then v_cod := (d ->> 'cod_fee')::int; end if;
  v_total := v_sub + v_ship + v_cod - coalesce(p_discount_pkr, 0);
  if v_total < 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'The discount is bigger than the order.'; end if;
  update public.shop_orders
     set subtotal_pkr = v_sub, shipping_pkr = v_ship, cod_fee_pkr = v_cod, discount_pkr = coalesce(p_discount_pkr, 0),
         total_pkr = v_total,
         payment_status = case when p_paid then 'paid' else 'unpaid' end, paid_at = case when p_paid then now() end
   where id = v_order.id
  returning * into v_order;
  if p_exchange_for is not null then
    update public.shop_returns set exchange_order_id = v_order.id
     where id = (select id from public.shop_returns where order_id = p_exchange_for and kind = 'exchange' and exchange_order_id is null
                  order by created_at desc limit 1);
  end if;
  perform private.shop_event(v_order.id, 'pending', 'added by staff (' || v_order.source || ')');
  if p_status = 'confirmed' then perform private.shop_event(v_order.id, 'confirmed'); end if;
  perform private.log_audit('shop_order_created', 'shop_order', v_order.order_no, jsonb_build_object('source', v_order.source));
  return jsonb_build_object('id', v_order.id, 'order_no', v_order.order_no, 'total_pkr', v_order.total_pkr);
end $$;

-- ------------------------------------------------- suppliers & purchases ----
create table public.shop_suppliers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 2 and 80),
  phone      text check (phone is null or phone ~ '^[0-9+ -]{7,20}$'),
  city       text check (length(city) <= 60),
  address    text check (length(address) <= 300),
  notes      text check (length(notes) <= 1000),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.shop_suppliers enable row level security;
create policy shop_suppliers_read on public.shop_suppliers for select to authenticated using (private.has_shop_role(array['owner']));
create policy shop_suppliers_insert on public.shop_suppliers for insert to authenticated with check (private.has_shop_role(array['owner']));
create policy shop_suppliers_update on public.shop_suppliers for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
grant select on public.shop_suppliers to authenticated;
grant insert (name, phone, city, address, notes, is_active), update (name, phone, city, address, notes, is_active)
  on public.shop_suppliers to authenticated;

create sequence public.shop_po_no_seq start 1001;
create table public.shop_purchase_orders (
  id          uuid primary key default gen_random_uuid(),
  po_no       text not null unique,
  supplier_id uuid not null references public.shop_suppliers (id),
  status      text not null default 'draft' check (status in ('draft', 'ordered', 'part_received', 'received', 'cancelled')),
  ordered_on  date not null default current_date,
  expected_on date,
  freight_pkr int not null default 0 check (freight_pkr between 0 and 100000000),
  other_pkr   int not null default 0 check (other_pkr between 0 and 100000000),
  note        text check (length(note) <= 500),
  actor_id    uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index shop_po_supplier_idx on public.shop_purchase_orders (supplier_id, created_at desc);
create table public.shop_po_items (
  id           uuid primary key default gen_random_uuid(),
  po_id        uuid not null references public.shop_purchase_orders (id) on delete cascade,
  product_id   uuid not null references public.shop_products (id),
  variant_id   uuid references public.shop_variants (id),
  qty          int not null check (qty between 1 and 100000),
  received_qty int not null default 0 check (received_qty >= 0),
  unit_cost    numeric(12, 2) not null check (unit_cost >= 0),
  check (received_qty <= qty)
);
create index shop_po_items_po_idx on public.shop_po_items (po_id);
create index shop_po_items_product_idx on public.shop_po_items (product_id);
create index shop_po_items_variant_idx on public.shop_po_items (variant_id);
create table public.shop_supplier_payments (
  id          uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.shop_suppliers (id),
  po_id       uuid references public.shop_purchase_orders (id) on delete set null,
  paid_on     date not null,
  amount_pkr  int not null check (amount_pkr between 1 and 100000000),
  account     text not null check (account in ('bank', 'cash', 'easypaisa', 'jazzcash', 'other')),
  reference   text check (length(reference) <= 80),
  note        text check (length(note) <= 300),
  actor_id    uuid,
  created_at  timestamptz not null default now()
);
create index shop_supplier_payments_supplier_idx on public.shop_supplier_payments (supplier_id, paid_on desc);
create index shop_supplier_payments_po_idx on public.shop_supplier_payments (po_id);
alter table public.shop_purchase_orders enable row level security;
alter table public.shop_po_items enable row level security;
alter table public.shop_supplier_payments enable row level security;
create policy shop_po_read on public.shop_purchase_orders for select to authenticated using (private.has_shop_role(array['owner']));
create policy shop_po_items_read on public.shop_po_items for select to authenticated using (private.has_shop_role(array['owner']));
create policy shop_supplier_payments_read on public.shop_supplier_payments for select to authenticated using (private.has_shop_role(array['owner']));
grant select on public.shop_purchase_orders, public.shop_po_items, public.shop_supplier_payments to authenticated;

-- what the shop owes for a purchase order so far: goods received plus their share of freight and other costs
create function private.shop_po_value(p_po uuid) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(i.received_qty * i.unit_cost), 0)
       + case when coalesce(sum(i.qty * i.unit_cost), 0) > 0
              then (po.freight_pkr + po.other_pkr) * coalesce(sum(i.received_qty * i.unit_cost), 0) / sum(i.qty * i.unit_cost)
              when coalesce(sum(i.qty), 0) > 0 then (po.freight_pkr + po.other_pkr) * coalesce(sum(i.received_qty), 0)::numeric / sum(i.qty)
              else 0 end
    from public.shop_purchase_orders po left join public.shop_po_items i on i.po_id = po.id
   where po.id = p_po and po.status <> 'cancelled'
   group by po.id, po.freight_pkr, po.other_pkr
$$;

-- create or change a purchase order (only before anything has been received)
create function public.shop_admin_save_po(
  p_id uuid, p_supplier uuid, p_items jsonb, p_status text default 'ordered', p_ordered_on date default null,
  p_expected_on date default null, p_freight_pkr int default 0, p_other_pkr int default 0, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare po public.shop_purchase_orders; e jsonb;
begin
  perform private.require_shop(array['owner']);
  if p_supplier is null or not exists (select 1 from public.shop_suppliers where id = p_supplier)
     or p_status is null or p_status not in ('draft', 'ordered')
     or coalesce(p_freight_pkr, 0) not between 0 and 100000000 or coalesce(p_other_pkr, 0) not between 0 and 100000000
     or length(coalesce(p_note, '')) > 500
     or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200
     or exists (select 1 from jsonb_array_elements(p_items) x
                 where coalesce(x ->> 'product_id', '') !~ '^[0-9a-f-]{36}$'
                    or (nullif(x ->> 'variant_id', '') is not null and x ->> 'variant_id' !~ '^[0-9a-f-]{36}$')
                    or coalesce(x ->> 'qty', '') !~ '^[0-9]{1,6}$' or (x ->> 'qty')::int < 1
                    or coalesce(x ->> 'unit_cost', '') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- every product with options must name the option, and the option must belong to the product
  if exists (select 1 from jsonb_array_elements(p_items) x
              left join public.shop_products p on p.id = (x ->> 'product_id')::uuid
              left join public.shop_variants v on v.id = nullif(x ->> 'variant_id', '')::uuid
             where p.id is null
                or (nullif(x ->> 'variant_id', '') is not null and (v.id is null or v.product_id <> p.id))
                or (nullif(x ->> 'variant_id', '') is null and exists (select 1 from public.shop_variants w where w.product_id = p.id))) then
    raise exception 'choose_option' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.shop_purchase_orders (po_no, supplier_id, status, ordered_on, expected_on, freight_pkr, other_pkr, note, actor_id)
    values ('PO-' || nextval('public.shop_po_no_seq'), p_supplier, p_status, coalesce(p_ordered_on, current_date), p_expected_on,
            coalesce(p_freight_pkr, 0), coalesce(p_other_pkr, 0), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
    returning * into po;
  else
    select * into po from public.shop_purchase_orders where id = p_id for update;
    if po.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if po.status not in ('draft', 'ordered') or exists (select 1 from public.shop_po_items where po_id = po.id and received_qty > 0) then
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
    update public.shop_purchase_orders
       set supplier_id = p_supplier, status = p_status, ordered_on = coalesce(p_ordered_on, ordered_on), expected_on = p_expected_on,
           freight_pkr = coalesce(p_freight_pkr, 0), other_pkr = coalesce(p_other_pkr, 0),
           note = nullif(trim(coalesce(p_note, '')), ''), updated_at = now()
     where id = po.id returning * into po;
    delete from public.shop_po_items where po_id = po.id;
  end if;
  for e in select * from jsonb_array_elements(p_items) loop
    insert into public.shop_po_items (po_id, product_id, variant_id, qty, unit_cost)
    values (po.id, (e ->> 'product_id')::uuid, nullif(e ->> 'variant_id', '')::uuid, (e ->> 'qty')::int, (e ->> 'unit_cost')::numeric);
  end loop;
  perform private.log_audit('shop_po_saved', 'shop_po', po.po_no, jsonb_build_object('status', po.status));
  return jsonb_build_object('id', po.id, 'po_no', po.po_no);
end $$;

-- goods arrived: they go into stock with their share of the freight; p_items: [{"item_id", "qty"}]
create function public.shop_admin_receive_po(p_po uuid, p_items jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare po public.shop_purchase_orders; r record; v_total numeric; v_qty int; v_share numeric; v_sup text; v_n int := 0;
begin
  perform private.require_shop(array['owner']);
  select * into po from public.shop_purchase_orders where id = p_po for update;
  if po.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if po.status not in ('ordered', 'part_received', 'draft') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200
     or length(coalesce(p_note, '')) > 300
     or exists (select 1 from jsonb_array_elements(p_items) x
                 where coalesce(x ->> 'item_id', '') !~ '^[0-9a-f-]{36}$' or coalesce(x ->> 'qty', '') !~ '^[0-9]{1,6}$') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select coalesce(sum(qty * unit_cost), 0), coalesce(sum(qty), 0) into v_total, v_qty from public.shop_po_items where po_id = po.id;
  select name into v_sup from public.shop_suppliers where id = po.supplier_id;
  for r in
    select i.*, x.qty as got
      from public.shop_po_items i
      join (select (e ->> 'item_id')::uuid as id, sum((e ->> 'qty')::int)::int as qty from jsonb_array_elements(p_items) e group by 1) x
        on x.id = i.id
     where i.po_id = po.id and x.qty > 0
     order by i.id for update of i
  loop
    if r.received_qty + r.got > r.qty then raise exception 'invalid_input' using errcode = '22023', hint = 'More than was ordered.'; end if;
    -- this line's share of freight + other costs, by value (or by pieces if everything was free)
    v_share := case when v_total > 0 then (po.freight_pkr + po.other_pkr) * r.unit_cost / v_total
                    else (po.freight_pkr + po.other_pkr)::numeric / greatest(v_qty, 1) end;
    perform public.shop_stock_in(r.product_id, r.got, r.unit_cost, round(v_share * r.got, 2), 0, v_sup,
                                 po.po_no || coalesce(' · ' || nullif(trim(p_note), ''), ''), r.variant_id);
    update public.shop_po_items set received_qty = received_qty + r.got where id = r.id;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'Write how many pieces arrived.'; end if;
  update public.shop_purchase_orders
     set status = case when (select bool_and(received_qty >= qty) from public.shop_po_items where po_id = po.id) then 'received' else 'part_received' end,
         updated_at = now()
   where id = po.id returning * into po;
  perform private.log_audit('shop_po_received', 'shop_po', po.po_no, jsonb_build_object('lines', v_n));
  return jsonb_build_object('status', po.status, 'value_pkr', round(private.shop_po_value(po.id)));
end $$;

create function public.shop_admin_cancel_po(p_po uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare po public.shop_purchase_orders;
begin
  perform private.require_shop(array['owner']);
  select * into po from public.shop_purchase_orders where id = p_po for update;
  if po.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if po.status not in ('draft', 'ordered') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  update public.shop_purchase_orders set status = 'cancelled', updated_at = now() where id = po.id;
  perform private.log_audit('shop_po_cancelled', 'shop_po', po.po_no, '{}'::jsonb);
end $$;

create function public.shop_admin_pay_supplier(p_supplier uuid, p_amount_pkr int, p_paid_on date, p_account text,
                                               p_po uuid default null, p_reference text default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform private.require_shop(array['owner']);
  if p_supplier is null or not exists (select 1 from public.shop_suppliers where id = p_supplier)
     or p_amount_pkr is null or p_amount_pkr not between 1 and 100000000
     or p_paid_on is null or p_paid_on > current_date + 1 or p_paid_on < current_date - 800
     or p_account is null or p_account not in ('bank', 'cash', 'easypaisa', 'jazzcash', 'other')
     or (p_po is not null and not exists (select 1 from public.shop_purchase_orders where id = p_po and supplier_id = p_supplier))
     or length(coalesce(p_reference, '')) > 80 or length(coalesce(p_note, '')) > 300 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.shop_supplier_payments (supplier_id, po_id, paid_on, amount_pkr, account, reference, note, actor_id)
  values (p_supplier, p_po, p_paid_on, p_amount_pkr, p_account, nullif(trim(coalesce(p_reference, '')), ''),
          nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_id;
  perform private.log_audit('shop_supplier_paid', 'shop_supplier', p_supplier::text, jsonb_build_object('amount', p_amount_pkr));
  return v_id;
end $$;

-- suppliers with what was bought, paid and is still owed
create function public.shop_admin_suppliers() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner']);
  return coalesce((select jsonb_agg(x order by x.is_active desc, x.owed_pkr desc, x.name) from (
    select s.id, s.name, s.phone, s.city, s.address, s.notes, s.is_active,
           coalesce((select round(sum(private.shop_po_value(po.id))) from public.shop_purchase_orders po where po.supplier_id = s.id), 0) as bought_pkr,
           coalesce((select sum(amount_pkr) from public.shop_supplier_payments where supplier_id = s.id), 0) as paid_pkr,
           coalesce((select round(sum(private.shop_po_value(po.id))) from public.shop_purchase_orders po where po.supplier_id = s.id), 0)
             - coalesce((select sum(amount_pkr) from public.shop_supplier_payments where supplier_id = s.id), 0) as owed_pkr,
           (select count(*) from public.shop_purchase_orders po where po.supplier_id = s.id and po.status in ('draft', 'ordered', 'part_received')) as open_pos
      from public.shop_suppliers s) x), '[]'::jsonb);
end $$;

-- purchase orders with their totals
create function public.shop_admin_pos(p_supplier uuid default null, p_open_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner']);
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select po.id, po.po_no, po.status, po.ordered_on, po.expected_on, po.freight_pkr, po.other_pkr, po.note, po.created_at,
           po.supplier_id, s.name as supplier,
           (select coalesce(sum(qty), 0) from public.shop_po_items where po_id = po.id) as pieces,
           (select coalesce(sum(received_qty), 0) from public.shop_po_items where po_id = po.id) as received,
           (select round(coalesce(sum(qty * unit_cost), 0)) from public.shop_po_items where po_id = po.id) + po.freight_pkr + po.other_pkr as total_pkr,
           coalesce(round(private.shop_po_value(po.id)), 0) as received_value_pkr,
           (select coalesce(sum(amount_pkr), 0) from public.shop_supplier_payments where po_id = po.id) as paid_pkr
      from public.shop_purchase_orders po join public.shop_suppliers s on s.id = po.supplier_id
     where (p_supplier is null or po.supplier_id = p_supplier)
       and (not coalesce(p_open_only, false) or po.status in ('draft', 'ordered', 'part_received'))
     order by po.created_at desc limit 300) x), '[]'::jsonb);
end $$;

-- ------------------------------------------------------------ stock tools ----
alter table public.shop_stock_moves drop constraint shop_stock_moves_kind_check;
alter table public.shop_stock_moves add constraint shop_stock_moves_kind_check
  check (kind in ('purchase', 'sale', 'restock', 'adjust', 'return', 'edit', 'count'));

-- One row per product, or per option for products with options: stock, sales speed, value (owner only).
create function public.shop_admin_stock_report() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_owner boolean; v_low int;
begin
  perform private.require_shop(array['owner', 'manager']);
  v_owner := private.has_shop_role(array['owner']);
  select low_stock_at into v_low from public.shop_settings;
  return coalesce((select jsonb_agg(x order by x.name, x.option) from (
    select p.id as product_id, v.id as variant_id, p.name_en as name, p.slug,
           case when v.id is not null then concat_ws(' / ', v.option1, v.option2) end as option,
           coalesce(v.sku, p.sku) as sku, p.is_listed, coalesce(v.is_active, true) as is_active,
           coalesce(v.stock, p.stock) as stock,
           coalesce(p.reorder_level, v_low) as reorder_level,
           (select coalesce(-sum(m.qty), 0) from public.shop_stock_moves m
             where m.product_id = p.id and m.kind = 'sale' and m.variant_id is not distinct from v.id
               and m.created_at > now() - interval '30 days') as sold_30,
           (select coalesce(-sum(m.qty), 0) from public.shop_stock_moves m
             where m.product_id = p.id and m.kind = 'sale' and m.variant_id is not distinct from v.id
               and m.created_at > now() - interval '90 days') as sold_90,
           (select max(m.created_at) from public.shop_stock_moves m
             where m.product_id = p.id and m.kind = 'sale' and m.variant_id is not distinct from v.id) as last_sold_at,
           (select min(m.created_at) from public.shop_stock_moves m
             where m.product_id = p.id and m.kind = 'purchase' and m.variant_id is not distinct from v.id) as first_in_at,
           case when v_owner then round(coalesce(v.stock, p.stock) * coalesce(c.avg_unit_cost, 0)) end as value_pkr,
           (select coalesce(sum(i.qty - i.received_qty), 0) from public.shop_po_items i join public.shop_purchase_orders po on po.id = i.po_id
             where i.product_id = p.id and i.variant_id is not distinct from v.id and po.status in ('ordered', 'part_received')) as on_order
      from public.shop_products p
      left join public.shop_variants v on v.product_id = p.id
      left join public.shop_product_costs c on c.product_id = p.id
     where v.id is not null or not exists (select 1 from public.shop_variants w where w.product_id = p.id)) x), '[]'::jsonb);
end $$;

-- A stock count: set what is really on the shelf; the differences are saved as 'count' moves.
-- p_lines: [{"product_id", "variant_id"?, "counted"}]
create function public.shop_admin_stock_count(p_lines jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e jsonb; v_pid uuid; v_vid uuid; v_new int; v_old int; v_changed int := 0; v_units int := 0;
begin
  perform private.require_shop(array['owner', 'manager']);
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 2000
     or length(coalesce(p_note, '')) > 300
     or exists (select 1 from jsonb_array_elements(p_lines) x
                 where coalesce(x ->> 'product_id', '') !~ '^[0-9a-f-]{36}$'
                    or (nullif(x ->> 'variant_id', '') is not null and x ->> 'variant_id' !~ '^[0-9a-f-]{36}$')
                    or coalesce(x ->> 'counted', '') !~ '^[0-9]{1,6}$') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform 1 from public.shop_products
   where id in (select (x ->> 'product_id')::uuid from jsonb_array_elements(p_lines) x) order by id for update;
  for e in select * from jsonb_array_elements(p_lines) loop
    v_pid := (e ->> 'product_id')::uuid; v_vid := nullif(e ->> 'variant_id', '')::uuid; v_new := (e ->> 'counted')::int;
    if v_vid is not null then
      select stock into v_old from public.shop_variants where id = v_vid and product_id = v_pid for update;
    elsif exists (select 1 from public.shop_variants where product_id = v_pid) then
      raise exception 'choose_option' using errcode = 'P0001';
    else
      select stock into v_old from public.shop_products where id = v_pid;
    end if;
    if v_old is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if v_new <> v_old then
      if v_vid is not null then
        update public.shop_variants set stock = v_new where id = v_vid;
      else
        update public.shop_products set stock = v_new, updated_at = now() where id = v_pid;
      end if;
      insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, note, actor_id)
      values (v_pid, v_vid, 'count', v_new - v_old, (select avg_unit_cost from public.shop_product_costs where product_id = v_pid),
              coalesce(nullif(trim(p_note), ''), 'stock count'), auth.uid());
      v_changed := v_changed + 1; v_units := v_units + (v_new - v_old);
    end if;
  end loop;
  perform private.log_audit('shop_stock_count', 'shop_stock', null, jsonb_build_object('lines', jsonb_array_length(p_lines), 'changed', v_changed));
  return jsonb_build_object('checked', jsonb_array_length(p_lines), 'changed', v_changed, 'units_change', v_units);
end $$;

-- Update prices / listing from a spreadsheet, matched by SKU (product or option).
-- p_rows: [{"sku", "price_pkr"?, "compare_at_pkr"?, "is_listed"?}]; empty compare_at clears it.
create function public.shop_admin_import_prices(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e jsonb; v_sku text; v_done int := 0; v_missing jsonb := '[]'::jsonb; v_hit boolean;
begin
  perform private.require_shop(array['owner', 'manager']);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000
     or exists (select 1 from jsonb_array_elements(p_rows) x
                 where length(coalesce(x ->> 'sku', '')) not between 1 and 40
                    or (x ? 'price_pkr' and coalesce(x ->> 'price_pkr', '') !~ '^[0-9]{1,8}$')
                    or (x ? 'compare_at_pkr' and coalesce(x ->> 'compare_at_pkr', '') !~ '^[0-9]{0,8}$')
                    or (x ? 'is_listed' and jsonb_typeof(x -> 'is_listed') <> 'boolean')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(p_rows) loop
    v_sku := trim(e ->> 'sku'); v_hit := false;
    update public.shop_products set
      price_pkr = case when e ? 'price_pkr' then (e ->> 'price_pkr')::int else price_pkr end,
      compare_at_pkr = case when e ? 'compare_at_pkr' then nullif(nullif(e ->> 'compare_at_pkr', ''), '0')::int else compare_at_pkr end,
      is_listed = case when e ? 'is_listed' then (e ->> 'is_listed')::boolean else is_listed end,
      updated_at = now()
     where sku = v_sku;
    v_hit := found;
    if not v_hit then
      update public.shop_variants set
        price_pkr = case when e ? 'price_pkr' then (e ->> 'price_pkr')::int else price_pkr end,
        compare_at_pkr = case when e ? 'compare_at_pkr' then nullif(nullif(e ->> 'compare_at_pkr', ''), '0')::int else compare_at_pkr end,
        is_active = case when e ? 'is_listed' then (e ->> 'is_listed')::boolean else is_active end
       where sku = v_sku;
      v_hit := found;
    end if;
    if v_hit then v_done := v_done + 1; else v_missing := v_missing || to_jsonb(v_sku); end if;
  end loop;
  perform private.log_audit('shop_price_import', 'shop_product', null, jsonb_build_object('updated', v_done));
  return jsonb_build_object('updated', v_done, 'not_found', v_missing);
end $$;

-- discount code list with how often each was used
create function public.shop_admin_discounts() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner', 'manager']);
  return coalesce((select jsonb_agg(x order by x.is_active desc, x.created_at desc) from (
    select d.*, (select count(*) from public.shop_orders o where o.discount_id = d.id and o.status <> 'cancelled') as uses,
           (select coalesce(sum(o.discount_pkr), 0) from public.shop_orders o where o.discount_id = d.id and o.status not in ('cancelled', 'returned')) as given_pkr,
           (select coalesce(sum(o.total_pkr), 0) from public.shop_orders o where o.discount_id = d.id and o.status not in ('cancelled', 'returned')) as sales_pkr
      from public.shop_discounts d) x), '[]'::jsonb);
end $$;

-- the dashboard's low-stock list uses each product's own reorder level
create or replace function public.shop_admin_dashboard() returns jsonb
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
                          where status in ('shipped', 'delivered') and payment_method = 'cod' and payment_status = 'unpaid') end,
    'products_listed', (select count(*) from public.shop_products where is_listed),
    'low_stock', (select coalesce(jsonb_agg(x order by x.stock), '[]'::jsonb) from (
                    select p.id, p.name_en || coalesce(' (' || nullif(concat_ws(' / ', v.option1, v.option2), '') || ')', '') as name,
                           coalesce(v.stock, p.stock) as stock
                      from public.shop_products p
                      left join public.shop_variants v on v.product_id = p.id and v.is_active
                     where p.is_listed and coalesce(v.stock, p.stock) <= coalesce(p.reorder_level, v_low)
                       and (v.id is not null or not exists (select 1 from public.shop_variants w where w.product_id = p.id))
                     order by 3 limit 20) x),
    'open_pos', case when v_owner then (select count(*) from public.shop_purchase_orders where status in ('ordered', 'part_received')) end
  );
end $$;

-- ------------------------------------------------------------- grants ----
revoke all on function public.shop_admin_save_po(uuid, uuid, jsonb, text, date, date, int, int, text),
  public.shop_admin_receive_po(uuid, jsonb, text), public.shop_admin_cancel_po(uuid),
  public.shop_admin_pay_supplier(uuid, int, date, text, uuid, text, text),
  public.shop_admin_suppliers(), public.shop_admin_pos(uuid, boolean),
  public.shop_admin_stock_report(), public.shop_admin_stock_count(jsonb, text), public.shop_admin_import_prices(jsonb),
  public.shop_admin_discounts() from public, anon;
grant execute on function public.shop_admin_save_po(uuid, uuid, jsonb, text, date, date, int, int, text),
  public.shop_admin_receive_po(uuid, jsonb, text), public.shop_admin_cancel_po(uuid),
  public.shop_admin_pay_supplier(uuid, int, date, text, uuid, text, text),
  public.shop_admin_suppliers(), public.shop_admin_pos(uuid, boolean),
  public.shop_admin_stock_report(), public.shop_admin_stock_count(jsonb, text), public.shop_admin_import_prices(jsonb),
  public.shop_admin_discounts() to authenticated;
revoke all on function private.shop_delivery(text, int, int), private.shop_discount(text, int, int, text, boolean),
  private.shop_cart_sum(jsonb), private.shop_order_grams(uuid), private.shop_po_value(uuid),
  private.shop_sale_price(int, int, timestamptz, timestamptz), private.shop_city_key(text)
  from public, anon, authenticated;
