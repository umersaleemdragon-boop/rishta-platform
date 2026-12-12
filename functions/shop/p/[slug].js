// zaujyn.com/shop/p/<product> — the product page with its own title, picture, price and stars for Google and link previews.
import { appShell, clip, imageUrl, rest, rewrite, salePrice, secure, SITE } from '../../../apps/site/functions-lib/shop-seo.js';

export async function onRequestGet({ request, env, params }) {
  const shell = await appShell(request, env);
  const slug = String(params.slug ?? '').toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return secure(shell);
  try {
    const rows = await rest(`shop_products?slug=eq.${slug}&is_listed=eq.true&select=id,slug,sku,name_en,description_en,price_pkr,stock,`
      + 'sale_percent,sale_starts_at,sale_ends_at,rating_avg,rating_count,seo_title,seo_description,'
      + 'shop_product_images(storage_path,sort),shop_variants(price_pkr,stock,is_active),shop_categories(name_en)&limit=1');
    const p = rows?.[0];
    if (!p) return secure(shell, { 'X-Robots-Tag': 'noindex' });
    const imgs = (p.shop_product_images ?? []).sort((a, b) => a.sort - b.sort).map((i) => imageUrl(i.storage_path));
    const vs = (p.shop_variants ?? []).filter((v) => v.is_active);
    const prices = (vs.length ? vs.map((v) => v.price_pkr ?? p.price_pkr) : [p.price_pkr]).map((b) => salePrice(p, b));
    const low = Math.min(...prices); const high = Math.max(...prices);
    const inStock = vs.length ? vs.some((v) => v.stock > 0) : p.stock > 0;
    const url = `${SITE}/shop/p/${p.slug}`;
    const title = p.seo_title || `${p.name_en} | Zaujyn Shop`;
    const description = clip(p.seo_description || p.description_en || `${p.name_en}. Cash on delivery all over Pakistan.`, 170);
    const offers = {
      '@type': low === high ? 'Offer' : 'AggregateOffer', priceCurrency: 'PKR', url,
      ...(low === high ? { price: low } : { lowPrice: low, highPrice: high, offerCount: vs.length }),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition', seller: { '@type': 'Organization', name: 'Zaujyn Shop' },
    };
    const jsonld = {
      '@context': 'https://schema.org', '@type': 'Product', name: p.name_en, description: clip(p.description_en || p.name_en, 500),
      image: imgs.slice(0, 5), url, ...(p.sku ? { sku: p.sku } : {}), ...(p.shop_categories?.name_en ? { category: p.shop_categories.name_en } : {}),
      brand: { '@type': 'Brand', name: 'Zaujyn' }, offers,
      ...(p.rating_count > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(p.rating_avg), reviewCount: p.rating_count, bestRating: 5, worstRating: 1 } } : {}),
    };
    return secure(rewrite(shell, { title, description, url, image: imgs[0], type: 'product', price: low, index: true, jsonld }));
  } catch {
    return secure(shell);
  }
}
