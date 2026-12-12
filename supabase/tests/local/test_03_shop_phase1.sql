-- Shop phase 1: options, customers, manual / edited / bulk orders, returns, courier payments, accounts.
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
  ('00000000-0000-0000-0000-00000000f101', 'owner1@example.com',   '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-00000000f102', 'manager1@example.com', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-00000000f103', 'packer1@example.com',  '{"full_name":"Packer"}');
insert into public.staff_members (user_id, role, display_name) values ('00000000-0000-0000-0000-00000000f101', 'super_admin', 'Owner');
insert into t.ids (name, id) values ('owner', '00000000-0000-0000-0000-00000000f101'), ('manager', '00000000-0000-0000-0000-00000000f102'),
  ('packer', '00000000-0000-0000-0000-00000000f103');

-- product options: existing stock moves to the first option; stock is per option
do $$ declare v_p uuid; v_q uuid; v_s uuid; v_m uuid; v_l uuid; v jsonb; begin
  perform t.login(t.id('owner'));
  perform public.shop_set_staff('manager1@example.com', 'manager');
  perform public.shop_set_staff('packer1@example.com', 'packer');
  insert into public.shop_products (slug, name_en, price_pkr, is_listed, max_per_order) values ('kurta', 'Kurta', 2500, true, 5) returning id into v_p;
  insert into public.shop_products (slug, name_en, price_pkr, is_listed) values ('cap', 'Cap', 500, true) returning id into v_q;
  perform public.shop_stock_in(v_p, 5, 1000);
  perform public.shop_stock_in(v_q, 3, 100);
  perform t.login(t.id('manager'));
  update public.shop_products set option1_name = 'Size' where id = v_p;
  insert into public.shop_variants (product_id, option1, sort) values (v_p, 'S', 1) returning id into v_s;
  insert into public.shop_variants (product_id, option1, sort, price_pkr) values (v_p, 'M', 2, 2600) returning id into v_m;
  insert into public.shop_variants (product_id, option1, sort) values (v_p, 'L', 3) returning id into v_l;
  perform t.throws(format('update public.shop_variants set stock = 50 where id = %L', v_m), 'permission denied');
  assert (select stock from public.shop_variants where id = v_s) = 5, 'existing stock moved to the first option';
  assert (select stock from public.shop_products where id = v_p) = 5, 'product stock = sum of options';
  perform t.throws(format('select public.shop_adjust_stock(%L, 1, ''found one'')', v_p), 'choose_option');
  perform t.login(t.id('owner'));
  perform t.throws(format('select public.shop_stock_in(%L, 5, 1300)', v_p), 'choose_option');
  v := public.shop_stock_in(v_p, 5, 1300, p_variant => v_m);
  assert (v ->> 'avg_unit_cost')::numeric = 1150 and (v ->> 'stock')::int = 10, 'average cost over all options';
  perform t.throws(format('delete from public.shop_variants where id = %L', v_m), 'invalid_state');
  update public.shop_variants set is_active = false where id = v_l;
  insert into t.ids (name, id) values ('kurta', v_p), ('cap', v_q), ('S', v_s), ('M', v_m), ('L', v_l);
end $$;

select t.anon();
do $$ declare v jsonb; begin
  assert (select count(*) from public.shop_variants) = 2, 'visitors see active options of listed products';
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('kurta')),
     'choose_option');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","variant_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('kurta'), t.id('L')),
     'product_unavailable');
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","variant_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('cap'), t.id('M')),
     'product_unavailable');
  v := public.shop_place_order(jsonb_build_array(jsonb_build_object('product_id', t.id('kurta'), 'variant_id', t.id('M'), 'qty', 2)),
       '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}');
  assert (v ->> 'subtotal_pkr')::int = 5200 and (v ->> 'total_pkr')::int = 5450, 'option price used';
  assert v -> 'items' -> 0 ->> 'name' = 'Kurta (M)', 'option shown on the order';
  insert into t.ids (name, txt) values ('A', v ->> 'order_no');
end $$;

select t.out();
do $$ begin
  assert (select stock from public.shop_variants where id = t.id('M')) = 3, 'option stock taken';
  assert (select stock from public.shop_products where id = t.id('kurta')) = 8, 'product stock follows';
  assert (select count(*) from public.shop_customers where phone = '03001112223') = 1, 'customer saved';
end $$;

