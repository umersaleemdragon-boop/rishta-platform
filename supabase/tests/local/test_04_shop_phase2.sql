-- Shop phase 2: timed sales, discount codes, delivery zones, suppliers & purchase orders, stock tools.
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
  ('00000000-0000-0000-0000-00000000f201', 'owner2@example.com',   '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-00000000f202', 'manager2@example.com', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-00000000f203', 'packer2@example.com',  '{"full_name":"Packer"}');
insert into public.staff_members (user_id, role, display_name) values ('00000000-0000-0000-0000-00000000f201', 'super_admin', 'Owner');
insert into t.ids (name, id) values ('owner', '00000000-0000-0000-0000-00000000f201'), ('manager', '00000000-0000-0000-0000-00000000f202'),
  ('packer', '00000000-0000-0000-0000-00000000f203');


-- setup: staff, products, a sale
do $$ declare v_a uuid; v_b uuid; v_s uuid; v_m uuid; begin
  perform t.login(t.id('owner'));
  perform public.shop_set_staff('manager2@example.com', 'manager');
  perform public.shop_set_staff('packer2@example.com', 'packer');
  update public.shop_settings set shipping_fee_pkr = 250, free_shipping_over_pkr = 10000, cod_fee_pkr = 0, per_kg_pkr = 100;
  insert into public.shop_products (slug, name_en, sku, price_pkr, is_listed, weight_grams) values ('lamp', 'Lamp', 'LAMP', 2000, true, 1500) returning id into v_a;
  insert into public.shop_products (slug, name_en, price_pkr, is_listed, option1_name) values ('dress', 'Dress', 4000, true, 'Size') returning id into v_b;
  insert into public.shop_variants (product_id, option1, sku) values (v_b, 'S', 'DRESS-S') returning id into v_s;
  insert into public.shop_variants (product_id, option1, sku, price_pkr) values (v_b, 'M', 'DRESS-M', 5000) returning id into v_m;
  perform public.shop_stock_in(v_a, 10, 800);
  perform public.shop_stock_in(v_b, 5, 1500, p_variant => v_s);
  perform public.shop_stock_in(v_b, 5, 1800, p_variant => v_m);
  insert into t.ids (name, id) values ('lamp', v_a), ('dress', v_b), ('S', v_s), ('M', v_m);
  perform t.out();
end $$;

-- timed sales follow the clock; the quote and the order use the sale price
do $$ declare q jsonb; begin
  perform t.login(t.id('manager'));
  update public.shop_products set sale_percent = 25, sale_starts_at = now() + interval '1 day' where id = t.id('dress');
  perform t.anon();
  q := public.shop_quote(format('[{"product_id":"%s","variant_id":"%s","qty":1}]', t.id('dress'), t.id('M'))::jsonb);
  assert (q ->> 'subtotal_pkr')::int = 5000, 'sale not started yet';
  perform t.login(t.id('manager'));
  update public.shop_products set sale_starts_at = now() - interval '1 hour', sale_ends_at = now() + interval '1 day' where id = t.id('dress');
  perform t.anon();
  q := public.shop_quote(format('[{"product_id":"%s","variant_id":"%s","qty":1},{"product_id":"%s","variant_id":"%s","qty":1}]',
                                t.id('dress'), t.id('M'), t.id('dress'), t.id('S'))::jsonb, 'Lahore');
  assert (q ->> 'subtotal_pkr')::int = 3750 + 3000, 'option prices with 25% off: ' || q::text;
  assert (q ->> 'shipping_pkr')::int = 250, 'default delivery';
  perform t.out();
end $$;

-- delivery zones: city match (any case / spaces), free-over, per kg, COD fee, no COD
do $$ declare q jsonb; begin
  perform t.login(t.id('manager'));
  perform t.throws($q$ insert into public.shop_delivery_zones (name, cities, fee_pkr) values ('X', '{x}', 1) $q$, 'row-level security');
  perform t.login(t.id('owner'));
  insert into public.shop_delivery_zones (name, cities, fee_pkr, free_over_pkr, cod_fee_pkr, per_kg_pkr, days_en)
    values ('Lahore city', '{Lahore, "Lahore Cantt"}', 150, 3000, 50, 50, '1-2 days');
  insert into public.shop_delivery_zones (name, cities, fee_pkr, cod_allowed, sort) values ('Far areas', '{Gilgit,Skardu}', 600, false, 2);
  perform t.anon();
  perform t.throws('select count(*) from public.shop_delivery_zones', 'permission denied');
  -- lamp 1.5 kg x2 = 3 kg -> 2 extra kg
  q := public.shop_quote(format('[{"product_id":"%s","qty":2}]', t.id('lamp'))::jsonb, '  lahore   cantt ');
  assert (q ->> 'shipping_pkr')::int = 0 and q ->> 'zone' = 'Lahore city' and (q ->> 'cod_fee_pkr')::int = 50, 'free over 3000 in zone: ' || q::text;
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'LAHORE');
  assert (q ->> 'shipping_pkr')::int = 150 + 50 and (q ->> 'total_pkr')::int = 2000 + 200 + 50, 'zone fee + 1 extra kg + cod fee: ' || q::text;
  q := public.shop_quote(format('[{"product_id":"%s","qty":2}]', t.id('lamp'))::jsonb, 'Multan');
  assert (q ->> 'shipping_pkr')::int = 250 + 200 and (q ->> 'cod_allowed')::boolean, 'default fee + 2 extra kg at settings rate';
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Skardu');
  assert not (q ->> 'cod_allowed')::boolean, 'no COD in far areas';
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
    '{"name":"Ali","phone":"03001112233","city":"Skardu","address":"House 1, Main Bazaar"}') $q$, t.id('lamp')), 'cod_not_available');
  perform t.out();
