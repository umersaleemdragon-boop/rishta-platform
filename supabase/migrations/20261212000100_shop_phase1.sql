-- Shop phase 1: product options (size / colour), customers, manual and edited orders, bulk actions,
-- WhatsApp message templates, returns and exchanges, and courier cash settlements.
--
-- Money rules that change here:
-- * Cash on delivery sent with an outside courier is only marked paid when the courier pays us
--   (a settlement). Own delivery is still marked paid when delivered.
-- * Totals now subtract the order discount (manual orders can carry one).
-- * Accounts take returns into account: refunds, return courier charges, damaged returns.

-- ------------------------------------------------------------- settings ----
alter table public.shop_settings
  add column business_name    text not null default 'Zaujyn Shop' check (length(business_name) between 2 and 80),
  add column business_phone   text check (business_phone is null or business_phone ~ '^[0-9+ -]{7,20}$'),
  add column business_address text check (length(business_address) <= 300),
  add column invoice_note     text check (length(invoice_note) <= 500);
grant update (business_name, business_phone, business_address, invoice_note) on public.shop_settings to authenticated;

-- -------------------------------------------------------------- options ----
alter table public.shop_products
  add column option1_name text check (length(option1_name) between 1 and 30),
  add column option2_name text check (length(option2_name) between 1 and 30);
grant insert (option1_name, option2_name), update (option1_name, option2_name) on public.shop_products to authenticated;

-- One row per sellable choice, e.g. "Red / Medium". When a product has options, its stock is the sum of
-- its active options' stock (kept by a trigger) and every sale must name the option.
create table public.shop_variants (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.shop_products (id) on delete cascade,
  option1        text not null check (length(option1) between 1 and 40),
  option2        text check (length(option2) between 1 and 40),
  sku            text unique check (length(sku) <= 40),
  price_pkr      int check (price_pkr is null or price_pkr between 0 and 10000000),
  compare_at_pkr int check (compare_at_pkr is null or compare_at_pkr between 1 and 10000000),
  stock          int not null default 0 check (stock >= 0),
  image_id       uuid references public.shop_product_images (id) on delete set null,
  sort           int not null default 0,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  unique nulls not distinct (product_id, option1, option2)
);
create index shop_variants_product_idx on public.shop_variants (product_id, sort);
create index shop_variants_image_idx on public.shop_variants (image_id);
alter table public.shop_variants enable row level security;
create policy shop_variants_anon_read on public.shop_variants for select to anon
  using (is_active and exists (select 1 from public.shop_products p where p.id = product_id and p.is_listed));
create policy shop_variants_read on public.shop_variants for select to authenticated
  using ((is_active and exists (select 1 from public.shop_products p where p.id = product_id and p.is_listed))
         or private.has_shop_role(array['owner', 'manager', 'packer']));
create policy shop_variants_insert on public.shop_variants for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_variants_update on public.shop_variants for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
create policy shop_variants_delete on public.shop_variants for delete to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_variants to anon, authenticated;
grant insert (product_id, option1, option2, sku, price_pkr, compare_at_pkr, image_id, sort, is_active),
      update (option1, option2, sku, price_pkr, compare_at_pkr, image_id, sort, is_active),
      delete on public.shop_variants to authenticated;

create function private.shop_variant_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    -- the first option takes over the stock the product already had, so nothing is lost
    if new.stock = 0 and not exists (select 1 from public.shop_variants where product_id = new.product_id) then
      new.stock := coalesce((select stock from public.shop_products where id = new.product_id), 0);
    end if;
    return new;
  end if;
  -- an option that still has stock can only be hidden, not deleted (unless the whole product is deleted)
  if old.stock > 0 and exists (select 1 from public.shop_products where id = old.product_id) then
    raise exception 'invalid_state' using errcode = 'P0001', hint = 'option_has_stock';
  end if;
  return old;
end $$;
create trigger shop_variant_guard before insert or delete on public.shop_variants
  for each row execute function private.shop_variant_guard();

create function private.shop_variant_sync() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_pid uuid := coalesce(new.product_id, old.product_id);
begin
  update public.shop_products
     set stock = coalesce((select sum(stock) from public.shop_variants where product_id = v_pid and is_active), 0)
   where id = v_pid;
  return null;
end $$;
create trigger shop_variant_sync after insert or delete or update of stock, is_active on public.shop_variants
  for each row execute function private.shop_variant_sync();

-- all units on hand, including hidden options (for stock value and average cost)
create function private.shop_units(p_product uuid) returns int
language sql stable security definer set search_path = public, pg_temp as $$
  select case when exists (select 1 from public.shop_variants where product_id = p_product)
              then (select coalesce(sum(stock), 0)::int from public.shop_variants where product_id = p_product)
              else (select stock from public.shop_products where id = p_product) end
$$;

-- put units back on the shelf: on the option they came from, else the first option, else the product
create function private.shop_put_back(p_product uuid, p_variant uuid, p_qty int) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid := p_variant;
begin
  if v is not null and not exists (select 1 from public.shop_variants where id = v and product_id = p_product) then v := null; end if;
  if v is null then
    select id into v from public.shop_variants where product_id = p_product order by is_active desc, sort, created_at limit 1;
  end if;
  if v is not null then
    update public.shop_variants set stock = stock + p_qty where id = v;
  else
    update public.shop_products set stock = stock + p_qty where id = p_product;
  end if;
  return v;
end $$;

alter table public.shop_order_items
  add column variant_id   uuid references public.shop_variants (id) on delete set null deferrable initially deferred,
  add column variant_name text,
  add column returned_qty int not null default 0 check (returned_qty >= 0);
alter table public.shop_order_items add constraint shop_order_items_returned_check check (returned_qty <= qty);
create index shop_order_items_variant_idx on public.shop_order_items (variant_id);
grant select (variant_id, variant_name, returned_qty) on public.shop_order_items to authenticated;

alter table public.shop_stock_moves add column variant_id uuid references public.shop_variants (id) on delete set null deferrable initially deferred;
create index shop_stock_moves_variant_idx on public.shop_stock_moves (variant_id);
alter table public.shop_stock_moves drop constraint shop_stock_moves_kind_check;
alter table public.shop_stock_moves add constraint shop_stock_moves_kind_check
  check (kind in ('purchase', 'sale', 'restock', 'adjust', 'return', 'edit'));

