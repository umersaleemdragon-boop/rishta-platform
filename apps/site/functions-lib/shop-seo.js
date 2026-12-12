// Shared code for the Cloudflare Pages Functions in /functions (shop pages for Google and link previews).
// The shop is a single-page app, so without this every shop link would show the same title and no product
// details to Google, Facebook and WhatsApp. These functions put the right title, description, picture and
// product facts (price, stock, stars) into the page before it is sent. Anything going wrong falls back to
// the normal app page, so customers are never blocked.
export const SITE = 'https://zaujyn.com';
export const SB = 'https://ujvuldyxyqfcgluiiqxq.supabase.co';
// publishable (public) key, the same one the app ships with; it only allows what the database rules allow
export const SB_KEY = 'sb_publishable_SZES06y3y9F3XHqLn7HPZA_YLvQk94J';
export const DEFAULT_TITLE = 'Zaujyn Shop — wedding items, clothes, jewellery, gifts & toys';
export const DEFAULT_DESC = 'Shop wedding items, clothes, jewellery, gifts and kids’ toys online with cash on delivery all over Pakistan.';

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
export const imageUrl = (path) => `${SB}/storage/v1/object/public/shop-images/${path.split('/').map(encodeURIComponent).join('/')}`;

export async function rest(path, ms = 2500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`${SB}/rest/v1/${path}`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: 'application/json' }, signal: ctl.signal,
      cf: { cacheTtl: 120, cacheEverything: true },
    });
    if (!r.ok) throw new Error(`rest ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

// the app page (app.html), with the normal security headers
export async function appShell(request, env) {
  return env.ASSETS.fetch(new Request(new URL('/app', request.url), { headers: request.headers }));
}

// Same security headers as every other page (see apps/site/build.mjs → _headers). The function's own
// response does not get _headers applied, so they are copied here.
export function secure(res, extra = {}) {
  const h = new Headers(res.headers);
  const base = {
    'X-Frame-Options': 'DENY', 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-site', 'X-Permitted-Cross-Domain-Policies': 'none',
  };
  for (const [k, v] of Object.entries({ ...base, ...extra })) if (!h.has(k) || k in extra) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// Rewrites the app page: title, description, canonical link, Open Graph / Twitter tags, optional JSON-LD,
// and removes the "noindex" that keeps the rest of the app out of Google.
export function rewrite(res, m) {
  const tags = [
    `<meta name="description" content="${esc(m.description)}">`,
    `<link rel="canonical" href="${esc(m.url)}">`,
    `<meta property="og:site_name" content="Zaujyn Shop">`,
    `<meta property="og:type" content="${m.type ?? 'website'}">`,
    `<meta property="og:title" content="${esc(m.title)}">`,
    `<meta property="og:description" content="${esc(m.description)}">`,
    `<meta property="og:url" content="${esc(m.url)}">`,
    m.image ? `<meta property="og:image" content="${esc(m.image)}">` : '',
    `<meta name="twitter:card" content="${m.image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(m.title)}">`,
    `<meta name="twitter:description" content="${esc(m.description)}">`,
    m.image ? `<meta name="twitter:image" content="${esc(m.image)}">` : '',
    m.price ? `<meta property="product:price:amount" content="${m.price}"><meta property="product:price:currency" content="PKR">` : '',
    m.jsonld ? `<script type="application/ld+json">${JSON.stringify(m.jsonld).replace(/</g, '\\u003c')}</script>` : '',
  ].join('');
  return new HTMLRewriter()
    .on('meta[name="robots"]', { element(e) { if (m.index) e.remove(); } })
    .on('meta[name="description"], meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"]', { element(e) { e.remove(); } })
    .on('title', { element(e) { e.setInnerContent(m.title); } })
    .on('head', { element(e) { e.append(tags, { html: true }); } })
    .transform(res);
}

export const salePrice = (p, base) => {
  const now = Date.now();
  const on = p.sale_percent && (!p.sale_starts_at || Date.parse(p.sale_starts_at) <= now) && (!p.sale_ends_at || Date.parse(p.sale_ends_at) > now);
  return on ? base - Math.round((base * p.sale_percent) / 100) : base;
};