end $$;

-- discount codes
do $$ declare q jsonb; o jsonb; begin
  perform t.login(t.id('packer'));
  perform t.throws($q$ insert into public.shop_discounts (code, kind, value) values ('PACK', 'fixed', 10) $q$, 'row-level security');
  perform t.login(t.id('manager'));
  perform t.throws($q$ insert into public.shop_discounts (code, kind, value) values ('BAD', 'percent', 95) $q$, 'check');
  insert into public.shop_discounts (code, kind, value, max_discount_pkr, min_order_pkr) values ('EID10', 'percent', 10, 300, 2000);
  insert into public.shop_discounts (code, kind, value, max_uses, once_per_phone) values ('FLAT500', 'fixed', 500, 1, false);
  insert into public.shop_discounts (code, kind) values ('FREESHIP', 'free_shipping');
  insert into public.shop_discounts (code, kind, value, ends_at, starts_at) values ('OLD', 'fixed', 100, now() - interval '1 day', now() - interval '2 days');
  perform t.anon();
  perform t.throws('select count(*) from public.shop_discounts', 'permission denied');
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'eid10');
  assert q ->> 'code_status' = 'ok' and (q ->> 'discount_pkr')::int = 200, 'lower-case code works, 10%: ' || q::text;
  q := public.shop_quote(format('[{"product_id":"%s","qty":5}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'EID10');
  assert (q ->> 'discount_pkr')::int = 300, 'percent capped';
  q := public.shop_quote(format('[{"product_id":"%s","variant_id":"%s","qty":1}]', t.id('dress'), t.id('S'))::jsonb, 'Multan', 'cod', 'EID10');
  assert (q ->> 'code_status') = 'ok', 'min order counts the sale price (3000)';
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'OLD');
  assert q ->> 'code_status' = 'expired', 'expired code';
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'NOPE');
  assert q ->> 'code_status' = 'invalid' and (q ->> 'discount_pkr')::int = 0, 'unknown code';
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'FREESHIP');
  assert (q ->> 'shipping_pkr')::int = 0 and (q ->> 'total_pkr')::int = 2000, 'free delivery code: ' || q::text;

  o := public.shop_place_order(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb,
         '{"name":"Sara","phone":"03004445566","city":"Multan","address":"House 9, Street 2, Cantt"}', 'cod', 'EID10');
  assert (o ->> 'discount_pkr')::int = 200 and (o ->> 'total_pkr')::int = 2000 + 350 - 200, 'order with code: ' || o::text;
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
    '{"name":"Sara","phone":"03004445566","city":"Multan","address":"House 9, Street 2, Cantt"}', 'cod', 'EID10') $q$, t.id('lamp')), 'code_not_valid');
  q := public.shop_quote(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb, 'Multan', 'cod', 'EID10', '0300-4445566');
  assert q ->> 'code_status' = 'used', 'once per phone';
  o := public.shop_place_order(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb,
         '{"name":"Bilal","phone":"03007778899","city":"Lahore","address":"House 3, Street 7, Johar Town"}', 'cod', 'FLAT500');
  assert (o ->> 'discount_pkr')::int = 500, 'fixed code';
  perform t.throws(format($q$ select public.shop_place_order('[{"product_id":"%s","qty":1}]',
    '{"name":"Hina","phone":"03001231231","city":"Lahore","address":"House 4, Street 7, Johar Town"}', 'cod', 'FLAT500') $q$, t.id('lamp')), 'code_not_valid');
  perform t.login(t.id('manager'));
  assert (select (x ->> 'uses')::int from jsonb_array_elements(public.shop_admin_discounts()) x where x ->> 'code' = 'FLAT500') = 1, 'uses counted';
  perform t.out();
