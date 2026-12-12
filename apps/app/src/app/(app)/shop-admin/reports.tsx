import { createRef, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import {
  BarList, ColumnChart, CountUp, fmtInt, fmtPct, fmtRs, Heatmap, LineChart, POS, SERIES, Sparkline, Waterfall,
  type BarRow, type Step,
} from '../../../components/charts';
import { Chip, Chips } from '../../../components/shopAdminUi';
import { Banner, Button, Field } from '../../../components/ui';
import {
  buildXlsx, chartSvg, downloadBlob, downloadChartPng, fileSafe, Pdf, svgToCanvas, tableCsv, textWidth, type Legend, type Sheet, type Table,
} from '../../../lib/reportExport';
import { adminShopError, isDate, pkDate, REASON_EN, SOURCE_EN, STATUS_EN, useShopPerms } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

// ------------------------------------------------------------------ data ----
type Num = Record<string, number>;
type Bucket = Num & { bucket: string };
type Report = {
  from: string; to: string; unit: Unit; costs: boolean; prev_from: string; prev_to: string;
  summary: Num; prev: Num; series: Bucket[];
  by_status: { status: string; orders: number; value: number }[];
  funnel: { step: string; orders: number }[];
  by_category: { name: string; qty: number; revenue: number; profit?: number }[];
  top_products: { name: string; qty: number; revenue: number; cost?: number; profit?: number; margin?: number | null; returned_qty: number }[];
  by_city: { city: string; orders: number; sold: number; revenue: number; returned: number; delivered: number; return_rate: number }[];
  by_source: { source: string; orders: number; sold: number; revenue: number }[];
  by_payment: { method: string; orders: number; sold: number; revenue: number }[];
  by_courier: { courier: string; shipped: number; delivered: number; returned: number; return_rate: number; avg_days: number | null; cost?: number }[];
  by_hour: [number, number, number][];
  returns_by_reason: { reason: string; returns: number; rto: number; customer: number; exchange: number; refunds: number }[];
  discount_codes: { code: string; uses: number; discount: number; sales: number }[];
  expenses_by_category: { category: string; amount: number }[];
  top_customers: { name: string; city: string; orders: number; revenue: number }[];
  stock: { units: number; value_pkr?: number; low_count: number; dead_value_pkr?: number };
};
type Unit = 'day' | 'week' | 'month';

const PAY_EN: Record<string, string> = { cod: 'Cash on delivery', bank_transfer: 'Bank transfer', easypaisa: 'Easypaisa', jazzcash: 'JazzCash', card: 'Card' };
const EXP_EN: Record<string, string> = { packaging: 'Packing material', advertising: 'Ads', courier: 'Courier bills', rent: 'Rent', salary: 'Salaries', utilities: 'Bills', other: 'Other' };
const STEP_EN: Record<string, string> = { placed: 'Placed', confirmed: 'Confirmed on call', shipped: 'Handed to courier', delivered: 'Delivered' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ----------------------------------------------------------------- dates ----
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(utc(s).getTime() + n * 86400000));
const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86400000);
const niceDate = (s: string) => { const d = utc(s); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const niceRange = (a: string, b: string) => (a === b ? niceDate(a) : `${niceDate(a)} – ${niceDate(b)}`);

function presetRange(k: string): [string, string] {
  const t = pkDate(); const d = utc(t); const y = d.getUTCFullYear(); const m = d.getUTCMonth();
  switch (k) {
    case 'today': return [t, t];
    case '7': return [addDays(t, -6), t];
    case '30': return [addDays(t, -29), t];
    case '90': return [addDays(t, -89), t];
    case 'last': return [iso(new Date(Date.UTC(y, m - 1, 1))), iso(new Date(Date.UTC(y, m, 0)))];
    case 'year': return [`${y}-01-01`, t];
    case '12m': return [iso(new Date(Date.UTC(y, m - 11, 1))), t];
    default: return [iso(new Date(Date.UTC(y, m, 1))), t];
  }
}
const PRESETS: [string, string][] = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['last', 'Last month'],
  ['90', 'Last 90 days'], ['year', 'This year'], ['12m', 'Last 12 months']];
const autoUnit = (a: string, b: string): Unit => { const n = daysBetween(a, b); return n <= 62 ? 'day' : n <= 370 ? 'week' : 'month'; };

