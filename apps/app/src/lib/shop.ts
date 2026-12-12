import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { supabase } from './supabase';

// Zaujyn Shop: shared types, the cart (kept on this phone), and helpers.
// Prices, stock and totals are always worked out again by the database when an order is placed.

export type ShopCategory = { id: string; slug: string; name_en: string; name_ur: string | null; sort: number; is_active: boolean };
export type ShopImage = { id: string; storage_path: string; sort: number };
export type ShopVariant = {
  id: string; product_id: string; option1: string; option2: string | null; sku: string | null; price_pkr: number | null;
  compare_at_pkr: number | null; stock: number; image_id: string | null; sort: number; is_active: boolean;
};
export type ShopProduct = {
  id: string; slug: string; sku: string | null; category_id: string | null; name_en: string; name_ur: string | null;
  description_en: string | null; description_ur: string | null; price_pkr: number; compare_at_pkr: number | null;
  stock: number; max_per_order: number; is_listed: boolean; is_featured: boolean; weight_grams: number | null;
  option1_name: string | null; option2_name: string | null;
  rating_avg?: number | null; rating_count?: number; seo_title?: string | null; seo_description?: string | null;
  sale_percent?: number | null; sale_starts_at?: string | null; sale_ends_at?: string | null; reorder_level?: number | null;
  created_at: string; shop_product_images?: ShopImage[]; shop_variants?: ShopVariant[];
};
export type ShopSettings = {
  is_open: boolean; shipping_fee_pkr: number; free_shipping_over_pkr: number | null; cod_enabled: boolean; cod_fee_pkr: number;
  bank_transfer_enabled: boolean; easypaisa_enabled: boolean; jazzcash_enabled: boolean; card_enabled: boolean;
  whatsapp: string | null; notice_en: string | null; notice_ur: string | null; low_stock_at: number; per_kg_pkr?: number;
  business_name?: string; business_phone?: string | null; business_address?: string | null; invoice_note?: string | null;
  home_sections?: HomeSection[]; seo_title?: string | null; seo_description?: string | null;
  reviews_enabled?: boolean; reviews_auto_publish?: boolean;
};
// the parts of the shop's front page, in the order the owner chose
export type HomeSection = 'banners' | 'categories' | 'perks' | 'deals' | 'collections' | 'new' | 'all';
export const HOME_SECTIONS: { code: HomeSection; en: string; help: string }[] = [
  { code: 'banners', en: 'Banners (big slides)', help: 'The slides at the top. When there are none, the standard welcome panel is shown.' },
  { code: 'categories', en: 'Shop by category', help: 'Tiles for each category.' },
  { code: 'perks', en: 'Delivery promises', help: 'Cash on delivery, call to confirm, courier, tracking.' },
  { code: 'deals', en: "Today's deals", help: 'Products with an old price or a running sale.' },
  { code: 'collections', en: 'Collections', help: 'Your hand-picked groups that are set to show on the home page.' },
  { code: 'new', en: 'New arrivals', help: 'The newest products.' },
  { code: 'all', en: 'All products', help: 'The full product grid with sorting. Always shown.' },
];
export const DEFAULT_SECTIONS: HomeSection[] = ['banners', 'categories', 'perks', 'deals', 'collections', 'new', 'all'];
export type ShopBanner = {
  id: string; title_en: string; title_ur: string | null; subtitle_en: string | null; subtitle_ur: string | null;
  button_en: string | null; button_ur: string | null; link: string | null; image_path: string | null;
  theme: BannerTheme; starts_at: string | null; ends_at: string | null; sort: number; is_active: boolean;
};
export type BannerTheme = 'gold' | 'navy' | 'rose' | 'green' | 'sky';
export const BANNER_THEMES: Record<BannerTheme, { bg: string; fg: string; sub: string; edge: string; label: string }> = {
  gold: { bg: '#FCEFD9', fg: '#0F1111', sub: '#3D3D3D', edge: '#F1D9AE', label: 'Gold' },
  navy: { bg: '#0F1B2D', fg: '#FFFFFF', sub: '#C9D1DD', edge: '#0F1B2D', label: 'Navy' },
  rose: { bg: '#FBE7EE', fg: '#3B0D1F', sub: '#5B3443', edge: '#F2C9D7', label: 'Rose' },
  green: { bg: '#E3F3EA', fg: '#0B3B26', sub: '#2E5A45', edge: '#BFE1C9', label: 'Green' },
  sky: { bg: '#E3F0FB', fg: '#0B2A4A', sub: '#2E4D6B', edge: '#C3DDF5', label: 'Sky' },
};
export type ShopCollection = {
  id: string; slug: string; name_en: string; name_ur: string | null; description_en: string | null; description_ur: string | null;
  show_on_home: boolean; sort: number; is_active: boolean;
};
export type ShopReview = { id: string; product_id: string; rating: number; body: string | null; name: string; city: string | null;
  reply: string | null; replied_at: string | null; created_at: string };
