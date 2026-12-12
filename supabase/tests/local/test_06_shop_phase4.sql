-- Shop phase 4: storefront editor, reviews, back-in-stock requests, campaigns and WhatsApp lists.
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
  ('00000000-0000-0000-0000-00000000f401', 'owner4@example.com',   '{"full_name":"Owner Four"}'),
  ('00000000-0000-0000-0000-00000000f402', 'manager4@example.com', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-00000000f403', 'packer4@example.com',  '{"full_name":"Packer"}'),
  ('00000000-0000-0000-0000-00000000f404', 'member4@example.com',  '{"full_name":"Member"}');
insert into public.staff_members (user_id, role, display_name) values ('00000000-0000-0000-0000-00000000f401', 'super_admin', 'Owner Four');
insert into t.ids (name, id) values ('owner', '00000000-0000-0000-0000-00000000f401'), ('manager', '00000000-0000-0000-0000-00000000f402'),
  ('packer', '00000000-0000-0000-0000-00000000f403'), ('member', '00000000-0000-0000-0000-00000000f404');

-- rights: new managers get storefront; marketing is given by the owner
do $$ declare v_a uuid; v_b uuid; a jsonb; begin
  perform t.login(t.id('owner'));
  perform public.shop_set_staff('manager4@example.com', 'manager', 'Manager');
  perform public.shop_set_staff('packer4@example.com', 'packer', 'Packer');
  assert (select perms from public.shop_admin_staff() where user_id = t.id('manager')) = array['prices', 'discounts', 'storefront'], 'manager default rights';
  a := public.shop_my_access();
  assert jsonb_array_length(a -> 'perms') = 6, 'owner has every right: ' || a::text;
  update public.shop_settings set shipping_fee_pkr = 200, free_shipping_over_pkr = null, cod_fee_pkr = 0, reviews_auto_publish = false;
  insert into public.shop_products (slug, name_en, sku, price_pkr, is_listed) values ('lamp', 'Lamp', 'LAMP', 1500, true) returning id into v_a;
  insert into public.shop_products (slug, name_en, sku, price_pkr, is_listed) values ('rug', 'Rug', 'RUG', 3000, true) returning id into v_b;
  perform public.shop_stock_in(v_a, 10, 600);
  insert into t.ids (name, id) values ('lamp', v_a), ('rug', v_b);
  perform t.out();
end $$;

-- ------------------------------------------------------------ storefront ----
do $$ declare v_ban uuid; v_col uuid; n int; begin
  perform t.login(t.id('manager'));
  insert into public.shop_banners (title_en, link, theme, sort) values ('Eid sale', '/shop?deals=1', 'gold', 1) returning id into v_ban;
  insert into public.shop_banners (title_en, link, starts_at) values ('Later', '/shop', now() + interval '2 days');
  perform t.throws($q$ insert into public.shop_banners (title_en, link) values ('Bad', 'https://evil.example') $q$, 'check');
  perform t.throws($q$ insert into public.shop_banners (title_en, link) values ('Bad', 'javascript:alert(1)') $q$, 'check');
  insert into public.shop_collections (slug, name_en) values ('bridal', 'Bridal picks') returning id into v_col;
  insert into public.shop_collection_items (collection_id, product_id, sort) values (v_col, t.id('lamp'), 1), (v_col, t.id('rug'), 2);
  perform public.shop_set_storefront(array['banners', 'collections', 'all'], 'Zaujyn Shop – wedding items', 'Cash on delivery all over Pakistan.');
  perform t.throws($q$ select public.shop_set_storefront(array['banners'], null, null) $q$, 'invalid_input');
  perform t.throws($q$ select public.shop_set_storefront(array['all', 'all'], null, null) $q$, 'invalid_input');
  perform t.throws($q$ select public.shop_set_storefront(array['all', 'rockets'], null, null) $q$, 'invalid_input');
  insert into t.ids (name, id) values ('banner', v_ban), ('col', v_col);
  -- a manager without the storefront right
  perform t.login(t.id('owner'));
  perform public.shop_set_staff_perms(t.id('manager'), array['prices']);
  perform t.login(t.id('manager'));
  perform t.throws($q$ insert into public.shop_banners (title_en) values ('No') $q$, 'row-level security');
  perform t.throws($q$ select public.shop_set_storefront(array['all'], null, null) $q$, 'not_authorized');
  update public.shop_banners set title_en = 'Hacked' where id = t.id('banner');
  perform t.login(t.id('packer'));
  perform t.throws($q$ insert into public.shop_collections (slug, name_en) values ('x', 'Xx') $q$, 'row-level security');
  perform t.out();
  assert (select title_en from public.shop_banners where id = t.id('banner')) = 'Eid sale', 'manager without storefront cannot change banners';
  -- the public sees running banners only, and active collections
  perform t.anon();
  select count(*) into n from public.shop_banners;
  assert n = 1, 'public sees only the running banner: ' || n;
  select count(*) into n from public.shop_collection_items;
  assert n = 2, 'public sees collection items';
  assert (select home_sections from public.shop_settings) = array['banners', 'collections', 'all'], 'home sections saved';
  assert (select seo_title from public.shop_settings) = 'Zaujyn Shop – wedding items', 'shop search title saved';
  perform t.out();
  update public.shop_collections set is_active = false where id = t.id('col');
  perform t.anon();
  select count(*) into n from public.shop_collection_items;
  assert n = 0, 'hidden collection is not public';
  perform t.out();
  update public.shop_collections set is_active = true where id = t.id('col');
  update public.shop_staff set perms = array['prices', 'discounts', 'storefront'] where user_id = t.id('manager');
end $$;

-- --------------------------------------------------------------- reviews ----
do $$ declare o jsonb; r jsonb; v_no text; v_tok text; begin
  perform t.anon();
  o := public.shop_place_order(format('[{"product_id":"%s","qty":2}]', t.id('lamp'))::jsonb,
         '{"name":"Hina Malik","phone":"03011112222","city":"sialkot","address":"House 5, Street 6, Model Town",
           "opt_in":true,"utm":{"source":"Facebook","medium":"paid","campaign":"Eid 2027"}}', 'cod');
  v_no := o ->> 'order_no'; v_tok := o ->> 'token';
  insert into t.ids (name, txt) values ('no', v_no), ('tok', v_tok);
  -- not delivered yet: cannot review
  r := public.shop_order_reviews(v_no, v_tok);
  assert (r ->> 'can_review')::boolean = false and jsonb_array_length(r -> 'items') = 1, 'not reviewable before delivery: ' || r::text;
  perform t.throws(format($q$ select public.shop_submit_review(%L, %L, %L, 5) $q$, v_no, v_tok, t.id('lamp')), 'invalid_state');
  assert public.shop_order_reviews(v_no, 'wrong') is null, 'wrong secret sees nothing';
  perform t.out();
  -- campaign and opt-in were saved
  assert (select utm_source || '|' || utm_medium || '|' || utm_campaign from public.shop_orders where order_no = v_no) = 'facebook|paid|eid 2027', 'campaign saved';
  assert (select marketing_opt_in from public.shop_customers where phone = '03011112222'), 'opt-in saved';
  update public.shop_orders set status = 'delivered', delivered_at = now() where order_no = v_no;

  perform t.anon();
  r := public.shop_order_reviews(v_no, v_tok);
  assert (r ->> 'can_review')::boolean and r ->> 'name' = 'Hina', 'reviewable after delivery';
  perform t.throws(format($q$ select public.shop_submit_review(%L, %L, %L, 6) $q$, v_no, v_tok, t.id('lamp')), 'invalid_input');
  perform t.throws(format($q$ select public.shop_submit_review(%L, %L, %L, 5) $q$, v_no, v_tok, t.id('rug')), 'not_found');
  perform t.throws(format($q$ select public.shop_submit_review(%L, 'nope', %L, 5) $q$, v_no, t.id('lamp')), 'not_found');
  r := public.shop_submit_review(v_no, v_tok, t.id('lamp'), 4, 'Very nice lamp, well packed.', null);
  assert r ->> 'status' = 'pending', 'review waits for the shop';
  perform t.throws(format($q$ select public.shop_submit_review(%L, %L, %L, 5) $q$, v_no, v_tok, t.id('lamp')), 'already_reviewed');
  -- pending reviews are not public, and the public cannot see order or customer links
  assert (select count(*) from public.shop_reviews) = 0, 'pending review is hidden';
  perform t.throws($q$ select order_id from public.shop_reviews $q$, 'permission denied');
  perform t.throws($q$ select public.shop_admin_reviews() $q$, 'permission denied');
  perform t.out();
end $$;

do $$ declare r jsonb; v_id uuid; n int; begin
  perform t.login(t.id('packer'));
  perform t.throws($q$ select public.shop_admin_reviews() $q$, 'not_authorized');
  perform t.login(t.id('manager'));
  r := public.shop_admin_reviews('pending');
  assert jsonb_array_length(r -> 'items') = 1 and r -> 'items' -> 0 ->> 'order_no' = t.txt('no'), 'manager sees the queue';
  v_id := (r -> 'items' -> 0 ->> 'id')::uuid;
  perform public.shop_admin_review_set(v_id, 'published', 'Thank you Hina!');
  perform t.throws(format($q$ select public.shop_admin_review_set(%L, 'deleted') $q$, v_id), 'not_authorized');
  perform t.throws(format($q$ select public.shop_admin_review_set(%L, 'shouting') $q$, v_id), 'invalid_input');
  perform t.out();
  assert (select rating_count = 1 and rating_avg = 4.0 from public.shop_products where id = t.id('lamp')), 'product stars follow published reviews';
  assert (select replied_at is not null from public.shop_reviews where id = v_id), 'reply time saved';
  -- the activity log has the staff change but not the automatic star numbers
  assert exists (select 1 from public.audit_log where entity_type = 'shop_reviews' and details -> 'changed' ? 'status'), 'review change logged';
  assert not exists (select 1 from public.audit_log where entity_type = 'shop_products' and details -> 'changed' ? 'rating_avg'), 'stars not logged';
  perform t.anon();
  select count(*) into n from public.shop_reviews where product_id = t.id('lamp');
  assert n = 1, 'published review is public';
  perform t.out();
  -- hide it: stars go away
  perform t.login(t.id('manager'));
  perform public.shop_admin_review_set(v_id, 'hidden', 'Thank you Hina!');
  perform t.out();
  assert (select rating_count = 0 and rating_avg is null from public.shop_products where id = t.id('lamp')), 'hidden review removes stars';
  -- auto-publish
  update public.shop_settings set reviews_auto_publish = true;
  delete from public.shop_reviews where id = v_id;
  perform t.anon();
  r := public.shop_submit_review(t.txt('no'), t.txt('tok'), t.id('lamp'), 5, null, 'H. M.');
  assert r ->> 'status' = 'published', 'auto-published';
  perform t.out();
  assert (select rating_avg = 5.0 from public.shop_products where id = t.id('lamp')), 'stars after auto-publish';
  assert (select name = 'H. M.' and city = 'Sialkot' from public.shop_reviews where product_id = t.id('lamp')), 'name and city';
  update public.shop_settings set reviews_enabled = false;
  perform t.anon();
  assert (public.shop_order_reviews(t.txt('no'), t.txt('tok')) ->> 'can_review')::boolean = false, 'reviews can be switched off';
  perform t.out();
  update public.shop_settings set reviews_enabled = true;
  perform t.login(t.id('owner'));
  perform public.shop_admin_review_set((select id from public.shop_reviews where product_id = t.id('lamp')), 'deleted');
  perform t.out();
  assert (select rating_count from public.shop_products where id = t.id('lamp')) = 0, 'owner deleted the review';
end $$;

-- ------------------------------------------------- back-in-stock requests ----
do $$ declare r jsonb; begin
  perform t.anon();
  perform public.shop_request_stock_alert(t.id('rug'), null, '0300-1234567', 'Sara');
  perform public.shop_request_stock_alert(t.id('rug'), null, '+92 300 1234567', null);   -- same person again: still one
  perform public.shop_request_stock_alert(t.id('rug'), null, '03007654321', 'Zara');
  perform t.throws(format($q$ select public.shop_request_stock_alert(%L, null, '12345', null) $q$, t.id('rug')), 'invalid_input');
  perform t.throws($q$ select public.shop_request_stock_alert(gen_random_uuid(), null, '03001234567', null) $q$, 'not_found');
  perform t.throws($q$ select * from public.shop_stock_alerts $q$, 'permission denied');
  perform t.throws($q$ select public.shop_admin_stock_alerts() $q$, 'permission denied');
  perform t.login(t.id('manager'));
  perform t.throws($q$ select public.shop_admin_stock_alerts() $q$, 'not_authorized');
  perform t.login(t.id('owner'));
  perform public.shop_set_staff_perms(t.id('manager'), array['prices', 'discounts', 'storefront', 'marketing']);
  perform t.login(t.id('manager'));
  r := public.shop_admin_stock_alerts();
  assert jsonb_array_length(r) = 1 and (r -> 0 ->> 'waiting')::int = 2 and (r -> 0 ->> 'in_stock')::boolean = false
     and r -> 0 -> 'people' -> 0 ->> 'name' = 'Sara', 'two people wait for the rug: ' || r::text;
  perform t.login(t.id('owner'));
  perform public.shop_stock_in(t.id('rug'), 3, 1500);
  perform t.login(t.id('manager'));
  r := public.shop_admin_stock_alerts();
  assert (r -> 0 ->> 'in_stock')::boolean and (r -> 0 ->> 'stock')::int = 3, 'rug is back in stock';
  assert public.shop_admin_stock_alerts_done(array(select (x ->> 'id')::uuid from jsonb_array_elements(r -> 0 -> 'people') x)) = 2, 'marked as told';
  assert jsonb_array_length(public.shop_admin_stock_alerts()) = 0, 'nobody waiting now';
  perform t.out();
end $$;

-- --------------------------------------------------------------- marketing ----
do $$ declare o jsonb; m jsonb; l jsonb; begin
  perform t.anon();
  -- an order without a campaign, from someone who did not tick WhatsApp offers; junk campaign text is dropped
  o := public.shop_place_order(format('[{"product_id":"%s","qty":1}]', t.id('lamp'))::jsonb,
         '{"name":"Iqra","phone":"03022223333","city":"Sialkot","address":"House 7, Street 8, Cantt","utm":{"source":"<script>"}}', 'cod');
  perform t.out();
  assert (select utm_source is null from public.shop_orders where order_no = o ->> 'order_no'), 'junk campaign text dropped';
  assert not (select marketing_opt_in from public.shop_customers where phone = '03022223333'), 'no opt-in unless ticked';

  perform t.login(t.id('manager'));
  m := public.shop_admin_marketing(current_date - 1, current_date);
  assert (m ->> 'opted_in')::int = 1 and (m ->> 'customers')::int = 2, 'list size: ' || m::text;
  assert (select count(*) from jsonb_array_elements(m -> 'campaigns') x where x ->> 'source' = 'facebook' and x ->> 'campaign' = 'eid 2027'
            and (x ->> 'delivered')::int = 1 and (x ->> 'revenue')::int = 3200) = 1, 'facebook campaign row: ' || (m -> 'campaigns')::text;
  assert (select count(*) from jsonb_array_elements(m -> 'campaigns') x where x ->> 'source' = '(direct)') = 1, 'direct row';
  l := public.shop_admin_customer_list('all', true, null);
  assert jsonb_array_length(l) = 1 and l -> 0 ->> 'phone' = '03011112222', 'only opted-in customers';
  l := public.shop_admin_customer_list('all', false, 'SIALKOT');
  assert jsonb_array_length(l) = 2, 'everyone in Sialkot';
  l := public.shop_admin_customer_list('never', false, null);
  assert jsonb_array_length(l) = 1 and l -> 0 ->> 'name' = 'Iqra', 'never received an order';
  perform t.throws($q$ select public.shop_admin_customer_list('vip') $q$, 'invalid_input');
  perform t.out();
  assert exists (select 1 from public.audit_log where action = 'shop_customer_list' and actor_id = t.id('manager')), 'list export logged';
  perform t.login(t.id('packer'));
  perform t.throws($q$ select public.shop_admin_marketing(current_date, current_date) $q$, 'not_authorized');
  perform t.throws($q$ select public.shop_admin_customer_list() $q$, 'not_authorized');
  perform t.login(t.id('member'));
  perform t.throws($q$ select public.shop_admin_customer_list() $q$, 'not_authorized');
  perform t.out();
end $$;

-- staff tick "agreed to WhatsApp offers": the date is remembered; unticking clears it
do $$ begin
  perform t.login(t.id('manager'));
  update public.shop_customers set marketing_opt_in = true where phone = '03022223333';
  assert (select opt_in_at is not null from public.shop_customers where phone = '03022223333'), 'opt-in date set by staff tick';
  update public.shop_customers set marketing_opt_in = false where phone = '03022223333';
  assert (select opt_in_at is null and not marketing_opt_in from public.shop_customers where phone = '03022223333'), 'opt-out clears date';
  perform t.out();
end $$;

-- the activity log shows storefront changes
do $$ declare a jsonb; begin
  perform t.login(t.id('owner'));
  a := public.shop_admin_activity(current_date - 1, current_date);
  assert exists (select 1 from jsonb_array_elements(a) x where x ->> 'entity_type' = 'shop_banners' and x -> 'details' ->> 'name' = 'Eid sale'), 'banner in activity log';
  perform t.out();
end $$;

rollback;
\echo '>>> all shop phase 4 tests passed'
