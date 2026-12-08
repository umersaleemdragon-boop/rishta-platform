// public-photos: display pictures for a bureau's public share page (no login).
//
// POST { code: "<16 hex>" }  ->  { photos: { "<profile id>": "<signed url>" } }
//
// Only pictures that public_bureau_photo_paths() allows are signed: approved display
// pictures of live, listed profiles whose client agreed to show photos publicly, on a
// share link that is switched on. Links expire after 10 minutes.
// Deployed with verify_jwt = false (visitors have no login); the code is the permission.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const CODE = /^[0-9a-f]{16}$/;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let code: unknown;
  try { ({ code } = await req.json()); } catch { return json({ error: 'invalid_input' }, 400); }
  if (typeof code !== 'string' || !CODE.test(code)) return json({ error: 'invalid_input' }, 400);

  const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await service.rpc('public_bureau_photo_paths', { p_code: code });
  if (error) return json({ error: 'failed' }, 500);
  const rows = (data ?? []) as { profile_id: string; storage_path: string }[];
  if (rows.length === 0) return json({ photos: {} });

  const { data: signed, error: signErr } = await service.storage.from('profile-photos')
    .createSignedUrls(rows.map((r) => r.storage_path), 600);
  if (signErr) return json({ error: 'sign_failed' }, 500);
  const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const photos: Record<string, string> = {};
  for (const r of rows) { const u = byPath.get(r.storage_path); if (u) photos[r.profile_id] = u; }
  return json({ photos });
});