-- ------------------------------------------------------------ customers ----
create table public.shop_customers (
  id           uuid primary key default gen_random_uuid(),
  phone        text not null unique check (phone ~ '^[0-9]{10,13}$'),
  name         text not null check (length(name) between 1 and 80),
  city         text check (length(city) <= 60),
  address      text check (length(address) <= 300),
  notes        text check (length(notes) <= 2000),
  tags         text[] not null default '{}' check (cardinality(tags) <= 20),
  is_blocked   boolean not null default false,
  block_reason text check (length(block_reason) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.shop_customers enable row level security;
create policy shop_customers_read on public.shop_customers for select to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
create policy shop_customers_update on public.shop_customers for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_customers to authenticated;
grant update (name, notes, tags, is_blocked, block_reason, updated_at) on public.shop_customers to authenticated;

alter table public.shop_orders
  add column customer_id           uuid references public.shop_customers (id) on delete set null,
  add column source                text not null default 'website'
                                   check (source in ('website', 'whatsapp', 'phone', 'facebook', 'instagram', 'shop', 'exchange', 'other')),
  add column exchange_for_order_id uuid references public.shop_orders (id) on delete set null,
  add column created_by            uuid;
create index shop_orders_customer_idx on public.shop_orders (customer_id, created_at desc);
create index shop_orders_exchange_idx on public.shop_orders (exchange_for_order_id);
create index shop_orders_courier_unpaid_idx on public.shop_orders (courier, status) where payment_status = 'unpaid';
grant select (customer_id, source, exchange_for_order_id, created_by) on public.shop_orders to authenticated;

-- existing orders: one customer per phone number (latest details win)
insert into public.shop_customers (phone, name, city, address, created_at)
select distinct on (phone) phone, customer_name, city, address,
       (select min(created_at) from public.shop_orders o2 where o2.phone = o.phone)
  from public.shop_orders o order by phone, created_at desc
on conflict (phone) do nothing;
update public.shop_orders o set customer_id = c.id from public.shop_customers c where c.phone = o.phone and o.customer_id is null;

-- find or add the customer for a phone number; blocked numbers cannot order from the website
create function private.shop_customer_for(p_phone text, p_name text, p_city text, p_address text, p_staff boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_blocked boolean;
begin
  select id, is_blocked into v_id, v_blocked from public.shop_customers where phone = p_phone for update;
  if v_id is null then
    insert into public.shop_customers (phone, name, city, address) values (p_phone, p_name, p_city, p_address)
    on conflict (phone) do update set updated_at = now()
    returning id, is_blocked into v_id, v_blocked;
  elsif not v_blocked then
    update public.shop_customers set name = p_name, city = p_city, address = p_address, updated_at = now() where id = v_id;
  end if;
  if v_blocked and not p_staff then raise exception 'customer_blocked' using errcode = 'P0001'; end if;
  return v_id;
end $$;

-- ----------------------------------------------------- order building ----
-- Adds the items to an order, takes them out of stock and returns the items total.
-- p_items: [{"product_id", "variant_id"?, "qty", "unit_price_pkr"? (staff only)}]
create function private.shop_add_items(p_order uuid, p_items jsonb, p_staff boolean) returns int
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
  -- lock in a fixed order so two orders for the same items cannot deadlock
  perform 1 from public.shop_products
   where id in (select (e ->> 'product_id')::uuid from jsonb_array_elements(p_items) e) order by id for update;
  perform 1 from public.shop_variants
   where id in (select nullif(e ->> 'variant_id', '')::uuid from jsonb_array_elements(p_items) e) order by id for update;

  for r in
    select p.id, p.name_en, p.sku, p.price_pkr, p.is_listed, p.max_per_order,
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
    v_price := coalesce(r.given, r.vprice, r.price_pkr);
    v_vname := case when r.vid is not null then concat_ws(' / ', r.option1, r.option2) end;
    insert into public.shop_order_items (order_id, product_id, variant_id, name, variant_name, sku, unit_price_pkr, qty, unit_cost)
    values (p_order, r.id, r.vid, r.name_en, v_vname, coalesce(r.vsku, r.sku), v_price, r.want, r.cost);
    insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, order_id, actor_id)
    values (r.id, r.vid, 'sale', -r.want, r.cost, p_order, auth.uid());
    v_sub := v_sub + v_price * r.want;
  end loop;
  return v_sub;
end $$;

drop function private.shop_restock(uuid, text);
create function private.shop_restock(p_order uuid, p_note text, p_kind text default 'restock') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v uuid;
begin
  for r in select * from public.shop_order_items where order_id = p_order and product_id is not null and qty > returned_qty loop
    v := private.shop_put_back(r.product_id, r.variant_id, r.qty - r.returned_qty);
    insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, order_id, actor_id, note)
    values (r.product_id, v, p_kind, r.qty - r.returned_qty, r.unit_cost, p_order, auth.uid(), p_note);
  end loop;
end $$;

create or replace function private.shop_order_json(o public.shop_orders) returns jsonb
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
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                         'name', i.name || coalesce(' (' || i.variant_name || ')', ''), 'qty', i.qty,
                         'unit_price_pkr', i.unit_price_pkr, 'slug', p.slug) order by i.name, i.variant_name)
                         from public.shop_order_items i left join public.shop_products p on p.id = i.product_id
                        where i.order_id = o.id), '[]'::jsonb),
    -- only the steps the customer understands; staff notes like "edited" stay inside
    'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'at', e.created_at) order by e.created_at)
                          from public.shop_order_events e
                         where e.order_id = o.id
                           and e.status in ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')), '[]'::jsonb))
$$;

-- ------------------------------------------------------- customer side ----
create or replace function public.shop_place_order(p_items jsonb, p_customer jsonb, p_payment text default 'cod') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.shop_settings; v_ip text := private.request_ip();
  v_phone text := private.pk_phone(p_customer ->> 'phone');
  v_alt text := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
  v_name text := trim(coalesce(p_customer ->> 'name', ''));
  v_city text := trim(coalesce(p_customer ->> 'city', ''));
  v_addr text := trim(coalesce(p_customer ->> 'address', ''));
  v_note text := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
  v_order public.shop_orders; v_sub int; v_ship int; v_cod int := 0; v_customer uuid;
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

  v_customer := private.shop_customer_for(v_phone, v_name, v_city, v_addr, false);

  -- fake-order protection: a few open orders per number, a few orders per day per number / connection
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
  v_ship := case when s.free_shipping_over_pkr is not null and v_sub >= s.free_shipping_over_pkr then 0 else s.shipping_fee_pkr end;
  if p_payment = 'cod' then v_cod := s.cod_fee_pkr; end if;
  update public.shop_orders
     set subtotal_pkr = v_sub, shipping_pkr = v_ship, cod_fee_pkr = v_cod, total_pkr = v_sub + v_ship + v_cod
   where id = v_order.id
  returning * into v_order;
  perform private.shop_event(v_order.id, 'pending');
  return private.shop_order_json(v_order);
end $$;

