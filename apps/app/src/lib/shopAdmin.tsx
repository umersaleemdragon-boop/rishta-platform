import { createContext, useContext } from 'react';
import { type NavItem } from '../components/admin';

// Shop admin (English, like the rishta staff panel). Every action is also checked by the database.
export type ShopRole = 'owner' | 'manager' | 'packer';
export const ShopRoleContext = createContext<ShopRole>('packer');
export const useShopRole = () => useContext(ShopRoleContext);

export const SHOP_NAV: NavItem[] = [
  { href: '/shop-admin', label: 'Dashboard', icon: 'grid-outline', roles: ['owner', 'manager', 'packer'] },
  { href: '/shop-admin/orders', label: 'Orders', icon: 'receipt-outline', roles: ['owner', 'manager', 'packer'] },
  { href: '/shop-admin/products', label: 'Products', icon: 'pricetags-outline', roles: ['owner', 'manager'] },
  { href: '/shop-admin/accounts', label: 'Accounts', icon: 'stats-chart-outline', roles: ['owner'] },
  { href: '/shop-admin/settings', label: 'Shop settings', icon: 'settings-outline', roles: ['owner'] },
  { href: '/shop-admin/team', label: 'Shop team', icon: 'people-circle-outline', roles: ['owner'] },
];

export type AdminOrder = {
  id: string; order_no: string; status: string; payment_method: string; payment_status: string; customer_name: string;
  phone: string; phone_alt: string | null; city: string; address: string; customer_note: string | null; subtotal_pkr: number;
  shipping_pkr: number; cod_fee_pkr: number; discount_pkr: number; total_pkr: number; courier: string | null; tracking_no: string | null;
  courier_cost_pkr: number | null; staff_note: string | null; cancel_reason: string | null; created_at: string; updated_at: string;
  shop_order_items?: { id: string; name: string; sku: string | null; qty: number; unit_price_pkr: number; product_id: string | null }[];
};
export const ORDER_COLUMNS =
  'id,order_no,status,payment_method,payment_status,customer_name,phone,phone_alt,city,address,customer_note,subtotal_pkr,shipping_pkr,cod_fee_pkr,discount_pkr,total_pkr,courier,tracking_no,courier_cost_pkr,staff_note,cancel_reason,created_at,updated_at,shop_order_items(id,name,sku,qty,unit_price_pkr,product_id)';

export const STATUS_EN: Record<string, string> = {
  pending: 'New — call to confirm', confirmed: 'Confirmed', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered',
  cancelled: 'Cancelled', returned: 'Returned',
};
export const NEXT: Record<string, { to: string; label: string; danger?: boolean }[]> = {
  pending: [{ to: 'confirmed', label: 'Confirmed on call' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  confirmed: [{ to: 'packed', label: 'Mark packed' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  packed: [{ to: 'shipped', label: 'Hand to courier' }, { to: 'cancelled', label: 'Cancel', danger: true }],
  shipped: [{ to: 'delivered', label: 'Delivered (cash received)' }, { to: 'returned', label: 'Returned', danger: true }],
};

export const adminShopError = (m?: string) => {
  const s = m ?? '';
  if (s.includes('not_authorized')) return 'You do not have permission for this.';
  if (s.includes('invalid_state')) return 'This order has moved on already. Refresh the page.';
  if (s.includes('duplicate key') && s.includes('slug')) return 'Another product already uses this web address. Change the name or address.';
  if (s.includes('duplicate key') && s.includes('sku')) return 'Another product already uses this code (SKU).';
  return s.replace(/^.*?: /, '') || 'Something went wrong.';
};
