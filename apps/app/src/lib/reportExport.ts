// Report downloads, made in the browser with no outside services:
//  - PNG: a chart with its title, legend and period, drawn at 2x (or more) for sharp printing
//  - PDF: an A4 report with real text and tables, and each chart as a lossless picture
//  - Excel (.xlsx): one sheet per table, numbers stored as numbers with thousands separators
import { FONT, INK, INK2 } from '../components/charts';

export type ColKind = 'text' | 'int' | 'money' | 'pct' | 'num1';
export type Table = { columns: { header: string; kind: ColKind }[]; rows: (string | number | null)[][] };
export type Legend = { name: string; color: string }[];

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const fileSafe = (s: string) => s.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------- PNG ----
// The chart SVG on screen, with animation classes removed, placed under a title, subtitle and legend.
export function chartSvg(svg: SVGSVGElement, head: { title: string; subtitle?: string; legend?: Legend; footer?: string }) {
  const w = Number(svg.getAttribute('width')) || svg.clientWidth; const h = Number(svg.getAttribute('height')) || svg.clientHeight;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[class]').forEach((el) => el.removeAttribute('class'));
  clone.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'));
  const inner = new XMLSerializer().serializeToString(clone).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const pad = 20; const W = w + pad * 2;
  let y = pad; const parts: string[] = [];
  if (head.title) { y += 18; parts.push(`<text x="${pad}" y="${y}" font-size="17" font-weight="700" fill="${INK}">${esc(head.title)}</text>`); }
  if (head.subtitle) {
    const max = Math.max(30, Math.floor((W - pad * 2) / 6.3)); const lines: string[] = []; let line = '';
    for (const word of head.subtitle.split(' ')) { const t = line ? `${line} ${word}` : word; if (t.length > max && line) { lines.push(line); line = word; } else line = t; }
    if (line) lines.push(line);
    lines.slice(0, 3).forEach((l, i) => { y += i ? 16 : 20; parts.push(`<text x="${pad}" y="${y}" font-size="12" fill="${INK2}">${esc(l)}</text>`); });
  }
  if (head.legend && head.legend.length > 1) {
    y += head.title || head.subtitle ? 22 : 12; let x = pad;
    for (const l of head.legend) {
      const tw = l.name.length * 6.6 + 34;
      if (x + tw > W - pad) { x = pad; y += 18; }
      parts.push(`<rect x="${x}" y="${y - 10}" width="12" height="12" rx="3" fill="${l.color}"/><text x="${x + 18}" y="${y}" font-size="12" fill="${INK2}">${esc(l.name)}</text>`);
      x += tw;
    }
  }
  if (parts.length) y += 14;
  const H = y + h + (head.footer ? 34 : pad);
  const footer = head.footer ? `<text x="${pad}" y="${H - 12}" font-size="10.5" fill="${INK2}">${esc(head.footer)}</text>` : '';
  const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family='${FONT}'>` +
    `<rect width="${W}" height="${H}" fill="#ffffff"/>${parts.join('')}<g transform="translate(${pad},${y})">${inner}</g>${footer}</svg>`;
  return { svg: out, width: W, height: H };
}

export function svgToCanvas(svg: string, width: number, height: number, scale = 2): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = Math.round(width * scale); c.height = Math.round(height * scale);
      const ctx = c.getContext('2d'); if (!ctx) { reject(new Error('no canvas')); return; }
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height); resolve(c);
    };
    img.onerror = () => reject(new Error('Could not draw the chart.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export async function downloadChartPng(svg: SVGSVGElement, head: Parameters<typeof chartSvg>[1], name: string) {
  const s = chartSvg(svg, head);
  const c = await svgToCanvas(s.svg, s.width, s.height, 2);
  await new Promise<void>((resolve) => c.toBlob((b) => { if (b) downloadBlob(b, name); resolve(); }, 'image/png'));
}

// ---------------------------------------------------------------- CSV ----
export function tableCsv(t: Table): string {
  const cell = (v: string | number | null) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) && typeof v === 'string' ? "'" : '') + s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [t.columns.map((c) => cell(c.header)).join(','), ...t.rows.map((r) => r.map(cell).join(','))].join('\r\n');
}

// --------------------------------------------------------------- shared ---
const te = new TextEncoder();
function concat(parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function deflate(data: Uint8Array): Promise<Uint8Array | null> {
  const CS = (globalThis as { CompressionStream?: new (f: string) => TransformStream }).CompressionStream;
  if (!CS) return null;
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CS('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

export function cellText(v: string | number | null, kind: ColKind): string {
  if (v === null || v === undefined || v === '') return kind === 'text' ? '' : '–';
  if (typeof v === 'string') return v;
  const nf = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
  if (kind === 'money') return (v < 0 ? '-Rs ' : 'Rs ') + nf(Math.abs(Math.round(v)));
  if (kind === 'pct') return `${nf(v, 1)}%`;
  if (kind === 'num1') return nf(v, 1);
  if (kind === 'int') return nf(Math.round(v));
  return String(v);
}

// ---------------------------------------------------------------- PDF ----
// Helvetica widths (1/1000 em) for characters 32-126
const HV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
  333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const HVB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611,
  389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// characters outside plain ASCII that the standard PDF fonts can show (Windows-1252 codes)
const WIN: Record<string, [number, number]> = {
  '–': [150, 556], '—': [151, 1000], '‘': [145, 222], '’': [146, 222], '“': [147, 333], '”': [148, 333], '•': [149, 350], '…': [133, 1000],
  '·': [183, 278], '×': [215, 584], '÷': [247, 584], '°': [176, 400], 'é': [233, 556], '€': [128, 556], '£': [163, 556], '±': [177, 584],
};
function winBytes(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.replace(/−/g, '-').replace(/ /g, ' ')) {
    const c = ch.charCodeAt(0);
    if (c >= 32 && c <= 126) out.push(c); else if (WIN[ch]) out.push(WIN[ch][0]); else out.push(63);
  }
  return out;
}
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0; const t = bold ? HVB : HV;
  for (const ch of s.replace(/−/g, '-')) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? t[c - 32] : WIN[ch] ? WIN[ch][1] : 556;
  }
  return (w * size) / 1000;
}
function pdfStr(s: string): string {
  return '(' + winBytes(s).map((b) => (b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b)
    : b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b))).join('') + ')';
}
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(((n >> 16) & 255) / 255).toFixed(3)} ${(((n >> 8) & 255) / 255).toFixed(3)} ${((n & 255) / 255).toFixed(3)}`;
};
export function fitText(s: string, max: number, size: number, bold = false): string {
  if (textWidth(s, size, bold) <= max) return s;
  let t = s; while (t.length > 1 && textWidth(`${t}…`, size, bold) > max) t = t.slice(0, -1);
  return `${t}…`;
}

