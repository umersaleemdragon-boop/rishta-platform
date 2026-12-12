-- Shop phase 3: an accountant role and per-person permissions, a full activity log, a cash book
-- (opening balances, money in and out of each account, transfers), and one report function that feeds
-- the Reports page (time series, comparisons with the previous period and breakdowns).

-- ---------------------------------------------------------- roles & perms ----
-- accountant: sees money (accounts, reports, cash book) and adds expenses; cannot change products or orders.
-- perms: extra rights the owner can give a manager.
--   prices    change prices, old prices and sales
--   discounts create and change discount codes
--   reports   open the Reports page (sales and order numbers)
--   see_costs see buying costs and profit in reports
alter table public.shop_staff drop constraint shop_staff_role_check;
alter table public.shop_staff add constraint shop_staff_role_check check (role in ('owner', 'manager', 'packer', 'accountant'));
alter table public.shop_staff add column perms text[] not null default '{}'
  check (perms <@ array['prices', 'discounts', 'reports', 'see_costs']::text[]);
-- managers keep what they could already do
update public.shop_staff set perms = array['prices', 'discounts'] where role = 'manager';

create function private.has_shop_perm(p text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case private.shop_role()
    when 'owner' then true
    when 'accountant' then p in ('reports', 'see_costs')
    when 'manager' then coalesce((select p = any (perms) from public.shop_staff
                                   where user_id = (select auth.uid()) and is_active), false)
    else false end
$$;
revoke all on function private.has_shop_perm(text) from public;
grant execute on function private.has_shop_perm(text) to authenticated;

-- what the signed-in person may do: {role, perms}
create function public.shop_my_access() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('role', private.shop_role(),
    'perms', coalesce((select jsonb_agg(p) from unnest(array['prices', 'discounts', 'reports', 'see_costs']) p
                        where private.has_shop_perm(p)), '[]'::jsonb))
$$;
revoke all on function public.shop_my_access() from public, anon;
grant execute on function public.shop_my_access() to authenticated;

-- prices: a manager without the "prices" right cannot change them (form, spreadsheet import or anything else)
create function private.shop_price_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select auth.uid()) is null or private.has_shop_perm('prices') then return new; end if;
  if new.price_pkr is distinct from old.price_pkr or new.compare_at_pkr is distinct from old.compare_at_pkr
     or (tg_table_name = 'shop_products' and (to_jsonb(new) -> 'sale_percent' is distinct from to_jsonb(old) -> 'sale_percent'
         or to_jsonb(new) -> 'sale_starts_at' is distinct from to_jsonb(old) -> 'sale_starts_at'
         or to_jsonb(new) -> 'sale_ends_at' is distinct from to_jsonb(old) -> 'sale_ends_at')) then
    raise exception 'not_authorized' using errcode = '42501', hint = 'prices';
  end if;
  return new;
end $$;
create trigger shop_products_price_guard before update on public.shop_products
  for each row execute function private.shop_price_guard();
create trigger shop_variants_price_guard before update on public.shop_variants
  for each row execute function private.shop_price_guard();

-- discount codes: managers need the "discounts" right to create or change them
drop policy shop_discounts_insert on public.shop_discounts;
drop policy shop_discounts_update on public.shop_discounts;
create policy shop_discounts_insert on public.shop_discounts for insert to authenticated
  with check (private.has_shop_role(array['owner', 'manager']) and private.has_shop_perm('discounts'));
create policy shop_discounts_update on public.shop_discounts for update to authenticated
  using (private.has_shop_role(array['owner', 'manager']) and private.has_shop_perm('discounts'))
  with check (private.has_shop_role(array['owner', 'manager']) and private.has_shop_perm('discounts'));

-- add / change / remove a team member (now also "accountant")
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
            case when p_role = 'manager' then array['prices', 'discounts'] else '{}' end)
    on conflict (user_id) do update
      set display_name = excluded.display_name, is_active = true,
          perms = case when excluded.role <> 'manager' then '{}'::text[]
                       when public.shop_staff.role = 'manager' then public.shop_staff.perms
                       else array['prices', 'discounts'] end,
          role = excluded.role;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform private.log_audit('shop_staff_set', 'app_user', v_user::text,
    jsonb_build_object('role', p_role, 'name', (select coalesce(full_name, email) from public.app_users where id = v_user)));
end $$;