function bucketLabels(series: Bucket[], unit: Unit, to: string) {
  const short = series.map((b) => {
    const d = utc(b.bucket);
    if (unit === 'month') return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  });
  const long = series.map((b) => {
    const d = utc(b.bucket);
    if (unit === 'month') return `${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (unit === 'week') { const end = addDays(b.bucket, 6); return `Week ${niceDate(b.bucket)} – ${niceDate(end > to ? to : end)}`; }
    return `${DAYS[(d.getUTCDay() + 6) % 7]} ${niceDate(b.bucket)}`;
  });
  return { short, long };
}

// --------------------------------------------------------------- sections ---
type Section = {
  id: string; title: string; sub: string; legend?: Legend; table: Table; sheet: string; wide?: boolean;
  chart?: (ref: RefObject<SVGSVGElement | null>) => ReactNode; empty?: boolean; pdfRows?: number;
};

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));
const costsOf = (b: Num) => num(b.cogs) + num(b.damaged) + num(b.courier) + num(b.ret_courier) + num(b.expenses) + num(b.refunds);

function buildSections(r: Report): Section[] {
  const S: Section[] = [];
  const { short, long } = bucketLabels(r.series, r.unit, r.to);
  const per = r.unit === 'day' ? 'Day' : r.unit === 'week' ? 'Week' : 'Month';
  const col = (b: Bucket, k: string) => num(b[k]);
  const costs = r.costs;

  // 1. money over time
  if (costs) {
    const ser = [
      { key: 'revenue', name: 'Revenue', color: SERIES[0], values: r.series.map((b) => col(b, 'revenue')) },
      { key: 'costs', name: 'All costs', color: SERIES[1], values: r.series.map(costsOf) },
      { key: 'net', name: 'Net profit', color: SERIES[2], values: r.series.map((b) => col(b, 'net_profit')) },
    ];
    S.push({
      id: 'money', sheet: 'Money by period', wide: true, title: 'Money in, money out',
      sub: 'Revenue (orders kept, with delivery charges) against every cost: goods at cost, courier, returns, refunds and expenses. Net profit = revenue − all costs.',
      legend: ser.map((s) => ({ name: s.name, color: s.color })),
      chart: (ref) => <LineChart svgRef={ref} label="Revenue, costs and net profit over time" labels={short} longLabels={long} series={ser} area={false} />,
      table: {
        columns: [{ header: per, kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Revenue', kind: 'money' }, { header: 'Cost of goods', kind: 'money' },
          { header: 'Courier', kind: 'money' }, { header: 'Return courier', kind: 'money' }, { header: 'Damaged', kind: 'money' }, { header: 'Refunds', kind: 'money' },
          { header: 'Expenses', kind: 'money' }, { header: 'Net profit', kind: 'money' }],
        rows: r.series.map((b, i) => [long[i], col(b, 'orders'), col(b, 'revenue'), col(b, 'cogs'), col(b, 'courier'), col(b, 'ret_courier'), col(b, 'damaged'),
          col(b, 'refunds'), col(b, 'expenses'), col(b, 'net_profit')]),
      },
    });
  } else {
    S.push({
      id: 'sales', sheet: 'Sales by period', wide: true, title: 'Sales over time',
      sub: 'Revenue from orders that were kept (not cancelled or returned), including delivery charges.',
      chart: (ref) => <LineChart svgRef={ref} label="Revenue over time" labels={short} longLabels={long}
        series={[{ key: 'revenue', name: 'Revenue', color: SERIES[0], values: r.series.map((b) => col(b, 'revenue')) }]} />,
      table: {
        columns: [{ header: per, kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Pieces', kind: 'int' }, { header: 'Product sales', kind: 'money' },
          { header: 'Delivery charges', kind: 'money' }, { header: 'Discounts', kind: 'money' }, { header: 'Revenue', kind: 'money' }],
        rows: r.series.map((b, i) => [long[i], col(b, 'orders'), col(b, 'items'), col(b, 'product_sales'), col(b, 'delivery_income'), col(b, 'discounts'), col(b, 'revenue')]),
      },
    });
  }

  // 2. orders over time
  const kept = { key: 'kept', name: 'Kept', color: SERIES[0], values: r.series.map((b) => col(b, 'orders_sold')) };
  const ret = { key: 'returned', name: 'Returned', color: SERIES[1], values: r.series.map((b) => col(b, 'returned')) };
  const can = { key: 'cancelled', name: 'Cancelled', color: SERIES[2], values: r.series.map((b) => col(b, 'cancelled')) };
  S.push({
    id: 'orders', sheet: 'Orders by period', wide: !costs, title: 'Orders placed',
    sub: 'Every order by the day it was placed, split by what happened to it.',
    legend: [kept, ret, can].map((s) => ({ name: s.name, color: s.color })),
    chart: (ref) => <ColumnChart svgRef={ref} label="Orders placed over time" labels={short} longLabels={long} series={[kept, ret, can]} totalLabel="Placed" />,
    table: {
      columns: [{ header: per, kind: 'text' }, { header: 'Placed', kind: 'int' }, { header: 'Kept', kind: 'int' }, { header: 'Returned', kind: 'int' },
        { header: 'Cancelled', kind: 'int' }, { header: 'Pieces sold', kind: 'int' }, { header: 'New customers', kind: 'int' }],
      rows: r.series.map((b, i) => [long[i], col(b, 'orders'), col(b, 'orders_sold'), col(b, 'returned'), col(b, 'cancelled'), col(b, 'items'), col(b, 'new_customers')]),
    },
  });

  // 3. profit per period and where the money went
  if (costs) {
    S.push({
      id: 'profit', sheet: 'Net profit by period', title: `Net profit by ${per.toLowerCase()}`,
      sub: 'Blue bars made money, red bars lost money.',
      chart: (ref) => <ColumnChart svgRef={ref} label="Net profit by period" signed money labels={short} longLabels={long}
        series={[{ key: 'net', name: 'Net profit', color: POS, values: r.series.map((b) => col(b, 'net_profit')) }]} />,
      table: { columns: [{ header: per, kind: 'text' }, { header: 'Revenue', kind: 'money' }, { header: 'All costs', kind: 'money' }, { header: 'Net profit', kind: 'money' }],
        rows: r.series.map((b, i) => [long[i], col(b, 'revenue'), costsOf(b), col(b, 'net_profit')]) },
    });
    const s = r.summary; const rev = num(s.revenue);
    const steps: Step[] = [
      { label: 'Revenue', value: rev, kind: 'start' },
      { label: 'Refunds', value: num(s.refunds), kind: 'minus' },
      { label: 'Cost of goods', value: num(s.cogs), kind: 'minus' },
      { label: 'Damaged returns', value: num(s.damaged), kind: 'minus' },
      { label: 'Courier charges', value: num(s.courier), kind: 'minus' },
      { label: 'Return courier', value: num(s.ret_courier), kind: 'minus' },
      { label: 'Expenses', value: num(s.expenses), kind: 'minus' },
      { label: 'Net profit', value: num(s.net_profit), kind: 'total' },
    ];
    S.push({
      id: 'waterfall', sheet: 'Where money went', wide: true, title: 'Where the money went',
      sub: 'From revenue to net profit for the whole period, one cost at a time.',
      chart: (ref) => <Waterfall svgRef={ref} label="Revenue to net profit" steps={steps} />,
      table: { columns: [{ header: 'Line', kind: 'text' }, { header: 'Amount', kind: 'money' }, { header: '% of revenue', kind: 'pct' }],
        rows: steps.map((st) => [st.label, st.kind === 'minus' ? -st.value : st.value, rev ? Math.round((Math.abs(st.value) / rev) * 1000) / 10 : null]) },
    });
  }

  // 4. order funnel
  const placed = num(r.funnel[0]?.orders);
  const pct = (n: number) => (placed ? Math.round((n / placed) * 1000) / 10 : 0);
  S.push({
    id: 'funnel', sheet: 'Order steps', title: 'From order to delivery',
    sub: 'How many of the orders placed in this period reached each step.',
    empty: placed === 0,
    chart: (ref) => <BarList svgRef={ref} label="Orders" max={placed || 1}
      rows={r.funnel.map((f) => ({ label: STEP_EN[f.step] ?? f.step, value: f.orders, extra: [{ label: 'Share of placed', value: fmtPct(pct(f.orders)) }] }))}
      valueText={(b) => `${fmtInt(b.value)} · ${fmtPct(pct(b.value))}`} />,
    table: { columns: [{ header: 'Step', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: '% of placed', kind: 'pct' }, { header: 'Lost from previous step', kind: 'int' }],
      rows: r.funnel.map((f, i) => [STEP_EN[f.step] ?? f.step, f.orders, pct(f.orders), i ? num(r.funnel[i - 1].orders) - f.orders : null]) },
  });

  // 5. status
  S.push({
    id: 'status', sheet: 'Orders by status', title: 'Orders by status now',
    sub: 'Where the orders placed in this period stand today.', empty: r.by_status.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Orders" rows={r.by_status.map((x) => ({ label: STATUS_EN[x.status] ?? x.status, value: x.orders,
      extra: [{ label: 'Order value', value: fmtRs(x.value) }] }))} />,
    table: { columns: [{ header: 'Status', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Order value', kind: 'money' }],
      rows: r.by_status.map((x) => [STATUS_EN[x.status] ?? x.status, x.orders, x.value]) },
  });

  // 6. categories and products
  S.push({
    id: 'categories', sheet: 'Categories', title: 'Sales by category', sub: 'Product sales (without delivery charges) of kept orders.',
    empty: r.by_category.length === 0,
    chart: (ref) => <BarList svgRef={ref} money label="Product sales" color={SERIES[0]} rows={r.by_category.map((c) => ({ label: c.name, value: num(c.revenue),
      extra: [{ label: 'Pieces', value: fmtInt(c.qty) }, ...(costs ? [{ label: 'Profit', value: fmtRs(num(c.profit)) }] : [])] }))} />,
    table: { columns: [{ header: 'Category', kind: 'text' }, { header: 'Pieces', kind: 'int' }, { header: 'Product sales', kind: 'money' },
      ...(costs ? [{ header: 'Profit', kind: 'money' as const }] : [])],
      rows: r.by_category.map((c) => [c.name, c.qty, c.revenue, ...(costs ? [num(c.profit)] : [])]) },
  });
  S.push({
    id: 'products', sheet: 'Products', wide: true, title: 'Best-selling products',
    sub: 'Top 10 by sales in the chart. The table lists the top 25, and every other product together.',
    empty: r.top_products.length === 0, pdfRows: 26,
    chart: (ref) => <BarList svgRef={ref} money label="Product sales" rows={r.top_products.filter((p) => !p.name.startsWith('All other')).slice(0, 10).map((p) => ({
      label: p.name, value: num(p.revenue), extra: [{ label: 'Pieces', value: fmtInt(p.qty) },
        ...(costs ? [{ label: 'Profit', value: fmtRs(num(p.profit)) }, { label: 'Margin', value: p.margin === null || p.margin === undefined ? '–' : fmtPct(p.margin) }] : [])],
    }))} />,
    table: { columns: [{ header: 'Product', kind: 'text' }, { header: 'Pieces', kind: 'int' }, { header: 'Sales', kind: 'money' },
      ...(costs ? [{ header: 'Cost', kind: 'money' as const }, { header: 'Profit', kind: 'money' as const }, { header: 'Margin', kind: 'pct' as const }] : []),
      { header: 'Pieces returned', kind: 'int' }],
      rows: r.top_products.map((p) => [p.name, p.qty, p.revenue, ...(costs ? [num(p.cost), num(p.profit), p.margin ?? null] : []), p.returned_qty]) },
  });

  // 7. cities, couriers
  S.push({
    id: 'cities', sheet: 'Cities', title: 'Orders by city', sub: 'Top 15 cities; the rest are added together. Return rate = returned ÷ (delivered + returned).',
    empty: r.by_city.length === 0, pdfRows: 16,
    chart: (ref) => <BarList svgRef={ref} label="Orders" rows={r.by_city.filter((c) => !c.city.startsWith('All other')).map((c) => ({ label: c.city, value: c.orders,
      extra: [{ label: 'Revenue', value: fmtRs(c.revenue) }, { label: 'Return rate', value: fmtPct(c.return_rate) }] }))} />,
    table: { columns: [{ header: 'City', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Kept', kind: 'int' }, { header: 'Revenue', kind: 'money' },
      { header: 'Delivered', kind: 'int' }, { header: 'Returned', kind: 'int' }, { header: 'Return rate', kind: 'pct' }],
      rows: r.by_city.map((c) => [c.city, c.orders, c.sold, c.revenue, c.delivered, c.returned, c.return_rate]) },
  });
  S.push({
    id: 'couriers', sheet: 'Couriers', title: 'Couriers', sub: 'Parcels handed over in this period, how many arrived and how long they took.',
    empty: r.by_courier.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Parcels handed over" rows={r.by_courier.map((c) => ({ label: c.courier, value: c.shipped,
      extra: [{ label: 'Delivered', value: fmtInt(c.delivered) }, { label: 'Returned', value: fmtInt(c.returned) }, { label: 'Return rate', value: fmtPct(c.return_rate) },
        { label: 'Average days', value: c.avg_days === null ? '–' : String(c.avg_days) }] }))} />,
    table: { columns: [{ header: 'Courier', kind: 'text' }, { header: 'Handed over', kind: 'int' }, { header: 'Delivered', kind: 'int' }, { header: 'Returned', kind: 'int' },
      { header: 'Return rate', kind: 'pct' }, { header: 'Average days', kind: 'num1' }, ...(costs ? [{ header: 'Courier cost', kind: 'money' as const }] : [])],
      rows: r.by_courier.map((c) => [c.courier, c.shipped, c.delivered, c.returned, c.return_rate, c.avg_days, ...(costs ? [num(c.cost)] : [])]) },
  });

  // 8. order times
  const grid = DAYS.map(() => Array.from({ length: 24 }, () => 0));
  for (const [d, h, n] of r.by_hour) if (d >= 1 && d <= 7 && h >= 0 && h < 24) grid[d - 1][h] = n;
  const hours = Array.from({ length: 24 }, (_, h) => (h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`));
  const blocks = [[0, 6, '12am–6am'], [6, 10, '6am–10am'], [10, 14, '10am–2pm'], [14, 18, '2pm–6pm'], [18, 21, '6pm–9pm'], [21, 24, '9pm–12am']] as const;
  S.push({
    id: 'hours', sheet: 'Order times', wide: true, title: 'When customers order', sub: 'Orders by day of the week and hour (Pakistan time). Darker = more orders.',
    empty: r.by_hour.length === 0,
    chart: (ref) => <Heatmap svgRef={ref} label="Orders by weekday and hour" rows={DAYS} cols={hours} values={grid} />,
    table: { columns: [{ header: 'Day', kind: 'text' }, ...blocks.map((b) => ({ header: b[2], kind: 'int' as const })), { header: 'Total', kind: 'int' }],
      rows: grid.map((row, i) => [DAYS[i], ...blocks.map((b) => sum(row.slice(b[0], b[1]))), sum(row)]) },
  });

  // 9. returns, sources, payment, discounts, expenses, customers
  S.push({
    id: 'returns', sheet: 'Returns', title: 'Why orders came back', sub: 'Returns recorded on orders placed in this period.',
    empty: r.returns_by_reason.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Returns" color={SERIES[1]} rows={r.returns_by_reason.map((x) => ({ label: REASON_EN[x.reason] ?? x.reason, value: x.returns,
      extra: [{ label: 'Came back undelivered', value: fmtInt(x.rto) }, { label: 'Customer returns', value: fmtInt(x.customer) }, { label: 'Exchanges', value: fmtInt(x.exchange) },
        { label: 'Refunds', value: fmtRs(x.refunds) }] }))} />,
    table: { columns: [{ header: 'Reason', kind: 'text' }, { header: 'Returns', kind: 'int' }, { header: 'Undelivered', kind: 'int' }, { header: 'Customer returns', kind: 'int' },
      { header: 'Exchanges', kind: 'int' }, { header: 'Refunds', kind: 'money' }],
      rows: r.returns_by_reason.map((x) => [REASON_EN[x.reason] ?? x.reason, x.returns, x.rto, x.customer, x.exchange, x.refunds]) },
  });
  S.push({
    id: 'sources', sheet: 'Order sources', title: 'Where orders come from', sub: 'Website orders and orders your team took by WhatsApp, phone or in person.',
    empty: r.by_source.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Orders" rows={r.by_source.map((x) => ({ label: SOURCE_EN[x.source] ?? x.source, value: x.orders,
      extra: [{ label: 'Kept', value: fmtInt(x.sold) }, { label: 'Revenue', value: fmtRs(x.revenue) }] }))} />,
    table: { columns: [{ header: 'Source', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Kept', kind: 'int' }, { header: 'Revenue', kind: 'money' }],
      rows: r.by_source.map((x) => [SOURCE_EN[x.source] ?? x.source, x.orders, x.sold, x.revenue]) },
  });
  S.push({
    id: 'payment', sheet: 'Payment methods', title: 'How customers pay', sub: 'Orders by payment method.', empty: r.by_payment.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Orders" rows={r.by_payment.map((x) => ({ label: PAY_EN[x.method] ?? x.method, value: x.orders,
      extra: [{ label: 'Kept', value: fmtInt(x.sold) }, { label: 'Revenue', value: fmtRs(x.revenue) }] }))} />,
    table: { columns: [{ header: 'Method', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Kept', kind: 'int' }, { header: 'Revenue', kind: 'money' }],
      rows: r.by_payment.map((x) => [PAY_EN[x.method] ?? x.method, x.orders, x.sold, x.revenue]) },
  });
  S.push({
    id: 'codes', sheet: 'Discount codes', title: 'Discount codes used', sub: 'Kept orders that used a code, and how much the codes took off.',
    empty: r.discount_codes.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Times used" rows={r.discount_codes.map((x) => ({ label: x.code, value: x.uses,
      extra: [{ label: 'Discount given', value: fmtRs(x.discount) }, { label: 'Sales with this code', value: fmtRs(x.sales) }] }))} />,
    table: { columns: [{ header: 'Code', kind: 'text' }, { header: 'Times used', kind: 'int' }, { header: 'Discount given', kind: 'money' }, { header: 'Sales', kind: 'money' }],
      rows: r.discount_codes.map((x) => [x.code, x.uses, x.discount, x.sales]) },
  });
  if (costs) {
    S.push({
      id: 'expenses', sheet: 'Expenses', title: 'Expenses', sub: 'Expenses dated in this period, by type.', empty: r.expenses_by_category.length === 0,
      chart: (ref) => <BarList svgRef={ref} money label="Amount" color={SERIES[1]} rows={r.expenses_by_category.map((x) => ({ label: EXP_EN[x.category] ?? x.category, value: x.amount,
        extra: [{ label: 'Share', value: fmtPct((x.amount / Math.max(1, num(r.summary.expenses))) * 100) }] }))} />,
      table: { columns: [{ header: 'Type', kind: 'text' }, { header: 'Amount', kind: 'money' }, { header: 'Share', kind: 'pct' }],
        rows: r.expenses_by_category.map((x) => [EXP_EN[x.category] ?? x.category, x.amount, Math.round((x.amount / Math.max(1, num(r.summary.expenses))) * 1000) / 10]) },
    });
  }
  S.push({
    id: 'customers', sheet: 'Top customers', title: 'Top customers',
    sub: `${fmtInt(num(r.summary.customers))} customers ordered: ${fmtInt(num(r.summary.new_customers))} new and ${fmtInt(num(r.summary.returning_customers))} who had ordered before.`,
    empty: r.top_customers.length === 0,
    chart: (ref) => <BarList svgRef={ref} money label="Spent" rows={r.top_customers.map((x) => ({ label: `${x.name}${x.city ? `, ${x.city}` : ''}`, value: x.revenue,
      extra: [{ label: 'Orders', value: fmtInt(x.orders) }] }))} />,
    table: { columns: [{ header: 'Customer', kind: 'text' }, { header: 'City', kind: 'text' }, { header: 'Orders', kind: 'int' }, { header: 'Spent', kind: 'money' }],
      rows: r.top_customers.map((x) => [x.name, x.city, x.orders, x.revenue]) },
  });
  S.push({
    id: 'stock', sheet: 'Stock', title: 'Stock today', sub: 'Stock in hand right now (not limited to the dates above).',
    table: { columns: [{ header: 'Measure', kind: 'text' }, { header: 'Value', kind: 'text' }],
      rows: [['Pieces in stock', fmtInt(num(r.stock.units))], ['Products running low', fmtInt(num(r.stock.low_count))],
        ...(costs ? [['Stock value at cost', fmtRs(num(r.stock.value_pkr))], ['Stock with no sale in 90 days (at cost)', fmtRs(num(r.stock.dead_value_pkr))]] : [])] },
  });
  return S;
}