-- manual order, edit, customers, bulk steps
do $$ declare v jsonb; v_b uuid; v_c uuid; v_a uuid; begin
  v_a := (select id from public.shop_orders where order_no = t.txt('A'));
  perform t.login(t.id('packer'));
  assert (select count(*) from public.shop_customers) = 0, 'packers do not see the customer list';
  assert (select count(*) from public.shop_message_templates) = 4, 'packers can use message templates';
  update public.shop_message_templates set body_en = 'hacked' where code = 'confirm';
  assert (select count(*) from public.shop_message_templates where body_en = 'hacked') = 0, 'packers cannot change templates';
  perform t.throws($q$ select public.shop_admin_customers() $q$, 'not_authorized');
  perform t.throws($q$ select public.shop_admin_create_order('[]', '{}') $q$, 'not_authorized');

  perform t.login(t.id('manager'));
  perform t.throws(format($q$ select public.shop_admin_create_order('[{"product_id":"%s","variant_id":"%s","qty":1}]',
     '{"name":"Bilal","phone":"0321-5556667","city":"Multan","address":"Shop 4, Main Bazaar, Multan"}', p_paid => true) $q$,
     t.id('kurta'), t.id('S')), 'not_authorized');
  v := public.shop_admin_create_order(
         jsonb_build_array(jsonb_build_object('product_id', t.id('kurta'), 'variant_id', t.id('S'), 'qty', 1, 'unit_price_pkr', 2000)),
         '{"name":"Bilal","phone":"0321-5556667","city":"Multan","address":"Shop 4, Main Bazaar, Multan"}',
         'whatsapp', p_shipping_pkr => 0, p_discount_pkr => 100);
  assert (v ->> 'total_pkr')::int = 1900, 'staff price, free delivery and discount';
  v_b := (v ->> 'id')::uuid;
  assert (select status from public.shop_orders where id = v_b) = 'confirmed', 'manual orders start confirmed';
  assert (select stock from public.shop_variants where id = t.id('S')) = 4, 'manual order takes stock';
  v := public.shop_admin_edit_order(v_b,
         jsonb_build_array(jsonb_build_object('product_id', t.id('kurta'), 'variant_id', t.id('M'), 'qty', 1, 'unit_price_pkr', 2600)),
         '{"name":"Bilal Ahmed","phone":"03215556667","city":"Multan","address":"Shop 4, Main Bazaar, near clock tower"}');
  assert (v ->> 'total_pkr')::int = 2500, 'edited total';
  assert (select stock from public.shop_variants where id = t.id('S')) = 5 and (select stock from public.shop_variants where id = t.id('M')) = 2,
    'edit puts old items back and takes new ones';
  assert (select customer_name from public.shop_orders where id = v_b) = 'Bilal Ahmed', 'customer details edited';
  perform t.out();
  assert jsonb_array_length(public.shop_order_status((select order_no from public.shop_orders where id = v_b),
         (select access_token from public.shop_orders where id = v_b)) -> 'events') = 2, 'staff-only steps hidden from customer';
  assert (select count(*) from public.shop_order_events where order_id = v_b and status = 'edited') = 1, 'edit logged for staff';

  perform t.login(t.id('owner'));
  v := public.shop_admin_create_order(
         jsonb_build_array(jsonb_build_object('product_id', t.id('kurta'), 'variant_id', t.id('S'), 'qty', 2)),
         '{"name":"Sana","phone":"03334445556","city":"Karachi","address":"Flat 7, Block 2, Clifton"}', 'phone', p_shipping_pkr => 200);
  v_c := (v ->> 'id')::uuid;
  assert (v ->> 'total_pkr')::int = 5200, 'manual order uses list price when none given';
  insert into t.ids (name, id) values ('B', v_b), ('C', v_c), ('Aid', v_a);

  perform t.login(t.id('packer'));
  perform t.throws(format('select public.shop_admin_edit_order(%L, p_discount_pkr => 0)', v_b), 'not_authorized');
  v := public.shop_admin_bulk_update(array[v_a, v_b], 'confirmed');
  assert (v ->> 'done')::int = 1 and jsonb_array_length(v -> 'failed') = 1, 'packers cannot confirm; already confirmed is skipped';
  perform t.login(t.id('manager'));
  perform public.shop_admin_bulk_update(array[v_a], 'confirmed');
  v := public.shop_admin_bulk_update(array[v_a, v_b, v_c], 'packed');
  assert (v ->> 'done')::int = 3, 'bulk pack';
end $$;