-- ---------------------------------------------------------- staff side ----
-- An order taken on WhatsApp, the phone or in person. Staff may set prices, delivery and a discount.
create function public.shop_admin_create_order(
  p_items jsonb, p_customer jsonb, p_source text default 'whatsapp', p_shipping_pkr int default null,
  p_discount_pkr int default 0, p_payment text default 'cod', p_paid boolean default false,
  p_status text default 'confirmed', p_exchange_for uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.shop_settings;
  v_phone text := private.pk_phone(p_customer ->> 'phone');
  v_alt text := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
  v_name text := trim(coalesce(p_customer ->> 'name', ''));
  v_city text := trim(coalesce(p_customer ->> 'city', ''));
  v_addr text := trim(coalesce(p_customer ->> 'address', ''));
  v_note text := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
  v_order public.shop_orders; v_sub int; v_ship int; v_cod int := 0; v_total int;
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_paid and not private.has_shop_role(array['owner']) then raise exception 'not_authorized' using errcode = '42501'; end if;
  select * into s from public.shop_settings;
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
  v_ship := coalesce(p_shipping_pkr,
            case when s.free_shipping_over_pkr is not null and v_sub >= s.free_shipping_over_pkr then 0 else s.shipping_fee_pkr end);
  if p_payment = 'cod' and not p_paid then v_cod := s.cod_fee_pkr; end if;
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

-- Change an order before it is sent: items, customer details, delivery charge, discount.
create function public.shop_admin_edit_order(
  p_order uuid, p_items jsonb default null, p_customer jsonb default null,
  p_shipping_pkr int default null, p_discount_pkr int default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_sub int; v_total int; v_phone text; v_alt text; v_name text; v_city text; v_addr text; v_note text;
begin
  perform private.require_shop(array['owner', 'manager']);
  select * into o from public.shop_orders where id = p_order for update;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if o.status not in ('pending', 'confirmed', 'packed') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if coalesce(p_shipping_pkr, 0) not between 0 and 100000 or coalesce(p_discount_pkr, 0) not between 0 and 10000000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_customer is not null then
    v_phone := private.pk_phone(p_customer ->> 'phone');
    v_alt := nullif(private.pk_phone(p_customer ->> 'phone_alt'), '');
    v_name := trim(coalesce(p_customer ->> 'name', ''));
    v_city := trim(coalesce(p_customer ->> 'city', ''));
    v_addr := trim(coalesce(p_customer ->> 'address', ''));
    v_note := nullif(trim(coalesce(p_customer ->> 'note', '')), '');
    if length(v_name) not between 2 and 80 or v_phone !~ '^0[0-9]{9,12}$' or length(v_city) not between 2 and 60
       or length(v_addr) not between 10 and 300 or (v_alt is not null and v_alt !~ '^0[0-9]{9,12}$')
       or length(coalesce(v_note, '')) > 500 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    update public.shop_orders
       set customer_name = v_name, phone = v_phone, phone_alt = v_alt, city = v_city, address = v_addr, customer_note = v_note,
           customer_id = private.shop_customer_for(v_phone, v_name, v_city, v_addr, true)
     where id = o.id;
  end if;

  if p_items is not null then
    perform private.shop_restock(o.id, 'order edited', 'edit');
    delete from public.shop_order_items where order_id = o.id;
    v_sub := private.shop_add_items(o.id, p_items, true);
  else
    v_sub := o.subtotal_pkr;
  end if;

  v_total := v_sub + coalesce(p_shipping_pkr, o.shipping_pkr) + o.cod_fee_pkr - coalesce(p_discount_pkr, o.discount_pkr);
  if v_total < 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'The discount is bigger than the order.'; end if;
  update public.shop_orders
     set subtotal_pkr = v_sub, shipping_pkr = coalesce(p_shipping_pkr, shipping_pkr),
         discount_pkr = coalesce(p_discount_pkr, discount_pkr), total_pkr = v_total, updated_at = now()
   where id = o.id
  returning * into o;
  perform private.shop_event(o.id, 'edited');
  perform private.log_audit('shop_order_edited', 'shop_order', o.order_no,
    jsonb_build_object('items', p_items is not null, 'customer', p_customer is not null, 'total', o.total_pkr));
  return jsonb_build_object('order_no', o.order_no, 'total_pkr', o.total_pkr);
end $$;

-- ------------------------------------------------------------- returns ----
create table public.shop_returns (
  id                      uuid primary key default gen_random_uuid(),
  order_id                uuid not null references public.shop_orders (id) on delete cascade,
  kind                    text not null check (kind in ('rto', 'customer_return', 'exchange')),
  reason_code             text not null check (reason_code in ('refused', 'not_reachable', 'wrong_address', 'damaged',
                                                'wrong_item', 'size_issue', 'quality', 'changed_mind', 'other')),
  note                    text check (length(note) <= 500),
  return_courier_cost_pkr int not null default 0 check (return_courier_cost_pkr between 0 and 1000000),
  refund_pkr              int not null default 0 check (refund_pkr between 0 and 100000000),
  refund_method           text check (refund_method in ('cash', 'bank_transfer', 'easypaisa', 'jazzcash')),
  exchange_order_id       uuid references public.shop_orders (id) on delete set null,
  actor_id                uuid,
  created_at              timestamptz not null default now()
);
create index shop_returns_order_idx on public.shop_returns (order_id);
create index shop_returns_created_idx on public.shop_returns (created_at desc);
create index shop_returns_exchange_idx on public.shop_returns (exchange_order_id);
alter table public.shop_returns enable row level security;
create policy shop_returns_read on public.shop_returns for select to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_returns to authenticated;

create table public.shop_return_items (
  id            bigint generated always as identity primary key,
  return_id     uuid not null references public.shop_returns (id) on delete cascade,
  order_item_id uuid not null references public.shop_order_items (id) on delete cascade,
  qty           int not null check (qty > 0),
  condition     text not null check (condition in ('restock', 'damaged')),
  unit_cost     numeric(12, 2) not null default 0   -- owner only
);
create index shop_return_items_return_idx on public.shop_return_items (return_id);
create index shop_return_items_item_idx on public.shop_return_items (order_item_id);
alter table public.shop_return_items enable row level security;
create policy shop_return_items_read on public.shop_return_items for select to authenticated
  using (private.has_shop_role(array['owner', 'manager']));
grant select (id, return_id, order_item_id, qty, condition) on public.shop_return_items to authenticated;

-- p_items: [{"item_id", "qty", "condition": "restock"|"damaged"}]; null = everything still with the customer,
-- in p_condition. A parcel that came back undelivered (rto) always brings back every item.
create function private.shop_do_return(
  p_order uuid, p_kind text, p_reason_code text, p_note text, p_items jsonb, p_condition text,
  p_return_courier_cost int, p_refund_pkr int, p_refund_method text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_ret uuid; r record; v uuid; v_left int; v_refunded int; v_full boolean;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_kind is null or p_kind not in ('rto', 'customer_return', 'exchange')
     or p_reason_code is null or p_reason_code not in ('refused', 'not_reachable', 'wrong_address', 'damaged', 'wrong_item',
                                                       'size_issue', 'quality', 'changed_mind', 'other')
     or coalesce(p_condition, 'restock') not in ('restock', 'damaged')
     or coalesce(p_return_courier_cost, 0) not between 0 and 1000000 or coalesce(p_refund_pkr, 0) < 0
     or length(coalesce(p_note, '')) > 500
     or (coalesce(p_refund_pkr, 0) > 0 and (p_refund_method is null or p_refund_method not in ('cash', 'bank_transfer', 'easypaisa', 'jazzcash'))) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (p_kind = 'rto' and o.status <> 'shipped') or (p_kind <> 'rto' and o.status <> 'delivered') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_items is not null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30
     or exists (select 1 from jsonb_array_elements(p_items) e
                 where coalesce(e ->> 'item_id', '') !~ '^[0-9a-f-]{36}$' or coalesce(e ->> 'qty', '') !~ '^[0-9]{1,3}$'
                    or (e ->> 'qty')::int < 1 or coalesce(e ->> 'condition', '') not in ('restock', 'damaged'))) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select coalesce(sum(refund_pkr), 0) into v_refunded from public.shop_returns where order_id = o.id;
  if coalesce(p_refund_pkr, 0) > 0 and (o.payment_status <> 'paid' or v_refunded + p_refund_pkr > o.total_pkr) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'The refund is more than the customer paid.';
  end if;

  insert into public.shop_returns (order_id, kind, reason_code, note, return_courier_cost_pkr, refund_pkr, refund_method, actor_id)
  values (o.id, p_kind, p_reason_code, nullif(trim(coalesce(p_note, '')), ''), coalesce(p_return_courier_cost, 0),
          coalesce(p_refund_pkr, 0), case when coalesce(p_refund_pkr, 0) > 0 then p_refund_method end, auth.uid())
  returning id into v_ret;

  for r in
    select i.*, x.qty as back, x.condition
      from public.shop_order_items i
      join (select (e ->> 'item_id')::uuid as item_id, sum((e ->> 'qty')::int)::int as qty, min(e ->> 'condition') as condition
              from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e group by 1
            union all
            select id, qty - returned_qty, coalesce(p_condition, 'restock')
              from public.shop_order_items where p_items is null and order_id = o.id and qty > returned_qty) x on x.item_id = i.id
     where i.order_id = o.id
     order by i.id
       for update of i
  loop
    if r.back > r.qty - r.returned_qty then raise exception 'invalid_input' using errcode = '22023', hint = r.name; end if;
    update public.shop_order_items set returned_qty = returned_qty + r.back where id = r.id;
    insert into public.shop_return_items (return_id, order_item_id, qty, condition, unit_cost)
    values (v_ret, r.id, r.back, r.condition, r.unit_cost);
    if r.condition = 'restock' and r.product_id is not null then
      v := private.shop_put_back(r.product_id, r.variant_id, r.back);
      insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, order_id, actor_id, note)
      values (r.product_id, v, 'return', r.back, r.unit_cost, o.id, auth.uid(), p_kind);
    end if;
  end loop;
  if not exists (select 1 from public.shop_return_items where return_id = v_ret) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Choose the items that came back.';
  end if;

  select coalesce(sum(qty - returned_qty), 0) = 0 into v_full from public.shop_order_items where order_id = o.id;
  if p_kind = 'rto' and not v_full then
    raise exception 'invalid_input' using errcode = '22023', hint = 'A parcel that came back must include all items.';
  end if;
  if v_full then
    update public.shop_orders set status = 'returned', closed_at = now(), updated_at = now(),
           cancel_reason = coalesce(nullif(trim(coalesce(p_note, '')), ''), replace(p_reason_code, '_', ' ')),
           payment_status = case when payment_status = 'paid' and v_refunded + coalesce(p_refund_pkr, 0) >= total_pkr
                                 then 'refunded' else payment_status end
     where id = o.id;
    perform private.shop_event(o.id, 'returned', nullif(trim(coalesce(p_note, '')), ''));
  else
    update public.shop_orders set updated_at = now() where id = o.id;
    perform private.shop_event(o.id, 'part_returned', nullif(trim(coalesce(p_note, '')), ''));
  end if;
  perform private.log_audit('shop_return', 'shop_order', o.order_no,
    jsonb_build_object('kind', p_kind, 'reason', p_reason_code, 'refund', coalesce(p_refund_pkr, 0)));
  select coalesce(sum(qty - returned_qty), 0) into v_left from public.shop_order_items where order_id = o.id;
  return jsonb_build_object('return_id', v_ret, 'order_returned', v_full, 'items_left', v_left);
end $$;

create function public.shop_admin_record_return(
  p_order uuid, p_kind text, p_reason_code text, p_note text default null, p_items jsonb default null,
  p_condition text default 'restock', p_return_courier_cost int default 0, p_refund_pkr int default 0,
  p_refund_method text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner', 'manager']);
  if coalesce(p_refund_pkr, 0) > 0 and not private.has_shop_role(array['owner']) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return private.shop_do_return(p_order, p_kind, p_reason_code, p_note, p_items, p_condition,
                                p_return_courier_cost, p_refund_pkr, p_refund_method);
end $$;

-- Allowed moves: pending -> confirmed|cancelled; confirmed -> packed|cancelled; packed -> shipped|cancelled;
-- shipped -> delivered|returned. Packers may only pack and ship. A return is recorded with its items
-- (shop_admin_record_return); "returned" here means the whole parcel came back.
create or replace function public.shop_admin_update_order(
  p_order uuid, p_status text default null, p_courier text default null, p_tracking text default null,
  p_courier_cost int default null, p_staff_note text default null, p_reason text default null, p_restock boolean default true
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.shop_orders; v_role text := private.shop_role(); v_courier text;
begin
  perform private.require_shop(array['owner', 'manager', 'packer']);
  select * into o from public.shop_orders where id = p_order for update;
  if o.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_courier_cost is not null and v_role = 'packer' then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_courier is not null and p_courier <> '' and not exists (select 1 from public.shop_couriers where code = p_courier) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Choose the courier.';
  end if;

  -- details first, so "ship" can use the courier given in the same call
  if p_courier is not null or p_tracking is not null or p_courier_cost is not null or p_staff_note is not null then
    update public.shop_orders set
      courier = coalesce(nullif(p_courier, ''), courier),
      tracking_no = coalesce(nullif(trim(p_tracking), ''), tracking_no),
      courier_cost_pkr = coalesce(p_courier_cost, courier_cost_pkr),
      staff_note = coalesce(p_staff_note, staff_note)
     where id = o.id
    returning * into o;
  end if;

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
    if p_status = 'shipped' and o.courier is null then
      raise exception 'invalid_input' using errcode = '22023', hint = 'Choose the courier.';
    end if;
    if p_status = 'returned' then
      perform private.shop_do_return(o.id, 'rto', 'other', p_reason, null,
                                     case when p_restock then 'restock' else 'damaged' end, 0, 0, null);
    else
      if p_status = 'cancelled' then perform private.shop_restock(o.id, 'cancelled'); end if;
      v_courier := o.courier;
      update public.shop_orders set
        status = p_status,
        confirmed_at = case when p_status = 'confirmed' then now() else confirmed_at end,
        shipped_at   = case when p_status = 'shipped' then now() else shipped_at end,
        delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
        closed_at    = case when p_status in ('delivered', 'cancelled') then now() else closed_at end,
        -- own delivery collects the cash on the doorstep; an outside courier pays us later (settlement)
        payment_status = case when p_status = 'delivered' and payment_method = 'cod' and coalesce(v_courier, 'own') = 'own'
                              then 'paid' else payment_status end,
        paid_at        = case when p_status = 'delivered' and payment_method = 'cod' and coalesce(v_courier, 'own') = 'own'
                                   and payment_status = 'unpaid' then now() else paid_at end,
        cancel_reason  = case when p_status = 'cancelled' then nullif(trim(coalesce(p_reason, '')), '') else cancel_reason end
       where id = o.id;
      perform private.shop_event(o.id, p_status, nullif(trim(coalesce(p_reason, '')), ''));
    end if;
  end if;

  update public.shop_orders set updated_at = now() where id = o.id;
  perform private.log_audit('shop_order_updated', 'shop_order', o.order_no,
    jsonb_build_object('status', p_status, 'courier', p_courier, 'tracking', p_tracking));
end $$;

-- the same step for many orders at once; each order succeeds or fails on its own
create function public.shop_admin_bulk_update(p_orders uuid[], p_status text, p_courier text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_done int := 0; v_failed jsonb := '[]'::jsonb; v_hint text;
begin
  perform private.require_shop(array['owner', 'manager', 'packer']);
  if p_orders is null or cardinality(p_orders) not between 1 and 200 or p_status is null
     or p_status not in ('confirmed', 'packed', 'shipped', 'delivered', 'cancelled') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  foreach v_id in array p_orders loop
    begin
      perform public.shop_admin_update_order(v_id, p_status, p_courier);
      v_done := v_done + 1;
    exception when others then
      get stacked diagnostics v_hint = pg_exception_hint;
      v_failed := v_failed || jsonb_build_object('order_no', (select order_no from public.shop_orders where id = v_id),
                                                 'error', sqlerrm, 'hint', nullif(v_hint, ''));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed);
end $$;

-- ------------------------------------------------- stock with options ----
drop function public.shop_stock_in(uuid, int, numeric, numeric, numeric, text, text);
create function public.shop_stock_in(
  p_product uuid, p_qty int, p_unit_cost numeric, p_freight_total numeric default 0, p_other_total numeric default 0,
  p_supplier text default null, p_note text default null, p_variant uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.shop_products; c public.shop_product_costs; v_landed numeric; v_avg numeric; v_units int;
begin
  perform private.require_shop(array['owner']);
  if p_qty is null or p_qty not between 1 and 100000 or p_unit_cost is null or p_unit_cost < 0
     or coalesce(p_freight_total, 0) < 0 or coalesce(p_other_total, 0) < 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into p from public.shop_products where id = p_product for update;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.shop_variants where product_id = p.id) then
    if p_variant is null then raise exception 'choose_option' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.shop_variants where id = p_variant and product_id = p.id) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
  elsif p_variant is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_units := private.shop_units(p.id);
  insert into public.shop_product_costs (product_id) values (p.id) on conflict do nothing;
  select * into c from public.shop_product_costs where product_id = p.id for update;
  v_landed := round(p_unit_cost + (coalesce(p_freight_total, 0) + coalesce(p_other_total, 0)) / p_qty, 2);
  v_avg := round((v_units * c.avg_unit_cost + p_qty * v_landed) / (v_units + p_qty), 2);
  if p_variant is not null then
    update public.shop_variants set stock = stock + p_qty where id = p_variant;
    update public.shop_products set updated_at = now() where id = p.id;
  else
    update public.shop_products set stock = stock + p_qty, updated_at = now() where id = p.id;
  end if;
  update public.shop_product_costs set avg_unit_cost = v_avg, last_unit_cost = p_unit_cost, last_landed = v_landed,
         supplier = coalesce(nullif(trim(p_supplier), ''), supplier), updated_at = now()
   where product_id = p.id;
  insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, freight_total, other_total, supplier, note, actor_id)
  values (p.id, p_variant, 'purchase', p_qty, p_unit_cost, coalesce(p_freight_total, 0), coalesce(p_other_total, 0),
          nullif(trim(p_supplier), ''), nullif(trim(p_note), ''), auth.uid());
  return jsonb_build_object('stock', (select stock from public.shop_products where id = p.id),
                            'landed_unit_cost', v_landed, 'avg_unit_cost', v_avg);
end $$;

drop function public.shop_adjust_stock(uuid, int, text);
create function public.shop_adjust_stock(p_product uuid, p_delta int, p_note text, p_variant uuid default null) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_stock int;
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_delta is null or p_delta = 0 or abs(p_delta) > 100000 or length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Write the reason.';
  end if;
  if exists (select 1 from public.shop_variants where product_id = p_product) then
    if p_variant is null then raise exception 'choose_option' using errcode = 'P0001'; end if;
    update public.shop_variants set stock = stock + p_delta where id = p_variant and product_id = p_product and stock + p_delta >= 0
    returning stock into v_stock;
  elsif p_variant is not null then
    raise exception 'not_found' using errcode = 'P0002';
  else
    update public.shop_products set stock = stock + p_delta, updated_at = now() where id = p_product and stock + p_delta >= 0
    returning stock into v_stock;
  end if;
  if v_stock is null then raise exception 'invalid_input' using errcode = '22023', hint = 'Stock cannot go below 0.'; end if;
  insert into public.shop_stock_moves (product_id, variant_id, kind, qty, unit_cost, note, actor_id)
  values (p_product, p_variant, 'adjust', p_delta, (select avg_unit_cost from public.shop_product_costs where product_id = p_product),
          trim(p_note), auth.uid());
  return v_stock;
end $$;

-- ------------------------------------------------- message templates ----
create table public.shop_message_templates (
  code       text primary key check (code ~ '^[a-z_]{2,30}$'),
  title      text not null check (length(title) between 2 and 60),
  body_en    text not null check (length(body_en) between 2 and 1000),
  body_ur    text check (length(body_ur) <= 1000),
  sort       int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.shop_message_templates enable row level security;
create policy shop_templates_read on public.shop_message_templates for select to authenticated
  using (private.has_shop_role(array['owner', 'manager', 'packer']));
create policy shop_templates_update on public.shop_message_templates for update to authenticated
  using (private.has_shop_role(array['owner', 'manager'])) with check (private.has_shop_role(array['owner', 'manager']));
grant select on public.shop_message_templates to authenticated;
grant update (title, body_en, body_ur, updated_at) on public.shop_message_templates to authenticated;
insert into public.shop_message_templates (code, title, sort, body_en, body_ur) values
('confirm', 'Confirm order', 1,
 E'Assalam o Alaikum {name}! Thank you for your order {order_no} from Zaujyn Shop.\n\nItems: {items}\nTotal: {total} (cash on delivery)\n\nPlease reply YES to confirm, and we will send it.',
 E'السلام علیکم {name}! زوجین شاپ سے آرڈر {order_no} کا شکریہ۔\n\nچیزیں: {items}\nکل رقم: {total} (کیش آن ڈیلیوری)\n\nتصدیق کے لیے YES لکھ کر بھیجیں، پھر ہم آرڈر روانہ کر دیں گے۔'),
('no_answer', 'Could not reach', 2,
 E'Assalam o Alaikum {name}, we called you about your Zaujyn Shop order {order_no} ({total}) but could not reach you. Please reply YES to confirm, or tell us a good time to call.',
 E'السلام علیکم {name}، ہم نے زوجین شاپ کے آرڈر {order_no} ({total}) کے لیے کال کی مگر رابطہ نہیں ہو سکا۔ تصدیق کے لیے YES لکھیں، یا کال کا مناسب وقت بتائیں۔'),
('shipped', 'Order sent', 3,
 E'Good news {name}! Your order {order_no} has been sent with {courier}.\nTracking number: {tracking}\n{tracking_url}\n\nPlease keep {total} ready for the rider.',
 E'{name}، خوشخبری! آپ کا آرڈر {order_no} {courier} کے ذریعے روانہ کر دیا گیا ہے۔\nٹریکنگ نمبر: {tracking}\n{tracking_url}\n\nبراہِ کرم رائیڈر کے لیے {total} تیار رکھیں۔'),
('delivered', 'Thank you', 4,
 E'Thank you {name} for shopping with Zaujyn Shop! We hope you like your order {order_no}. If anything is wrong, just reply here.',
 E'زوجین شاپ سے خریداری کا شکریہ {name}! امید ہے آپ کو آرڈر {order_no} پسند آیا۔ کوئی مسئلہ ہو تو یہیں جواب دیں۔');

-- ------------------------------------------------- courier settlements ----
create table public.shop_settlements (
  id                   uuid primary key default gen_random_uuid(),
  courier              text not null references public.shop_couriers (code),
  reference            text check (length(reference) <= 80),
  received_on          date not null,
  account              text not null check (account in ('bank', 'cash', 'easypaisa', 'jazzcash', 'other')),
  cod_total_pkr        int not null,
  charges_pkr          int not null default 0 check (charges_pkr >= 0),
  other_deductions_pkr int not null default 0 check (other_deductions_pkr >= 0),
  net_received_pkr     int not null check (net_received_pkr >= 0),
  note                 text check (length(note) <= 500),
  actor_id             uuid,
  created_at           timestamptz not null default now()
);
create index shop_settlements_received_idx on public.shop_settlements (received_on desc);
create index shop_settlements_courier_idx on public.shop_settlements (courier);
alter table public.shop_settlements enable row level security;
create policy shop_settlements_read on public.shop_settlements for select to authenticated
  using (private.has_shop_role(array['owner']));
grant select on public.shop_settlements to authenticated;

create table public.shop_settlement_orders (
  settlement_id      uuid not null references public.shop_settlements (id) on delete cascade,
  order_id           uuid not null unique references public.shop_orders (id) on delete cascade,
  cod_amount_pkr     int not null,
  courier_charge_pkr int,
  primary key (settlement_id, order_id)
);
alter table public.shop_settlement_orders enable row level security;
create policy shop_settlement_orders_read on public.shop_settlement_orders for select to authenticated
  using (private.has_shop_role(array['owner']));
grant select on public.shop_settlement_orders to authenticated;

-- The courier paid us for these cash-on-delivery orders. p_orders: [{"order_id", "courier_charge"?}].
-- If p_charges_pkr is given it is spread over the orders as their courier charge (unless an order has its own).
create function public.shop_admin_create_settlement(
  p_courier text, p_received_on date, p_account text, p_orders jsonb, p_charges_pkr int default 0,
  p_other_deductions_pkr int default 0, p_reference text default null, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_n int; v_cod int; v_net int; v_each int; v_extra int; r record; i int := 0; v_charge int;
        v_paid_at timestamptz := (p_received_on::timestamp + interval '12 hours') at time zone 'Asia/Karachi';
begin
  perform private.require_shop(array['owner']);
  if p_courier is null or not exists (select 1 from public.shop_couriers where code = p_courier)
     or p_received_on is null or p_received_on > current_date + 1 or p_received_on < current_date - 400
     or p_account is null or p_account not in ('bank', 'cash', 'easypaisa', 'jazzcash', 'other')
     or coalesce(p_charges_pkr, 0) not between 0 and 100000000 or coalesce(p_other_deductions_pkr, 0) not between 0 and 100000000
     or length(coalesce(p_reference, '')) > 80 or length(coalesce(p_note, '')) > 500
     or jsonb_typeof(p_orders) is distinct from 'array' or jsonb_array_length(p_orders) not between 1 and 500
     or exists (select 1 from jsonb_array_elements(p_orders) e
                 where coalesce(e ->> 'order_id', '') !~ '^[0-9a-f-]{36}$'
                    or (nullif(e ->> 'courier_charge', '') is not null and e ->> 'courier_charge' !~ '^[0-9]{1,7}$')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  perform 1 from public.shop_orders
   where id in (select (e ->> 'order_id')::uuid from jsonb_array_elements(p_orders) e) order by id for update;
  select count(*), coalesce(sum(o.total_pkr), 0) into v_n, v_cod
    from public.shop_orders o
   where o.id in (select (e ->> 'order_id')::uuid from jsonb_array_elements(p_orders) e)
     and o.courier = p_courier and o.payment_method = 'cod' and o.payment_status = 'unpaid' and o.status in ('shipped', 'delivered');
  if v_n <> (select count(distinct e ->> 'order_id') from jsonb_array_elements(p_orders) e) then
    raise exception 'invalid_input' using errcode = '22023', hint = 'Some orders are not unpaid cash orders of this courier.';
  end if;
  v_net := v_cod - coalesce(p_charges_pkr, 0) - coalesce(p_other_deductions_pkr, 0);
  if v_net < 0 then raise exception 'invalid_input' using errcode = '22023', hint = 'Charges are more than the cash collected.'; end if;

  insert into public.shop_settlements (courier, reference, received_on, account, cod_total_pkr, charges_pkr,
                                       other_deductions_pkr, net_received_pkr, note, actor_id)
  values (p_courier, nullif(trim(coalesce(p_reference, '')), ''), p_received_on, p_account, v_cod, coalesce(p_charges_pkr, 0),
          coalesce(p_other_deductions_pkr, 0), v_net, nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_id;

  v_each := coalesce(p_charges_pkr, 0) / v_n;
  v_extra := coalesce(p_charges_pkr, 0) - v_each * v_n;
  for r in
    select o.*, nullif(x.e ->> 'courier_charge', '')::int as own_charge
      from public.shop_orders o
      join (select distinct on (e ->> 'order_id') (e ->> 'order_id')::uuid as id, e from jsonb_array_elements(p_orders) e) x on x.id = o.id
     order by o.created_at
  loop
    i := i + 1;
    v_charge := coalesce(r.own_charge, case when coalesce(p_charges_pkr, 0) > 0 then v_each + case when i = 1 then v_extra else 0 end end);
    insert into public.shop_settlement_orders (settlement_id, order_id, cod_amount_pkr, courier_charge_pkr)
    values (v_id, r.id, r.total_pkr, v_charge);
    update public.shop_orders set
      payment_status = 'paid', paid_at = v_paid_at,
      status = 'delivered', delivered_at = coalesce(delivered_at, v_paid_at), closed_at = coalesce(closed_at, v_paid_at),
      courier_cost_pkr = coalesce(v_charge, courier_cost_pkr), updated_at = now()
     where id = r.id;
    if r.status = 'shipped' then perform private.shop_event(r.id, 'delivered'); end if;
    perform private.shop_event(r.id, 'paid', 'courier payment ' || coalesce(nullif(trim(p_reference), ''), p_received_on::text));
  end loop;

  -- other deductions (tax, fuel surcharge...) are a shop expense
  if coalesce(p_other_deductions_pkr, 0) > 0 then
    insert into public.shop_expenses (spent_on, category, amount_pkr, note)
    values (p_received_on, 'courier', p_other_deductions_pkr,
            left('Deducted by ' || (select name from public.shop_couriers where code = p_courier)
                 || coalesce(' (' || nullif(trim(p_reference), '') || ')', ''), 300));
  end if;
  perform private.log_audit('shop_settlement', 'shop_settlement', v_id::text,
    jsonb_build_object('courier', p_courier, 'orders', v_n, 'net', v_net));
  return jsonb_build_object('id', v_id, 'orders', v_n, 'cod_total_pkr', v_cod, 'net_received_pkr', v_net);
end $$;

-- cash still with each courier: parcels on the way and delivered but not yet paid to us
create function public.shop_admin_courier_owed() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_shop(array['owner']);
  return coalesce((select jsonb_agg(x order by x.delivered_pkr desc, x.in_transit_pkr desc) from (
    select o.courier, c.name,
           count(*) filter (where o.status = 'delivered') as delivered_orders,
           coalesce(sum(o.total_pkr) filter (where o.status = 'delivered'), 0) as delivered_pkr,
           count(*) filter (where o.status = 'shipped') as in_transit_orders,
           coalesce(sum(o.total_pkr) filter (where o.status = 'shipped'), 0) as in_transit_pkr,
           min(coalesce(o.delivered_at, o.shipped_at)) as oldest
      from public.shop_orders o join public.shop_couriers c on c.code = o.courier
     where o.payment_method = 'cod' and o.payment_status = 'unpaid' and o.status in ('shipped', 'delivered')
     group by o.courier, c.name) x), '[]'::jsonb);
end $$;

-- ------------------------------------------------------- customers list ----
-- p_filter: all | repeat (2+ delivered) | risky (a return or 2+ cancels) | blocked
create function public.shop_admin_customers(p_search text default null, p_filter text default 'all',
                                            p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_s text := nullif(trim(coalesce(p_search, '')), ''); v_d text;
begin
  perform private.require_shop(array['owner', 'manager']);
  if coalesce(p_filter, 'all') not in ('all', 'repeat', 'risky', 'blocked') or length(coalesce(v_s, '')) > 60 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_d := nullif(regexp_replace(coalesce(v_s, ''), '[^0-9]', '', 'g'), '');
  return (
    with base as (
      select c.id, c.phone, c.name, c.city, c.tags, c.is_blocked, c.block_reason, c.notes, c.created_at,
             count(o.id) as orders,
             count(o.id) filter (where o.status = 'delivered') as delivered,
             count(o.id) filter (where o.status = 'returned') as returned,
             count(o.id) filter (where o.status = 'cancelled') as cancelled,
             count(o.id) filter (where o.status in ('pending', 'confirmed', 'packed', 'shipped')) as open,
             coalesce(sum(o.total_pkr) filter (where o.status = 'delivered'), 0) as spent_pkr,
             max(o.created_at) as last_order_at
        from public.shop_customers c left join public.shop_orders o on o.customer_id = c.id
       where v_s is null or c.name ilike '%' || replace(replace(v_s, '%', ''), '_', '') || '%'
          or c.city ilike '%' || replace(replace(v_s, '%', ''), '_', '') || '%'
          or (v_d is not null and c.phone like '%' || v_d || '%')
          or v_s = any (c.tags)
       group by c.id),
    f as (select * from base
           where coalesce(p_filter, 'all') = 'all'
              or (p_filter = 'repeat' and delivered >= 2)
              or (p_filter = 'risky' and (returned >= 1 or cancelled >= 2))
              or (p_filter = 'blocked' and is_blocked))
    select jsonb_build_object(
      'total', (select count(*) from f),
      'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.last_order_at desc nulls last) from (
                 select * from f order by last_order_at desc nulls last
                  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb)));
end $$;

-- --------------------------------------------------------- return stats ----
create function public.shop_admin_return_stats(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz;
begin
  perform private.require_shop(array['owner', 'manager']);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  a := p_from::timestamp at time zone 'Asia/Karachi';
  b := (p_to + 1)::timestamp at time zone 'Asia/Karachi';
  return (
    with sent as (select o.*, exists (select 1 from public.shop_returns r where r.order_id = o.id) as had_return
                    from public.shop_orders o
                   where o.created_at >= a and o.created_at < b and o.status in ('shipped', 'delivered', 'returned')),
         rets as (select r.* from public.shop_returns r join public.shop_orders o on o.id = r.order_id
                   where r.created_at >= a and r.created_at < b)
    select jsonb_build_object(
      'sent', (select count(*) from sent),
      'returned_full', (select count(*) from sent where status = 'returned'),
      'with_return', (select count(*) from sent where had_return),
      'rto', (select count(*) from rets where kind = 'rto'),
      'customer_returns', (select count(*) from rets where kind = 'customer_return'),
      'exchanges', (select count(*) from rets where kind = 'exchange'),
      'return_courier_pkr', (select coalesce(sum(return_courier_cost_pkr), 0) from rets),
      'refunds_pkr', (select coalesce(sum(refund_pkr), 0) from rets),
      'by_reason', (select coalesce(jsonb_object_agg(reason_code, n), '{}'::jsonb)
                      from (select reason_code, count(*) n from rets group by 1) x),
      'by_city', (select coalesce(jsonb_agg(x order by x.returned desc, x.sent desc), '[]'::jsonb) from (
                    select initcap(lower(trim(city))) as city, count(*) as sent, count(*) filter (where had_return) as returned,
                           round(100.0 * count(*) filter (where had_return) / count(*)) as rate
                      from sent group by 1 order by 3 desc, 2 desc limit 20) x),
      'by_customer', (select coalesce(jsonb_agg(x order by x.returned desc), '[]'::jsonb) from (
                        select c.id, c.name, c.phone, c.is_blocked, count(*) as sent, count(*) filter (where s.had_return) as returned
                          from sent s join public.shop_customers c on c.id = s.customer_id
                         group by c.id having count(*) filter (where s.had_return) > 0
                         order by 5 desc, 4 desc limit 20) x)));
end $$;

-- ------------------------------------------------- dashboard / accounts ----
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
                     where p.is_listed and coalesce(v.stock, p.stock) <= v_low
                       and (v.id is not null or not exists (select 1 from public.shop_variants w where w.product_id = p.id))
                     order by 3 limit 20) x)
  );
end $$;

-- Owner's accounts for a period (Pakistan dates). Sales = orders placed in the period that are not
-- cancelled or fully returned. Items that came back in good condition leave the cost of goods;
-- damaged returns of fully returned orders are a loss; refunds and return courier charges are costs.
create or replace function public.shop_admin_accounts(p_from date, p_to date) returns jsonb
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
       items as (select i.*, coalesce((select sum(ri.qty) from public.shop_return_items ri
                                        where ri.order_item_id = i.id and ri.condition = 'restock'), 0) as back
                   from public.shop_order_items i join sold on sold.id = i.order_id),
       rets as (select r.*, o.status as order_status from public.shop_returns r join o on o.id = r.order_id)
  select jsonb_build_object(
    'orders', (select count(*) from o),
    'orders_sold', (select count(*) from sold),
    'orders_cancelled', (select count(*) from o where status = 'cancelled'),
    'orders_returned', (select count(*) from o where status = 'returned'),
    'items_sold', (select coalesce(sum(qty - returned_qty), 0) from items),
    'product_sales_pkr', (select coalesce(sum(subtotal_pkr), 0) from sold),
    'shipping_charged_pkr', (select coalesce(sum(shipping_pkr + cod_fee_pkr), 0) from sold),
    'discounts_pkr', (select coalesce(sum(discount_pkr), 0) from sold),
    'revenue_pkr', (select coalesce(sum(total_pkr), 0) from sold),
    'refunds_pkr', (select coalesce(sum(refund_pkr), 0) from rets where order_status <> 'returned'),
    'cost_of_goods_pkr', (select coalesce(round(sum(unit_cost * (qty - back))), 0) from items),
    'damaged_loss_pkr', (select coalesce(round(sum(ri.qty * ri.unit_cost)), 0)
                           from public.shop_return_items ri join rets r on r.id = ri.return_id
                          where ri.condition = 'damaged' and r.order_status = 'returned'),
    'courier_cost_pkr', (select coalesce(sum(courier_cost_pkr), 0) from o where status not in ('cancelled')),
    'return_courier_pkr', (select coalesce(sum(return_courier_cost_pkr), 0) from rets),
    'expenses_pkr', (select coalesce(sum(amount_pkr), 0) from public.shop_expenses where spent_on between p_from and p_to),
    'expenses_by_category', (select coalesce(jsonb_object_agg(category, total), '{}'::jsonb)
                               from (select category, sum(amount_pkr) total from public.shop_expenses
                                      where spent_on between p_from and p_to group by category) x),
    'cash_received_pkr', (select coalesce(sum(total_pkr), 0) from public.shop_orders
                           where payment_status in ('paid', 'refunded') and paid_at >= a and paid_at < b),
    'refunds_paid_pkr', (select coalesce(sum(refund_pkr), 0) from public.shop_returns where created_at >= a and created_at < b),
    'cod_pending_pkr', (select coalesce(sum(total_pkr), 0) from public.shop_orders
                         where status in ('shipped', 'delivered') and payment_method = 'cod' and payment_status = 'unpaid'),
    'courier_paid_pkr', (select coalesce(sum(net_received_pkr), 0) from public.shop_settlements where received_on between p_from and p_to),
    'purchases_pkr', (select coalesce(round(sum(qty * unit_cost + freight_total + other_total)), 0) from public.shop_stock_moves
                       where kind = 'purchase' and created_at >= a and created_at < b),
    'freight_pkr', (select coalesce(round(sum(freight_total)), 0) from public.shop_stock_moves
                     where kind = 'purchase' and created_at >= a and created_at < b),
    'stock_value_pkr', (select coalesce(round(sum(private.shop_units(p.id) * c.avg_unit_cost)), 0)
                          from public.shop_products p join public.shop_product_costs c on c.product_id = p.id),
    'stock_units', (select coalesce(sum(private.shop_units(p.id)), 0) from public.shop_products p),
    'top_products', (select coalesce(jsonb_agg(t order by t.revenue desc), '[]'::jsonb) from (
                       select i.name, sum(i.qty - i.returned_qty) qty, sum((i.qty - i.returned_qty) * i.unit_price_pkr) revenue,
                              round(sum((i.qty - i.returned_qty) * i.unit_price_pkr - (i.qty - i.back) * i.unit_cost)) profit
                         from items i group by i.name order by 3 desc limit 10) t)
  ) into v;
  v := v || jsonb_build_object(
    'gross_profit_pkr', (v ->> 'product_sales_pkr')::numeric - (v ->> 'discounts_pkr')::numeric - (v ->> 'refunds_pkr')::numeric
                        - (v ->> 'cost_of_goods_pkr')::numeric,
    'net_profit_pkr', (v ->> 'revenue_pkr')::numeric - (v ->> 'refunds_pkr')::numeric - (v ->> 'cost_of_goods_pkr')::numeric
                      - (v ->> 'damaged_loss_pkr')::numeric - (v ->> 'courier_cost_pkr')::numeric
                      - (v ->> 'return_courier_pkr')::numeric - (v ->> 'expenses_pkr')::numeric);
  return v;
end $$;

-- ------------------------------------------------------------- grants ----
revoke all on function public.shop_admin_create_order(jsonb, jsonb, text, int, int, text, boolean, text, uuid),
  public.shop_admin_edit_order(uuid, jsonb, jsonb, int, int),
  public.shop_admin_record_return(uuid, text, text, text, jsonb, text, int, int, text),
  public.shop_admin_bulk_update(uuid[], text, text),
  public.shop_stock_in(uuid, int, numeric, numeric, numeric, text, text, uuid),
  public.shop_adjust_stock(uuid, int, text, uuid),
  public.shop_admin_create_settlement(text, date, text, jsonb, int, int, text, text),
  public.shop_admin_courier_owed(), public.shop_admin_customers(text, text, int, int),
  public.shop_admin_return_stats(date, date) from public, anon;
grant execute on function public.shop_admin_create_order(jsonb, jsonb, text, int, int, text, boolean, text, uuid),
  public.shop_admin_edit_order(uuid, jsonb, jsonb, int, int),
  public.shop_admin_record_return(uuid, text, text, text, jsonb, text, int, int, text),
  public.shop_admin_bulk_update(uuid[], text, text),
  public.shop_stock_in(uuid, int, numeric, numeric, numeric, text, text, uuid),
  public.shop_adjust_stock(uuid, int, text, uuid),
  public.shop_admin_create_settlement(text, date, text, jsonb, int, int, text, text),
  public.shop_admin_courier_owed(), public.shop_admin_customers(text, text, int, int),
  public.shop_admin_return_stats(date, date) to authenticated;
revoke all on function private.shop_variant_guard(), private.shop_variant_sync(), private.shop_units(uuid),
  private.shop_put_back(uuid, uuid, int), private.shop_customer_for(text, text, text, text, boolean),
  private.shop_add_items(uuid, jsonb, boolean), private.shop_restock(uuid, text, text),
  private.shop_do_return(uuid, text, text, text, jsonb, text, int, int, text) from public, anon, authenticated;