// ------------------------------------------------------------------ KPIs ----
type Kpi = { key: string; label: string; kind: 'money' | 'int' | 'pct'; good: 'up' | 'down'; spark?: number[]; hero?: boolean; help: string };
function buildKpis(r: Report): Kpi[] {
  const sp = (k: string) => r.series.map((b) => num(b[k]));
  const k: Kpi[] = [
    { key: 'revenue', label: 'Revenue', kind: 'money', good: 'up', spark: sp('revenue'), hero: true, help: 'Kept orders, with delivery charges' },
  ];
  if (r.costs) {
    k.push({ key: 'net_profit', label: 'Net profit', kind: 'money', good: 'up', spark: sp('net_profit'), help: 'After every cost and expense' });
    k.push({ key: 'gross_profit', label: 'Gross profit', kind: 'money', good: 'up', spark: sp('gross_profit'), help: 'Product sales − discounts − refunds − cost of goods' });
  }
  k.push(
    { key: 'orders', label: 'Orders placed', kind: 'int', good: 'up', spark: sp('orders'), help: 'All orders, including cancelled' },
    { key: 'aov', label: 'Average order', kind: 'money', good: 'up', help: 'Revenue ÷ kept orders' },
    { key: 'items', label: 'Pieces sold', kind: 'int', good: 'up', spark: sp('items'), help: 'Pieces in kept orders, less returns' },
    { key: 'new_customers', label: 'New customers', kind: 'int', good: 'up', spark: sp('new_customers'), help: 'First order in this period' },
    { key: 'return_rate', label: 'Return rate', kind: 'pct', good: 'down', help: 'Returned ÷ (delivered + returned)' },
    { key: 'cancel_rate', label: 'Cancelled', kind: 'pct', good: 'down', help: 'Cancelled ÷ placed' },
    { key: 'discounts', label: 'Discounts given', kind: 'money', good: 'down', spark: sp('discounts'), help: 'Codes and manual discounts' },
  );
  return k;
}
const fmtKind = (kind: Kpi['kind']) => (kind === 'money' ? fmtRs : kind === 'pct' ? fmtPct : fmtInt);
function delta(k: Kpi, cur: number, prev: number): { text: string; tone: 'good' | 'bad' | 'flat' } {
  if (k.kind === 'pct') {
    const d = Math.round((cur - prev) * 10) / 10;
    if (d === 0) return { text: 'no change', tone: 'flat' };
    return { text: `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pts`, tone: (d > 0) === (k.good === 'up') ? 'good' : 'bad' };
  }
  if (prev === 0) return cur === 0 ? { text: 'no change', tone: 'flat' } : { text: 'new (none before)', tone: 'flat' };
  const p = ((cur - prev) / Math.abs(prev)) * 100;
  if (Math.abs(p) < 0.05) return { text: 'no change', tone: 'flat' };
  return { text: `${p > 0 ? '▲' : '▼'} ${Math.abs(p) >= 1000 ? fmtInt(Math.abs(p)) : Math.abs(p).toFixed(1)}%`, tone: (p > 0) === (k.good === 'up') ? 'good' : 'bad' };
}

