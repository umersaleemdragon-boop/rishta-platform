// zaujyn.com/shop — the shop's home page title and description (set by the owner in Shop admin → Storefront).
// Search, category and collection pages (?q=, ?cat=, ?col=) get their own title too.
import { appShell, clip, DEFAULT_DESC, DEFAULT_TITLE, rest, rewrite, secure, SITE } from '../../apps/site/functions-lib/shop-seo.js';

export async function onRequestGet({ request, env }) {
  const shell = await appShell(request, env);
  try {
    const u = new URL(request.url);
    const cat = u.searchParams.get('cat'); const col = u.searchParams.get('col');
    const ok = (s) => s && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && s.length <= 80;
    const [s] = await rest('shop_settings?select=seo_title,seo_description&limit=1');
    let title = s?.seo_title || DEFAULT_TITLE; let description = s?.seo_description || DEFAULT_DESC; let url = `${SITE}/shop`;
    let index = !u.searchParams.has('q') && !u.searchParams.has('deals') && !u.searchParams.has('sort');
    if (ok(cat)) {
      const [c] = await rest(`shop_categories?slug=eq.${cat}&select=name_en&limit=1`);
      if (c) { title = `${c.name_en} | Zaujyn Shop`; description = clip(`Shop ${c.name_en.toLowerCase()} online at Zaujyn Shop. ${DEFAULT_DESC}`, 170); url = `${SITE}/shop?cat=${cat}`; } else index = false;
    } else if (ok(col)) {
      const [c] = await rest(`shop_collections?slug=eq.${col}&select=name_en,description_en&limit=1`);
      if (c) { title = `${c.name_en} | Zaujyn Shop`; description = clip(c.description_en || `${c.name_en} at Zaujyn Shop. ${DEFAULT_DESC}`, 170); url = `${SITE}/shop?col=${col}`; } else index = false;
    } else if (cat || col) index = false;
    const jsonld = url === `${SITE}/shop` ? {
      '@context': 'https://schema.org', '@type': 'WebSite', name: 'Zaujyn Shop', url: `${SITE}/shop`,
      potentialAction: { '@type': 'SearchAction', target: `${SITE}/shop?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
    } : null;
    return secure(rewrite(shell, { title, description, url, image: `${SITE}/og-image.jpg`, index, jsonld }));
  } catch {
    return secure(shell);
  }
}
