import { createContext, useContext } from 'react';
import { type NavItem } from '../components/admin';
import { money } from './shop';

// Shop admin (English, like the rishta staff panel). Every action is also checked by the database.
export type ShopRole = 'owner' | 'manager' | 'packer' | 'accountant';
export const ShopRoleContext = createContext<ShopRole>('packer');
export const useShopRole = () => useContext(ShopRoleContext);
// extra rights: prices, discounts, reports, see_costs (owner has all; accountant has reports + see_costs)
export type ShopPerm = 'prices' | 'discounts' | 'reports' | 'see_costs' | 'storefront' | 'marketing';
export const ShopPermsContext = createContext<ShopPerm[]>([]);
export const useShopPerms = () => useContext(ShopPermsContext);
export const PERMS: { code: ShopPerm; label: string; help: string }[] = [
  { code: 'prices', label: 'Change prices', help: 'Prices, old prices and timed sales.' },
  { code: 'discounts', label: 'Discount codes', help: 'Create and change discount codes.' },
  { code: 'reports', label: 'See reports', help: 'Sales and order reports with charts.' },
  { code: 'see_costs', label: 'See buying costs and profit', help: 'Adds cost of goods and profit to the reports.' },
  { code: 'storefront', label: 'Edit storefront', help: 'Banners, collections, the home page order and Google search text.' },
  { code: 'marketing', label: 'Marketing', help: 'Campaign results, customer phone lists and back-in-stock requests.' },
];

export const SHOP_NAV: (NavItem & { perm?: ShopPerm })[] = [
  { href: '/shop-admin', label: 'Dashboard', icon: 'grid-outline', roles: ['owner', 'manager', 'packer', 'accountant'] },
  { href: '/shop-admin/reports', label: 'Reports', icon: 'bar-chart-outline', roles: ['owner', 'manager', 'accountant'], perm: 'reports' },
  { href: '/shop-admin/orders', label: 'Orders', icon: 'receipt-outline', roles: ['owner', 'manager', 'packer'] },
  { href: '/shop-admin/customers', label: 'Customers', icon: 'people-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/returns', label: 'Returns', icon: 'return-down-back-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/couriers', label: 'Courier payments', icon: 'cash-outline', roles: ['owner'] },
  { href: '/shop-admin/products', label: 'Products', icon: 'pricetags-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/stock', label: 'Stock', icon: 'cube-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/purchases', label: 'Purchases', icon: 'cart-outline', roles: ['owner'] },
  { href: '/shop-admin/storefront', label: 'Storefront', icon: 'storefront-outline', roles: ['owner', 'manager'], perm: 'storefront' },
  { href: '/shop-admin/collections', label: 'Collections', icon: 'albums-outline', roles: ['owner', 'manager'], perm: 'storefront' },
  { href: '/shop-admin/reviews', label: 'Reviews', icon: 'star-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/marketing', label: 'Marketing', icon: 'megaphone-outline', roles: ['owner', 'manager'], perm: 'marketing' },
  { href: '/shop-admin/discounts', label: 'Discounts & sales', icon: 'pricetag-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/delivery', label: 'Delivery charges', icon: 'car-outline', roles: ['owner'] },
  { href: '/shop-admin/accounts', label: 'Accounts', icon: 'stats-chart-outline', roles: ['owner', 'accountant'] },
  { href: '/shop-admin/activity', label: 'Activity log', icon: 'time-outline', roles: ['owner'] },
  { href: '/shop-admin/settings', label: 'Shop settings', icon: 'settings-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/team', label: 'Shop team', icon: 'people-circle-outline', roles: ['owner'] },
];

export type AdminOrderItem = {
  id: string; name: string; sku: string | null; qty: number; unit_price_pkr: number; product_id: string | null;
  variant_id: string | null; variant_name: string | null; returned_qty: number;
};
export type AdminOrder = {
  id: string; order_no: string; status: string; payment_method: string; payment_status: string; customer_name: string;
  phone: string; phone_alt: string | null; city: string; address: string; customer_note: string | null; subtotal_pkr: number;
  shipping_pkr: number; cod_fee_pkr: number; discount_pkr: number; total_pkr: number; courier: string | null; tracking_no: string | null;
  courier_cost_pkr: number | null; staff_note: string | null; cancel_reason: string | null; created_at: string; updated_at: string;
  source: string; customer_id: string | null; exchange_for_order_id: string | null; paid_at: string | null; shipped_at: string | null;
  delivered_at: string | null;
  shop_order_items?: AdminOrderItem[];
};
export const ORDER_COLUMNS =
  'id,order_no,status,payment_method,payment_status,customer_name,phone,phone_alt,city,address,customer_note,subtotal_pkr,shipping_pkr,cod_fee_pkr,discount_pkr,total_pkr,courier,tracking_no,courier_cost_pkr,staff_note,cancel_reason,created_at,updated_at,source,customer_id,exchange_for_order_id,paid_at,shipped_at,delivered_at,shop_order_items(id,name,sku,qty,unit_price_pkr,product_id,variant_id,variant_name,returned_qty)';