// ------------------------------------------------------------------ page ----
export default function ShopReports() {
  const perms = useShopPerms();
  const [preset, setPreset] = useState('30');
  const [[from, to], setRange] = useState<[string, string]>(presetRange('30'));
  const [draft, setDraft] = useState<[string, string]>(presetRange('30'));
  const [unitChoice, setUnitChoice] = useState<'auto' | Unit>('auto');
  const [r, setR] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const unit = unitChoice === 'auto' ? autoUnit(from, to) : unitChoice;
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setErr(null);
    const { data, error } = await supabase.rpc('shop_admin_report', { p_from: from, p_to: to, p_unit: unit });
    if (id !== seq.current) return;
    setLoading(false);
    if (error) {
      setErr(error.message.includes('invalid_input') ? 'These dates are too far apart for this grouping. Choose Week or Month, or a shorter range.' : adminShopError(error.message, error.hint));
      return;
    }
    setR(data as Report);
  }, [from, to, unit]);
  useEffect(() => { load(); }, [load]);

  const sections = useMemo(() => (r ? buildSections(r) : []), [r]);
  const kpis = useMemo(() => (r ? buildKpis(r) : []), [r]);
  const refs = useRef<Record<string, RefObject<SVGSVGElement | null>>>({});
  const refFor = (id: string) => (refs.current[id] ??= createRef<SVGSVGElement>());
  const period = r ? niceRange(r.from, r.to) : '';
  const stamp = r ? `${r.from}_to_${r.to}` : '';

  const kpiTable = (rep: Report): Table => ({
    columns: [{ header: 'Measure', kind: 'text' }, { header: 'This period', kind: 'text' }, { header: 'Previous period', kind: 'text' }, { header: 'Change', kind: 'text' }],
    rows: buildKpis(rep).map((k) => {
      const c = num(rep.summary[k.key]); const p = num(rep.prev[k.key]); const f = fmtKind(k.kind);
      return [k.label, f(c), f(p), delta(k, c, p).text.replace('▲', '+').replace('▼', '-')];
    }),
  });

  async function exportPdf() {
    if (!r || busy) return;
    setBusy('pdf');
    try {
      const generated = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const pdf = new Pdf(`Zaujyn Shop · ${period} · made ${generated} (Pakistan time)`);
      const W = pdf.W; const M = pdf.M; const full = W - M * 2;
      pdf.rect(0, 0, W, 92, '#1F3A5F');
      pdf.rect(0, 92, W, 3, '#B8901F');
      pdf.text(M, 40, 'Zaujyn Shop – Sales report', 20, { bold: true, color: '#ffffff' });
      pdf.text(M, 62, `${period}  ·  grouped by ${unit}`, 11, { color: '#ffffff' });
      pdf.text(M, 79, `Compared with ${niceRange(r.prev_from, r.prev_to)}  ·  made ${generated}`, 9, { color: '#d6dde6' });
      pdf.y = 120;
      pdf.text(M, pdf.y, 'Summary', 13, { bold: true }); pdf.y += 10;
      pdf.table(kpiTable(r), { widths: [2.2, 1.4, 1.4, 1.1], size: 9.5 });
      for (const s of sections) {
        const svg = refs.current[s.id]?.current;
        let canvas: HTMLCanvasElement | null = null; let imgH = 0; let imgW = full;
        if (svg && !s.empty) {
          const c = chartSvg(svg, { title: '', legend: s.legend });
          canvas = await svgToCanvas(c.svg, c.width, c.height, 3);
          // same scale for every chart (text about 7.5pt), never wider than the page
          imgW = Math.min(full, c.width * 0.68);
          imgH = (canvas.height / canvas.width) * imgW;
        }
        const words = s.sub.split(' '); const lines: string[] = []; let line = '';
        for (const w of words) { const t = line ? `${line} ${w}` : w; if (textWidth(t, 8.5) > full) { lines.push(line); line = w; } else line = t; }
        if (line) lines.push(line);
        pdf.need(30 + lines.length * 11 + Math.min(imgH, 300) + 40);
        pdf.y += 8;
        pdf.text(M, pdf.y, s.title, 13, { bold: true }); pdf.y += 14;
        for (const l of lines) { pdf.text(M, pdf.y, l, 8.5, { color: '#666666' }); pdf.y += 11; }
        pdf.y += 2;
        if (canvas) { pdf.need(imgH + 8); pdf.y += await pdf.image(canvas, M, pdf.y, imgW) + 8; }
        pdf.table(s.table, { size: s.table.columns.length > 7 ? 7.5 : 8.5, maxRows: s.pdfRows ?? 60 });
      }
      downloadBlob(await pdf.blob(), `zaujyn-shop-report_${stamp}.pdf`);
    } catch (e) {
      setErr(`Could not make the PDF: ${(e as Error).message}`);
    }
    setBusy(null);
  }

  function exportXlsx() {
    if (!r) return;
    const sheets: Sheet[] = [
      { name: 'Summary', title: `Zaujyn Shop – ${period} (compared with ${niceRange(r.prev_from, r.prev_to)})`, table: kpiTable(r) },
      ...sections.map((s) => ({ name: s.sheet, title: `${s.title} – ${period}`, table: s.table })),
    ];
    downloadBlob(buildXlsx(sheets), `zaujyn-shop-report_${stamp}.xlsx`);
  }

  function applyCustom() {
    const [a, b] = draft;
    if (!isDate(a) || !isDate(b) || b < a) { setErr('Write both dates as YYYY-MM-DD, with the start before the end.'); return; }
    setPreset('custom'); setRange([a, b]);
  }

  if (!perms.includes('reports')) return <Banner kind="error">You do not have permission to see reports.</Banner>;
  return (
    <>
      <PageTitle title="Reports" sub="Sales, orders and profit with charts. Point at any chart for exact numbers, switch to Table for every figure, or download." />
      <Panel>
        <Chips label="Dates">
          {PRESETS.map(([k, l]) => <Chip key={k} label={l} on={preset === k} onPress={() => { setPreset(k); const rg = presetRange(k); setRange(rg); setDraft(rg); }} />)}
          <Chip label="Custom" on={preset === 'custom'} onPress={() => setPreset('custom')} />
        </Chips>
        {preset === 'custom' && (
          <View style={styles.row}>
            <View style={styles.col}><Field label="From (YYYY-MM-DD)" value={draft[0]} onChangeText={(t) => setDraft([t.trim(), draft[1]])} /></View>
            <View style={styles.col}><Field label="To (YYYY-MM-DD)" value={draft[1]} onChangeText={(t) => setDraft([draft[0], t.trim()])} /></View>
            <View style={{ justifyContent: 'flex-end', paddingBottom: 4 }}><Button title="Show" onPress={applyCustom} /></View>
          </View>
        )}
        <Chips label="Group by">
          {(['auto', 'day', 'week', 'month'] as const).map((u) => (
            <Chip key={u} label={u === 'auto' ? `Auto (${autoUnit(from, to)})` : u[0].toUpperCase() + u.slice(1)} on={unitChoice === u} onPress={() => setUnitChoice(u)} />
          ))}
        </Chips>
        <View style={[styles.row, { alignItems: 'center' }]}>
          <Text style={styles.period}>{period || ' '}{r ? `  ·  compared with ${niceRange(r.prev_from, r.prev_to)}` : ''}</Text>
          <View style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap' }}>
            <Button title={busy === 'pdf' ? 'Making PDF…' : 'Download PDF report'} loading={busy === 'pdf'} disabled={!r || loading} onPress={exportPdf} testID="report-pdf" />
            <Button title="Download Excel" variant="secondary" disabled={!r || loading} onPress={exportXlsx} testID="report-xlsx" />
          </View>
        </View>
      </Panel>
      {err && <Banner kind="error">{err}</Banner>}
      {!r ? (loading ? <Text style={styles.muted}>Loading the report…</Text> : null) : (
        <View style={{ gap: space(4), opacity: loading ? 0.45 : 1 }}>
          {!r.costs && <Text style={styles.muted}>Buying costs and profit are hidden for your login.</Text>}
          <View style={styles.kpis}>
            {kpis.map((k) => <KpiTile key={k.key} k={k} cur={num(r.summary[k.key])} prev={num(r.prev[k.key])} />)}
          </View>
          <View style={styles.grid}>
            {sections.map((s) => <Card key={`${s.id}`} s={s} svgRef={refFor(s.id)} period={period} stamp={stamp} />)}
          </View>
        </View>
      )}
    </>
  );
}

