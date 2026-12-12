// Charts for the shop reports (web only: drawn as SVG so they stay sharp and can be saved as PNG / PDF).
// Colours, mark sizes and the hover layer follow one system:
//  - categorical colours in a fixed order (never cycled), one blue ramp for amounts, blue <-> red for gains/losses
//  - thin bars (max 24px) with a 4px rounded end, 2px lines, hairline grid, one y-axis
//  - every chart has a hover tooltip with exact values and a table view (in the report page)
// The final shape is always in the SVG attributes; CSS only animates the way in (and not at all when the
// device asks for reduced motion), so a saved picture is always complete.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { type LayoutChangeEvent, Platform, Text, View } from 'react-native';

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const SEQ = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
export const POS = '#2370cd';
export const NEG = '#ec4647';
export const INK = '#191919';
export const INK2 = '#666666';
export const GRID = '#e7e7e7';
export const BASE = '#c2c2c2';
export const FONT = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

// ---------------------------------------------------------------- numbers ---
const nf = (n: number, d = 0) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
export const fmtInt = (n: number) => nf(Math.round(n));
export const fmtRs = (n: number) => (n < 0 ? '−Rs ' : 'Rs ') + nf(Math.abs(Math.round(n)));
export const fmtPct = (n: number) => `${nf(n, 1)}%`;
export function compact(n: number, money = false): string {
  const a = Math.abs(n); const s = n < 0 ? '−' : '';
  const p = money ? 'Rs ' : '';
  if (a >= 1e7) return `${s}${p}${nf(a / 1e6, a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e6) return `${s}${p}${nf(a / 1e6, 2).replace(/\.?0+$/, '')}M`;
  if (a >= 1e3) return `${s}${p}${nf(a / 1e3, a >= 1e5 ? 0 : 1).replace(/\.0$/, '')}k`;
  return `${s}${p}${nf(a)}`;
}

// "nice" axis: 0 is always included, steps of 1, 2, 2.5 or 5 x 10^n
export function niceScale(lo: number, hi: number, count = 5): { ticks: number[]; min: number; max: number } {
  lo = Math.min(0, lo); hi = Math.max(0, hi);
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const min = Math.floor(lo / step) * step; const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { ticks, min, max };
}

// ------------------------------------------------------------- animation ---
const CSS = `
@keyframes zc-grow{from{transform:scaleY(0)}}
@keyframes zc-growx{from{transform:scaleX(0)}}
@keyframes zc-draw{from{stroke-dashoffset:1}}
@keyframes zc-fade{from{opacity:0}}
@keyframes zc-rise{from{opacity:0;transform:translateY(6px)}}
.zc-col{transform-box:fill-box;transform-origin:50% 100%;animation:zc-grow .75s cubic-bezier(.2,.8,.2,1) both}
.zc-col.zc-neg{transform-origin:50% 0}
.zc-bar{transform-box:fill-box;transform-origin:0 50%;animation:zc-growx .75s cubic-bezier(.2,.8,.2,1) both}
.zc-line{stroke-dasharray:1;animation:zc-draw 1.1s cubic-bezier(.3,.7,.3,1) both}
.zc-fade{animation:zc-fade .7s ease-out both}
.zc-rise{animation:zc-rise .5s ease-out both}
@media (prefers-reduced-motion:reduce){.zc-col,.zc-bar,.zc-line,.zc-fade,.zc-rise{animation:none}}
`;
let cssDone = false;
function useChartCss() {
  useEffect(() => {
    if (cssDone || typeof document === 'undefined') return;
    cssDone = true;
    const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s);
  }, []);
}
export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// a number that counts up to its value
export function CountUp({ value, format, style }: { value: number; format: (n: number) => string; style?: object }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion() || typeof requestAnimationFrame === 'undefined') { setShown(value); from.current = value; return; }
    const start = performance.now(); const a = from.current; let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 800); const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <Text style={style}>{format(shown)}</Text>;
}

// --------------------------------------------------------------- layout ---
function useWidth(): [(e: LayoutChangeEvent) => void, number] {
  const [w, setW] = useState(0);
  return [(e) => { const n = Math.floor(e.nativeEvent.layout.width); if (n && Math.abs(n - w) > 1) setW(n); }, w];
}

type Tip = { x: number; y: number; title: string; rows: { color?: string; label: string; value: string; strong?: boolean }[] } | null;

function TipBox({ tip, width }: { tip: Tip; width: number }) {
  if (!tip) return null;
  const boxW = 230; const left = tip.x + 14 + boxW > width ? Math.max(0, tip.x - 14 - boxW) : tip.x + 14;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left, top: Math.max(0, tip.y - 10), width: boxW, backgroundColor: '#fff',
      borderRadius: 8, borderWidth: 1, borderColor: '#d9d9d9', padding: 10, gap: 4,
      boxShadow: '0 4px 14px rgba(0,0,0,.12)', zIndex: 5 }}>
      <Text style={{ fontSize: 12, fontWeight: '700', color: INK }}>{tip.title}</Text>
      {tip.rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {r.color ? <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: r.color }} /> : <View style={{ width: 10 }} />}
          <Text style={{ flex: 1, fontSize: 12, color: INK2 }}>{r.label}</Text>
          <Text style={{ fontSize: 12, color: INK, fontWeight: r.strong ? '800' : '600', fontVariant: ['tabular-nums'] }}>{r.value}</Text>
        </View>
      ))}
    </View>
  );
}

export function Legend({ items }: { items: { name: string; color: string }[] }) {
  if (items.length < 2) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 6 }}>
      {items.map((s) => (
        <View key={s.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: s.color }} />
          <Text style={{ fontSize: 12.5, color: INK2 }}>{s.name}</Text>
        </View>
      ))}
    </View>
  );
}

function Frame({ height, onLayout, width, tip, children }: { height: number; onLayout: (e: LayoutChangeEvent) => void; width: number; tip: Tip; children: ReactNode }) {
  useChartCss();
  if (Platform.OS !== 'web') return <Text style={{ color: INK2 }}>Charts open on the website.</Text>;
  return (
    <View onLayout={onLayout} style={{ width: '100%', minHeight: height, position: 'relative' }}>
      {width > 0 && children}
      <TipBox tip={tip} width={width} />
    </View>
  );
}

// a bar with a 4px rounded end on the data side only
function barPath(x: number, y: number, w: number, h: number, side: 'top' | 'bottom' | 'right', r = 4): string {
  if (w <= 0 || h <= 0) return '';
  if (side === 'right') {
    const rr = Math.min(r, h / 2, w);
    return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
  }
  const rr = Math.min(r, w / 2, h);
  if (side === 'top') return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
  return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

const svgProps = (w: number, h: number, label: string) => ({
  width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label,
  style: { display: 'block', fontFamily: FONT, touchAction: 'pan-y', userSelect: 'none' as const }, fontFamily: FONT,
});

function pickLabels(n: number, plotW: number, minGap = 74): number[] {
  if (n === 0) return [];
  const max = Math.max(1, Math.floor(plotW / minGap));
  const step = Math.max(1, Math.ceil(n / max));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(i);
  if (n > 1 && out[out.length - 1] !== n - 1 && (n - 1 - out[out.length - 1]) * (plotW / n) > minGap * 0.8) out.push(n - 1);
  return out;
}

function YAxis({ ticks, y, x0, x1, fmt }: { ticks: number[]; y: (v: number) => number; x0: number; x1: number; fmt: (n: number) => string }) {
  return (
    <g>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={y(t)} y2={y(t)} stroke={t === 0 ? BASE : GRID} strokeWidth={1} shapeRendering="crispEdges" />
          <text x={x0 - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK2}>{fmt(t)}</text>
        </g>
      ))}
    </g>
  );
}

function pointerX(e: { clientX: number; currentTarget: Element }): number {
  return e.clientX - e.currentTarget.getBoundingClientRect().left;
}
function pointerY(e: { clientY: number; currentTarget: Element }): number {
  return e.clientY - e.currentTarget.getBoundingClientRect().top;
}

// ------------------------------------------------------------ line chart ---
export type Series = { key: string; name: string; color: string; values: number[] };

export function LineChart({ labels, longLabels, series, money = true, height = 280, svgRef, area = true, label }: {
  labels: string[]; longLabels?: string[]; series: Series[]; money?: boolean; height?: number;
  svgRef?: RefObject<SVGSVGElement | null>; area?: boolean; label: string;
}) {
  const [onLayout, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const m = { l: 62, r: series.length <= 4 ? 96 : 16, t: 12, b: 30 };
  const pw = Math.max(10, width - m.l - m.r); const ph = height - m.t - m.b;
  const all = series.flatMap((s) => s.values);
  const sc = niceScale(Math.min(0, ...all), Math.max(0, ...all));
  const x = (i: number) => m.l + (n <= 1 ? pw / 2 : (i * pw) / (n - 1));
  const y = (v: number) => m.t + ph - ((v - sc.min) / (sc.max - sc.min)) * ph;
  const fmt = money ? fmtRs : fmtInt;
  const sig = useMemo(() => all.join(','), [all]);
  const marker = n <= 40;
  // end labels: names at the right end, pushed apart so they never collide
  const ends = useMemo(() => {
    if (series.length > 4 || n === 0) return [];
    const e = series.map((s) => ({ s, y: y(s.values[n - 1] ?? 0) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < e.length; i++) if (e[i].y - e[i - 1].y < 14) e[i].y = e[i - 1].y + 14;
    return e;
  }, [sig, width]); // eslint-disable-line react-hooks/exhaustive-deps
  const tip: Tip = hover === null ? null : {
    x: x(hover), y: m.t, title: (longLabels ?? labels)[hover],
    rows: series.map((s) => ({ color: s.color, label: s.name, value: fmt(s.values[hover] ?? 0) })),
  };
  return (
    <Frame height={height} onLayout={onLayout} width={width} tip={tip}>
      <svg ref={svgRef} {...svgProps(width, height, label)} key={`${sig}|${width}`}
        onPointerMove={(e) => { if (n) setHover(Math.max(0, Math.min(n - 1, Math.round(((pointerX(e) - m.l) / pw) * (n - 1))))); }}
        onPointerDown={(e) => { if (n) setHover(Math.max(0, Math.min(n - 1, Math.round(((pointerX(e) - m.l) / pw) * (n - 1))))); }}
        onPointerLeave={() => setHover(null)}>
        <YAxis ticks={sc.ticks} y={y} x0={m.l} x1={m.l + pw} fmt={(v) => compact(v, money)} />
        {pickLabels(n, pw).map((i) => (
          <text key={i} x={x(i)} y={height - 10} textAnchor={n > 1 && i === n - 1 ? 'end' : i === 0 && n > 1 ? 'start' : 'middle'} fontSize={11} fill={INK2}>{labels[i]}</text>
        ))}
        {series.map((s, si) => {
          const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
          return (
            <g key={s.key}>
              {area && series.length === 1 && n > 1 && (
                <path className="zc-fade" d={`${d}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={s.color} fillOpacity={0.1} />
              )}
              <path className="zc-line" pathLength={1} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                style={{ animationDelay: `${si * 120}ms` }} />
              {marker && s.values.map((v, i) => (
                <circle key={i} className="zc-fade" cx={x(i)} cy={y(v)} r={3} fill={s.color} stroke="#fff" strokeWidth={2}
                  style={{ animationDelay: `${300 + i * 12}ms` }} />
              ))}
            </g>
          );
        })}
        {ends.map((e) => (
          <text key={e.s.key} className="zc-fade" x={m.l + pw + 8} y={e.y} dy="0.32em" fontSize={11.5} fill={INK} style={{ animationDelay: '700ms' }}>
            {e.s.name.length > 13 ? `${e.s.name.slice(0, 12)}…` : e.s.name}
          </text>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ph} stroke={INK2} strokeWidth={1} strokeDasharray="3 3" />
            {series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={5} fill={s.color} stroke="#fff" strokeWidth={2} />)}
          </g>
        )}
      </svg>
    </Frame>
  );
}

