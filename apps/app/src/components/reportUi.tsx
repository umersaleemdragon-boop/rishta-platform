// Shared pieces of the report pages (shop and staff panel): date ranges, KPI tiles, chart cards with
// Chart / Table / PNG / CSV, the data table, and the PDF builder.
import { useState, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CountUp, fmtInt, fmtPct, fmtRs, SERIES, Sparkline } from './charts';
import { chartSvg, downloadBlob, downloadChartPng, fileSafe, Pdf, svgToCanvas, tableCsv, textWidth, type Legend, type Table } from '../lib/reportExport';
import { pkDate } from '../lib/shopAdmin';
import { colors, radius, space } from '../lib/theme';

export type Unit = 'day' | 'week' | 'month';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ----------------------------------------------------------------- dates ----
export const utc = (s: string) => new Date(`${s}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(new Date(utc(s).getTime() + n * 86400000));
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86400000);
export const niceDate = (s: string) => { const d = utc(s); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const niceRange = (a: string, b: string) => (a === b ? niceDate(a) : `${niceDate(a)} – ${niceDate(b)}`);

export function presetRange(k: string): [string, string] {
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
export const PRESETS: [string, string][] = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['last', 'Last month'],
  ['90', 'Last 90 days'], ['year', 'This year'], ['12m', 'Last 12 months']];
export const autoUnit = (a: string, b: string): Unit => { const n = daysBetween(a, b); return n <= 62 ? 'day' : n <= 370 ? 'week' : 'month'; };

export function bucketLabels(series: { bucket: string }[], unit: Unit, to: string) {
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


export type Section = {
  id: string; title: string; sub: string; legend?: Legend; table: Table; sheet: string; wide?: boolean;
  chart?: (ref: RefObject<SVGSVGElement | null>) => ReactNode; empty?: boolean; pdfRows?: number;
};


export type Kpi = { key: string; label: string; kind: 'money' | 'int' | 'pct'; good: 'up' | 'down'; spark?: number[]; hero?: boolean; help: string };

export const fmtKind = (kind: Kpi['kind']) => (kind === 'money' ? fmtRs : kind === 'pct' ? fmtPct : fmtInt);
export function delta(k: Kpi, cur: number, prev: number): { text: string; tone: 'good' | 'bad' | 'flat' } {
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


export async function buildReportPdf(o: { brand: string; title: string; period: string; unit: string; compare: string; summary: Table;
  sections: Section[]; refs: Record<string, RefObject<SVGSVGElement | null>> }): Promise<Blob> {
  const generated = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const pdf = new Pdf(`${o.brand} · ${o.period} · made ${generated} (Pakistan time)`);
  const W = pdf.W; const M = pdf.M; const full = W - M * 2;
  pdf.rect(0, 0, W, 92, '#1F3A5F');
  pdf.rect(0, 92, W, 3, '#B8901F');
  pdf.text(M, 40, o.title, 20, { bold: true, color: '#ffffff' });
  pdf.text(M, 62, `${o.period}  ·  grouped by ${o.unit}`, 11, { color: '#ffffff' });
  pdf.text(M, 79, `${o.compare}  ·  made ${generated}`, 9, { color: '#d6dde6' });
  pdf.y = 120;
  pdf.text(M, pdf.y, 'Summary', 13, { bold: true }); pdf.y += 10;
  pdf.table(o.summary, { widths: [2.2, 1.4, 1.4, 1.1], size: 9.5 });
  for (const s of o.sections) {
    const svg = o.refs[s.id]?.current;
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
  return pdf.blob();
}

export function KpiTile({ k, cur, prev }: { k: Kpi; cur: number; prev: number }) {
  const d = delta(k, cur, prev); const f = fmtKind(k.kind);
  const tone = d.tone === 'good' ? { bg: '#e6f4e8', fg: '#006c10' } : d.tone === 'bad' ? { bg: '#fdecec', fg: '#b3261e' } : { bg: '#f1f1f1', fg: '#555555' };
  return (
    <View style={[rs.kpi, k.hero && rs.kpiHero]} accessibilityLabel={`${k.label}: ${f(cur)}`}>
      <Text style={[rs.kpiLabel, k.hero && { color: '#d6dde6' }]}>{k.label}</Text>
      <CountUp value={cur} format={f} style={[rs.kpiValue, k.hero && { color: '#fff', fontSize: 30 }, cur < 0 && !k.hero && { color: '#b3261e' }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={[rs.delta, { backgroundColor: k.hero ? 'rgba(255,255,255,0.14)' : tone.bg }]}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: k.hero ? '#fff' : tone.fg }}>{d.text}</Text>
        </View>
        <Text style={[rs.kpiPrev, k.hero && { color: '#d6dde6' }]}>before: {f(prev)}</Text>
      </View>
      {k.spark && <Sparkline values={k.spark} color={k.hero ? '#9dc8f7' : SERIES[0]} width={k.hero ? 220 : 140} />}
      <Text style={[rs.kpiHelp, k.hero && { color: '#b9c6d6' }]}>{k.help}</Text>
    </View>
  );
}

export function Card({ s, svgRef, period, stamp, brand }: { s: Section; svgRef: RefObject<SVGSVGElement | null>; period: string; stamp: string; brand: string }) {
  const [view, setView] = useState<'chart' | 'table'>(s.chart ? 'chart' : 'table');
  const [msg, setMsg] = useState<string | null>(null);
  const showTable = view === 'table' || !s.chart || s.empty;
  async function png() {
    if (!svgRef.current) { setMsg('Switch to Chart first.'); return; }
    try {
      await downloadChartPng(svgRef.current, { title: s.title, subtitle: `${period} · ${s.sub}`, legend: s.legend, footer: brand },
        `zaujyn-${fileSafe(s.title)}_${stamp}.png`);
    } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <View style={[rs.card, s.wide && rs.cardWide]} testID={`report-${s.id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space(2), flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
          <Text style={rs.cardTitle}>{s.title}</Text>
          <Text style={rs.cardSub}>{s.sub}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {s.chart && !s.empty && (
            <View style={rs.seg}>
              {(['chart', 'table'] as const).map((v) => (
                <Pressable key={v} onPress={() => setView(v)} style={[rs.segBtn, view === v && rs.segOn]} accessibilityRole="button">
                  <Text style={[rs.segText, view === v && { color: '#fff' }]}>{v === 'chart' ? 'Chart' : 'Table'}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {s.chart && !s.empty && Platform.OS === 'web' && <SmallBtn label="PNG" onPress={png} />}
          <SmallBtn label="CSV" onPress={() => downloadBlob(new Blob([tableCsv(s.table)], { type: 'text/csv;charset=utf-8' }), `zaujyn-${fileSafe(s.title)}_${stamp}.csv`)} />
        </View>
      </View>
      {msg && <Text style={{ color: colors.danger, fontSize: 12 }}>{msg}</Text>}
      {s.empty ? <Text style={rs.muted}>Nothing in this period.</Text> : (
        <>
          {s.chart && <View style={{ display: showTable ? 'none' : 'flex', gap: 4 }}>{s.legend && <LegendRow items={s.legend} />}{s.chart(svgRef)}</View>}
          {showTable && <DataTable t={s.table} />}
        </>
      )}
    </View>
  );
}

export function LegendRow({ items }: { items: Legend }) {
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

export function SmallBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={rs.small} accessibilityRole="button" accessibilityLabel={`Download ${label}`}>
      <Text style={rs.smallText}>⤓ {label}</Text>
    </Pressable>
  );
}

export function DataTable({ t }: { t: Table }) {
  const [all, setAll] = useState(false);
  const rows = all ? t.rows : t.rows.slice(0, 50);
  const cell = (v: string | number | null, kind: Table['columns'][number]['kind']) => {
    if (v === null || v === undefined || v === '') return kind === 'text' ? '' : '–';
    if (typeof v === 'string') return v;
    return kind === 'money' ? fmtRs(v) : kind === 'pct' ? fmtPct(v) : kind === 'num1' ? v.toFixed(1) : fmtInt(v);
  };
  if (t.rows.length === 0) return <Text style={rs.muted}>Nothing in this period.</Text>;
  return (
    <View>
      {/* @ts-expect-error web-only horizontal scroll */}
      <View style={{ overflowX: 'auto' }}>
        <View style={{ minWidth: t.columns.length * 96 }}>
          <View style={[rs.tr, rs.th]}>
            {t.columns.map((c, i) => <Text key={i} style={[rs.td, rs.thText, c.kind !== 'text' && rs.num, i === 0 && { flex: 2 }]}>{c.header}</Text>)}
          </View>
          {rows.map((row, ri) => (
            <View key={ri} style={[rs.tr, ri % 2 === 1 && { backgroundColor: '#f7f8fa' }]}>
              {row.map((v, i) => (
                <Text key={i} style={[rs.td, t.columns[i].kind !== 'text' && rs.num, i === 0 && { flex: 2 },
                  typeof v === 'number' && v < 0 && { color: '#b3261e' }]}>{cell(v, t.columns[i].kind)}</Text>
              ))}
            </View>
          ))}
        </View>
      </View>
      {t.rows.length > 50 && <Text style={rs.more} onPress={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${t.rows.length} rows`}</Text>}
    </View>
  );
}


export const rs = StyleSheet.create({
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