function KpiTile({ k, cur, prev }: { k: Kpi; cur: number; prev: number }) {
  const d = delta(k, cur, prev); const f = fmtKind(k.kind);
  const tone = d.tone === 'good' ? { bg: '#e6f4e8', fg: '#006c10' } : d.tone === 'bad' ? { bg: '#fdecec', fg: '#b3261e' } : { bg: '#f1f1f1', fg: '#555555' };
  return (
    <View style={[styles.kpi, k.hero && styles.kpiHero]} accessibilityLabel={`${k.label}: ${f(cur)}`}>
      <Text style={[styles.kpiLabel, k.hero && { color: '#d6dde6' }]}>{k.label}</Text>
      <CountUp value={cur} format={f} style={[styles.kpiValue, k.hero && { color: '#fff', fontSize: 30 }, cur < 0 && !k.hero && { color: '#b3261e' }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={[styles.delta, { backgroundColor: k.hero ? 'rgba(255,255,255,0.14)' : tone.bg }]}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: k.hero ? '#fff' : tone.fg }}>{d.text}</Text>
        </View>
        <Text style={[styles.kpiPrev, k.hero && { color: '#d6dde6' }]}>before: {f(prev)}</Text>
      </View>
      {k.spark && <Sparkline values={k.spark} color={k.hero ? '#9dc8f7' : SERIES[0]} width={k.hero ? 220 : 140} />}
      <Text style={[styles.kpiHelp, k.hero && { color: '#b9c6d6' }]}>{k.help}</Text>
    </View>
  );
}