end $$;

-- staff order without a typed delivery charge uses the zone
do $$ declare o jsonb; begin
  perform t.login(t.id('manager'));
  o := public.shop_admin_create_order(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb,
         '{"name":"Zara","phone":"03005550000","city":"Lahore","address":"House 5, Street 1, DHA Phase 5"}');
  assert (o ->> 'total_pkr')::int = 2000 + 200 + 50, 'staff order uses zone fee: ' || o::text;
  perform t.out();
end $$;

-- suppliers and purchase orders
do $$ declare v_sup uuid; po jsonb; r jsonb; v_i1 uuid; v_i2 uuid; s jsonb; begin
  perform t.login(t.id('manager'));
  perform t.throws($q$ insert into public.shop_suppliers (name) values ('Nope') $q$, 'row-level security');
  perform t.throws($q$ select public.shop_admin_suppliers() $q$, 'not_authorized');
  perform t.login(t.id('owner'));
  insert into public.shop_suppliers (name, phone, city) values ('Anarkali Traders', '0300 1234567', 'Lahore') returning id into v_sup;
  perform t.throws(format($q$ select public.shop_admin_save_po(null, %L, '[{"product_id":"%s","qty":5,"unit_cost":1000}]') $q$,
                          v_sup, t.id('dress')), 'choose_option');
  -- 10 lamps x 900 + 4 dresses (M) x 2000 = 17000; freight 1700 -> lamps get 900/17000*1700 = 90 per piece
  po := public.shop_admin_save_po(null, v_sup, format('[{"product_id":"%s","qty":10,"unit_cost":900},{"product_id":"%s","variant_id":"%s","qty":4,"unit_cost":2000}]',
          t.id('lamp'), t.id('dress'), t.id('M'))::jsonb, 'ordered', null, null, 1700);
  assert po ->> 'po_no' like 'PO-1%', 'po number';
  select id into v_i1 from public.shop_po_items where po_id = (po ->> 'id')::uuid and variant_id is null;
  select id into v_i2 from public.shop_po_items where po_id = (po ->> 'id')::uuid and variant_id is not null;
  s := (select x from jsonb_array_elements(public.shop_admin_stock_report()) x where x ->> 'sku' = 'LAMP');
  assert (s ->> 'on_order')::int = 10, 'on order shows in the stock report';
  r := public.shop_admin_receive_po((po ->> 'id')::uuid, format('[{"item_id":"%s","qty":6}]', v_i1)::jsonb);
  assert r ->> 'status' = 'part_received', 'part received';
  assert (select freight_total from public.shop_stock_moves where note like (po ->> 'po_no') || '%' order by id desc limit 1) = 540, 'freight share 6 x 90';
  perform t.throws(format($q$ select public.shop_admin_save_po(%L, %L, '[{"product_id":"%s","qty":1,"unit_cost":1}]') $q$,
                          po ->> 'id', v_sup, t.id('lamp')), 'invalid_state');
  perform t.throws(format($q$ select public.shop_admin_receive_po(%L, '[{"item_id":"%s","qty":5}]') $q$, po ->> 'id', v_i1), 'invalid_input');
  r := public.shop_admin_receive_po((po ->> 'id')::uuid, format('[{"item_id":"%s","qty":4},{"item_id":"%s","qty":4}]', v_i1, v_i2)::jsonb);
  assert r ->> 'status' = 'received' and (r ->> 'value_pkr')::int = 17000 + 1700, 'fully received, value incl. freight';
  assert (select stock from public.shop_variants where id = t.id('M')) = 5 - 0 + 4, 'dress M stock went up';
  perform public.shop_admin_pay_supplier(v_sup, 10000, current_date, 'bank', (po ->> 'id')::uuid, 'chq 1');
  s := (select x from jsonb_array_elements(public.shop_admin_suppliers()) x where x ->> 'name' = 'Anarkali Traders');
  assert (s ->> 'bought_pkr')::int = 18700 and (s ->> 'paid_pkr')::int = 10000 and (s ->> 'owed_pkr')::int = 8700, 'supplier balance: ' || s::text;
  assert (select (x ->> 'paid_pkr')::int from jsonb_array_elements(public.shop_admin_pos()) x where x ->> 'po_no' = po ->> 'po_no') = 10000, 'po paid';
  -- a draft can be cancelled; a received one cannot
  po := public.shop_admin_save_po(null, v_sup, format('[{"product_id":"%s","qty":2,"unit_cost":900}]', t.id('lamp'))::jsonb, 'draft');
  perform public.shop_admin_cancel_po((po ->> 'id')::uuid);
  assert (select status from public.shop_purchase_orders where id = (po ->> 'id')::uuid) = 'cancelled', 'cancelled';
  s := (select x from jsonb_array_elements(public.shop_admin_suppliers()) x where x ->> 'name' = 'Anarkali Traders');
  assert (s ->> 'owed_pkr')::int = 8700, 'cancelled po owes nothing';
  perform t.out();
