// photo-urls: returns signed URLs (valid 1 hour) for profile photos.
//
// POST { owner: uuid, viewer?: uuid, thumb?: boolean }   or   { owners: uuid[], viewer: uuid } (cards)
//   viewer omitted -> the caller's own profile photos (incl. pending ones)
//   viewer given   -> owner's APPROVED photos, only if get_photo_paths() allows it
//   thumb          -> the 320 px copy made at upload, when it exists (cards, lists)
//
// Permission is decided by the database function get_photo_paths(), executed
// AS THE CALLER (their JWT), so RLS + the photo_access grants apply. Only after
// that check passes does the service role sign the private storage paths.
// Links last an hour so the phone can keep each picture instead of downloading
// it again on every screen.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const ALLOWED = /^(https:\/\/([a-z0-9-]+\.)?zaujyn\.com|https:\/\/[a-z0-9-]+\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const corsFor = (req: Request) => {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED.test(origin) ? origin : 'https://zaujyn.com',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TTL = 3600;
const thumbPath = (p: string) => p.replace(/\.[a-z0-9]+$/i, '.t.jpg');

type Row = { photo_id: string; storage_path: string; is_primary: boolean; sort_order: number; status: string };

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'not_authorized' }, 401);

  let owner: unknown, viewer: unknown, thumb: unknown, owners: unknown;
  try { ({ owner, viewer, thumb, owners } = await req.json()); } catch { return json({ error: 'invalid_input' }, 400); }

  const url = Deno.env.get('SUPABASE_URL')!;
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bucket = service.storage.from('profile-photos');

  // Batch: { owners: [uuid...], viewer } -> { display: { <owner>: <small display picture url> | null } }
  // One request for a whole page of cards instead of one per card.
  if (Array.isArray(owners)) {
    if (owners.length === 0 || owners.length > 30 || typeof viewer !== 'string' || !UUID.test(viewer)
        || !owners.every((o) => typeof o === 'string' && UUID.test(o))) {
      return json({ error: 'invalid_input' }, 400);
    }
    const uniq = [...new Set(owners as string[])];
    const firsts = await Promise.all(uniq.map(async (o) => {
      const { data: d, error: e } = await asCaller.rpc('get_photo_paths', { p_owner: o, p_viewer: viewer });
      return [o, e ? null : ((d ?? []) as Row[])[0]?.storage_path ?? null] as const;
    }));
    const paths = firsts.map(([, p]) => p).filter((p): p is string => !!p);
    const display: Record<string, string | null> = Object.fromEntries(uniq.map((o) => [o, null]));
    if (paths.length) {
      const [{ data: full }, { data: small }] = await Promise.all([
        bucket.createSignedUrls(paths, TTL), bucket.createSignedUrls(paths.map(thumbPath), TTL)]);
      const byFull = new Map((full ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path, s.signedUrl]));
      const bySmall = new Map((small ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path, s.signedUrl]));
      for (const [o, p] of firsts) if (p) display[o] = bySmall.get(thumbPath(p)) ?? byFull.get(p) ?? null;
    }
    return json({ expires_in: TTL, display });
  }

  if (typeof owner !== 'string' || !UUID.test(owner) || (viewer != null && (typeof viewer !== 'string' || !UUID.test(viewer)))) {
    return json({ error: 'invalid_input' }, 400);
  }

  const { data, error } = await asCaller.rpc('get_photo_paths', { p_owner: owner, p_viewer: viewer ?? null });
  if (error) {
    // Only pass on the app's own error codes, never raw database text.
    const code = /^[a-z_]{3,40}$/.test(error.message) ? error.message : 'not_authorized';
    return json({ error: code }, 403);
  }

  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return json({ photos: [] });

  const { data: signed, error: signErr } = await bucket.createSignedUrls(rows.map((r) => r.storage_path), TTL);
  if (signErr) return json({ error: 'sign_failed' }, 500);
  const byPath = new Map((signed ?? []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]));

  if (thumb === true) {
    // Older photos have no small copy; those fall back to the full picture.
    const { data: small } = await bucket.createSignedUrls(rows.map((r) => thumbPath(r.storage_path)), TTL);
    const byThumb = new Map((small ?? []).filter((s) => s.signedUrl && !s.error).map((s) => [s.path, s.signedUrl]));
    for (const r of rows) { const u = byThumb.get(thumbPath(r.storage_path)); if (u) byPath.set(r.storage_path, u); }
  }

  return json({
    expires_in: TTL,
    photos: rows
      .filter((r) => byPath.get(r.storage_path))
      .map((r) => ({ id: r.photo_id, url: byPath.get(r.storage_path), is_primary: r.is_primary, status: r.status })),
  });
});
