-- More cities (South Punjab and nearby) so pasted WhatsApp profiles map to a real city.
insert into public.lookups (category, value, label_en, label_ur, sort_order) values
  ('city', 'rahim_yar_khan', 'Rahim Yar Khan', 'رحیم یار خان', 21), ('city', 'sadiqabad', 'Sadiqabad', 'صادق آباد', 22),
  ('city', 'khanpur', 'Khanpur', 'خان پور', 23), ('city', 'liaquatpur', 'Liaquatpur', 'لیاقت پور', 24),
  ('city', 'ahmedpur_east', 'Ahmedpur East', 'احمد پور شرقیہ', 25), ('city', 'bahawalnagar', 'Bahawalnagar', 'بہاولنگر', 26),
  ('city', 'dera_ghazi_khan', 'Dera Ghazi Khan', 'ڈیرہ غازی خان', 27), ('city', 'muzaffargarh', 'Muzaffargarh', 'مظفرگڑھ', 28),
  ('city', 'vehari', 'Vehari', 'وہاڑی', 29), ('city', 'lodhran', 'Lodhran', 'لودھراں', 30),
  ('city', 'okara', 'Okara', 'اوکاڑہ', 31), ('city', 'kasur', 'Kasur', 'قصور', 32),
  ('city', 'jhang', 'Jhang', 'جھنگ', 33)
on conflict do nothing;