type PdfImage = { w: number; h: number; data: Uint8Array; filter: 'FlateDecode' | 'DCTDecode' };

export class Pdf {
  readonly W = 595.28; readonly H = 841.89; readonly M = 40;
  private pages: string[][] = [];
  private images: PdfImage[] = [];
  y = 0;
  private footerText: string;
  constructor(footer: string) { this.footerText = footer; this.addPage(); }
  addPage() { this.pages.push([]); this.y = this.M; }
  private get ops() { return this.pages[this.pages.length - 1]; }
  /** keep `h` points free below the cursor, else start a new page */
  need(h: number) { if (this.y + h > this.H - this.M - 18) this.addPage(); }
  text(x: number, y: number, s: string, size = 10, opt: { bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' } = {}) {
    const w = textWidth(s, size, opt.bold);
    const xx = opt.align === 'right' ? x - w : opt.align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT ${rgb(opt.color ?? INK)} rg /${opt.bold ? 'F2' : 'F1'} ${size} Tf ${xx.toFixed(2)} ${(this.H - y).toFixed(2)} Td ${pdfStr(s)} Tj ET`);
  }
  rect(x: number, y: number, w: number, h: number, fill: string) {
    this.ops.push(`${rgb(fill)} rg ${x.toFixed(2)} ${(this.H - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color = '#d9d9d9', w = 0.6) {
    this.ops.push(`${rgb(color)} RG ${w} w ${x1.toFixed(2)} ${(this.H - y1).toFixed(2)} m ${x2.toFixed(2)} ${(this.H - y2).toFixed(2)} l S`);
  }
  async image(c: HTMLCanvasElement, x: number, y: number, w: number) {
    const h = (c.height / c.width) * w;
    const ctx = c.getContext('2d')!; const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const raw = new Uint8Array(c.width * c.height * 3);
    for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { raw[j] = px[i]; raw[j + 1] = px[i + 1]; raw[j + 2] = px[i + 2]; }
    const z = await deflate(raw);
    let img: PdfImage;
    if (z) img = { w: c.width, h: c.height, data: z, filter: 'FlateDecode' };
    else {
      const b64 = c.toDataURL('image/jpeg', 0.95).split(',')[1]; const bin = atob(b64);
      const d = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) d[i] = bin.charCodeAt(i);
      img = { w: c.width, h: c.height, data: d, filter: 'DCTDecode' };
    }
    this.images.push(img);
    this.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(this.H - y - h).toFixed(2)} cm /Im${this.images.length} Do Q`);
    return h;
  }
  /** a table that continues on the next page (header repeated); numbers right-aligned */
  table(t: Table, opt: { widths?: number[]; size?: number; maxRows?: number } = {}) {
    const size = opt.size ?? 8.5; const rowH = size + 7; const x0 = this.M; const full = this.W - this.M * 2;
    const n = t.columns.length;
    const widths = opt.widths ?? t.columns.map((c, i) => (c.kind === 'text' ? (i === 0 ? 2.4 : 1.4) : 1));
    const sum = widths.reduce((a, b) => a + b, 0); const ws = widths.map((w) => (w / sum) * full);
    const rows = opt.maxRows && t.rows.length > opt.maxRows ? t.rows.slice(0, opt.maxRows) : t.rows;
    const header = () => {
      this.need(rowH * 2);
      this.rect(x0, this.y, full, rowH, '#1F3A5F');
      let x = x0;
      t.columns.forEach((c, i) => {
        const label = fitText(c.header, ws[i] - 8, size, true);
        this.text(c.kind === 'text' ? x + 4 : x + ws[i] - 4, this.y + rowH - 4.5, label, size, { bold: true, color: '#ffffff', align: c.kind === 'text' ? 'left' : 'right' });
        x += ws[i];
      });
      this.y += rowH;
    };
    header();
    rows.forEach((r, ri) => {
      if (this.y + rowH > this.H - this.M - 18) { this.addPage(); header(); }
      if (ri % 2 === 1) this.rect(x0, this.y, full, rowH, '#f4f6f9');
      let x = x0;
      for (let i = 0; i < n; i++) {
        const c = t.columns[i]; const s = fitText(cellText(r[i], c.kind), ws[i] - 8, size);
        const neg = typeof r[i] === 'number' && (r[i] as number) < 0;
        this.text(c.kind === 'text' ? x + 4 : x + ws[i] - 4, this.y + rowH - 4.5, s, size, { align: c.kind === 'text' ? 'left' : 'right', color: neg ? '#b3261e' : INK });
        x += ws[i];
      }
      this.y += rowH;
    });
    this.line(x0, this.y, x0 + full, this.y, '#c2c2c2');
    if (rows.length < t.rows.length) { this.y += 12; this.text(x0, this.y, `Showing ${rows.length} of ${t.rows.length} rows. The Excel file has all rows.`, 8, { color: INK2 }); }
    if (t.rows.length === 0) { this.y += 14; this.text(x0 + 4, this.y, 'No data in this period.', 8.5, { color: INK2 }); }
    this.y += 10;
  }
  async blob(): Promise<Blob> {
    const total = this.pages.length;
    this.pages.forEach((ops, i) => {
      ops.push(`BT ${rgb(INK2)} rg /F1 8 Tf ${this.M} 22 Td ${pdfStr(this.footerText)} Tj ET`);
      const label = `Page ${i + 1} of ${total}`;
      ops.push(`BT ${rgb(INK2)} rg /F1 8 Tf ${(this.W - this.M - textWidth(label, 8)).toFixed(2)} 22 Td ${pdfStr(label)} Tj ET`);
    });
    const objs: Uint8Array[] = [];
    const add = (body: Uint8Array | string) => { objs.push(typeof body === 'string' ? te.encode(body) : body); return objs.length; };
    const stream = async (dict: string, data: Uint8Array, filter?: string) => {
      let d = data; let f = filter;
      if (!f) { const z = await deflate(data); if (z) { d = z; f = 'FlateDecode'; } }
      return concat([te.encode(`<< ${dict} /Length ${d.length}${f ? ` /Filter /${f}` : ''} >>\nstream\n`), d, te.encode('\nendstream')]);
    };
    const catalog = add('<< /Type /Catalog /Pages 2 0 R >>');
    add(''); // pages, filled below
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgIds: number[] = [];
    for (const im of this.images) {
      imgIds.push(add(await stream(`/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8`, im.data, im.filter)));
    }
    const xo = imgIds.map((id, i) => `/Im${i + 1} ${id} 0 R`).join(' ');
    const pageIds: number[] = [];
    for (const ops of this.pages) {
      const content = add(await stream('', te.encode(ops.join('\n'))));
      pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Contents ${content} 0 R ` +
        `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xo ? ` /XObject << ${xo} >>` : ''} >> >>`));
    }
    objs[1] = te.encode(`<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    const info = add(`<< /Producer (Zaujyn Shop) /Title ${pdfStr('Zaujyn Shop report')} >>`);
    const chunks: Uint8Array[] = [te.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
    const offsets: number[] = []; let pos = chunks[0].length;
    objs.forEach((o, i) => {
      const head = te.encode(`${i + 1} 0 obj\n`); const tail = te.encode('\nendobj\n');
      offsets.push(pos); chunks.push(head, o, tail); pos += head.length + o.length + tail.length;
    });
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    chunks.push(te.encode(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
    return new Blob([concat(chunks) as BlobPart], { type: 'application/pdf' });
  }
}

// --------------------------------------------------------------- XLSX ----
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(d: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const local: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0;
  for (const f of files) {
    const name = te.encode(f.name); const crc = crc32(f.data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
    h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    local.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true);
    c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + f.data.length;
  }
  const cd = concat(central);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cd.length, true); e.setUint32(16, off, true);
  return concat([...local, cd, new Uint8Array(e.buffer)]);
}

const xesc = (s: string) => esc(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i: number) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

export type Sheet = { name: string; title?: string; table: Table };

export function buildXlsx(sheets: Sheet[]): Blob {
  const used = new Set<string>();
  const names = sheets.map((s) => {
    let n = s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
    let k = 2; while (used.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${k++}`;
    used.add(n.toLowerCase()); return n;
  });
  const style = (k: ColKind) => (k === 'money' || k === 'int' ? 2 : k === 'pct' ? 3 : k === 'num1' ? 4 : 0);
  const sheetXml = (s: Sheet) => {
    const { columns, rows } = s.table; let r = 0; const out: string[] = [];
    if (s.title) { r++; out.push(`<row r="${r}"><c r="A${r}" t="inlineStr" s="5"><is><t>${xesc(s.title)}</t></is></c></row>`); r++; }
    r++; out.push(`<row r="${r}">${columns.map((c, i) => `<c r="${colName(i)}${r}" t="inlineStr" s="1"><is><t>${xesc(c.header)}</t></is></c>`).join('')}</row>`);
    const headRow = r;
    for (const row of rows) {
      r++;
      out.push(`<row r="${r}">${row.map((v, i) => {
        const ref = `${colName(i)}${r}`;
        if (v === null || v === undefined || v === '') return '';
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${style(columns[i]?.kind ?? 'text')}"><v>${v}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xesc(String(v))}</t></is></c>`;
      }).join('')}</row>`);
    }
    const widths = columns.map((c, i) => Math.min(60, Math.max(c.header.length + 2, ...rows.slice(0, 300).map((row) => cellText(row[i], c.kind).length + 2), 10)));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
      `<sheetData>${out.join('')}</sheetData>` +
      (rows.length ? `<autoFilter ref="A${headRow}:${colName(columns.length - 1)}${headRow + rows.length}"/>` : '') + `</worksheet>`;
  };
  const files = [
    { name: '[Content_Types].xml', data: te.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      `</Types>`) },
    { name: '_rels/.rels', data: te.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: te.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      names.map((n, i) => `<sheet name="${xesc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + `</sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: te.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: te.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<numFmts count="2"><numFmt numFmtId="164" formatCode="0.0&quot;%&quot;"/><numFmt numFmtId="165" formatCode="#,##0.0"/></numFmts>` +
      `<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="13"/><name val="Calibri"/></font></fonts>` +
      `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: te.encode(sheetXml(s)) })),
  ];
  return new Blob([zip(files) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
