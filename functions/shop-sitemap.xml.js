// zaujyn.com/shop-sitemap.xml — every listed product, category and collection, for Google.
import { esc, imageUrl, rest, SITE } from '../apps/site/functions-lib/shop-seo.js';

export async function onRequestGet() {
  try {
    const [ps, cs, cols] = await Promise.all([
      rest('shop_products?is_listed=eq.true&select=slug,updated_at,name_en,shop_product_images(storage_path,sort)&order=updated_at.desc&limit=5000', 5000),
      rest('shop_categories?select=slug&order=sort', 5000),
      rest('shop_collections?is_active=eq.true&select=slug,updated_at&order=sort', 5000),
    ]);
    const day = (d) => (d ? String(d).slice(0, 10) : null);
    const url = (loc, lastmod, extra = '') => `  <url><loc>${esc(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}${extra}</url>`;
    const body = [
      url(`${SITE}/shop`, day(ps[0]?.updated_at)),
      ...cs.map((c) => url(`${SITE}/shop?cat=${c.slug}`)),
      ...cols.map((c) => url(`${SITE}/shop?col=${c.slug}`, day(c.updated_at))),
      ...ps.map((p) => {
        const img = (p.shop_product_images ?? []).sort((a, b) => a.sort - b.sort)[0];
        return url(`${SITE}/shop/p/${p.slug}`, day(p.updated_at),
          img ? `<image:image><image:loc>${esc(imageUrl(img.storage_path))}</image:loc><image:title>${esc(p.name_en)}</image:title></image:image>` : '');
      }),
    ].join('\n');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${body}
</urlset>
`, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Content-Type-Options': 'nosniff' } });
  } catch {
    return new Response('Sitemap is not available right now.', { status: 503, headers: { 'Retry-After': '300', 'Content-Type': 'text/plain' } });
  }
}