export type OrderView = {
  order_no: string; token: string; status: OrderStatus; payment_method: PaymentMethod; payment_status: string;
  customer_name: string; city: string; phone_last4: string; subtotal_pkr: number; shipping_pkr: number; cod_fee_pkr: number;
  discount_pkr: number; total_pkr: number; courier: string | null; tracking_no: string | null; tracking_url: string | null;
  cancel_reason: string | null; created_at: string;
  items: { name: string; qty: number; unit_price_pkr: number; slug: string | null }[];
  events: { status: string; at: string }[];
};
export type Quote = {
  subtotal_pkr: number; shipping_pkr: number; cod_fee_pkr: number; discount_pkr: number; total_pkr: number;
  cod_allowed: boolean; zone: string | null; days_en: string | null; days_ur: string | null;
  code_status: 'none' | 'ok' | 'invalid' | 'not_started' | 'expired' | 'min_order' | 'used_up' | 'used'; code: string | null; min_order: number | null;
};
export function codeMessage(q: Quote | null, tr: (en: string, ur: string) => string): string | null {
  switch (q?.code_status) {
    case 'invalid': return tr('This code is not valid.', 'یہ کوڈ درست نہیں۔');
    case 'not_started': return tr('This code is not active yet.', 'یہ کوڈ ابھی شروع نہیں ہوا۔');
    case 'expired': return tr('This code has expired.', 'اس کوڈ کی مدت ختم ہو چکی ہے۔');
    case 'min_order': return tr(`This code needs an order of ${money(q.min_order)} or more.`, `یہ کوڈ ${money(q.min_order)} یا زیادہ کے آرڈر پر چلتا ہے۔`);
    case 'used_up': return tr('This code has been used up.', 'یہ کوڈ ختم ہو چکا ہے۔');
    case 'used': return tr('You have already used this code.', 'آپ یہ کوڈ پہلے استعمال کر چکے ہیں۔');
    default: return null;
  }
}
export type OrderStatus = 'pending' | 'confirmed' | 'packed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
export type PaymentMethod = 'cod' | 'bank_transfer' | 'easypaisa' | 'jazzcash' | 'card';

export const PRODUCT_COLUMNS =
  'id,slug,sku,category_id,name_en,name_ur,description_en,description_ur,price_pkr,compare_at_pkr,stock,max_per_order,is_listed,is_featured,weight_grams,option1_name,option2_name,sale_percent,sale_starts_at,sale_ends_at,rating_avg,rating_count,seo_title,seo_description,created_at,shop_product_images(id,storage_path,sort),shop_variants(id,product_id,option1,option2,sku,price_pkr,compare_at_pkr,stock,image_id,sort,is_active)';

// options (size / colour) a customer can buy, in the owner's order
export const activeVariants = (p: Pick<ShopProduct, 'shop_variants'>) =>
  [...(p.shop_variants ?? [])].filter((v) => v.is_active).sort((a, b) => a.sort - b.sort || a.option1.localeCompare(b.option1));