export const itemName = (i: Pick<AdminOrderItem, 'name' | 'variant_name'>) => (i.variant_name ? `${i.name} (${i.variant_name})` : i.name);

export const STATUS_EN: Record<string, string> = {
  pending: 'New — call to confirm', confirmed: 'Confirmed', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered',
  cancelled: 'Cancelled', returned: 'Returned',
};
export const NEXT: Record<string, { to: string; label: string; danger?: boolean }[]> = {
  pending: [{ to: 'confirmed', label: 'Confirmed on call' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  confirmed: [{ to: 'packed', label: 'Mark packed' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  packed: [{ to: 'shipped', label: 'Hand to courier' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  shipped: [{ to: 'delivered', label: 'Delivered' }],
};

export const SOURCES: { code: string; label: string }[] = [
  { code: 'whatsapp', label: 'WhatsApp' }, { code: 'phone', label: 'Phone call' }, { code: 'facebook', label: 'Facebook' },
  { code: 'instagram', label: 'Instagram' }, { code: 'shop', label: 'In person' }, { code: 'other', label: 'Other' },
];
export const SOURCE_EN: Record<string, string> = {
  website: 'Website', exchange: 'Exchange', ...Object.fromEntries(SOURCES.map((s) => [s.code, s.label])),
};

export const REASONS: { code: string; label: string; rto?: boolean }[] = [
  { code: 'refused', label: 'Refused at the door', rto: true },
  { code: 'not_reachable', label: 'Phone off / not reachable', rto: true },
  { code: 'wrong_address', label: 'Wrong or incomplete address', rto: true },
  { code: 'damaged', label: 'Arrived damaged' },
  { code: 'wrong_item', label: 'Wrong item sent' },
  { code: 'size_issue', label: 'Size / fit problem' },
  { code: 'quality', label: 'Did not like the quality' },
  { code: 'changed_mind', label: 'Changed their mind' },
  { code: 'other', label: 'Other', rto: true },
];
export const REASON_EN: Record<string, string> = Object.fromEntries(REASONS.map((r) => [r.code, r.label]));
export const RETURN_KIND_EN: Record<string, string> = { rto: 'Came back undelivered', customer_return: 'Customer return', exchange: 'Exchange' };
export const MONEY_ACCOUNTS: { code: string; label: string }[] = [
  { code: 'cash', label: 'Cash' }, { code: 'bank_transfer', label: 'Bank' }, { code: 'easypaisa', label: 'Easypaisa' }, { code: 'jazzcash', label: 'JazzCash' },
];

// WhatsApp message templates: {name} {order_no} {total} {items} {courier} {tracking} {tracking_url}
export type Template = { code: string; title: string; body_en: string; body_ur: string | null; sort: number };
export function fillTemplate(body: string, o: AdminOrder, couriers: { code: string; name: string; tracking_url?: string | null }[]) {
  const c = couriers.find((x) => x.code === o.courier);
  const url = c?.tracking_url && o.tracking_no ? c.tracking_url.replace('{n}', o.tracking_no) : '';
  const vals: Record<string, string> = {
    name: o.customer_name.split(' ')[0] ?? o.customer_name, order_no: o.order_no, total: money(o.total_pkr),
    items: (o.shop_order_items ?? []).map((i) => `${itemName(i)} × ${i.qty}`).join(', '),
    courier: c?.name ?? '', tracking: o.tracking_no ?? '', tracking_url: url,
  };
  return body.replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? vals[k] : m)).replace(/\n{3,}/g, '\n\n').trim();
}
export const waLink = (phone: string, text?: string) =>
  `https://wa.me/92${phone.replace(/^0/, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

// Pakistan date (YYYY-MM-DD) for date fields
export const pkDate = (d = new Date()) => new Date(d.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
// a Pakistan calendar day as a moment: the start of that day, or the start of the next day (an "until and including" date)
export const dayStart = (d: string) => `${d}T00:00:00+05:00`;
export const dayEndExclusive = (d: string) => new Date(Date.parse(`${d}T00:00:00+05:00`) + 86400000).toISOString();
// back from a stored moment to the Pakistan day shown in a form
export const toDay = (iso: string | null | undefined, end = false) => (iso ? pkDate(new Date(Date.parse(iso) - (end ? 1000 : 0))) : '');

export type Zone = { id: string; name: string; cities: string[]; fee_pkr: number; free_over_pkr: number | null; cod_fee_pkr: number | null;
  cod_allowed: boolean; per_kg_pkr: number | null; days_en: string | null; days_ur: string | null; sort: number; is_active: boolean };
const cityKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
// the same rules the server uses (private.shop_delivery)
export function deliveryFor(zones: Zone[], s: { shipping_fee_pkr: number; free_shipping_over_pkr: number | null; cod_fee_pkr: number; per_kg_pkr?: number },
  city: string, sub: number, grams: number) {
  const z = [...zones].filter((x) => x.is_active).sort((x, y) => x.sort - y.sort).find((x) => x.cities.some((c) => cityKey(c) === cityKey(city)));
  const kg = Math.ceil(Math.max(grams - 1000, 0) / 1000);
  if (z) {
    return { fee: z.free_over_pkr != null && sub >= z.free_over_pkr ? 0 : z.fee_pkr + kg * (z.per_kg_pkr ?? s.per_kg_pkr ?? 0),
      cod_fee: z.cod_fee_pkr ?? s.cod_fee_pkr, cod_allowed: z.cod_allowed, zone: z.name };
  }
  return { fee: s.free_shipping_over_pkr != null && sub >= s.free_shipping_over_pkr ? 0 : s.shipping_fee_pkr + kg * (s.per_kg_pkr ?? 0),
    cod_fee: s.cod_fee_pkr, cod_allowed: true, zone: null as string | null };
}

// ------------------------------------------------------------------ CSV ----
const cell = (v: unknown) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(',')).join('\n');
export function downloadCsv(name: string, text: string) {
  if (typeof document === 'undefined') return false;
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
  const el = document.createElement('a'); el.href = url; el.download = name; document.body.appendChild(el); el.click(); el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  const t = text.replace(/^\ufeff/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
export function pickTextFile(): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') { resolve(null); return; }
    const el = document.createElement('input'); el.type = 'file'; el.accept = '.csv,text/csv,text/plain';
    el.onchange = () => { const f = el.files?.[0]; if (!f || f.size > 2_000_000) { resolve(null); return; } f.text().then(resolve, () => resolve(null)); };
    el.click();
  });
}

export const adminShopError = (m?: string, hint?: string | null) => {
  const s = `${m ?? ''} ${hint ?? ''}`;
  const h = hint && !/^[a-z_]+$/.test(hint) ? hint : '';
  const named = (t: string) => (h ? `${t} (${h})` : t);
  if (s.includes('not_authorized') && /\bprices\b/.test(s)) return 'You are not allowed to change prices. Ask the owner.';
  if (s.includes('not_authorized')) return 'You do not have permission for this.';
  if (s.includes('option_has_stock')) return 'This option still has stock. Set its stock to 0 first, or hide it.';
  if (s.includes('invalid_state')) return 'This order has moved on already. Refresh the page.';
  if (s.includes('choose_option')) return named('Choose the option (size / colour) for each product that has options.');
  if (s.includes('out_of_stock')) return named('Not enough stock for one of the items.');
  if (s.includes('product_unavailable')) return named('One of the products or options is not available.');
  if (s.includes('customer_blocked')) return 'This customer is blocked.';
  if (s.includes('too_many_requests')) return 'Too many tries. Please wait and try again.';
  if (s.includes('duplicate key') && s.includes('slug')) return 'Another product already uses this web address. Change the name or address.';
  if (s.includes('duplicate key') && s.includes('shop_variants_sku')) return 'Another option already uses this code (SKU).';
  if (s.includes('duplicate key') && s.includes('sku')) return 'Another product already uses this code (SKU).';
  if (s.includes('duplicate key') && s.includes('shop_variants')) return 'This option already exists.';
  if (s.includes('invalid_input')) return h ? (/[.?!]$/.test(h) ? h : `Please check the quantity for ${h}.`) : 'Please check what you typed.';
  return (m ?? '').replace(/^.*?: /, '') || 'Something went wrong.';
};
