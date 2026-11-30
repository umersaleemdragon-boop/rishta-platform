-- 1008 Profile codes use the Zaujyn brand: ZJ-10234 instead of RB-10234.
alter table public.profiles alter column public_code set default ('ZJ-' || nextval('public.profile_code_seq'));
update public.profiles set public_code = 'ZJ-' || substr(public_code, 4) where public_code like 'RB-%';