end $$;

-- stock tools: report, count, price import
do $$ declare s jsonb; r jsonb; v_before int; begin
  perform t.login(t.id('manager'));
  s := (select x from jsonb_array_elements(public.shop_admin_stock_report()) x where x ->> 'sku' = 'LAMP');
  assert s ->> 'value_pkr' is null, 'managers do not see stock value';
  assert (s ->> 'sold_30')::int = 3, 'lamp sold 3 in 30 days: ' || s::text;
  v_before := (s ->> 'stock')::int;
  perform t.throws(format($q$ select public.shop_admin_stock_count('[{"product_id":"%s","counted":3}]') $q$, t.id('dress')), 'choose_option');
  r := public.shop_admin_stock_count(format('[{"product_id":"%s","counted":%s},{"product_id":"%s","variant_id":"%s","counted":2}]',
         t.id('lamp'), v_before - 1, t.id('dress'), t.id('S'))::jsonb, 'December count');
  assert (r ->> 'changed')::int = 2, 'two lines changed: ' || r::text;
  assert (select stock from public.shop_products where id = t.id('lamp')) = v_before - 1, 'lamp counted';
  assert (select stock from public.shop_products where id = t.id('dress')) = 2 + 9, 'dress = S 2 + M 9';
  perform t.out();
  assert (select count(*) from public.shop_stock_moves where kind = 'count') = 2, 'count moves saved';
  perform t.login(t.id('manager'));
  r := public.shop_admin_import_prices('[{"sku":"LAMP","price_pkr":2200,"compare_at_pkr":"2600"},{"sku":"DRESS-M","price_pkr":5200},{"sku":"NOPE","price_pkr":1}]');
  assert (r ->> 'updated')::int = 2 and r -> 'not_found' = '["NOPE"]', 'import: ' || r::text;
  assert (select price_pkr from public.shop_products where id = t.id('lamp')) = 2200, 'lamp price';
  assert (select compare_at_pkr from public.shop_products where id = t.id('lamp')) = 2600, 'lamp was-price';
  assert (select price_pkr from public.shop_variants where id = t.id('M')) = 5200, 'option price';
  perform t.login(t.id('packer'));
  perform t.throws($q$ select public.shop_admin_stock_report() $q$, 'not_authorized');
  perform t.throws($q$ select public.shop_admin_import_prices('[{"sku":"LAMP","price_pkr":1}]') $q$, 'not_authorized');
  perform t.out();
end $$;

\echo '>>> all shop phase 2 tests passed'
rollback;
