// public-photos: display pictures for a bureau's public share page (no login).
//
// POST { code: "<16 hex>" }  ->  { photos: { "<profile public code>": "<signed url>" } }
//
// Only pictures that public_bureau_photo_paths() allows are signed: approved display
// pictures of live, listed profiles whose client agreed to show photos publicly, on a
// share link that is switched on. Links last an hour; the small 320 px copy is used when it exists.
// Deployed with verify_jwt = false (visitors have no login); the code is the permission.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const ALLOWED = /^(https:\/\/([a-z0-9-]+\.)?zaujyn\.com|https:\/\/[a-z0-9-]+\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const CODE = /^[0-9a-f]{16}$/;
const TTL = 3600;
const thumbPath = (p: string) => p.replace(/\.[a-z0-9]+$/i, '.t.jpg');

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin') ?? '';
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED.test(origin) ? origin : 'https://zaujyn.com',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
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
  const rows = (data ?? []) as { public_code: string; storage_path: string }[];
  if (rows.length === 0) return json({ photos: {} });

  const bucket = service.storage.from('profile-photos');
  const { data: signed, error: signErr } = await bucket.createSignedUrls(rows.map((r) => r.storage_path), TTL);
  if (signErr) return json({ error: 'sign_failed' }, 500);
  const byPath = new Map((signed ?? []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]));
  const { data: small } = await bucket.createSignedUrls(rows.map((r) => thumbPath(r.storage_path)), TTL);
  const byThumb = new Map((small ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path, s.signedUrl]));
  const photos: Record<string, string> = {};
  for (const r of rows) {
    const u = byThumb.get(thumbPath(r.storage_path)) ?? byPath.get(r.storage_path);
    if (u) photos[r.public_code] = u;
  }
  return json({ photos });
});
