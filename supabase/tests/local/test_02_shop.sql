-- Shop: catalogue visibility, ordering (COD), stock, landed costs, roles, accounts.
\set ON_ERROR_STOP 1
begin;
-- the shop counts days in Pakistan time; so do these tests (current_date follows this setting)
set local timezone to 'Asia/Karachi';

create schema t;
grant usage on schema t to anon, authenticated;
create table t.ids (name text primary key, id uuid, txt text);
grant all on t.ids to anon, authenticated;
create function t.id(p text) returns uuid language sql stable as $$ select id from t.ids where name = p $$;
create function t.txt(p text) returns text language sql stable as $$ select txt from t.ids where name = p $$;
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
  ('00000000-0000-0000-0000-00000000f001', 'owner@example.com',   '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-00000000f002', 'manager@example.com', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-00000000f003', 'packer@example.com',  '{"full_name":"Packer"}'),
  ('00000000-0000-0000-0000-00000000f004', 'buyer@example.com',   '{"full_name":"Buyer"}');
insert into public.staff_members (user_id, role, display_name) values ('00000000-0000-0000-0000-00000000f001', 'super_admin', 'Owner');
insert into t.ids (name, id) values ('owner', '00000000-0000-0000-0000-00000000f001'), ('manager', '00000000-0000-0000-0000-00000000f002'),
  ('packer', '00000000-0000-0000-0000-00000000f003'), ('buyer', '00000000-0000-0000-0000-00000000f004');

do $$ declare v_p uuid; v_q uuid; v_r jsonb; v_o uuid; v jsonb; begin
  -- roles: the rishta super admin is the shop owner and adds the team
  perform t.login(t.id('owner'));
  assert public.shop_my_role() = 'owner', 'super admin is shop owner';
  perform public.shop_set_staff('manager@example.com', 'manager');
  perform public.shop_set_staff('PACKER@example.com', 'packer');
  perform t.login(t.id('buyer'));
  assert public.shop_my_role() is null, 'customer has no shop role';
  perform t.throws($q$ select public.shop_set_staff('buyer@example.com', 'owner') $q$, 'not_authorized');
  perform t.throws($q$ insert into public.shop_products (slug, name_en, price_pkr) values ('x', 'Hack', 1) $q$, 'row-level security');

  -- manager adds products; stock can't be typed in directly
  perform t.login(t.id('manager'));
  insert into public.shop_products (slug, sku, name_en, price_pkr, compare_at_pkr, is_listed, category_id)
  values ('red-dupatta', 'D-1', 'Red dupatta', 2500, 3000, true, (select id from public.shop_categories where slug = 'clothes'))
  returning id into v_p;
  insert into public.shop_products (slug, name_en, price_pkr, is_listed) values ('hidden-toy', 'Hidden toy', 900, false) returning id into v_q;
  insert into t.ids (name, id) values ('dupatta', v_p), ('toy', v_q);
  perform t.throws(format('update public.shop_products set stock = 99 where id = %L', v_p), 'permission denied');
  perform t.throws(format('select public.shop_stock_in(%L, 10, 1000)', v_p), 'not_authorized');
  assert (select count(*) from public.shop_product_costs) = 0, 'manager cannot see costs';
  perform t.throws(format('select unit_cost from public.shop_order_items limit 1'), 'permission denied');

  -- owner buys stock: 10 at 1,000 + 2,000 freight -> landed 1,200 each; then 10 more at 1,400 -> average 1,300
  perform t.login(t.id('owner'));
  v_r := public.shop_stock_in(v_p, 10, 1000, 2000, 0, 'Lahore wholesale');
  assert (v_r ->> 'landed_unit_cost')::numeric = 1200, 'landed cost includes freight';
  v_r := public.shop_stock_in(v_p, 10, 1400);
  assert (v_r ->> 'avg_unit_cost')::numeric = 1300 and (v_r ->> 'stock')::int = 20, 'weighted average cost';
  perform public.shop_stock_in(v_q, 5, 400);
  update public.shop_settings set shipping_fee_pkr = 200, free_shipping_over_pkr = 10000, cod_fee_pkr = 50;
end $$;

-- visitors without an account
select t.anon();
do $$ declare v jsonb; begin
  assert (select count(*) from public.shop_products) = 1, 'visitors see listed products only';
  perform t.throws($q$ select * from public.shop_product_costs $q$, 'permission denied');
  perform t.throws($q$ select * from public.shop_orders $q$, 'permission denied');
  perform t.throws($q$ select * from public.shop_stock_moves $q$, 'permission denied');
  -- online payments are switched off; prices come from the database, not the browser
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"0300-1234567","city":"Lahore","address":"House 1, Street 2, Model Town"}', 'card') $q$, t.id('dupatta')),
     'payment_method_unavailable');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"0300-1234567","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('toy')),
     'product_unavailable');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":50}]',
     '{"name":"Ayesha","phone":"0300-1234567","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('dupatta')),
     'invalid_input');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"12345","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('dupatta')),
     'invalid_input');
  v := public.shop_place_order(jsonb_build_array(jsonb_build_object('product_id', t.id('dupatta'), 'qty', 2),
                                                  jsonb_build_object('product_id', t.id('dupatta'), 'qty', 1)),
       '{"name":"Ayesha","phone":"+92 300 1234567","city":"Lahore","address":"House 1, Street 2, Model Town","note":"Call first"}');
  assert (v ->> 'subtotal_pkr')::int = 7500 and (v ->> 'shipping_pkr')::int = 200 and (v ->> 'cod_fee_pkr')::int = 50
     and (v ->> 'total_pkr')::int = 7750, 'totals worked out by the database';
  assert v ->> 'status' = 'pending' and v ->> 'order_no' like 'ZS-%', 'order placed';
  insert into t.ids (name, txt) values ('no1', v ->> 'order_no'), ('tok1', v ->> 'token');
  assert public.shop_order_status(v ->> 'order_no', 'wrong') is null, 'wrong token -> nothing';
  assert public.shop_order_status(v ->> 'order_no', v ->> 'token') ->> 'total_pkr' = '7750', 'order page with token';
  assert public.shop_track_order(v ->> 'order_no', '03001234567') is not null, 'track with number + phone';
  assert public.shop_track_order(v ->> 'order_no', '03119999999') is null, 'wrong phone -> nothing';
  -- free shipping over the threshold
  v := public.shop_place_order(jsonb_build_array(jsonb_build_object('product_id', t.id('dupatta'), 'qty', 4)),
       '{"name":"Bilal","phone":"03211234567","city":"Multan","address":"Shop 4, Main Bazaar, Multan"}');
  assert (v ->> 'shipping_pkr')::int = 0 and (v ->> 'total_pkr')::int = 10050, 'free shipping over 10,000';
  insert into t.ids (name, txt) values ('no2', v ->> 'order_no'), ('tok2', v ->> 'token');
  -- the customer cancels order 2 while pending -> stock comes back
  perform public.shop_cancel_order(t.txt('no2'), t.txt('tok2'));
  perform t.throws(format('select public.shop_cancel_order(%L, %L)', t.txt('no2'), t.txt('tok2')), 'invalid_state');
  -- fake-order limit: 3 open orders per number
  perform public.shop_place_order(jsonb_build_array(jsonb_build_object('product_id', t.id('dupatta'), 'qty', 1)),
       '{"name":"Ayesha","phone":"03001234567","city":"Lahore","address":"House 1, Street 2, Model Town"}');
  perform public.shop_place_order(jsonb_build_array(jsonb_build_object('product_id', t.id('dupatta'), 'qty', 1)),
       '{"name":"Ayesha","phone":"03001234567","city":"Lahore","address":"House 1, Street 2, Model Town"}');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"03001234567","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('dupatta')),
     'too_many_requests');
