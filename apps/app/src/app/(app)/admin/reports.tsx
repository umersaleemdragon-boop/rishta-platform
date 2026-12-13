import { createRef, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { BarList, ColumnChart, CountUp, fmtInt, fmtPct, fmtRs, LineChart, SERIES } from '../../../components/charts';
import {
  autoUnit, bucketLabels, buildReportPdf, Card, delta, fmtKind, KpiTile, niceRange, presetRange, PRESETS, rs,
  type Kpi, type Section, type Unit,
} from '../../../components/reportUi';
import { Chip, Chips } from '../../../components/shopAdminUi';
import { Banner, Button, Field } from '../../../components/ui';
import { buildXlsx, downloadBlob, type Sheet, type Table } from '../../../lib/reportExport';
import { isDate } from '../../../lib/shopAdmin';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

// Boys blue, girls pink (validated pair: both pass colour-blind separation; legend + table view always shown).
const BOYS = SERIES[0];
const GIRLS = SERIES[4];
const ROLE: Record<string, string> = { super_admin: 'Super admin', verifier: 'Verifier', matchmaker: 'Matchmaker', accountant: 'Accountant' };
const METHOD: Record<string, string> = { jazzcash: 'JazzCash', easypaisa: 'Easypaisa', bank_transfer: 'Bank transfer', card: 'Card', cash: 'Cash' };
const STEP: Record<string, string> = { signed_up: 'Profile started', sent_for_review: 'Sent for approval', approved: 'Approved',
  photo: 'Has an approved photo', verified: 'Verified (phone, CNIC or bureau)', paid: 'Bought a plan' };

type Num = Record<string, number>;
type Rep = {
  range: { from: string; to: string; unit: Unit; days: number };
  kpis: Num;
  series: (Num & { period: string })[];
  funnel: { step: string; n: number }[];
  gender: { male: number; female: number };
  cities: { city: string; label: string; male: number; female: number }[];
  ages: { band: string; male: number; female: number }[];
  sources: { self: number; bureau: number; offline: number };
  money_by_plan: { plan: string; label: string; count: number; amount: number }[];
  money_by_method: { method: string; count: number; amount: number }[];
  plans_now: { plan: string; label: string; count: number }[];
  bureaus: { name: string; code: string; status: string; is_platform: boolean; profiles: number; live: number; new: number; interests: number; chats: number; rishtas: number }[];
  staff: { name: string; role: string; is_active: boolean; profiles_approved: number; profiles_returned: number; photos: number; checks: number; payments: number; total: number }[];
};
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

function buildSections(r: Rep): Section[] {
  const S: Section[] = [];
  const series = r.series.map((b) => ({ ...b, bucket: b.period }));
  const { short, long } = bucketLabels(series, r.range.unit, r.range.to);
  const per = r.range.unit === 'day' ? 'Day' : r.range.unit === 'week' ? 'Week' : 'Month';
  const v = (k: string) => r.series.map((b) => num(b[k]));

  const signups = [
    { key: 'm', name: 'Boys', color: BOYS, values: v('signups_m') },
    { key: 'f', name: 'Girls', color: GIRLS, values: v('signups_f') },
  ];
  S.push({
    id: 'signups', sheet: 'Sign-ups', wide: true, title: 'New profiles',
    sub: 'Profiles started in each period (by members, bureaus and staff), boys and girls stacked.',
    legend: signups.map((s) => ({ name: s.name, color: s.color })),
    chart: (ref) => <ColumnChart svgRef={ref} label="New profiles" labels={short} longLabels={long} series={signups} totalLabel="All new profiles" />,
    table: {
      columns: [{ header: per, kind: 'text' }, { header: 'Boys', kind: 'int' }, { header: 'Girls', kind: 'int' }, { header: 'Total', kind: 'int' }],
      rows: r.series.map((b, i) => [long[i], num(b.signups_m), num(b.signups_f), num(b.signups_m) + num(b.signups_f)]),
    },
  });

  const activity = [
    { key: 'approvals', name: 'Profiles approved', color: SERIES[2], values: v('approvals') },
    { key: 'interests', name: 'Interests sent', color: SERIES[0], values: v('interests') },
    { key: 'chats', name: 'Chats started', color: SERIES[1], values: v('chats') },
  ];
  S.push({
    id: 'activity', sheet: 'Activity', wide: true, title: 'Approvals, interests and chats',
    sub: 'Profiles your team approved, interests members sent, and chats that started (after an accepted interest or a staff introduction).',
    legend: activity.map((s) => ({ name: s.name, color: s.color })),
    chart: (ref) => <LineChart svgRef={ref} label="Approvals, interests and chats over time" labels={short} longLabels={long} series={activity} money={false} area={false} />,
    table: {
      columns: [{ header: per, kind: 'text' }, { header: 'Approved', kind: 'int' }, { header: 'Interests', kind: 'int' }, { header: 'Chats', kind: 'int' }],
      rows: r.series.map((b, i) => [long[i], num(b.approvals), num(b.interests), num(b.chats)]),
    },
  });

  S.push({
    id: 'money', sheet: 'Money', wide: true, title: 'Money received',
    sub: 'Approved plan payments, by the day they were approved or recorded. Rejected and refunded payments are not counted.',
    chart: (ref) => <ColumnChart svgRef={ref} money label="Money received" labels={short} longLabels={long}
      series={[{ key: 'revenue', name: 'Money received', color: SERIES[2], values: v('revenue') }]} totalLabel="Received" />,
    table: {
      columns: [{ header: per, kind: 'text' }, { header: 'Payments', kind: 'int' }, { header: 'Amount', kind: 'money' }],
      rows: r.series.map((b, i) => [long[i], num(b.payments), num(b.revenue)]),
    },
  });

  const top = num(r.funnel[0]?.n);
  S.push({
    id: 'funnel', sheet: 'Funnel', title: 'From sign-up to paid',
    sub: 'What happened to the profiles started in this period, so far. Each step shows how many of them reached it.',
    empty: top === 0,
    chart: (ref) => <BarList svgRef={ref} label="Profiles" color={SERIES[0]} max={top}
      rows={r.funnel.map((f) => ({ label: STEP[f.step] ?? f.step, value: f.n, extra: [{ label: 'Of all started', value: fmtPct(pct(f.n, top)) }] }))} />,
    table: {
      columns: [{ header: 'Step', kind: 'text' }, { header: 'Profiles', kind: 'int' }, { header: 'Of all started', kind: 'pct' }],
      rows: r.funnel.map((f) => [STEP[f.step] ?? f.step, f.n, pct(f.n, top)]),
    },
  });

  const src = [['Members themselves', r.sources.self], ['Bureau clients (with a login)', r.sources.bureau], ['Added by a bureau or staff (no login)', r.sources.offline]] as [string, number][];
  const srcTotal = src.reduce((a, [, n]) => a + n, 0);
  S.push({
    id: 'sources', sheet: 'Where from', title: 'Who made the new profiles',
    sub: 'Profiles started in this period, by who created them.', empty: srcTotal === 0,
    chart: (ref) => <BarList svgRef={ref} label="Profiles" rows={src.map(([l, n]) => ({ label: l, value: n, extra: [{ label: 'Share', value: fmtPct(pct(n, srcTotal)) }] }))} />,
    table: { columns: [{ header: 'Made by', kind: 'text' }, { header: 'Profiles', kind: 'int' }, { header: 'Share', kind: 'pct' }],
      rows: src.map(([l, n]) => [l, n, pct(n, srcTotal)]) },
  });

  const cityLabels = r.cities.map((c) => c.label);
  S.push({
    id: 'cities', sheet: 'Cities', wide: true, title: 'Live profiles by city',
    sub: 'Profiles live in search right now (not only this period), top 20 cities, boys and girls stacked.',
    empty: r.cities.length === 0,
    legend: [{ name: 'Boys', color: BOYS }, { name: 'Girls', color: GIRLS }],
    chart: (ref) => <ColumnChart svgRef={ref} label="Live profiles by city" labels={cityLabels} longLabels={cityLabels} totalLabel="Live profiles"
      series={[{ key: 'm', name: 'Boys', color: BOYS, values: r.cities.map((c) => c.male) }, { key: 'f', name: 'Girls', color: GIRLS, values: r.cities.map((c) => c.female) }]} />,
    table: { columns: [{ header: 'City', kind: 'text' }, { header: 'Boys', kind: 'int' }, { header: 'Girls', kind: 'int' }, { header: 'Total', kind: 'int' }],
      rows: r.cities.map((c) => [c.label, c.male, c.female, c.male + c.female]) },
  });

  const ages = r.ages.map((a) => a.band);
  S.push({
    id: 'ages', sheet: 'Ages', title: 'Live profiles by age',
    sub: 'Profiles live right now, by age today.', empty: r.ages.length === 0,
    legend: [{ name: 'Boys', color: BOYS }, { name: 'Girls', color: GIRLS }],
    chart: (ref) => <ColumnChart svgRef={ref} label="Live profiles by age" labels={ages} longLabels={ages.map((a) => `Age ${a}`)} totalLabel="Live profiles"
      series={[{ key: 'm', name: 'Boys', color: BOYS, values: r.ages.map((a) => a.male) }, { key: 'f', name: 'Girls', color: GIRLS, values: r.ages.map((a) => a.female) }]} />,
    table: { columns: [{ header: 'Age', kind: 'text' }, { header: 'Boys', kind: 'int' }, { header: 'Girls', kind: 'int' }],
      rows: r.ages.map((a) => [a.band, a.male, a.female]) },
  });

  const moneyTotal = r.money_by_plan.reduce((a, x) => a + x.amount, 0);
  S.push({
    id: 'plans', sheet: 'Money by plan', title: 'Money by plan', sub: 'Approved payments in this period, by plan.', empty: r.money_by_plan.length === 0,
    chart: (ref) => <BarList svgRef={ref} money label="Amount" color={SERIES[2]} rows={r.money_by_plan.map((x) => ({ label: x.label, value: x.amount,
      extra: [{ label: 'Payments', value: fmtInt(x.count) }, { label: 'Share', value: fmtPct(pct(x.amount, moneyTotal)) }] }))} />,
    table: { columns: [{ header: 'Plan', kind: 'text' }, { header: 'Payments', kind: 'int' }, { header: 'Amount', kind: 'money' }, { header: 'Share', kind: 'pct' }],
      rows: r.money_by_plan.map((x) => [x.label, x.count, x.amount, pct(x.amount, moneyTotal)]) },
  });
  S.push({
    id: 'methods', sheet: 'How members paid', title: 'How members paid', sub: 'Approved payments in this period, by payment method.',
    empty: r.money_by_method.length === 0,
    chart: (ref) => <BarList svgRef={ref} money label="Amount" color={SERIES[2]} rows={r.money_by_method.map((x) => ({ label: METHOD[x.method] ?? x.method, value: x.amount,
      extra: [{ label: 'Payments', value: fmtInt(x.count) }] }))} />,
    table: { columns: [{ header: 'Method', kind: 'text' }, { header: 'Payments', kind: 'int' }, { header: 'Amount', kind: 'money' }],
      rows: r.money_by_method.map((x) => [METHOD[x.method] ?? x.method, x.count, x.amount]) },
  });
  S.push({
    id: 'plans_now', sheet: 'Paid members now', title: 'Paid members right now', sub: 'Members with a plan running today, by plan.',
    empty: r.plans_now.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Members" rows={r.plans_now.map((x) => ({ label: x.label, value: x.count }))} />,
    table: { columns: [{ header: 'Plan', kind: 'text' }, { header: 'Members', kind: 'int' }], rows: r.plans_now.map((x) => [x.label, x.count]) },
  });

  const bureaus = r.bureaus.filter((b) => b.profiles > 0 || b.new > 0);
  S.push({
    id: 'bureaus', sheet: 'Bureaus', wide: true, title: 'Bureau performance',
    sub: 'Every bureau: all its profiles and the ones live now, plus new profiles, interests its clients received and chats in this period. Rishtas = confirmed, engaged or married so far.',
    empty: bureaus.length === 0, pdfRows: 40,
    chart: (ref) => <BarList svgRef={ref} label="Live profiles" rows={bureaus.slice(0, 15).map((b) => ({ label: b.is_platform ? `${b.name} (Zaujyn)` : b.name, value: b.live,
      extra: [{ label: 'All profiles', value: fmtInt(b.profiles) }, { label: 'New', value: fmtInt(b.new) }, { label: 'Interests', value: fmtInt(b.interests) },
        { label: 'Chats', value: fmtInt(b.chats) }, { label: 'Rishtas', value: fmtInt(b.rishtas) }] }))} />,
    table: {
      columns: [{ header: 'Bureau', kind: 'text' }, { header: 'Code', kind: 'text' }, { header: 'All profiles', kind: 'int' }, { header: 'Live', kind: 'int' },
        { header: 'New', kind: 'int' }, { header: 'Interests received', kind: 'int' }, { header: 'Chats', kind: 'int' }, { header: 'Rishtas', kind: 'int' }],
      rows: bureaus.map((b) => [b.is_platform ? `${b.name} (Zaujyn)` : b.name, b.code, b.profiles, b.live, b.new, b.interests, b.chats, b.rishtas]),
    },
  });

  const staff = r.staff.filter((s) => s.total > 0 || s.is_active);
  S.push({
    id: 'staff', sheet: 'Staff work', wide: true, title: 'Work done by each staff member',
    sub: 'Decisions in this period: profiles approved or sent back, photos checked, CNIC / interview / phone checks, and payments approved or rejected.',
    empty: staff.length === 0,
    chart: (ref) => <BarList svgRef={ref} label="Decisions" rows={staff.map((s) => ({ label: s.name, value: s.total,
      extra: [{ label: 'Approved', value: fmtInt(s.profiles_approved) }, { label: 'Sent back', value: fmtInt(s.profiles_returned) }, { label: 'Photos', value: fmtInt(s.photos) },
        { label: 'Checks', value: fmtInt(s.checks) }, { label: 'Payments', value: fmtInt(s.payments) }] }))} />,
    table: {
      columns: [{ header: 'Staff member', kind: 'text' }, { header: 'Role', kind: 'text' }, { header: 'Profiles approved', kind: 'int' }, { header: 'Sent back', kind: 'int' },
        { header: 'Photos', kind: 'int' }, { header: 'Checks', kind: 'int' }, { header: 'Payments', kind: 'int' }, { header: 'Total', kind: 'int' }],
      rows: staff.map((s) => [s.is_active ? s.name : `${s.name} (no access now)`, ROLE[s.role] ?? s.role, s.profiles_approved, s.profiles_returned, s.photos, s.checks, s.payments, s.total]),
    },
  });
  return S;
}

function buildKpis(r: Rep): Kpi[] {
  const sp = (...keys: string[]) => r.series.map((b) => keys.reduce((a, k) => a + num(b[k]), 0));
  return [
    { key: 'revenue', label: 'Money received', kind: 'money', good: 'up', spark: sp('revenue'), hero: true, help: 'Approved plan payments' },
    { key: 'signups', label: 'New profiles', kind: 'int', good: 'up', spark: sp('signups_m', 'signups_f'), help: 'Started in this period' },
    { key: 'approvals', label: 'Profiles approved', kind: 'int', good: 'up', spark: sp('approvals'), help: 'By your team' },
    { key: 'interests', label: 'Interests sent', kind: 'int', good: 'up', spark: sp('interests'), help: 'Between members' },
  ];
}
const NOW: [string, string, string][] = [
  ['live_now', 'Live in search', 'Profiles members can find today'],
  ['waiting_now', 'Waiting for approval', 'Profiles in the Approvals list'],
  ['paying_now', 'Paid members', 'With a plan running today'],
  ['payments_waiting', 'Payments to check', 'Waiting in Payments'],
  ['new_paid', 'New paid plans', 'Plans started in this period'],
  ['verified', 'Checks approved', 'Phone, CNIC and interview checks in this period'],
  ['chats', 'Chats started', 'In this period'],
  ['rishtas', 'Rishtas confirmed', 'In this period (all time: see below)'],
];

export default function StaffReports() {
  const [preset, setPreset] = useState('30');
  const [[from, to], setRange] = useState<[string, string]>(presetRange('30'));
  const [draft, setDraft] = useState<[string, string]>(presetRange('30'));
  const [unitChoice, setUnitChoice] = useState<'auto' | Unit>('auto');
  const [r, setR] = useState<Rep | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const unit = unitChoice === 'auto' ? autoUnit(from, to) : unitChoice;
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true); setErr(null);
    const { data, error } = await supabase.rpc('admin_report', { p_from: from, p_to: to, p_unit: unit });
    if (id !== seq.current) return;
    setLoading(false);
    if (error) {
      if (error.message.includes('no_permission') || error.message.includes('not_authorized')) { setDenied(true); return; }
      setErr(error.message.includes('invalid_input') ? 'Choose dates no more than 2 years apart, with the start before the end.' : adminError(error.message, error.hint));
      return;
    }
    setR(data as Rep);
  }, [from, to, unit]);
  useEffect(() => { load(); }, [load]);

  const sections = useMemo(() => (r ? buildSections(r) : []), [r]);
  const kpis = useMemo(() => (r ? buildKpis(r) : []), [r]);
  const refs = useRef<Record<string, RefObject<SVGSVGElement | null>>>({});
  const refFor = (id: string) => (refs.current[id] ??= createRef<SVGSVGElement>());
  const period = r ? niceRange(r.range.from, r.range.to) : '';
  const prevRange = r ? (() => {
    const d = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    return niceRange(d(r.range.from, -r.range.days), d(r.range.from, -1));
  })() : '';
  const stamp = r ? `${r.range.from}_to_${r.range.to}` : '';

  const summary = (rep: Rep): Table => ({
    columns: [{ header: 'Measure', kind: 'text' }, { header: 'This period', kind: 'text' }, { header: 'Previous period', kind: 'text' }, { header: 'Change', kind: 'text' }],
    rows: [
      ...buildKpis(rep).map((k) => {
        const c = num(rep.kpis[k.key]); const p = num(rep.kpis[`${k.key}_prev`]); const f = fmtKind(k.kind);
        return [k.label, f(c), f(p), delta(k, c, p).text.replace('▲', '+').replace('▼', '-')];
      }),
      ...NOW.map(([k, l]) => [l, fmtInt(num(rep.kpis[k])), '', '']),
      ['Rishtas confirmed (all time)', fmtInt(num(rep.kpis.rishtas_now)), '', ''],
    ],
  });

  async function exportPdf() {
    if (!r || busy) return;
    setBusy('pdf');
    try {
      const blob = await buildReportPdf({ brand: 'Zaujyn', title: 'Zaujyn – Members report', period, unit,
        compare: `Compared with ${prevRange}`, summary: summary(r), sections, refs: refs.current });
      downloadBlob(blob, `zaujyn-members-report_${stamp}.pdf`);
    } catch (e) { setErr(`Could not make the PDF: ${(e as Error).message}`); }
    setBusy(null);
  }
  function exportXlsx() {
    if (!r) return;
    const sheets: Sheet[] = [
      { name: 'Summary', title: `Zaujyn – ${period} (compared with ${prevRange})`, table: summary(r) },
      ...sections.map((s) => ({ name: s.sheet, title: `${s.title} – ${period}`, table: s.table })),
    ];
    downloadBlob(buildXlsx(sheets), `zaujyn-members-report_${stamp}.xlsx`);
  }
  function applyCustom() {
    const [a, b] = draft;
    if (!isDate(a) || !isDate(b) || b < a) { setErr('Write both dates as YYYY-MM-DD, with the start before the end.'); return; }
    setPreset('custom'); setRange([a, b]);
  }

  if (denied) return <Banner kind="error">Reports are switched off for your login. Ask a super admin to turn them on in Team.</Banner>;
  return (
    <>
      <PageTitle title="Reports" sub="Members, approvals, money, cities, bureaus and staff work. Point at a chart for exact numbers, switch to Table for every figure, or download." />
      <Panel>
        <Chips label="Dates">
          {PRESETS.map(([k, l]) => <Chip key={k} label={l} on={preset === k} onPress={() => { setPreset(k); const rg = presetRange(k); setRange(rg); setDraft(rg); }} />)}
          <Chip label="Custom" on={preset === 'custom'} onPress={() => setPreset('custom')} />
        </Chips>
        {preset === 'custom' && (
          <View style={rs.row}>
            <View style={rs.col}><Field label="From (YYYY-MM-DD)" value={draft[0]} onChangeText={(t) => setDraft([t.trim(), draft[1]])} testID="from" /></View>
            <View style={rs.col}><Field label="To (YYYY-MM-DD)" value={draft[1]} onChangeText={(t) => setDraft([draft[0], t.trim()])} testID="to" /></View>
            <View style={{ justifyContent: 'flex-end', paddingBottom: 4 }}><Button title="Show" onPress={applyCustom} /></View>
          </View>
        )}
        <Chips label="Group by">
          {(['auto', 'day', 'week', 'month'] as const).map((u) => (
            <Chip key={u} label={u === 'auto' ? `Auto (${autoUnit(from, to)})` : u[0].toUpperCase() + u.slice(1)} on={unitChoice === u} onPress={() => setUnitChoice(u)} />
          ))}
        </Chips>
        <View style={[rs.row, { alignItems: 'center' }]}>
          <Text style={rs.period}>{period || ' '}{r ? `  ·  compared with ${prevRange}` : ''}</Text>
          <View style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap' }}>
            <Button title={busy === 'pdf' ? 'Making PDF…' : 'Download PDF report'} loading={busy === 'pdf'} disabled={!r || loading} onPress={exportPdf} testID="report-pdf" />
            <Button title="Download Excel" variant="secondary" disabled={!r || loading} onPress={exportXlsx} testID="report-xlsx" />
          </View>
        </View>
      </Panel>
      {err && <Banner kind="error">{err}</Banner>}
      {!r ? (loading ? <Text style={rs.muted}>Loading the report…</Text> : null) : (
        <View style={{ gap: space(4), opacity: loading ? 0.45 : 1 }}>
          <View style={rs.kpis}>
            {kpis.map((k) => <KpiTile key={k.key} k={k} cur={num(r.kpis[k.key])} prev={num(r.kpis[`${k.key}_prev`])} />)}
          </View>
          <View style={styles.now}>
            {NOW.map(([k, l, h]) => (
              <View key={k} style={styles.nowTile} testID={`now-${k}`}>
                <Text style={styles.nowLabel}>{l}</Text>
                <CountUp value={num(r.kpis[k])} format={fmtInt} style={styles.nowValue} />
                <Text style={styles.nowHelp}>{h}</Text>
              </View>
            ))}
          </View>
          <View style={rs.grid}>
            {sections.map((s) => <Card key={s.id} s={s} svgRef={refFor(s.id)} period={period} stamp={stamp} brand="Zaujyn" />)}
          </View>
          <Text style={rs.muted}>
            Money: {fmtRs(num(r.kpis.revenue))} from {fmtInt(num(r.kpis.payments))} payments. Rishtas confirmed so far: {fmtInt(num(r.kpis.rishtas_now))}.
            Live now: {fmtInt(r.gender.male)} boys and {fmtInt(r.gender.female)} girls.
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  now: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  nowTile: { flexGrow: 1, flexBasis: 150, minWidth: 140, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space(3), gap: 2 },
  nowLabel: { fontSize: 12.5, color: colors.muted, fontWeight: '600' },
  nowValue: { fontSize: 22, fontWeight: '800', color: '#191919', fontVariant: ['tabular-nums'] },
  nowHelp: { fontSize: 11.5, color: colors.muted },
});