export const hasOptions = (p: Pick<ShopProduct, 'shop_variants'>) => (p.shop_variants ?? []).length > 0;
export const variantLabel = (v: Pick<ShopVariant, 'option1' | 'option2'>) => (v.option2 ? `${v.option1} / ${v.option2}` : v.option1);

export const money = (n: number | null | undefined) =>
  'Rs ' + Math.round(Number(n ?? 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export const imageUrl = (path: string) => supabase.storage.from('shop-images').getPublicUrl(path).data.publicUrl;
export const firstImage = (p: Pick<ShopProduct, 'shop_product_images'>) => {
  const imgs = [...(p.shop_product_images ?? [])].sort((a, b) => a.sort - b.sort);
  return imgs[0] ? imageUrl(imgs[0].storage_path) : null;
};
export const pname = (p: { name_en: string; name_ur: string | null }, lang: string) => (lang === 'ur' && p.name_ur ? p.name_ur : p.name_en);
export const pdesc = (p: { description_en: string | null; description_ur: string | null }, lang: string) =>
  (lang === 'ur' && p.description_ur ? p.description_ur : p.description_en) ?? '';
// a timed sale (percentage off) is on right now
export const saleOn = (p: Pick<ShopProduct, 'sale_percent' | 'sale_starts_at' | 'sale_ends_at'>, now = Date.now()) =>
  !!p.sale_percent && (!p.sale_starts_at || Date.parse(p.sale_starts_at) <= now) && (!p.sale_ends_at || Date.parse(p.sale_ends_at) > now);
// what the customer pays for a product or one of its options, and the crossed-out "was" price
export function shownPrice(p: ShopProduct, v?: ShopVariant | null): { price_pkr: number; compare_at_pkr: number | null } {
  const base = v?.price_pkr ?? p.price_pkr;
  const was = v ? (v.compare_at_pkr ?? (v.price_pkr == null ? p.compare_at_pkr : null)) : p.compare_at_pkr;
  if (!saleOn(p)) return { price_pkr: base, compare_at_pkr: was };
  const price = base - Math.round((base * (p.sale_percent ?? 0)) / 100);
  return { price_pkr: price, compare_at_pkr: Math.max(was ?? 0, base) };
}
export const percentOff = (p: { price_pkr: number; compare_at_pkr: number | null }) =>
  p.compare_at_pkr && p.compare_at_pkr > p.price_pkr ? Math.round((1 - p.price_pkr / p.compare_at_pkr) * 100) : 0;

export const STATUS_LABEL: Record<OrderStatus, [string, string]> = {
  pending: ['Waiting for confirmation', 'تصدیق کا انتظار'],
  confirmed: ['Confirmed', 'تصدیق ہو گئی'],
  packed: ['Packed', 'پیک ہو گیا'],
  shipped: ['Sent with courier', 'کورئیر کے حوالے'],
  delivered: ['Delivered', 'پہنچ گیا'],
  cancelled: ['Cancelled', 'منسوخ'],
  returned: ['Returned', 'واپس'],
};

// Online methods are shown but switched off until a payment provider is connected (server side).
export const PAYMENT_METHODS: { code: PaymentMethod; en: string; ur: string; flag: keyof ShopSettings }[] = [
  { code: 'cod', en: 'Cash on delivery', ur: 'کیش آن ڈیلیوری', flag: 'cod_enabled' },
  { code: 'bank_transfer', en: 'Bank transfer', ur: 'بینک ٹرانسفر', flag: 'bank_transfer_enabled' },
  { code: 'easypaisa', en: 'Easypaisa', ur: 'ایزی پیسہ', flag: 'easypaisa_enabled' },
  { code: 'jazzcash', en: 'JazzCash', ur: 'جاز کیش', flag: 'jazzcash_enabled' },
  { code: 'card', en: 'Debit / credit card', ur: 'ڈیبٹ / کریڈٹ کارڈ', flag: 'card_enabled' },
];

export function shopError(message: string | undefined, tr: (en: string, ur: string) => string): string {
  const m = message ?? '';
  if (m.includes('out_of_stock')) return tr('Sorry, one of the items just went out of stock. Please check your cart.', 'معذرت، ایک چیز ابھی ختم ہو گئی ہے۔ اپنی ٹوکری دیکھیں۔');
  if (m.includes('product_unavailable')) return tr('One of the items is no longer available. Please check your cart.', 'ایک چیز اب دستیاب نہیں۔ اپنی ٹوکری دیکھیں۔');
  if (m.includes('too_many_requests')) return tr('Too many orders from this number. Please wait for us to call you, or contact us on WhatsApp.', 'اس نمبر سے بہت زیادہ آرڈر ہیں۔ ہماری کال کا انتظار کریں یا واٹس ایپ پر رابطہ کریں۔');
  if (m.includes('payment_method_unavailable')) return tr('This payment method is not available yet. Please choose cash on delivery.', 'یہ طریقہ ابھی دستیاب نہیں۔ کیش آن ڈیلیوری منتخب کریں۔');
  if (m.includes('shop_closed')) return tr('The shop is closed for new orders right now.', 'دکان ابھی نئے آرڈر نہیں لے رہی۔');
  if (m.includes('choose_option')) return tr('Please choose a size or colour for each item.', 'ہر چیز کا سائز یا رنگ منتخب کریں۔');
  if (m.includes('customer_blocked')) return tr('We cannot take orders from this number online. Please contact us on WhatsApp.', 'اس نمبر سے آن لائن آرڈر نہیں لیا جا سکتا۔ واٹس ایپ پر رابطہ کریں۔');
  if (m.includes('cod_not_available')) return tr('Cash on delivery is not available in your city. Please contact us on WhatsApp.', 'آپ کے شہر میں کیش آن ڈیلیوری دستیاب نہیں۔ واٹس ایپ پر رابطہ کریں۔');
  if (m.includes('code_not_valid')) return tr('This discount code cannot be used for this order. Remove it and try again.', 'یہ ڈسکاؤنٹ کوڈ اس آرڈر پر نہیں چل سکتا۔ کوڈ ہٹا کر دوبارہ کوشش کریں۔');
  if (m.includes('already_reviewed')) return tr('You have already reviewed this item. Thank you!', 'آپ اس چیز پر پہلے ہی رائے دے چکے ہیں۔ شکریہ!');
  if (m.includes('invalid_input')) return tr('Please check your name, mobile number and full address.', 'اپنا نام، موبائل نمبر اور پورا پتہ چیک کریں۔');
  if (m.includes('invalid_state')) return tr('This order can no longer be changed.', 'اس آرڈر میں اب تبدیلی نہیں ہو سکتی۔');
  if (/fetch|network|Failed to/i.test(m)) return tr('No internet connection. Please try again.', 'انٹرنیٹ کنکشن نہیں۔ دوبارہ کوشش کریں۔');
  return tr('Something went wrong. Please try again.', 'کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔');
}

// ---------------------------------------------------------------- storage ----
const canStore = () => Platform.OS === 'web' && typeof window !== 'undefined';
function read<T>(key: string, fallback: T): T {
  if (!canStore()) return fallback;
  try { const v = window.localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function write(key: string, v: unknown) {
  if (!canStore()) return;
  try { window.localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: keep in memory only */ }
}

// ------------------------------------------------------------------- cart ----
// v = the chosen option (size / colour), if the product has options
export type CartLine = { id: string; qty: number; v?: string };
const CART_KEY = 'zaujyn-cart';
let cart: CartLine[] = read<CartLine[]>(CART_KEY, [])
  .filter((l) => l && typeof l.id === 'string' && l.qty > 0 && (l.v === undefined || typeof l.v === 'string'));
const listeners = new Set<() => void>();
const emit = () => { write(CART_KEY, cart); listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const lineKey = (l: Pick<CartLine, 'id' | 'v'>) => (l.v ? `${l.id}:${l.v}` : l.id);
const same = (l: CartLine, id: string, v?: string) => l.id === id && (l.v ?? '') === (v ?? '');

export const cartApi = {
  add(id: string, qty = 1, max = 10, v?: string) {
    const cur = cart.find((l) => same(l, id, v));
    cart = cur ? cart.map((l) => (same(l, id, v) ? { ...l, qty: Math.min(max, l.qty + qty) } : l))
      : [...cart, { id, qty: Math.min(max, qty), ...(v ? { v } : {}) }];
    emit();
  },
  set(id: string, qty: number, v?: string) {
    cart = qty <= 0 ? cart.filter((l) => !same(l, id, v)) : cart.map((l) => (same(l, id, v) ? { ...l, qty } : l));
    emit();
  },
  clear() { cart = []; emit(); },
};
export function useCart(): CartLine[] {
  return useSyncExternalStore(subscribe, () => cart, () => cart);
}
export const cartCount = (c: CartLine[]) => c.reduce((n, l) => n + l.qty, 0);

// -------------------------------------------------- orders on this phone ----
const ORDERS_KEY = 'zaujyn-orders';
export const deviceOrders = () => read<{ no: string; token: string }[]>(ORDERS_KEY, []);
export const rememberOrder = (no: string, token: string) =>
  write(ORDERS_KEY, [{ no, token }, ...deviceOrders().filter((o) => o.no !== no)].slice(0, 30));

// ------------------------------------------------------------ customer ----
const CUSTOMER_KEY = 'zaujyn-shop-customer';
export type Customer = { name: string; phone: string; phone_alt: string; city: string; address: string; note: string };
export const savedCustomer = (): Customer => ({ name: '', phone: '', phone_alt: '', city: '', address: '', note: '',
  ...read<Partial<Customer>>(CUSTOMER_KEY, {}), });
export const saveCustomer = (c: Customer) => write(CUSTOMER_KEY, { ...c, note: '' });

export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'item';

// ------------------------------------------------------------ campaigns ----
// When someone arrives from a campaign link (zaujyn.com/shop?utm_source=facebook&utm_campaign=eid), the
// campaign is kept on this phone for 30 days and sent with their order, so the shop can see which posts sell.
const UTM_KEY = 'zaujyn-utm';
export type Campaign = { source: string; medium?: string; campaign?: string; at: number };
const clean = (v: string | null) => (v ? v.trim().toLowerCase().slice(0, 60) : '');
export function captureCampaign() {
  if (!canStore()) return;
  try {
    const q = new URLSearchParams(window.location.search);
    const source = clean(q.get('utm_source') ?? q.get('ref'));
    if (!source) return;
    write(UTM_KEY, { source, medium: clean(q.get('utm_medium')) || undefined, campaign: clean(q.get('utm_campaign')) || undefined, at: Date.now() });
  } catch { /* ignore */ }
}
export function currentCampaign(): Omit<Campaign, 'at'> | null {
  const c = read<Campaign | null>(UTM_KEY, null);
  if (!c || typeof c.source !== 'string' || !c.at || Date.now() - c.at > 30 * 86400000) return null;
  return { source: c.source, medium: c.medium, campaign: c.campaign };
}

// ------------------------------------------------------------ links ----
export const SITE = 'https://zaujyn.com';
export const productUrl = (slug: string) => `${SITE}/shop/p/${slug}`;
export const shareOnWhatsApp = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// page title and description for this page (search engines get them from the server too)
export function webMeta(title: string, description?: string | null) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.title = title;
  if (description) {
    let el = document.querySelector('meta[name="description"]');
    if (!el) { el = document.createElement('meta'); el.setAttribute('name', 'description'); document.head.appendChild(el); }
    el.setAttribute('content', description.slice(0, 170));
  }
}