end $$;

select t.out();
do $$ begin
  assert (select stock from public.shop_products where id = t.id('dupatta')) = 20 - 3 - 1 - 1, 'stock taken by orders, returned on cancel';
end $$;

-- staff work the order
do $$ declare v_o uuid; v jsonb; begin
  select id into v_o from public.shop_orders where order_no = t.txt('no1');
  perform t.login(t.id('packer'));
  assert (select count(*) from public.shop_orders) = 4, 'packer sees orders';
  perform t.throws(format('select public.shop_admin_update_order(%L, ''confirmed'')', v_o), 'not_authorized');
  perform t.throws($q$ select public.shop_admin_accounts(current_date, current_date) $q$, 'not_authorized');
  perform t.login(t.id('manager'));
  perform public.shop_admin_update_order(v_o, 'confirmed');
  perform t.throws(format('select public.shop_admin_update_order(%L, ''delivered'')', v_o), 'invalid_state');
  perform t.login(t.id('packer'));
  perform public.shop_admin_update_order(v_o, 'packed');
  perform t.throws(format('select public.shop_admin_update_order(%L, ''shipped'')', v_o), 'invalid_input');
  perform public.shop_admin_update_order(v_o, 'shipped', 'tcs', 'TCS123456');
  perform t.login(t.id('owner'));
  update public.shop_couriers set tracking_url = 'https://example.com/track?n={n}' where code = 'tcs';
  perform public.shop_admin_update_order(v_o, p_courier_cost => 300);
  perform public.shop_admin_update_order(v_o, 'delivered');
  assert (select payment_status from public.shop_orders where id = v_o) = 'unpaid', 'courier cash not received yet';
  perform public.shop_admin_create_settlement('tcs', current_date, 'bank', jsonb_build_array(jsonb_build_object('order_id', v_o)));
  insert into public.shop_expenses (category, amount_pkr, note) values ('packaging', 500, 'boxes');

  perform t.anon();
  v := public.shop_order_status(t.txt('no1'), t.txt('tok1'));
  assert v ->> 'status' = 'delivered' and v ->> 'payment_status' = 'paid', 'COD paid when the courier pays us';
  assert v ->> 'tracking_url' = 'https://example.com/track?n=TCS123456', 'tracking link built';
  assert jsonb_array_length(v -> 'events') = 5, 'timeline';

  -- accounts: 3 sold @ 2,500 with landed cost 1,200 (bought first) -> stock bought at 1,300 average at sale time
  perform t.login(t.id('owner'));
  v := public.shop_admin_accounts(current_date - 1, current_date + 1);
  assert (v ->> 'orders_sold')::int = 3 and (v ->> 'orders_cancelled')::int = 1, 'order counts';
  assert (v ->> 'cost_of_goods_pkr')::int = 5 * 1300, 'cost of goods uses landed average cost';
  assert (v ->> 'courier_cost_pkr')::int = 300 and (v ->> 'expenses_pkr')::int = 500, 'courier and expenses';
  assert (v ->> 'cash_received_pkr')::int = 7750, 'cash received';
  assert (v ->> 'freight_pkr')::int = 2000, 'freight in period';
  assert (v ->> 'stock_value_pkr')::int = 15 * 1300 + 5 * 400, 'stock value';
  assert (v ->> 'gross_profit_pkr')::numeric = 5 * 2500 - 5 * 1300, 'gross profit';
  assert (public.shop_admin_dashboard() ->> 'month_sales_pkr') is not null, 'owner sees sales';
  perform t.login(t.id('manager'));
  assert (public.shop_admin_dashboard() ->> 'month_sales_pkr') is null, 'manager does not see money totals';
  perform t.throws(format('select public.shop_adjust_stock(%L, -100, ''lost'')', t.id('dupatta')), 'invalid_input');
  assert public.shop_adjust_stock(t.id('dupatta'), -1, 'damaged in shop') = 14, 'stock adjusted with reason';
  -- a payment can never be written from the app
  perform t.throws(format('insert into public.shop_payments (order_id, method, provider, provider_ref, amount_pkr, status) values (%L, ''card'', ''x'', ''y'', 1, ''succeeded'')', v_o), 'permission denied');
  perform t.throws($q$ update public.shop_settings set card_enabled = true $q$, 'permission denied');
  perform t.out();
end $$;

\echo '>>> all shop tests passed'
rollback;
