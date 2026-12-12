-- Shop phase 3: accountant role and manager rights, reports, cash book, activity log.
\set ON_ERROR_STOP 1
begin;
-- the shop counts days in Pakistan time; so do these tests (current_date follows this setting)
set local timezone to 'Asia/Karachi';

create schema t;
grant usage on schema t to anon, authenticated;
create table t.ids (name text primary key, id uuid, txt text);
grant all on t.ids to anon, authenticated;
create function t.id(p text) returns uuid language sql stable as $$ select id from t.ids where name = p $$;
create function t.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function t.anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
create function t.out() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function t.throws(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expected in sqlerrm) = 0 then
      raise exception 'expected error "%" but got "%" for: %', p_expected, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded: %', p_expected, p_sql;
end $$;
grant execute on all functions in schema t to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000f301', 'owner3@example.com',   '{"full_name":"Owner Three"}'),
  ('00000000-0000-0000-0000-00000000f302', 'manager3@example.com', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-00000000f303', 'accounts3@example.com', '{"full_name":"Accountant"}'),
  ('00000000-0000-0000-0000-00000000f304', 'packer3@example.com',  '{"full_name":"Packer"}');
insert into public.staff_members (user_id, role, display_name) values ('00000000-0000-0000-0000-00000000f301', 'super_admin', 'Owner Three');
insert into t.ids (name, id) values ('owner', '00000000-0000-0000-0000-00000000f301'), ('manager', '00000000-0000-0000-0000-00000000f302'),
  ('accountant', '00000000-0000-0000-0000-00000000f303'), ('packer', '00000000-0000-0000-0000-00000000f304');

-- team: accountant role, managers start with prices + discounts
do $$ declare v_a uuid; a jsonb; begin
  perform t.login(t.id('owner'));
  perform public.shop_set_staff('manager3@example.com', 'manager', 'Manager');
  perform public.shop_set_staff('accounts3@example.com', 'accountant', 'Accountant');
  perform public.shop_set_staff('packer3@example.com', 'packer', 'Packer');
  assert (select perms from public.shop_admin_staff() where user_id = t.id('manager')) = array['prices', 'discounts', 'storefront'], 'manager default rights';
  assert (select perms from public.shop_admin_staff() where user_id = t.id('accountant')) = '{}', 'accountant has no extra rights';
  perform t.throws(format($q$ select public.shop_set_staff_perms(%L, array['reports']) $q$, t.id('accountant')), 'not_found');
  perform t.throws(format($q$ select public.shop_set_staff_perms(%L, array['fly']) $q$, t.id('manager')), 'invalid_input');
  update public.shop_settings set shipping_fee_pkr = 250, free_shipping_over_pkr = 100000, cod_fee_pkr = 0;
  insert into public.shop_products (slug, name_en, sku, price_pkr, is_listed) values ('vase', 'Vase', 'VASE', 2000, true) returning id into v_a;
  perform public.shop_stock_in(v_a, 10, 800);
  insert into t.ids (name, id) values ('vase', v_a);
  a := public.shop_my_access();
  assert a ->> 'role' = 'owner' and jsonb_array_length(a -> 'perms') = 6, 'owner has every right';
  perform t.login(t.id('accountant'));
  a := public.shop_my_access();
  assert a ->> 'role' = 'accountant' and a -> 'perms' = '["reports", "see_costs"]'::jsonb, 'accountant rights: ' || a::text;
  perform t.out();
end $$;

-- three orders: A delivered and paid in cash, B cancelled, C refused at the door
do $$ declare o jsonb; v_a uuid; v_b uuid; v_c uuid; n_a text; n_b text; n_c text; begin
  perform t.anon();
  o := public.shop_place_order(format('[{"product_id":"%s","qty":1}]', t.id('vase'))::jsonb,
         '{"name":"Amna","phone":"03001112223","city":"Multan","address":"House 1, Street 2, Cantt"}', 'cod');
  n_a := o ->> 'order_no';
  o := public.shop_place_order(format('[{"product_id":"%s","qty":2}]', t.id('vase'))::jsonb,
         '{"name":"Bushra","phone":"03002223334","city":"lahore","address":"House 2, Street 3, Gulberg"}', 'cod');
  n_b := o ->> 'order_no';
  o := public.shop_place_order(format('[{"product_id":"%s","qty":1}]', t.id('vase'))::jsonb,
         '{"name":"Huma","phone":"03003334445","city":"Lahore ","address":"House 3, Street 4, Johar Town"}', 'cod');
  n_c := o ->> 'order_no';
  perform t.out();
  select id into v_a from public.shop_orders where order_no = n_a;
  select id into v_b from public.shop_orders where order_no = n_b;
  select id into v_c from public.shop_orders where order_no = n_c;
  assert v_a is not null and v_b is not null and v_c is not null, 'orders found';
  insert into t.ids (name, id) values ('A', v_a), ('B', v_b), ('C', v_c);

  perform t.login(t.id('manager'));
  perform public.shop_admin_bulk_update(array[v_a, v_c], 'confirmed');
  perform public.shop_admin_bulk_update(array[v_a, v_c], 'packed');
  perform public.shop_admin_update_order(v_a, 'shipped', 'own', p_courier_cost => 100);
  perform public.shop_admin_update_order(v_c, 'shipped', 'leopards', p_courier_cost => 180);
  perform public.shop_admin_update_order(v_a, 'delivered');
  perform public.shop_admin_update_order(v_b, 'cancelled', p_reason => 'Customer changed mind', p_restock => true);
  perform public.shop_admin_record_return(v_c, 'rto', 'refused', 'Refused', p_return_courier_cost => 150);
  assert (select payment_status from public.shop_orders where id = v_a) = 'paid', 'A paid at the door';
  perform t.out();
end $$;

-- the accountant: money pages yes, products and activity no
do $$ declare v jsonb; begin
  perform t.login(t.id('accountant'));
  insert into public.shop_expenses (spent_on, category, amount_pkr, account, note) values (current_date, 'packaging', 300, 'bank', 'Boxes');
  v := public.shop_admin_accounts(current_date - 6, current_date);
  assert (v ->> 'revenue_pkr')::int = 2250 and (v ->> 'expenses_pkr')::int = 300, 'accountant reads accounts: ' || v::text;
  assert (public.shop_admin_dashboard() ->> 'month_sales_pkr') is not null, 'accountant sees money tiles';
  update public.shop_products set name_en = 'Hacked' where id = t.id('vase');
  assert (select name_en from public.shop_products where id = t.id('vase')) = 'Vase', 'accountant cannot change products';
  perform t.throws($q$ select public.shop_admin_activity(current_date, current_date) $q$, 'not_authorized');
  perform t.throws($q$ select public.shop_admin_bulk_update(array[t.id('A')], 'shipped', 'tcs') $q$, 'not_authorized');
  update public.shop_books set opening_cash = 5;
  assert (select opening_cash from public.shop_books) = 0, 'only the owner sets opening balances';
  perform t.out();
end $$;

-- reports: the buckets add up to the totals, and the totals match the accounts page
do $$ declare r jsonb; acc jsonb; s jsonb; k text; begin
  perform t.login(t.id('owner'));
  r := public.shop_admin_report(current_date - 6, current_date, 'day');
  acc := public.shop_admin_accounts(current_date - 6, current_date);
  s := r -> 'summary';
  assert jsonb_array_length(r -> 'series') = 7, 'one bucket per day, empty days included';
  assert (s ->> 'revenue')::int = (acc ->> 'revenue_pkr')::int and (s ->> 'revenue')::int = 2250, 'revenue matches accounts';
  assert (s ->> 'cogs')::int = (acc ->> 'cost_of_goods_pkr')::int and (s ->> 'cogs')::int = 800, 'cost of goods matches';
  assert (s ->> 'courier')::int = (acc ->> 'courier_cost_pkr')::int and (s ->> 'courier')::int = 280, 'courier matches';
  assert (s ->> 'ret_courier')::int = (acc ->> 'return_courier_pkr')::int, 'return courier matches';
  assert (s ->> 'expenses')::int = (acc ->> 'expenses_pkr')::int, 'expenses match';
  assert (s ->> 'net_profit')::numeric = (acc ->> 'net_profit_pkr')::numeric, 'net profit matches: ' || s::text || ' vs ' || acc::text;
  assert (s ->> 'net_profit')::int = 2250 - 800 - 280 - 150 - 300, 'net profit value';
  assert (s ->> 'gross_profit')::numeric = (acc ->> 'gross_profit_pkr')::numeric, 'gross profit matches';
  assert (s ->> 'orders')::int = 3 and (s ->> 'cancelled')::int = 1 and (s ->> 'returned')::int = 1, 'order counts';
  assert (s ->> 'return_rate')::numeric = 50 and (s ->> 'aov')::int = 2250, 'rates';
  foreach k in array array['orders', 'revenue', 'cogs', 'courier', 'ret_courier', 'expenses', 'net_profit', 'gross_profit', 'items', 'new_customers'] loop
    assert (select sum((e ->> k)::numeric) from jsonb_array_elements(r -> 'series') e) = (s ->> k)::numeric, 'series add up for ' || k;
  end loop;
  assert (select count(*) from jsonb_array_elements(r -> 'by_city') c where c ->> 'city' = 'Lahore') = 1, 'cities merged regardless of case';
  assert (select (c ->> 'orders')::int from jsonb_array_elements(r -> 'by_city') c where c ->> 'city' = 'Lahore') = 2, 'lahore orders';
  assert (r -> 'funnel' -> 0 ->> 'orders')::int = 3 and (r -> 'funnel' -> 3 ->> 'orders')::int = 1, 'funnel';
  assert (select sum((e ->> 2)::int) from jsonb_array_elements(r -> 'by_hour') e) = 3, 'heatmap counts every order';
  assert (r -> 'returns_by_reason' -> 0 ->> 'reason') = 'refused', 'returns by reason';
  assert (r -> 'top_products' -> 0 ->> 'name') = 'Vase' and (r -> 'top_products' -> 0 ->> 'profit')::int = 1200, 'top product profit';
  assert (r -> 'prev' ->> 'orders')::int = 0, 'previous period is empty';
  r := public.shop_admin_report(current_date - 400, current_date, 'month');
  assert (r -> 'summary' ->> 'revenue')::int = 2250, 'monthly view has the same totals';
  perform t.throws($q$ select public.shop_admin_report(current_date - 900, current_date, 'day') $q$, 'invalid_input');
  perform t.throws($q$ select public.shop_admin_report(current_date, current_date - 1, 'day') $q$, 'invalid_input');
  perform t.out();
end $$;

-- manager rights: prices, discounts, reports, buying costs
do $$ declare r jsonb; begin
  perform t.login(t.id('manager'));
  update public.shop_products set price_pkr = 2100 where id = t.id('vase');
  perform t.throws($q$ select public.shop_admin_report(current_date - 6, current_date, 'day') $q$, 'not_authorized');
  perform t.login(t.id('owner'));
  perform public.shop_set_staff_perms(t.id('manager'), array['reports']);
  perform t.login(t.id('manager'));
  perform t.throws($q$ update public.shop_products set price_pkr = 2200 where id = t.id('vase') $q$, 'not_authorized');
  perform t.throws($q$ update public.shop_products set sale_percent = 10 where id = t.id('vase') $q$, 'not_authorized');
  update public.shop_products set name_en = 'Blue vase' where id = t.id('vase');
  assert (select name_en from public.shop_products where id = t.id('vase')) = 'Blue vase', 'manager still edits names';
  perform t.throws($q$ insert into public.shop_discounts (code, kind, value) values ('NOPE5', 'percent', 5) $q$, 'row-level security');
  r := public.shop_admin_report(current_date - 6, current_date, 'day');
  assert (r -> 'summary' ->> 'revenue')::int = 2250, 'manager sees sales';
  assert not (r -> 'summary' ? 'cogs') and not (r -> 'summary' ? 'net_profit') and not (r -> 'series' -> 0 ? 'net_profit'), 'no costs or profit';
  assert not (r -> 'top_products' -> 0 ? 'profit') and not (r -> 'stock' ? 'value_pkr') and r ->> 'costs' = 'false', 'no costs in breakdowns';
  perform t.login(t.id('owner'));
  perform public.shop_set_staff_perms(t.id('manager'), array['reports', 'see_costs', 'prices']);
  perform t.login(t.id('manager'));
  r := public.shop_admin_report(current_date - 6, current_date, 'day');
  assert (r -> 'summary' ->> 'cogs')::int = 800, 'costs shown when allowed';
  update public.shop_products set price_pkr = 2000 where id = t.id('vase');
  perform t.login(t.id('packer'));
  perform t.throws($q$ select public.shop_admin_report(current_date - 6, current_date, 'day') $q$, 'not_authorized');
  perform t.throws($q$ select public.shop_admin_cashbook(current_date - 6, current_date) $q$, 'not_authorized');
  perform t.out();
end $$;

-- cash book: opening balances, money in and out, transfers
do $$ declare c jsonb; cash jsonb; bank jsonb; begin
  perform t.login(t.id('owner'));
  update public.shop_books set start_on = current_date - 30, opening_cash = 1000;
  perform t.login(t.id('accountant'));
  insert into public.shop_money_moves (moved_on, kind, from_account, to_account, amount_pkr) values (current_date, 'transfer', 'cash', 'bank', 500);
  perform t.throws($q$ insert into public.shop_money_moves (moved_on, kind, from_account, amount_pkr) values (current_date, 'transfer', 'cash', 5) $q$, 'check');
  c := public.shop_admin_cashbook(current_date - 6, current_date);
  select x into cash from jsonb_array_elements(c -> 'accounts') x where x ->> 'account' = 'cash';
  select x into bank from jsonb_array_elements(c -> 'accounts') x where x ->> 'account' = 'bank';
  assert (cash ->> 'opening')::int = 1000 and (cash ->> 'in')::int = 2250 and (cash ->> 'out')::int = 500
     and (cash ->> 'closing')::int = 2750, 'cash account: ' || cash::text;
  assert (bank ->> 'opening')::int = 0 and (bank ->> 'closing')::int = 200, 'bank account: ' || bank::text;
  assert jsonb_array_length(c -> 'entries') = 4, 'order, expense and both sides of the transfer';
  c := public.shop_admin_cashbook(current_date + 1, current_date + 2);
  select x into cash from jsonb_array_elements(c -> 'accounts') x where x ->> 'account' = 'cash';
  assert (cash ->> 'opening')::int = 2750 and (cash ->> 'closing')::int = 2750, 'next period opens with the closing balance';
  delete from public.shop_money_moves;
  assert (select count(*) from public.shop_money_moves) = 1, 'only the owner deletes money moves';
  perform t.out();
end $$;

-- activity log: who changed what (old -> new); customers placing orders are not logged as staff work
do $$ declare a jsonb; e jsonb; begin
  perform t.login(t.id('owner'));
  update public.shop_products set price_pkr = 2400 where id = t.id('vase');
  a := public.shop_admin_activity(current_date, current_date);
  select x into e from jsonb_array_elements(a) x
   where x ->> 'entity_type' = 'shop_products' and x -> 'details' -> 'changed' ? 'price_pkr' and x ->> 'actor' = 'Owner Three';
  assert e -> 'details' -> 'changed' -> 'price_pkr' = '[2000, 2400]'::jsonb, 'price change recorded: ' || coalesce(e::text, a::text);
  assert e ->> 'area' = 'products', 'area';
  assert exists (select 1 from jsonb_array_elements(a) x where x ->> 'action' = 'shop_order_status' and x ->> 'actor' = 'Manager'), 'order steps by staff';
  assert exists (select 1 from jsonb_array_elements(a) x where x ->> 'entity_type' = 'shop_expenses' and x ->> 'actor' = 'Accountant'), 'expense added';
  assert exists (select 1 from jsonb_array_elements(a) x where x ->> 'action' = 'shop_staff_perms'), 'rights changes';
  assert not exists (select 1 from jsonb_array_elements(a) x where x ->> 'area' = 'customers'), 'customers placing orders are not staff work';
  a := public.shop_admin_activity(current_date, current_date, t.id('accountant'));
  assert (select bool_and(x ->> 'actor' = 'Accountant') from jsonb_array_elements(a) x), 'filter by person';
  a := public.shop_admin_activity(current_date, current_date, p_area => 'money');
  assert jsonb_array_length(a) >= 2 and (select bool_and(x ->> 'area' = 'money') from jsonb_array_elements(a) x), 'filter by area';
  perform t.throws($q$ select public.shop_admin_activity(current_date, current_date, p_area => 'x') $q$, 'invalid_input');
  perform t.out();
end $$;

\echo '>>> all shop phase 3 tests passed'
rollback;