-- shipping, courier cash, returns, refunds, accounts
do $$ declare v jsonb; v_a uuid := t.id('Aid'); v_b uuid := t.id('B'); v_c uuid := t.id('C'); v_cust uuid; begin
  perform t.login(t.id('packer'));
  v := public.shop_admin_bulk_update(array[v_a, v_b], 'shipped');
  assert (v ->> 'done')::int = 0 and v -> 'failed' -> 0 ->> 'hint' = 'Choose the courier.', 'ship needs a courier';
  v := public.shop_admin_bulk_update(array[v_a, v_b], 'shipped', 'leopards');
  assert (v ->> 'done')::int = 2, 'bulk ship';
  perform public.shop_admin_update_order(v_c, 'shipped', 'own');

  perform t.login(t.id('owner'));
  v := public.shop_admin_courier_owed();
  assert v -> 0 ->> 'courier' = 'leopards' and (v -> 0 ->> 'in_transit_pkr')::int = 5450 + 2500, 'cash on the way with the courier';

  -- A came back undelivered
  perform t.login(t.id('manager'));
  perform t.throws(format($q$ select public.shop_admin_record_return(%L, 'customer_return', 'quality') $q$, v_a), 'invalid_state');
  v := public.shop_admin_record_return(v_a, 'rto', 'refused', 'Customer refused at door', p_return_courier_cost => 150);
  assert (v ->> 'order_returned')::boolean, 'parcel returned';
  assert (select stock from public.shop_variants where id = t.id('M')) = 4, 'returned items back in stock';
  assert (select status from public.shop_orders where id = v_a) = 'returned', 'order marked returned';

  -- B delivered by Leopards: unpaid until Leopards pays us
  perform public.shop_admin_update_order(v_b, 'delivered');
  assert (select payment_status from public.shop_orders where id = v_b) = 'unpaid', 'courier cash still owed';
  perform t.throws(format($q$ select public.shop_admin_create_settlement('leopards', current_date, 'bank', '[{"order_id":"%s"}]') $q$, v_b), 'not_authorized');
  perform t.login(t.id('owner'));
  perform t.throws(format($q$ select public.shop_admin_create_settlement('tcs', current_date, 'bank', '[{"order_id":"%s"}]') $q$, v_b), 'invalid_input');
  v := public.shop_admin_create_settlement('leopards', current_date, 'bank', jsonb_build_array(jsonb_build_object('order_id', v_b)),
                                           200, 50, 'LCS-778');
  assert (v ->> 'net_received_pkr')::int = 2250, 'net = cash - charges - deductions';
  assert (select payment_status = 'paid' and courier_cost_pkr = 200 from public.shop_orders where id = v_b), 'order paid, courier charge saved';
  assert (select count(*) from public.shop_expenses where category = 'courier' and amount_pkr = 50) = 1, 'deductions are an expense';
  perform t.throws(format($q$ select public.shop_admin_create_settlement('leopards', current_date, 'bank', '[{"order_id":"%s"}]') $q$, v_b), 'invalid_input');

  -- C delivered by own rider: paid at the door; then returned in two parts
  perform public.shop_admin_update_order(v_c, 'delivered');
  assert (select payment_status from public.shop_orders where id = v_c) = 'paid', 'own delivery collects cash';
  perform t.login(t.id('manager'));
  perform t.throws(format($q$ select public.shop_admin_record_return(%L, 'customer_return', 'quality', p_refund_pkr => 100, p_refund_method => 'cash') $q$, v_c),
    'not_authorized');
  perform t.login(t.id('owner'));
  perform t.throws(format($q$ select public.shop_admin_record_return(%L, 'customer_return', 'quality', p_refund_pkr => 6000, p_refund_method => 'cash') $q$, v_c),
    'invalid_input');
  v := public.shop_admin_record_return(v_c, 'customer_return', 'damaged',
         p_items => jsonb_build_array(jsonb_build_object('item_id', (select id from public.shop_order_items where order_id = v_c), 'qty', 1, 'condition', 'damaged')),
         p_refund_pkr => 2500, p_refund_method => 'easypaisa');
  assert not (v ->> 'order_returned')::boolean and (v ->> 'items_left')::int = 1, 'part return';
  assert (select stock from public.shop_variants where id = t.id('S')) = 3, 'damaged item not put back';
  perform t.throws(format($q$ select public.shop_admin_record_return(%L, 'customer_return', 'quality', p_refund_pkr => 2701, p_refund_method => 'cash') $q$, v_c),
    'invalid_input');
  v := public.shop_admin_record_return(v_c, 'customer_return', 'size_issue', p_refund_pkr => 2700, p_refund_method => 'cash');
  assert (v ->> 'order_returned')::boolean, 'rest returned';
  assert (select status = 'returned' and payment_status = 'refunded' from public.shop_orders where id = v_c), 'fully refunded';
  assert (select stock from public.shop_variants where id = t.id('S')) = 4, 'good item put back';

  -- accounts: only B is a sale. Cost 1,150 a unit (average when sold).
  v := public.shop_admin_accounts(current_date - 1, current_date + 1);
  assert (v ->> 'orders_sold')::int = 1 and (v ->> 'orders_returned')::int = 2, 'counts';
  assert (v ->> 'revenue_pkr')::int = 2500 and (v ->> 'cost_of_goods_pkr')::int = 1150, 'sale and its cost';
  assert (v ->> 'damaged_loss_pkr')::int = 1150, 'damaged return is a loss';
  assert (v ->> 'return_courier_pkr')::int = 150 and (v ->> 'courier_cost_pkr')::int = 200, 'courier costs';
  assert (v ->> 'refunds_paid_pkr')::int = 5200 and (v ->> 'cash_received_pkr')::int = 2500 + 5200, 'cash in and out';
  assert (v ->> 'net_profit_pkr')::numeric = 2500 - 1150 - 1150 - 200 - 150 - 50, 'net profit';
  assert (v ->> 'courier_paid_pkr')::int = 2250, 'courier payments';
  assert (v ->> 'stock_units')::int = 4 + 4 + 0 + 3, 'stock incl. all options';

  -- stats and customers
  v := public.shop_admin_return_stats(current_date - 1, current_date + 1);
  assert (v ->> 'rto')::int = 1 and (v ->> 'customer_returns')::int = 2 and (v ->> 'sent')::int = 3, 'return stats';
  assert (v -> 'by_reason' ->> 'refused')::int = 1, 'by reason';
  v := public.shop_admin_customers(p_filter => 'risky');
  assert (v ->> 'total')::int = 2, 'customers with returns';
  v := public.shop_admin_customers('0300 111');
  assert (v ->> 'total')::int = 1 and (v -> 'rows' -> 0 ->> 'returned')::int = 1, 'search by phone';

  -- block a fake buyer: the website refuses, staff can still add an order
  select id into v_cust from public.shop_customers where phone = '03001112223';
  update public.shop_customers set is_blocked = true, block_reason = 'Refused parcel', tags = array['fake'] where id = v_cust;
  perform t.anon();
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
     '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}') $q$, t.id('cap')),
     'customer_blocked');
  perform t.login(t.id('manager'));
  assert (public.shop_admin_customers(p_filter => 'blocked') ->> 'total')::int = 1, 'blocked list';
  perform public.shop_admin_create_order(jsonb_build_array(jsonb_build_object('product_id', t.id('cap'), 'qty', 1)),
     '{"name":"Ayesha","phone":"03001112223","city":"Lahore","address":"House 1, Street 2, Model Town"}');

  -- exchange: B's kurta swapped; the new order is linked
  perform t.login(t.id('owner'));
  perform public.shop_admin_record_return(v_b, 'exchange', 'size_issue');
  v := public.shop_admin_create_order(
         jsonb_build_array(jsonb_build_object('product_id', t.id('kurta'), 'variant_id', t.id('S'), 'qty', 1, 'unit_price_pkr', 0)),
         '{"name":"Bilal Ahmed","phone":"03215556667","city":"Multan","address":"Shop 4, Main Bazaar, near clock tower"}',
         p_shipping_pkr => 0, p_exchange_for => v_b);
  assert (select source from public.shop_orders where id = (v ->> 'id')::uuid) = 'exchange', 'exchange order';
  assert (select exchange_order_id from public.shop_returns where order_id = v_b and kind = 'exchange') = (v ->> 'id')::uuid, 'linked';
  -- an option with stock can only be hidden; the product can still be deleted
  delete from public.shop_products where id = t.id('kurta');
  set constraints all immediate;
  assert (select count(*) from public.shop_order_items where variant_id is not null) = 0, 'sold items keep their names';
  assert (select count(*) from public.shop_variants) = 0, 'options go with the product';
  perform t.out();
end $$;

\echo '>>> all shop phase 1 tests passed'
rollback;