// ------------------------------------------------------- column chart ---
// stacked columns (all values >= 0), or one series coloured by sign (gains blue, losses red)
export function ColumnChart({ labels, longLabels, series, money = false, height = 260, svgRef, signed = false, label, totalLabel = 'Total' }: {
  labels: string[]; longLabels?: string[]; series: Series[]; money?: boolean; height?: number;
  svgRef?: RefObject<SVGSVGElement | null>; signed?: boolean; label: string; totalLabel?: string;
}) {
  const [onLayout, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const m = { l: 62, r: 12, t: 12, b: 30 };
  const pw = Math.max(10, width - m.l - m.r); const ph = height - m.t - m.b;
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const sc = niceScale(signed ? Math.min(0, ...totals) : 0, Math.max(0, ...totals));
  const y = (v: number) => m.t + ph - ((v - sc.min) / (sc.max - sc.min)) * ph;
  const band = n ? pw / n : pw;
  const bw = Math.max(1, Math.min(24, band * 0.72));
  const cx = (i: number) => m.l + band * i + band / 2;
  const fmt = money ? fmtRs : fmtInt;
  const sig = totals.join(',');
  const tip: Tip = hover === null ? null : {
    x: cx(hover), y: m.t, title: (longLabels ?? labels)[hover],
    rows: [
      ...series.map((s) => ({ color: signed ? ((s.values[hover] ?? 0) < 0 ? NEG : POS) : s.color, label: s.name, value: fmt(s.values[hover] ?? 0) })),
      ...(series.length > 1 ? [{ label: totalLabel, value: fmt(totals[hover]), strong: true }] : []),
    ],
  };
  const pick = (e: { clientX: number; currentTarget: Element }) => {
    const i = Math.floor((pointerX(e) - m.l) / band); setHover(i >= 0 && i < n ? i : null);
  };
  return (
    <Frame height={height} onLayout={onLayout} width={width} tip={tip}>
      <svg ref={svgRef} {...svgProps(width, height, label)} key={`${sig}|${width}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        <YAxis ticks={sc.ticks} y={y} x0={m.l} x1={m.l + pw} fmt={(v) => compact(v, money)} />
        {hover !== null && <rect x={m.l + band * hover} y={m.t} width={band} height={ph} fill="#000" fillOpacity={0.04} />}
        {pickLabels(n, pw).map((i) => (
          <text key={i} x={cx(i)} y={height - 10} textAnchor="middle" fontSize={11} fill={INK2}>{labels[i]}</text>
        ))}
        {labels.map((_, i) => {
          const delay = { animationDelay: `${Math.min(600, i * (600 / Math.max(1, n)))}ms` };
          if (signed) {
            const v = series[0]?.values[i] ?? 0; if (!v) return null;
            const top = y(Math.max(0, v)); const h = Math.abs(y(v) - y(0));
            return <path key={i} className={`zc-col${v < 0 ? ' zc-neg' : ''}`} style={delay} d={barPath(cx(i) - bw / 2, top, bw, h, v < 0 ? 'bottom' : 'top')} fill={v < 0 ? NEG : POS} />;
          }
          let acc = 0; const lastIdx = series.map((s) => (s.values[i] ?? 0) > 0).lastIndexOf(true);
          return (
            <g key={i} className="zc-col" style={delay}>
              {series.map((s, si) => {
                const v = s.values[i] ?? 0; if (v <= 0) return null;
                const y0 = y(acc); acc += v; const y1 = y(acc);
                const gap = si > 0 && acc - v > 0 ? 2 : 0;
                return <path key={s.key} d={barPath(cx(i) - bw / 2, y1, bw, Math.max(0, y0 - y1 - gap), si === lastIdx ? 'top' : 'top', si === lastIdx ? 4 : 0)} fill={s.color} />;
              })}
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

// ----------------------------------------------------- ranked bars ---
export type BarRow = { label: string; value: number; note?: string; extra?: { label: string; value: string }[] };

export function BarList({ rows, money = false, svgRef, label, color = SERIES[0], valueText, max }: {
  rows: BarRow[]; money?: boolean; svgRef?: RefObject<SVGSVGElement | null>; label: string; color?: string;
  valueText?: (r: BarRow) => string; max?: number;
}) {
  const [onLayout, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const rowH = 30; const height = Math.max(40, rows.length * rowH + 8);
  const labelW = Math.min(190, Math.max(90, width * 0.34));
  const valW = 96;
  const pw = Math.max(10, width - labelW - valW - 16);
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  const fmt = valueText ?? ((r: BarRow) => (money ? fmtRs(r.value) : fmtInt(r.value)));
  const maxChars = Math.floor(labelW / 6.6);
  const tip: Tip = hover === null || !rows[hover] ? null : {
    x: labelW + 8 + (rows[hover].value / top) * pw * 0.5, y: hover * rowH + rowH, title: rows[hover].label,
    rows: [{ color, label: label, value: money ? fmtRs(rows[hover].value) : fmtInt(rows[hover].value) }, ...(rows[hover].extra ?? [])],
  };
  const sig = rows.map((r) => `${r.label}:${r.value}`).join('|');
  return (
    <Frame height={height} onLayout={onLayout} width={width} tip={tip}>
      <svg ref={svgRef} {...svgProps(width, height, label)} key={`${sig}|${width}`}
        onPointerMove={(e) => { const i = Math.floor((pointerY(e) - 4) / rowH); setHover(i >= 0 && i < rows.length ? i : null); }}
        onPointerDown={(e) => { const i = Math.floor((pointerY(e) - 4) / rowH); setHover(i >= 0 && i < rows.length ? i : null); }}
        onPointerLeave={() => setHover(null)}>
        <line x1={labelW + 8} x2={labelW + 8} y1={4} y2={height - 4} stroke={BASE} strokeWidth={1} shapeRendering="crispEdges" />
        {rows.map((r, i) => {
          const yy = 4 + i * rowH; const w = Math.max(r.value > 0 ? 2 : 0, (Math.max(0, r.value) / top) * pw);
          const name = r.label.length > maxChars ? `${r.label.slice(0, maxChars - 1)}…` : r.label;
          return (
            <g key={`${r.label}${i}`}>
              {hover === i && <rect x={0} y={yy} width={width} height={rowH} fill="#000" fillOpacity={0.04} />}
              <text x={labelW} y={yy + rowH / 2} dy="0.32em" textAnchor="end" fontSize={12} fill={INK}>{name}</text>
              <path className="zc-bar" style={{ animationDelay: `${i * 45}ms` }} d={barPath(labelW + 8, yy + (rowH - 16) / 2, w, 16, 'right')} fill={color} />
              <text className="zc-fade" style={{ animationDelay: `${250 + i * 45}ms` }} x={labelW + 8 + w + 6} y={yy + rowH / 2} dy="0.32em" fontSize={11.5} fill={INK}
                fontWeight={600}>{fmt(r)}</text>
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

// ---------------------------------------------------------- heatmap ---
export function Heatmap({ rows, cols, values, svgRef, label, unit = 'orders' }: {
  rows: string[]; cols: string[]; values: number[][]; svgRef?: RefObject<SVGSVGElement | null>; label: string; unit?: string;
}) {
  const [onLayout, width] = useWidth();
  const [hover, setHover] = useState<[number, number] | null>(null);
  const m = { l: 44, r: 8, t: 6, b: 46 };
  const cw = Math.max(8, (width - m.l - m.r) / cols.length); const ch = Math.min(30, Math.max(18, cw));
  const height = m.t + rows.length * ch + m.b;
  const max = Math.max(1, ...values.flat());
  const bucket = (v: number) => (v <= 0 ? -1 : Math.min(SEQ.length - 1, Math.floor((v / max) * SEQ.length - 1e-9)));
  const total = values.flat().reduce((a, b) => a + b, 0);
  const tip: Tip = hover === null ? null : {
    x: m.l + hover[1] * cw + cw / 2, y: m.t + hover[0] * ch + ch, title: `${rows[hover[0]]}, ${cols[hover[1]]}`,
    rows: [{ color: SEQ[Math.max(0, bucket(values[hover[0]][hover[1]]))], label: unit[0].toUpperCase() + unit.slice(1), value: fmtInt(values[hover[0]][hover[1]]) },
           { label: 'Share of all', value: total ? fmtPct((values[hover[0]][hover[1]] / total) * 100) : '0%' }],
  };
  const pick = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const c = Math.floor((pointerX(e) - m.l) / cw); const r = Math.floor((pointerY(e) - m.t) / ch);
    setHover(r >= 0 && r < rows.length && c >= 0 && c < cols.length ? [r, c] : null);
  };
  const legendX = m.l; const legendY = m.t + rows.length * ch + 26;
  return (
    <Frame height={height} onLayout={onLayout} width={width} tip={tip}>
      <svg ref={svgRef} {...svgProps(width, height, label)} key={`${values.flat().join(',')}|${width}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        {rows.map((r, ri) => <text key={r} x={m.l - 6} y={m.t + ri * ch + ch / 2} dy="0.32em" textAnchor="end" fontSize={11} fill={INK2}>{r}</text>)}
        {cols.map((c, ci) => (ci % Math.max(1, Math.ceil(28 / cw)) === 0
          ? <text key={c} x={m.l + ci * cw + cw / 2} y={m.t + rows.length * ch + 13} textAnchor="middle" fontSize={10.5} fill={INK2}>{c}</text> : null))}
        {values.map((row, ri) => row.map((v, ci) => {
          const b = bucket(v);
          return (
            <rect key={`${ri}-${ci}`} className="zc-fade" style={{ animationDelay: `${(ri * cols.length + ci) * 3}ms` }}
              x={m.l + ci * cw + 1} y={m.t + ri * ch + 1} width={Math.max(1, cw - 2)} height={ch - 2} rx={3}
              fill={b < 0 ? '#f3f3f3' : SEQ[b]} stroke={hover && hover[0] === ri && hover[1] === ci ? INK : 'none'} strokeWidth={1.5} />
          );
        }))}
        <text x={legendX} y={legendY + 9} fontSize={10.5} fill={INK2}>Fewer</text>
        {SEQ.map((c, i) => <rect key={c} x={legendX + 40 + i * 22} y={legendY} width={20} height={12} rx={2} fill={c} />)}
        <text x={legendX + 40 + SEQ.length * 22 + 4} y={legendY + 9} fontSize={10.5} fill={INK2}>{`More (max ${fmtInt(max)})`}</text>
      </svg>
    </Frame>
  );
}

// --------------------------------------------------------- waterfall ---
export type Step = { label: string; value: number; kind: 'start' | 'minus' | 'plus' | 'total' };

export function Waterfall({ steps, svgRef, label, height = 300 }: { steps: Step[]; svgRef?: RefObject<SVGSVGElement | null>; label: string; height?: number }) {
  const [onLayout, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const m = { l: 62, r: 12, t: 18, b: 44 };
  const pw = Math.max(10, width - m.l - m.r); const ph = height - m.t - m.b;
  // running level after each step
  const spans: [number, number][] = []; let level = 0;
  for (const s of steps) {
    if (s.kind === 'start' || s.kind === 'total') { spans.push([0, s.value]); level = s.value; }
    else { const next = level + (s.kind === 'minus' ? -s.value : s.value); spans.push([level, next]); level = next; }
  }
  const sc = niceScale(Math.min(0, ...spans.flat()), Math.max(0, ...spans.flat()));
  const y = (v: number) => m.t + ph - ((v - sc.min) / (sc.max - sc.min)) * ph;
  const band = steps.length ? pw / steps.length : pw; const bw = Math.min(40, band * 0.6);
  const cx = (i: number) => m.l + band * i + band / 2;
  const colorOf = (s: Step) => (s.kind === 'minus' ? NEG : s.kind === 'plus' ? POS : s.value < 0 ? NEG : '#0f4a96');
  const start = steps[0]?.value || 0;
  const tip: Tip = hover === null ? null : {
    x: cx(hover), y: m.t, title: steps[hover].label,
    rows: [{ color: colorOf(steps[hover]), label: steps[hover].kind === 'minus' ? 'Takes away' : steps[hover].kind === 'plus' ? 'Adds' : 'Amount',
             value: fmtRs(steps[hover].kind === 'minus' ? -steps[hover].value : steps[hover].value) },
           ...(start > 0 && hover > 0 ? [{ label: 'Share of revenue', value: fmtPct((Math.abs(steps[hover].value) / start) * 100) }] : [])],
  };
  const pick = (e: { clientX: number; currentTarget: Element }) => { const i = Math.floor((pointerX(e) - m.l) / band); setHover(i >= 0 && i < steps.length ? i : null); };
  // wrap each label to the width of its column (about 5.8px per character at 10.5px)
  const maxChars = Math.max(4, Math.floor((band - 6) / 5.8));
  const words = (t: string) => {
    const lines: string[] = []; let line = '';
    for (const w of t.split(' ')) { const next = line ? `${line} ${w}` : w; if (next.length > maxChars && line) { lines.push(line); line = w; } else line = next; }
    if (line) lines.push(line);
    return lines.slice(0, 2).map((l) => (l.length > maxChars ? `${l.slice(0, maxChars - 1)}…` : l));
  };
  return (
    <Frame height={height} onLayout={onLayout} width={width} tip={tip}>
      <svg ref={svgRef} {...svgProps(width, height, label)} key={`${steps.map((s) => s.value).join(',')}|${width}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        <YAxis ticks={sc.ticks} y={y} x0={m.l} x1={m.l + pw} fmt={(v) => compact(v, true)} />
        {steps.map((s, i) => {
          const [a, b] = spans[i]; const top = y(Math.max(a, b)); const h = Math.max(1, Math.abs(y(a) - y(b)));
          const isTotal = s.kind === 'start' || s.kind === 'total';
          return (
            <g key={s.label}>
              {hover === i && <rect x={m.l + band * i} y={m.t} width={band} height={ph} fill="#000" fillOpacity={0.04} />}
              <rect className="zc-fade" style={{ animationDelay: `${i * 110}ms` }} x={cx(i) - bw / 2} y={top} width={bw} height={h} rx={isTotal ? 3 : 2} fill={colorOf(s)} />
              {i < steps.length - 1 && <line x1={cx(i) + bw / 2} x2={cx(i + 1) - bw / 2} y1={y(b)} y2={y(b)} stroke={BASE} strokeDasharray="2 2" />}
              <text className="zc-fade" style={{ animationDelay: `${i * 110 + 200}ms` }} x={cx(i)} y={top - 5} textAnchor="middle" fontSize={10.5} fill={INK} fontWeight={600}>
                {compact(s.kind === 'minus' ? -s.value : s.value, false)}
              </text>
              {words(s.label).map((w, k) => <text key={k} x={cx(i)} y={height - 26 + k * 12} textAnchor="middle" fontSize={10.5} fill={INK2}>{w}</text>)}
            </g>
          );
        })}
      </svg>
    </Frame>
  );
}

// ---------------------------------------------------------- sparkline ---
export function Sparkline({ values, color = SERIES[0], width = 120, height = 32 }: { values: number[]; color?: string; width?: number; height?: number }) {
  useChartCss();
  if (Platform.OS !== 'web' || values.length < 2) return null;
  const lo = Math.min(...values); const hi = Math.max(...values); const span = hi - lo || 1;
  const x = (i: number) => 2 + (i * (width - 4)) / (values.length - 1);
  const y = (v: number) => height - 3 - ((v - lo) / span) * (height - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: 'block' }} key={values.join(',')}>
      <path d={`${d}L${x(values.length - 1)},${height}L${x(0)},${height}Z`} fill={color} fillOpacity={0.1} className="zc-fade" />
      <path className="zc-line" pathLength={1} d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.5} fill={color} />
    </svg>
  );
}