function Card({ s, svgRef, period, stamp }: { s: Section; svgRef: RefObject<SVGSVGElement | null>; period: string; stamp: string }) {
  const [view, setView] = useState<'chart' | 'table'>(s.chart ? 'chart' : 'table');
  const [msg, setMsg] = useState<string | null>(null);
  const showTable = view === 'table' || !s.chart || s.empty;
  async function png() {
    if (!svgRef.current) { setMsg('Switch to Chart first.'); return; }
    try {
      await downloadChartPng(svgRef.current, { title: s.title, subtitle: `${period} · ${s.sub}`, legend: s.legend, footer: 'Zaujyn Shop' },
        `zaujyn-${fileSafe(s.title)}_${stamp}.png`);
    } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <View style={[styles.card, s.wide && styles.cardWide]} testID={`report-${s.id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space(2), flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
          <Text style={styles.cardTitle}>{s.title}</Text>
          <Text style={styles.cardSub}>{s.sub}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {s.chart && !s.empty && (
            <View style={styles.seg}>
              {(['chart', 'table'] as const).map((v) => (
                <Pressable key={v} onPress={() => setView(v)} style={[styles.segBtn, view === v && styles.segOn]} accessibilityRole="button">
                  <Text style={[styles.segText, view === v && { color: '#fff' }]}>{v === 'chart' ? 'Chart' : 'Table'}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {s.chart && !s.empty && Platform.OS === 'web' && <SmallBtn label="PNG" onPress={png} />}
          <SmallBtn label="CSV" onPress={() => downloadBlob(new Blob([tableCsv(s.table)], { type: 'text/csv;charset=utf-8' }), `zaujyn-${fileSafe(s.title)}_${stamp}.csv`)} />
        </View>
      </View>
      {msg && <Text style={{ color: colors.danger, fontSize: 12 }}>{msg}</Text>}
      {s.empty ? <Text style={styles.muted}>Nothing in this period.</Text> : (
        <>
          {s.chart && <View style={{ display: showTable ? 'none' : 'flex', gap: 4 }}>{s.legend && <LegendRow items={s.legend} />}{s.chart(svgRef)}</View>}
          {showTable && <DataTable t={s.table} />}
        </>
      )}
    </View>
  );
}

function LegendRow({ items }: { items: Legend }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
      {items.map((l) => (
        <View key={l.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: l.color }} />
          <Text style={{ fontSize: 12.5, color: '#666666' }}>{l.name}</Text>
        </View>
      ))}
    </View>
  );
}

function SmallBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.small} accessibilityRole="button" accessibilityLabel={`Download ${label}`}>
      <Text style={styles.smallText}>⤓ {label}</Text>
    </Pressable>
  );
}

function DataTable({ t }: { t: Table }) {
  const [all, setAll] = useState(false);
  const rows = all ? t.rows : t.rows.slice(0, 50);
  const cell = (v: string | number | null, kind: Table['columns'][number]['kind']) => {
    if (v === null || v === undefined || v === '') return kind === 'text' ? '' : '–';
    if (typeof v === 'string') return v;
    return kind === 'money' ? fmtRs(v) : kind === 'pct' ? fmtPct(v) : kind === 'num1' ? v.toFixed(1) : fmtInt(v);
  };
  if (t.rows.length === 0) return <Text style={styles.muted}>Nothing in this period.</Text>;
  return (
    <View>
      {/* @ts-expect-error web-only horizontal scroll */}
      <View style={{ overflowX: 'auto' }}>
        <View style={{ minWidth: t.columns.length * 96 }}>
          <View style={[styles.tr, styles.th]}>
            {t.columns.map((c, i) => <Text key={i} style={[styles.td, styles.thText, c.kind !== 'text' && styles.num, i === 0 && { flex: 2 }]}>{c.header}</Text>)}
          </View>
          {rows.map((row, ri) => (
            <View key={ri} style={[styles.tr, ri % 2 === 1 && { backgroundColor: '#f7f8fa' }]}>
              {row.map((v, i) => (
                <Text key={i} style={[styles.td, t.columns[i].kind !== 'text' && styles.num, i === 0 && { flex: 2 },
                  typeof v === 'number' && v < 0 && { color: '#b3261e' }]}>{cell(v, t.columns[i].kind)}</Text>
              ))}
            </View>
          ))}
        </View>
      </View>
      {t.rows.length > 50 && <Text style={styles.more} onPress={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${t.rows.length} rows`}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), justifyContent: 'space-between' },
  col: { flexGrow: 1, flexBasis: 170 },
  period: { flex: 1, minWidth: 220, fontSize: 13.5, color: colors.text, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 13 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  kpi: { flexGrow: 1, flexBasis: 200, minWidth: 180, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space(4), gap: 6 },
  kpiHero: { flexBasis: 320, backgroundColor: '#1F3A5F', borderColor: '#1F3A5F' },
  kpiLabel: { fontSize: 13, color: colors.muted, fontWeight: '600' },
  kpiValue: { fontSize: 24, fontWeight: '800', color: '#191919', fontVariant: ['tabular-nums'] },
  kpiPrev: { fontSize: 12, color: colors.muted },
  kpiHelp: { fontSize: 11.5, color: colors.muted },
  delta: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(4) },
  card: { flexGrow: 1, flexBasis: 440, minWidth: 280, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space(4), gap: space(3) },
  cardWide: { flexBasis: '100%' },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#191919' },
  cardSub: { fontSize: 12.5, color: '#666666' },
  seg: { flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: 999, overflow: 'hidden' },
  segBtn: { paddingHorizontal: 12, minHeight: 30, justifyContent: 'center' },
  segOn: { backgroundColor: colors.primary },
  segText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  small: { paddingHorizontal: 10, minHeight: 30, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.border },
  smallText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#eeeeee', minHeight: 32, alignItems: 'center' },
  th: { backgroundColor: '#1F3A5F', borderBottomWidth: 0 },
  td: { flex: 1, paddingHorizontal: 8, paddingVertical: 6, fontSize: 12.5, color: '#191919' },
  thText: { color: '#fff', fontWeight: '700' },
  num: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  more: { color: colors.primary, fontWeight: '700', paddingTop: space(2) },
});