create function public.shop_set_staff_perms(p_user uuid, p_perms text[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old text[];
begin
  perform private.require_shop(array['owner']);
  if p_perms is null or not (p_perms <@ array['prices', 'discounts', 'reports', 'see_costs']::text[]) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select perms into v_old from public.shop_staff where user_id = p_user and role = 'manager' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002', hint = 'Only managers have extra rights.'; end if;
  update public.shop_staff set perms = (select coalesce(array_agg(distinct p order by p), '{}') from unnest(p_perms) p)
   where user_id = p_user;
  perform private.log_audit('shop_staff_perms', 'app_user', p_user::text,
    jsonb_build_object('name', (select display_name from public.shop_staff where user_id = p_user), 'from', v_old, 'to', p_perms));
end $$;

drop function public.shop_admin_staff();
create function public.shop_admin_staff() returns table (user_id uuid, role text, display_name text, email text, is_active boolean, perms text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select s.user_id, s.role, s.display_name, u.email, s.is_active, s.perms
    from public.shop_staff s join public.app_users u on u.id = s.user_id
   where private.has_shop_role(array['owner'])
   order by s.created_at
$$;

-- the dashboard opens for accountants too (with the money tiles)
create or replace function public.shop_admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_owner boolean; v_low int;
begin
  perform private.require_shop(array['owner', 'manager', 'packer', 'accountant']);
  v_owner := private.has_shop_role(array['owner', 'accountant']);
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
    'open_pos', case when private.has_shop_role(array['owner']) then
                  (select count(*) from public.shop_purchase_orders where status in ('ordered', 'part_received')) end
  );
end $$;

-- ------------------------------------------------------------ cash book ----
create table public.shop_books (
  id                boolean primary key default true check (id),
  start_on          date not null default current_date,
  opening_cash      int not null default 0 check (opening_cash between -1000000000 and 1000000000),
  opening_bank      int not null default 0 check (opening_bank between -1000000000 and 1000000000),
  opening_easypaisa int not null default 0 check (opening_easypaisa between -1000000000 and 1000000000),
  opening_jazzcash  int not null default 0 check (opening_jazzcash between -1000000000 and 1000000000),
  opening_other     int not null default 0 check (opening_other between -1000000000 and 1000000000),
  updated_at        timestamptz not null default now()
);
insert into public.shop_books default values;
alter table public.shop_books enable row level security;
create policy shop_books_read on public.shop_books for select to authenticated
  using (private.has_shop_role(array['owner', 'accountant']));
create policy shop_books_update on public.shop_books for update to authenticated
  using (private.has_shop_role(array['owner'])) with check (private.has_shop_role(array['owner']));
grant select on public.shop_books to authenticated;
grant update (start_on, opening_cash, opening_bank, opening_easypaisa, opening_jazzcash, opening_other, updated_at)
  on public.shop_books to authenticated;

-- money that moves without an order: between accounts, the owner putting money in or taking it out, other income
create table public.shop_money_moves (
  id           uuid primary key default gen_random_uuid(),
  moved_on     date not null,
  kind         text not null check (kind in ('transfer', 'capital_in', 'drawing', 'income', 'adjust_in', 'adjust_out')),
  from_account text check (from_account in ('cash', 'bank', 'easypaisa', 'jazzcash', 'other')),
  to_account   text check (to_account in ('cash', 'bank', 'easypaisa', 'jazzcash', 'other')),
  amount_pkr   int not null check (amount_pkr between 1 and 100000000),
  note         text check (length(note) <= 300),
  actor_id     uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  check ((kind = 'transfer' and from_account is not null and to_account is not null and from_account <> to_account)
      or (kind in ('capital_in', 'income', 'adjust_in') and to_account is not null and from_account is null)
      or (kind in ('drawing', 'adjust_out') and from_account is not null and to_account is null))
);
create index shop_money_moves_on_idx on public.shop_money_moves (moved_on desc);
alter table public.shop_money_moves enable row level security;
create policy shop_money_moves_read on public.shop_money_moves for select to authenticated
  using (private.has_shop_role(array['owner', 'accountant']));
create policy shop_money_moves_insert on public.shop_money_moves for insert to authenticated
  with check (private.has_shop_role(array['owner', 'accountant']));
create policy shop_money_moves_delete on public.shop_money_moves for delete to authenticated
  using (private.has_shop_role(array['owner']));
grant select, delete on public.shop_money_moves to authenticated;
grant insert (moved_on, kind, from_account, to_account, amount_pkr, note) on public.shop_money_moves to authenticated;

-- expenses now say which account paid them, and accountants can add them
alter table public.shop_expenses add column account text not null default 'cash'
  check (account in ('cash', 'bank', 'easypaisa', 'jazzcash', 'other'));
grant insert (account) on public.shop_expenses to authenticated;
drop policy shop_expenses_owner_read on public.shop_expenses;
drop policy shop_expenses_owner_insert on public.shop_expenses;
create policy shop_expenses_read on public.shop_expenses for select to authenticated
  using (private.has_shop_role(array['owner', 'accountant']));
create policy shop_expenses_insert on public.shop_expenses for insert to authenticated
  with check (private.has_shop_role(array['owner', 'accountant']));

create function private.shop_account_of(p_method text) returns text
language sql immutable as $$
  select case p_method when 'cod' then 'cash' when 'bank_transfer' then 'bank' when 'card' then 'bank'
                       when 'easypaisa' then 'easypaisa' when 'jazzcash' then 'jazzcash' when 'cash' then 'cash'
                       when 'bank' then 'bank' else 'other' end
$$;

-- every recorded movement of money, one row per account touched (amount: + in, - out)
create function private.shop_cash_entries() returns table (on_date date, account text, amount int, kind text, ref text, note text, created_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.received_on, s.account, s.net_received_pkr, 'courier',
         coalesce(c.name, s.courier) || coalesce(' · ' || s.reference, ''), s.note, s.created_at
    from public.shop_settlements s left join public.shop_couriers c on c.code = s.courier
  union all
  select (o.paid_at at time zone 'Asia/Karachi')::date, private.shop_account_of(o.payment_method), o.total_pkr, 'order', o.order_no, null, o.paid_at
    from public.shop_orders o
   where o.paid_at is not null and o.payment_status in ('paid', 'refunded')
     and not exists (select 1 from public.shop_settlement_orders so where so.order_id = o.id)
  union all
  select e.spent_on, e.account, -e.amount_pkr, 'expense', e.category, e.note, e.created_at from public.shop_expenses e
  union all
  select p.paid_on, p.account, -p.amount_pkr, 'supplier', s.name || coalesce(' · ' || po.po_no, ''), p.note, p.created_at
    from public.shop_supplier_payments p join public.shop_suppliers s on s.id = p.supplier_id
    left join public.shop_purchase_orders po on po.id = p.po_id
  union all
  select (r.created_at at time zone 'Asia/Karachi')::date, private.shop_account_of(coalesce(r.refund_method, 'cash')), -r.refund_pkr,
         'refund', o.order_no, r.note, r.created_at
    from public.shop_returns r join public.shop_orders o on o.id = r.order_id where r.refund_pkr > 0
  union all
  select m.moved_on, m.to_account, m.amount_pkr, m.kind, null, m.note, m.created_at from public.shop_money_moves m where m.to_account is not null
  union all
  select m.moved_on, m.from_account, -m.amount_pkr, m.kind, null, m.note, m.created_at from public.shop_money_moves m where m.from_account is not null
$$;

-- the cash book for a period: each account's opening, money in, money out and closing balance, and every entry
create function public.shop_admin_cashbook(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare bk public.shop_books; v_start date;
begin
  perform private.require_shop(array['owner', 'accountant']);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into bk from public.shop_books;
  v_start := bk.start_on;
  return jsonb_build_object(
    'start_on', v_start,
    'accounts', (select jsonb_agg(jsonb_build_object('account', a.account, 'opening', a.opening + coalesce(b.before, 0),
                                                     'in', coalesce(b.money_in, 0), 'out', coalesce(b.money_out, 0),
                                                     'closing', a.opening + coalesce(b.before, 0) + coalesce(b.money_in, 0) - coalesce(b.money_out, 0))
                                  order by a.sort)
                   from (values ('cash', bk.opening_cash, 1), ('bank', bk.opening_bank, 2), ('easypaisa', bk.opening_easypaisa, 3),
                                ('jazzcash', bk.opening_jazzcash, 4), ('other', bk.opening_other, 5)) a (account, opening, sort)
                   left join (select e.account,
                                     sum(e.amount) filter (where e.on_date < p_from) as before,
                                     sum(e.amount) filter (where e.on_date between p_from and p_to and e.amount > 0) as money_in,
                                     -sum(e.amount) filter (where e.on_date between p_from and p_to and e.amount < 0) as money_out
                                from private.shop_cash_entries() e where e.on_date >= v_start group by e.account) b
                     on b.account = a.account),
    'by_kind', (select coalesce(jsonb_object_agg(kind, total), '{}'::jsonb) from (
                  select e.kind, sum(e.amount) total from private.shop_cash_entries() e
                   where e.on_date >= v_start and e.on_date between p_from and p_to group by e.kind) x),
    'entries', (select coalesce(jsonb_agg(x order by x.on_date, x.created_at), '[]'::jsonb) from (
                  select e.on_date, e.account, e.amount, e.kind, e.ref, e.note, e.created_at from private.shop_cash_entries() e
                   where e.on_date >= v_start and e.on_date between p_from and p_to
                   order by e.on_date desc, e.created_at desc limit 3000) x),
    'payables_pkr', (select coalesce(sum(owed), 0) from (
                       select coalesce(round(sum(private.shop_po_value(po.id))), 0)
                              - coalesce((select sum(amount_pkr) from public.shop_supplier_payments sp where sp.supplier_id = s.id), 0) as owed
                         from public.shop_suppliers s left join public.shop_purchase_orders po on po.supplier_id = s.id
                        group by s.id) x where owed > 0),
    'receivables_pkr', (select coalesce(sum(total_pkr), 0) from public.shop_orders
                         where status in ('shipped', 'delivered') and payment_method = 'cod' and payment_status = 'unpaid'),
    'stock_value_pkr', (select coalesce(round(sum(private.shop_units(p.id) * c.avg_unit_cost)), 0)
                          from public.shop_products p join public.shop_product_costs c on c.product_id = p.id)
  );
end $$;

-- accounts open for accountants too (same numbers as before)
create or replace function public.shop_admin_accounts(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz; v jsonb;
begin
  perform private.require_shop(array['owner', 'accountant']);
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

-- ------------------------------------------------------------- reports ----
-- Money and order numbers per time bucket (day, week or month). Uses exactly the same rules as the
-- accounts page, so the buckets add up to the period totals.
create function private.shop_report_core(p_from date, p_to date, p_unit text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with
  bounds as (select (p_from::timestamp at time zone 'Asia/Karachi') as a, ((p_to + 1)::timestamp at time zone 'Asia/Karachi') as b),
  o as (select o.*, date_trunc(p_unit, o.created_at at time zone 'Asia/Karachi')::date as bk,
               o.status not in ('cancelled', 'returned') as sold
          from public.shop_orders o, bounds where o.created_at >= bounds.a and o.created_at < bounds.b),
  it as (select i.order_id, i.qty, i.returned_qty, i.unit_cost,
                coalesce((select sum(ri.qty) from public.shop_return_items ri where ri.order_item_id = i.id and ri.condition = 'restock'), 0) as back
           from public.shop_order_items i join o on o.id = i.order_id and o.sold),
  oi as (select order_id, sum(qty - returned_qty) as items, sum(unit_cost * (qty - back)) as cogs from it group by order_id),
  rt as (select r.order_id, sum(r.refund_pkr) as refunds, sum(r.return_courier_cost_pkr) as ret_courier
           from public.shop_returns r join o on o.id = r.order_id group by r.order_id),
  dmg as (select r.order_id, sum(ri.qty * ri.unit_cost) as loss
            from public.shop_return_items ri join public.shop_returns r on r.id = ri.return_id join o on o.id = r.order_id
           where ri.condition = 'damaged' and o.status = 'returned' group by r.order_id),
  m as (select o.bk, o.status, o.sold, o.customer_id,
               case when o.sold then o.total_pkr else 0 end as revenue,
               case when o.sold then o.subtotal_pkr else 0 end as product_sales,
               case when o.sold then o.shipping_pkr + o.cod_fee_pkr else 0 end as delivery_income,
               case when o.sold then o.discount_pkr else 0 end as discounts,
               case when o.status <> 'returned' then coalesce(rt.refunds, 0) else 0 end as refunds,
               coalesce(oi.cogs, 0) as cogs, coalesce(oi.items, 0) as items, coalesce(dmg.loss, 0) as damaged,
               case when o.status <> 'cancelled' then coalesce(o.courier_cost_pkr, 0) else 0 end as courier,
               coalesce(rt.ret_courier, 0) as ret_courier
          from o left join oi on oi.order_id = o.id left join rt on rt.order_id = o.id left join dmg on dmg.order_id = o.id),
  firsts as (select customer_id, min(created_at) as first_at from public.shop_orders
              where customer_id is not null and status <> 'cancelled' group by customer_id),
  newc as (select date_trunc(p_unit, f.first_at at time zone 'Asia/Karachi')::date as bk, count(*) as n
             from firsts f, bounds where f.first_at >= bounds.a and f.first_at < bounds.b group by 1),
  ex as (select date_trunc(p_unit, spent_on::timestamp)::date as bk, sum(amount_pkr) as amt
           from public.shop_expenses where spent_on between p_from and p_to group by 1),
  buckets as (select generate_series(date_trunc(p_unit, p_from::timestamp), date_trunc(p_unit, p_to::timestamp),
                                     ('1 ' || p_unit)::interval)::date as bk),
  s as (select b.bk,
               count(m.status) as orders,
               count(*) filter (where m.sold) as orders_sold,
               count(*) filter (where m.status = 'cancelled') as cancelled,
               count(*) filter (where m.status = 'returned') as returned,
               count(*) filter (where m.status = 'delivered') as delivered,
               coalesce(sum(m.revenue), 0) as revenue, coalesce(sum(m.product_sales), 0) as product_sales,
               coalesce(sum(m.delivery_income), 0) as delivery_income, coalesce(sum(m.discounts), 0) as discounts,
               coalesce(sum(m.refunds), 0) as refunds, coalesce(sum(m.cogs), 0) as cogs, coalesce(sum(m.items), 0) as items,
               coalesce(sum(m.damaged), 0) as damaged, coalesce(sum(m.courier), 0) as courier,
               coalesce(sum(m.ret_courier), 0) as ret_courier,
               coalesce((select amt from ex where ex.bk = b.bk), 0) as expenses,
               coalesce((select n from newc where newc.bk = b.bk), 0) as new_customers
          from buckets b left join m on m.bk = b.bk group by b.bk)
  select jsonb_build_object(
    'series', (select coalesce(jsonb_agg(jsonb_build_object(
                 'bucket', s.bk, 'orders', s.orders, 'orders_sold', s.orders_sold, 'cancelled', s.cancelled, 'returned', s.returned,
                 'revenue', s.revenue, 'product_sales', s.product_sales, 'delivery_income', s.delivery_income, 'discounts', s.discounts,
                 'refunds', s.refunds, 'items', s.items, 'new_customers', s.new_customers,
                 'cogs', round(s.cogs), 'damaged', round(s.damaged), 'courier', s.courier, 'ret_courier', s.ret_courier, 'expenses', s.expenses,
                 'gross_profit', round(s.product_sales - s.discounts - s.refunds - s.cogs),
                 'net_profit', round(s.revenue - s.refunds - s.cogs - s.damaged - s.courier - s.ret_courier - s.expenses)
               ) order by s.bk), '[]'::jsonb) from s),
    'summary', (select jsonb_build_object(
                 'orders', sum(s.orders), 'orders_sold', sum(s.orders_sold), 'cancelled', sum(s.cancelled), 'returned', sum(s.returned),
                 'delivered', sum(s.delivered), 'revenue', sum(s.revenue), 'product_sales', sum(s.product_sales),
                 'delivery_income', sum(s.delivery_income), 'discounts', sum(s.discounts), 'refunds', sum(s.refunds),
                 'items', sum(s.items), 'new_customers', sum(s.new_customers),
                 'returning_customers', (select count(distinct o.customer_id) from o join firsts f on f.customer_id = o.customer_id, bounds
                                          where o.status <> 'cancelled' and f.first_at < bounds.a),
                 'customers', (select count(distinct customer_id) from o where status <> 'cancelled'),
                 'cogs', round(sum(s.cogs)), 'damaged', round(sum(s.damaged)), 'courier', sum(s.courier), 'ret_courier', sum(s.ret_courier),
                 'expenses', sum(s.expenses),
                 'gross_profit', round(sum(s.product_sales) - sum(s.discounts) - sum(s.refunds) - round(sum(s.cogs))),
                 'net_profit', sum(s.revenue) - sum(s.refunds) - round(sum(s.cogs)) - round(sum(s.damaged)) - sum(s.courier)
                               - sum(s.ret_courier) - sum(s.expenses),
                 'aov', case when sum(s.orders_sold) > 0 then round(sum(s.revenue)::numeric / sum(s.orders_sold)) else 0 end,
                 'return_rate', case when sum(s.delivered) + sum(s.returned) > 0
                                     then round(100.0 * sum(s.returned) / (sum(s.delivered) + sum(s.returned)), 1) else 0 end,
                 'cancel_rate', case when sum(s.orders) > 0 then round(100.0 * sum(s.cancelled) / sum(s.orders), 1) else 0 end
               ) from s)
  )
$$;

-- The Reports page: totals, the previous period of the same length, time series and breakdowns.
-- Buying costs and profit are only included for people allowed to see them.
create function public.shop_admin_report(p_from date, p_to date, p_unit text default 'day') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz; v_costs boolean; v_len int; v_cur jsonb; v_prev jsonb; v jsonb; v_low int;
  money_keys text[] := array['cogs', 'damaged', 'courier', 'ret_courier', 'expenses', 'gross_profit', 'net_profit', 'profit', 'margin',
                             'cost', 'value_pkr', 'dead_value_pkr'];
begin
  if private.shop_role() is null or private.shop_role() = 'packer' or not private.has_shop_perm('reports') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 or p_unit is null or p_unit not in ('day', 'week', 'month')
     or (p_unit = 'day' and p_to - p_from > 800) or (p_unit = 'week' and p_to - p_from > 5600) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_costs := private.has_shop_perm('see_costs');
  v_len := p_to - p_from + 1;
  a := p_from::timestamp at time zone 'Asia/Karachi';
  b := (p_to + 1)::timestamp at time zone 'Asia/Karachi';
  v_cur := private.shop_report_core(p_from, p_to, p_unit);
  v_prev := private.shop_report_core(p_from - v_len, p_from - 1, 'month');
  select low_stock_at into v_low from public.shop_settings;

  with
  o as (select * from public.shop_orders where created_at >= a and created_at < b),
  sold as (select * from o where status not in ('cancelled', 'returned')),
  it as (select i.*, p.category_id,
                coalesce((select sum(ri.qty) from public.shop_return_items ri where ri.order_item_id = i.id and ri.condition = 'restock'), 0) as back
           from public.shop_order_items i join sold on sold.id = i.order_id left join public.shop_products p on p.id = i.product_id),
  prod as (select it.name, sum(it.qty - it.returned_qty) as qty, sum((it.qty - it.returned_qty) * it.unit_price_pkr) as revenue,
                  sum(it.unit_cost * (it.qty - it.back)) as cost, sum(it.returned_qty) as returned_qty
             from it group by it.name),
  prod_ranked as (select prod.*, row_number() over (order by revenue desc, name) as rn from prod)
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'unit', p_unit, 'costs', v_costs,
    'prev_from', p_from - v_len, 'prev_to', p_from - 1,
    'summary', v_cur -> 'summary', 'prev', v_prev -> 'summary', 'series', v_cur -> 'series',
    'by_status', (select coalesce(jsonb_agg(jsonb_build_object('status', status, 'orders', n, 'value', val) order by n desc), '[]'::jsonb)
                    from (select status, count(*) n, sum(total_pkr) val from o group by status) x),
    'funnel', (select jsonb_build_array(
                  jsonb_build_object('step', 'placed', 'orders', count(*)),
                  jsonb_build_object('step', 'confirmed', 'orders', count(*) filter (where confirmed_at is not null)),
                  jsonb_build_object('step', 'shipped', 'orders', count(*) filter (where shipped_at is not null)),
                  jsonb_build_object('step', 'delivered', 'orders', count(*) filter (where status = 'delivered' or delivered_at is not null)))
                 from o),
    'by_category', (select coalesce(jsonb_agg(x order by x.revenue desc, x.name), '[]'::jsonb) from (
                      select coalesce(c.name_en, 'No category') as name, sum(it.qty - it.returned_qty) as qty,
                             sum((it.qty - it.returned_qty) * it.unit_price_pkr) as revenue,
                             round(sum((it.qty - it.returned_qty) * it.unit_price_pkr - it.unit_cost * (it.qty - it.back))) as profit
                        from it left join public.shop_categories c on c.id = it.category_id group by 1) x),
    'top_products', (select coalesce(jsonb_agg(x order by x.sort, x.revenue desc), '[]'::jsonb) from (
                       select name, qty, revenue, round(cost) as cost, round(revenue - cost) as profit,
                              case when revenue > 0 then round(100 * (revenue - cost) / revenue, 1) end as margin, returned_qty, 0 as sort
                         from prod_ranked where rn <= 25
                       union all
                       select 'All other products (' || count(*) || ')', sum(qty), sum(revenue), round(sum(cost)), round(sum(revenue) - sum(cost)),
                              case when sum(revenue) > 0 then round(100 * (sum(revenue) - sum(cost)) / sum(revenue), 1) end, sum(returned_qty), 1
                         from prod_ranked where rn > 25 having count(*) > 0) x),
    'by_city', (select coalesce(jsonb_agg(x order by x.sort, x.orders desc, x.city), '[]'::jsonb) from (
                  select city, orders, sold, revenue, returned, delivered,
                         case when delivered + returned > 0 then round(100.0 * returned / (delivered + returned), 1) else 0 end as return_rate,
                         case when rn <= 15 then 0 else 1 end as sort
                    from (select initcap(lower(trim(city))) as city, count(*) as orders,
                                 count(*) filter (where status not in ('cancelled', 'returned')) as sold,
                                 coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue,
                                 count(*) filter (where status = 'returned') as returned,
                                 count(*) filter (where status = 'delivered') as delivered,
                                 row_number() over (order by count(*) desc, initcap(lower(trim(city)))) as rn
                            from o group by 1) c
                   where rn <= 15
                  union all
                  select 'All other cities (' || count(*) || ')', sum(orders), sum(sold), sum(revenue), sum(returned), sum(delivered),
                         case when sum(delivered) + sum(returned) > 0 then round(100.0 * sum(returned) / (sum(delivered) + sum(returned)), 1) else 0 end, 1
                    from (select initcap(lower(trim(city))) as city, count(*) as orders,
                                 count(*) filter (where status not in ('cancelled', 'returned')) as sold,
                                 coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue,
                                 count(*) filter (where status = 'returned') as returned,
                                 count(*) filter (where status = 'delivered') as delivered,
                                 row_number() over (order by count(*) desc, initcap(lower(trim(city)))) as rn
                            from o group by 1) c
                   where rn > 15 having count(*) > 0) x),
    'by_source', (select coalesce(jsonb_agg(x order by x.orders desc), '[]'::jsonb) from (
                    select source, count(*) as orders, count(*) filter (where status not in ('cancelled', 'returned')) as sold,
                           coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue
                      from o group by source) x),
    'by_payment', (select coalesce(jsonb_agg(x order by x.orders desc), '[]'::jsonb) from (
                     select payment_method as method, count(*) as orders, count(*) filter (where status not in ('cancelled', 'returned')) as sold,
                            coalesce(sum(total_pkr) filter (where status not in ('cancelled', 'returned')), 0) as revenue
                       from o group by payment_method) x),
    'by_courier', (select coalesce(jsonb_agg(x order by x.shipped desc), '[]'::jsonb) from (
                     select coalesce(c.name, o.courier) as courier, count(*) filter (where o.shipped_at is not null) as shipped,
                            count(*) filter (where o.status = 'delivered') as delivered, count(*) filter (where o.status = 'returned') as returned,
                            case when count(*) filter (where o.status in ('delivered', 'returned')) > 0
                                 then round(100.0 * count(*) filter (where o.status = 'returned') / count(*) filter (where o.status in ('delivered', 'returned')), 1)
                                 else 0 end as return_rate,
                            round((avg(extract(epoch from (o.delivered_at - o.shipped_at)) / 86400.0)
                                   filter (where o.delivered_at is not null and o.shipped_at is not null))::numeric, 1) as avg_days,
                            coalesce(sum(o.courier_cost_pkr) filter (where o.status <> 'cancelled'), 0) as cost
                       from o left join public.shop_couriers c on c.code = o.courier where o.courier is not null
                      group by 1) x),
    'by_hour', (select coalesce(jsonb_agg(jsonb_build_array(d, h, n)), '[]'::jsonb) from (
                  select extract(isodow from created_at at time zone 'Asia/Karachi')::int as d,
                         extract(hour from created_at at time zone 'Asia/Karachi')::int as h, count(*) as n
                    from o group by 1, 2) x),
    'returns_by_reason', (select coalesce(jsonb_agg(x order by x.returns desc), '[]'::jsonb) from (
                            select r.reason_code as reason, count(*) as returns,
                                   count(*) filter (where r.kind = 'rto') as rto, count(*) filter (where r.kind = 'customer_return') as customer,
                                   count(*) filter (where r.kind = 'exchange') as exchange, coalesce(sum(r.refund_pkr), 0) as refunds
                              from public.shop_returns r join o on o.id = r.order_id group by r.reason_code) x),
    'discount_codes', (select coalesce(jsonb_agg(x order by x.uses desc, x.code), '[]'::jsonb) from (
                         select discount_code as code, count(*) as uses, sum(discount_pkr) as discount, sum(total_pkr) as sales
                           from sold where discount_code is not null group by discount_code) x),
    'expenses_by_category', (select coalesce(jsonb_agg(x order by x.amount desc), '[]'::jsonb) from (
                               select category, sum(amount_pkr) as amount from public.shop_expenses
                                where spent_on between p_from and p_to group by category) x),
    'top_customers', (select coalesce(jsonb_agg(x order by x.revenue desc, x.name), '[]'::jsonb) from (
                        select coalesce(c.name, max(o.customer_name)) as name, coalesce(c.city, max(o.city)) as city,
                               count(*) as orders, sum(o.total_pkr) as revenue
                          from sold o left join public.shop_customers c on c.id = o.customer_id
                         group by o.customer_id, c.name, c.city order by sum(o.total_pkr) desc limit 10) x),
    'stock', jsonb_build_object(
      'units', (select coalesce(sum(private.shop_units(p.id)), 0) from public.shop_products p),
      'value_pkr', (select coalesce(round(sum(private.shop_units(p.id) * c.avg_unit_cost)), 0)
                      from public.shop_products p join public.shop_product_costs c on c.product_id = p.id),
      'low_count', (select count(*) from public.shop_products p left join public.shop_variants v on v.product_id = p.id and v.is_active
                     where p.is_listed and coalesce(v.stock, p.stock) <= coalesce(p.reorder_level, v_low)
                       and (v.id is not null or not exists (select 1 from public.shop_variants w where w.product_id = p.id))),
      'dead_value_pkr', (select coalesce(round(sum(private.shop_units(p.id) * coalesce(c.avg_unit_cost, 0))), 0)
                           from public.shop_products p left join public.shop_product_costs c on c.product_id = p.id
                          where private.shop_units(p.id) > 0
                            and not exists (select 1 from public.shop_stock_moves m where m.product_id = p.id and m.kind = 'sale'
                                             and m.created_at > now() - interval '90 days')
                            and p.created_at < now() - interval '30 days'))
  ) into v;

  if not v_costs then
    v := v || jsonb_build_object(
      'summary', (v -> 'summary') - money_keys, 'prev', (v -> 'prev') - money_keys,
      'series', (select coalesce(jsonb_agg(e - money_keys), '[]'::jsonb) from jsonb_array_elements(v -> 'series') e),
      'by_category', (select coalesce(jsonb_agg(e - money_keys), '[]'::jsonb) from jsonb_array_elements(v -> 'by_category') e),
      'top_products', (select coalesce(jsonb_agg(e - money_keys), '[]'::jsonb) from jsonb_array_elements(v -> 'top_products') e),
      'by_courier', (select coalesce(jsonb_agg(e - money_keys), '[]'::jsonb) from jsonb_array_elements(v -> 'by_courier') e),
      'stock', (v -> 'stock') - money_keys,
      'expenses_by_category', '[]'::jsonb);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------- activity log ----
-- Changes made by shop staff straight to the tables (forms on the admin pages) are written to the
-- audit log with what changed (old -> new). Changes made through the shop functions already log.
create function private.shop_track() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb := '{}'; n jsonb := '{}'; ch jsonb := '{}'; k text; v_skip text[] := array['updated_at', 'created_at', 'id', 'stock'];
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
                                              n ->> 'title', o ->> 'title', n ->> 'option1', o ->> 'option1', n ->> 'category', o ->> 'category',
                                              n ->> 'kind', o ->> 'kind'),
                             'changed', ch)
          || case when tg_op = 'UPDATE' then '{}'::jsonb
                  else jsonb_build_object('row', (case when tg_op = 'INSERT' then n else o end)
                                                 - array['description_en', 'description_ur', 'created_at', 'updated_at', 'actor_id']) end);
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['shop_products', 'shop_variants', 'shop_product_images', 'shop_product_costs', 'shop_categories',
                           'shop_settings', 'shop_couriers', 'shop_message_templates', 'shop_discounts', 'shop_delivery_zones',
                           'shop_suppliers', 'shop_customers', 'shop_expenses', 'shop_money_moves', 'shop_books'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.shop_track()',
                   t || '_track', t);
  end loop;
end $$;

-- the activity feed: audit log entries for the shop, order status changes by staff, and stock moves by staff
create function public.shop_admin_activity(p_from date, p_to date, p_actor uuid default null, p_area text default null,
                                           p_limit int default 200, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a timestamptz; b timestamptz;
begin
  perform private.require_shop(array['owner']);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 or coalesce(p_limit, 0) not between 1 and 500
     or (p_area is not null and p_area not in ('orders', 'products', 'stock', 'money', 'customers', 'purchases', 'discounts', 'settings', 'team')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  a := p_from::timestamp at time zone 'Asia/Karachi';
  b := least((p_to + 1)::timestamp at time zone 'Asia/Karachi', coalesce(p_before, 'infinity'::timestamptz));
  return (select coalesce(jsonb_agg(x order by x.at desc, x.id desc), '[]'::jsonb) from (
    select y.*, coalesce(ss.display_name, u.full_name, u.email, 'System') as actor
      from (
        select 'a' || l.id as id, l.created_at as at, l.actor_id, l.action, l.entity_type, l.entity_id, l.details,
               case
                 when l.entity_type in ('shop_order', 'shop_orders') then 'orders'
                 when l.entity_type in ('shop_products', 'shop_variants', 'shop_product_images', 'shop_product', 'shop_categories') then 'products'
                 when l.entity_type in ('shop_product_costs', 'shop_stock') or l.action like 'shop_stock%' or l.action = 'shop_price_import' then 'stock'
                 when l.entity_type in ('shop_expenses', 'shop_money_moves', 'shop_books', 'shop_settlement') or l.action like 'shop_settle%' then 'money'
                 when l.entity_type in ('shop_customers', 'shop_customer') then 'customers'
                 when l.entity_type in ('shop_suppliers', 'shop_po', 'shop_supplier') then 'purchases'
                 when l.entity_type in ('shop_discounts') then 'discounts'
                 when l.action like 'shop_staff%' then 'team'
                 else 'settings' end as area
          from public.audit_log l
         where l.created_at >= a and l.created_at < b and (l.action like 'shop\_%' or l.entity_type like 'shop\_%')
        union all
        select 'e' || e.id, e.created_at, e.actor_id, 'shop_order_status', 'shop_order', o.order_no,
               jsonb_build_object('status', e.status, 'note', e.note, 'name', o.customer_name), 'orders'
          from public.shop_order_events e join public.shop_orders o on o.id = e.order_id
         where e.created_at >= a and e.created_at < b and e.actor_id is not null
           and exists (select 1 from public.shop_staff s where s.user_id = e.actor_id
                       union all select 1 from public.staff_members m where m.user_id = e.actor_id)
        union all
        select 'm' || m.id, m.created_at, m.actor_id, 'shop_stock_' || m.kind, 'shop_stock', p.name_en,
               jsonb_build_object('qty', m.qty, 'note', m.note, 'name', p.name_en
                                  || coalesce(' (' || nullif(concat_ws(' / ', v.option1, v.option2), '') || ')', '')), 'stock'
          from public.shop_stock_moves m join public.shop_products p on p.id = m.product_id
          left join public.shop_variants v on v.id = m.variant_id
         where m.created_at >= a and m.created_at < b and m.actor_id is not null
           and m.kind in ('purchase', 'adjust', 'restock', 'edit')
      ) y
      left join public.shop_staff ss on ss.user_id = y.actor_id
      left join public.app_users u on u.id = y.actor_id
     where (p_actor is null or y.actor_id = p_actor) and (p_area is null or y.area = p_area)
     order by y.at desc, y.id desc
     limit p_limit) x);
end $$;

-- ------------------------------------------------------------- grants ----
revoke all on function public.shop_admin_report(date, date, text), public.shop_admin_cashbook(date, date),
  public.shop_admin_activity(date, date, uuid, text, int, timestamptz), public.shop_set_staff_perms(uuid, text[]),
  public.shop_admin_staff() from public, anon;
grant execute on function public.shop_admin_report(date, date, text), public.shop_admin_cashbook(date, date),
  public.shop_admin_activity(date, date, uuid, text, int, timestamptz), public.shop_set_staff_perms(uuid, text[]),
  public.shop_admin_staff() to authenticated;
revoke all on function private.shop_report_core(date, date, text), private.shop_cash_entries(), private.shop_track(),
  private.shop_price_guard(), private.shop_account_of(text) from public, anon, authenticated;
