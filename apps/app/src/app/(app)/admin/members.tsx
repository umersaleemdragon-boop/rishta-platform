import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, day, signUrls } from '../../../components/adminDone';
import { EmptyState, Icon, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { useLabels } from '../../../lib/format';
import { buildXlsx, downloadBlob } from '../../../lib/reportExport';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';
import { thumbPath } from '../../../lib/upload';

type M = {
  id: string; public_code: string; first_name: string; last_name: string | null; gender: string; date_of_birth: string;
  age: number; city: string | null; sect: string | null; caste: string | null; education_level: string | null;
  profession: string | null; marital_status: string; height_cm: number | null; status: string; source: string;
  managed_by: string; verification_level: string; listing_consent: boolean; is_featured: boolean; plan: string;
  bureau: { id: string; name: string; code: string } | null; created_at: string; last_active_at: string | null;
  photo: string | null; photos: number; photos_pending: number; email: string | null; phone: string | null;
  contact_phone: string | null; login_blocked: boolean; thumb?: string;
};
type Filters = Record<string, string>;
type Options = { cities: string[]; sects: string[]; castes: string[]; bureaus: { id: string; name: string; code: string }[] };

const PAGE = 50;
const STATUS = ['pending_review', 'active', 'paused', 'matched', 'suspended', 'draft', 'deleted'];
const EDU = ['matric', 'intermediate', 'diploma', 'bachelors', 'masters', 'mphil', 'doctorate'];
const SORTS = [
  { value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, { value: 'active', label: 'Last active' },
  { value: 'name', label: 'Name A–Z' }, { value: 'age_young', label: 'Youngest' }, { value: 'age_old', label: 'Oldest age' },
  { value: 'code', label: 'Code' },
];
const nice = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ') : '');
const STATUS_TONE: Record<string, 'green' | 'gold' | 'red' | 'grey'> = { active: 'green', pending_review: 'gold', suspended: 'red' };

export default function Members() {
  const { staffRole } = useSession();
  const isOwner = staffRole === 'super_admin';
  const canAct = isOwner || staffRole === 'verifier' || staffRole === 'matchmaker';
  const params = useLocalSearchParams<{ bureau?: string; status?: string }>();
  const { lbl } = useLabels();

  const [q, setQ] = useState('');
  const [f, setF] = useState<Filters>(() => ({
    ...(params.bureau ? { bureau: String(params.bureau) } : {}), ...(params.status ? { status: String(params.status) } : {}),
  }));
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(!!params.bureau);
  const [rows, setRows] = useState<M[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [opts, setOpts] = useState<Options>({ cities: [], sects: [], castes: [], bureaus: [] });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [planId, setPlanId] = useState<string | null>(null);
  const [planDays, setPlanDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);

  const set = (k: string) => (v: string | null) => { setPage(0); setF((old) => { const n = { ...old }; if (v) n[k] = v; else delete n[k]; return n; }); };
  const filters = useMemo(() => ({ ...f, ...(q.trim() ? { q: q.trim() } : {}) }), [f, q]);
  const activeCount = Object.keys(f).length;

  useEffect(() => {
    supabase.rpc('admin_member_filter_options').then(({ data }) => { if (data) setOpts(data as Options); });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('admin_search_members', { p_f: filters, p_sort: sort, p_limit: PAGE, p_offset: page * PAGE });
    setLoading(false);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return; }
    const res = data as { total: number; items: M[] };
    const paths = res.items.map((m) => m.photo).filter(Boolean) as string[];
    const thumbs = await signUrls('profile-photos', paths.map(thumbPath));
    const missing = paths.filter((p) => !thumbs.has(thumbPath(p)));
    const full = await signUrls('profile-photos', missing);
    setTotal(res.total);
    setRows(res.items.map((m) => ({ ...m, thumb: m.photo ? thumbs.get(thumbPath(m.photo)) ?? full.get(m.photo) : undefined })));
  }, [filters, sort, page]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const toggle = (id: string) => setPicked((old) => { const n = new Set(old); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOnPage = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const togglePage = () => setPicked((old) => {
    const n = new Set(old);
    if (allOnPage) rows.forEach((r) => n.delete(r.id)); else rows.forEach((r) => n.add(r.id));
    return n;
  });

  async function bulk(action: string, label: string) {
    const ids = [...picked];
    const needsReason = ['suspend', 'delete', 'note', 'grant_plan'].includes(action);
    if (needsReason && reason.trim().length < 3) { setMsg({ kind: 'error', text: 'Please write a reason or note first (at least 3 letters).' }); return; }
    if (action === 'grant_plan' && (!planId || !(Number(planDays) >= 1))) { setMsg({ kind: 'error', text: 'Choose a plan and number of days.' }); return; }
    if (!ask(`${label} for ${ids.length} member${ids.length === 1 ? '' : 's'}?`)) return;
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('admin_bulk_profiles', {
      p_ids: ids, p_action: action, p_reason: reason.trim() || null,
      p_value: action === 'grant_plan' ? `${planId}:${Math.round(Number(planDays))}` : null,
    });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return; }
    const res = data as { done: number; skipped: { code: string; why: string }[] };
    const skipped = res.skipped.length ? ` Skipped ${res.skipped.length}: ${res.skipped.slice(0, 6).map((s) => `${s.code ?? '?'} (${s.why})`).join(', ')}${res.skipped.length > 6 ? '…' : ''}.` : '';
    setMsg({ kind: res.done ? 'success' : 'info', text: `${label}: done for ${res.done}.${skipped}` });
    setPicked(new Set()); setReason('');
    load();
  }

  async function exportExcel() {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('admin_search_members', { p_f: filters, p_sort: sort, p_limit: 5000, p_offset: 0, p_export: true });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message) }); return; }
    const res = data as { total: number; items: M[] };
    const cols: { header: string; kind: 'text' | 'int' }[] = [
      'Code', 'First name', 'Last name', 'Gender', 'Age', 'Date of birth', 'City', 'Sect', 'Caste', 'Education', 'Profession',
      'Marital status', 'Height (cm)', 'Status', 'Plan', 'Verification', 'Made by', 'Bureau', 'Listed', 'Featured', 'Photos',
      'Login email', 'Login phone', 'Contact phone', 'Joined', 'Last active',
    ].map((h) => ({ header: h, kind: h === 'Age' || h === 'Height (cm)' || h === 'Photos' ? 'int' : 'text' }));
    const rowsX = res.items.map((m) => [
      m.public_code, m.first_name, m.last_name, m.gender, m.age, m.date_of_birth, lbl('city', m.city), lbl('sect', m.sect),
      lbl('caste', m.caste), nice(m.education_level), m.profession, nice(m.marital_status), m.height_cm, nice(m.status), m.plan,
      m.verification_level, nice(m.managed_by), m.bureau ? `${m.bureau.name} (${m.bureau.code})` : '', m.listing_consent ? 'yes' : 'no',
      m.is_featured ? 'yes' : 'no', m.photos, m.email, m.phone, m.contact_phone, day(m.created_at), day(m.last_active_at),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(buildXlsx([{ name: 'Members', title: `Zaujyn members · ${stamp} · ${res.items.length} of ${res.total}`, table: { columns: cols, rows: rowsX } }]),
      `zaujyn-members-${stamp}.xlsx`);
    setMsg({ kind: 'success', text: `Downloaded ${res.items.length} member${res.items.length === 1 ? '' : 's'}${res.total > res.items.length ? ` (first 5,000 of ${res.total})` : ''}.` });
  }

  const from = total === 0 ? 0 : page * PAGE + 1;
  const to = Math.min(total, (page + 1) * PAGE);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const topCities = opts.cities.slice(0, 14);

  return (
    <>
      <PageTitle title="All members" sub={isOwner ? 'Search by name, code, city, WhatsApp ref, login email or phone' : 'Search by name, code, city or WhatsApp ref'} />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Field label="Search" value={q} onChangeText={(v) => { setQ(v); setPage(0); }} testID="members-search"
          placeholder={isOwner ? 'e.g. Ayesha, ZJ-10234, lahore, ali@gmail.com, 0300…' : 'e.g. Ayesha, ZJ-10234, lahore'} autoCapitalize="none" />
        <Row>
          <ChipSelect label="Status" value={f.status} onChange={set('status')} options={STATUS.map((v) => ({ value: v, label: nice(v) }))} />
          <ChipSelect label="Gender" value={f.gender} onChange={set('gender')} options={[{ value: 'female', label: 'Girls' }, { value: 'male', label: 'Boys' }]} />
        </Row>
        <Row>
          <Button title={more ? 'Hide filters' : `More filters${activeCount ? ` (${activeCount} on)` : ''}`} variant="ghost" onPress={() => setMore(!more)} testID="more-filters" />
          {activeCount > 0 && <Button title="Clear filters" variant="ghost" onPress={() => { setF({}); setPage(0); }} />}
        </Row>
        {more && (
          <View style={{ gap: space(2) }} testID="filters-panel">
            <Row>
              <View style={styles.third}><Field label="Age from" value={f.age_min ?? ''} onChangeText={(v) => set('age_min')(v.replace(/\D/g, '') || null)} keyboardType="number-pad" maxLength={2} testID="age-min" /></View>
              <View style={styles.third}><Field label="Age to" value={f.age_max ?? ''} onChangeText={(v) => set('age_max')(v.replace(/\D/g, '') || null)} keyboardType="number-pad" maxLength={2} testID="age-max" /></View>
              <View style={styles.third}><Field label="Caste (contains)" value={f.caste ?? ''} onChangeText={(v) => set('caste')(v || null)} /></View>
            </Row>
            <ChipSelect label="City" value={f.city} onChange={set('city')}
              options={(f.city && !topCities.includes(f.city) ? [f.city, ...topCities] : topCities).map((c) => ({ value: c, label: lbl('city', c) }))} />
            <ChipSelect label="Sect" value={f.sect} onChange={set('sect')} options={opts.sects.slice(0, 12).map((c) => ({ value: c, label: lbl('sect', c) }))} />
            <ChipSelect label="Education (at least)" value={f.education_min} onChange={set('education_min')} options={EDU.map((v) => ({ value: v, label: nice(v) }))} />
            <ChipSelect label="Marital status" value={f.marital_status} onChange={set('marital_status')}
              options={['never_married', 'divorced', 'widowed', 'separated'].map((v) => ({ value: v, label: nice(v) }))} />
            <ChipSelect label="Plan" value={f.plan} onChange={set('plan')}
              options={[{ value: 'free', label: 'Free' }, { value: 'basic', label: 'Standard' }, { value: 'premium', label: 'Premium' }, { value: 'paid', label: 'Any paid' }]} />
            <ChipSelect label="Verified" value={f.verification} onChange={set('verification')}
              options={[{ value: 'none', label: 'Not verified' }, { value: 'phone', label: 'Phone' }, { value: 'cnic', label: 'CNIC' }, { value: 'bureau', label: 'Bureau' }, { value: 'any', label: 'Any' }]} />
            <ChipSelect label="Made by" value={f.source} onChange={set('source')}
              options={[{ value: 'self_registered', label: 'Member (app)' }, { value: 'bureau_offline', label: 'Bureau / WhatsApp' }]} />
            <ChipSelect label="Bureau" value={f.bureau} onChange={set('bureau')}
              options={[{ value: 'none', label: 'No bureau' }, ...opts.bureaus.map((b) => ({ value: b.id, label: b.name }))]} />
            <ChipSelect label="Last active" value={f.active} onChange={set('active')}
              options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: 'inactive30', label: 'Not for 30+ days' },
                { value: 'inactive90', label: 'Not for 90+ days' }, { value: 'never', label: 'Never logged in' }]} />
            <ChipSelect label="Photos" value={f.photo} onChange={set('photo')}
              options={[{ value: 'none', label: 'No photo' }, { value: 'pending', label: 'Photo waiting' }, { value: 'approved', label: 'Has approved photo' }]} />
            <ChipSelect label="Featured" value={f.featured} onChange={set('featured')} options={[{ value: 'true', label: 'Featured' }, { value: 'false', label: 'Not featured' }]} />
            <Row>
              <View style={styles.third}><Field label="Joined from (YYYY-MM-DD)" value={f.joined_from ?? ''} onChangeText={(v) => set('joined_from')(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v ? f.joined_from ?? null : null)} placeholder="2026-12-01" maxLength={10} /></View>
              <View style={styles.third}><Field label="Joined to (YYYY-MM-DD)" value={f.joined_to ?? ''} onChangeText={(v) => set('joined_to')(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v ? f.joined_to ?? null : null)} placeholder="2026-12-31" maxLength={10} /></View>
            </Row>
          </View>
        )}
        <ChipSelect label="Sort by" value={sort} required onChange={(v) => { setSort(v ?? 'newest'); setPage(0); }} options={SORTS} />
      </Panel>

      <View style={styles.bar}>
        <Text style={styles.count} testID="members-count">{loading ? 'Loading…' : total === 0 ? 'No members match' : `Showing ${from}–${to} of ${total}`}</Text>
        {isOwner && total > 0 && <Button title="Download Excel" variant="ghost" onPress={exportExcel} disabled={busy} testID="members-export" />}
      </View>

      {canAct && picked.size > 0 && (
        <Panel style={styles.bulk}>
          <Text style={styles.bulkTitle} testID="bulk-count">{picked.size} ticked</Text>
          <Field label="Reason or note (needed for suspend, note, give plan, delete)" value={reason} onChangeText={setReason} maxLength={500} testID="bulk-reason" />
          <Row>
            <Button title="Suspend" variant="ghost" color={colors.danger} disabled={busy} onPress={() => bulk('suspend', 'Suspend')} testID="bulk-suspend" />
            <Button title="Make live again" variant="ghost" disabled={busy} onPress={() => bulk('reactivate', 'Make live again')} testID="bulk-reactivate" />
            <Button title="Pause" variant="ghost" disabled={busy} onPress={() => bulk('pause', 'Pause')} />
            <Button title="Feature" variant="ghost" disabled={busy} onPress={() => bulk('feature', 'Feature')} testID="bulk-feature" />
            <Button title="Unfeature" variant="ghost" disabled={busy} onPress={() => bulk('unfeature', 'Unfeature')} />
            <Button title="Add note" variant="ghost" disabled={busy} onPress={() => bulk('note', 'Add note')} testID="bulk-note" />
            {(isOwner || staffRole === 'matchmaker') && picked.size <= 200 && (
              <Button title="Send message" variant="ghost" disabled={busy} testID="bulk-message"
                onPress={() => router.push(`/admin/messages?ids=${[...picked].join(',')}`)} />
            )}
          </Row>
          {isOwner && (
            <>
              <Row>
                <ChipSelect label="Give plan (owner only)" value={planId} onChange={setPlanId} options={[{ value: 'basic', label: 'Standard' }, { value: 'premium', label: 'Premium' }]} />
                <View style={styles.third}><Field label="Days" value={planDays} onChangeText={(v) => setPlanDays(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={3} /></View>
              </Row>
              <Row>
                <Button title="Give plan" variant="ghost" disabled={busy || !planId} onPress={() => bulk('grant_plan', `Give ${planId === 'premium' ? 'Premium' : 'Standard'} for ${planDays} days`)} testID="bulk-plan" />
                <Button title="Delete" variant="ghost" color={colors.danger} disabled={busy} onPress={() => bulk('delete', 'Delete (can be restored)')} testID="bulk-delete" />
              </Row>
            </>
          )}
          <Button title="Untick all" variant="ghost" onPress={() => setPicked(new Set())} />
        </Panel>
      )}

      {rows.length === 0 && !loading ? <EmptyState icon="people-outline" text="No members match." /> : (
        <View style={styles.table}>
          {canAct && rows.length > 0 && (
            <Pressable onPress={togglePage} style={[styles.row, styles.head]} accessibilityRole="checkbox" accessibilityState={{ checked: allOnPage }} testID="tick-page">
              <Icon name={allOnPage ? 'checkbox' : 'square-outline'} size={20} />
              <Text style={styles.headText}>Tick all on this page</Text>
            </Pressable>
          )}
          {rows.map((m, i) => (
            <View key={m.id} style={[styles.row, i > 0 || canAct ? styles.div : null, picked.has(m.id) && styles.picked]} testID="member-row">
              {canAct && (
                <Pressable onPress={() => toggle(m.id)} accessibilityRole="checkbox" accessibilityState={{ checked: picked.has(m.id) }}
                  accessibilityLabel={`Tick ${m.first_name}`} hitSlop={8} testID="member-tick">
                  <Icon name={picked.has(m.id) ? 'checkbox' : 'square-outline'} size={20} />
                </Pressable>
              )}
              <Pressable style={styles.rowMain} accessibilityRole="link" onPress={() => router.push(`/admin/member/${m.id}`)}>
                {m.thumb ? <Image source={{ uri: m.thumb }} style={styles.thumb} /> : (
                  <View style={[styles.thumb, styles.noThumb, { backgroundColor: m.gender === 'female' ? '#FBE7EF' : '#E5F0FA' }]}>
                    <Icon name="person" size={18} color={m.gender === 'female' ? '#C2557F' : '#3D7AB8'} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                  <Text style={styles.name}>{m.first_name}{m.last_name ? ` ${m.last_name}` : ''}, {m.age} · {m.gender === 'female' ? 'F' : 'M'} <Text style={styles.code}>{m.public_code}</Text></Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {[lbl('city', m.city), lbl('sect', m.sect), lbl('caste', m.caste), nice(m.education_level), m.marital_status !== 'never_married' ? nice(m.marital_status) : ''].filter(Boolean).join(' · ') || '—'}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    Joined {day(m.created_at)}{m.last_active_at ? ` · active ${day(m.last_active_at)}` : ''}
                    {isOwner && (m.email || m.phone || m.contact_phone) ? ` · ${m.email || (m.phone ? `+${m.phone.replace(/^\+/, '')}` : m.contact_phone)}` : ''}
                  </Text>
                </View>
                <View style={styles.tags}>
                  <Tag label={nice(m.status)} tone={STATUS_TONE[m.status] ?? 'grey'} />
                  {m.plan !== 'free' && <Tag label={m.plan === 'premium' ? 'Premium' : 'Standard'} tone="gold" />}
                  {m.verification_level !== 'none' && <Tag label={m.verification_level} tone="green" icon="shield-checkmark" />}
                  {m.bureau && <Tag label={m.bureau.name} tone="navy" />}
                  {m.is_featured && <Tag label="featured" tone="gold" icon="star" />}
                  {m.photos_pending > 0 && <Tag label={`${m.photos_pending} photo waiting`} tone="gold" />}
                  {m.login_blocked && <Tag label="login blocked" tone="red" />}
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {total > PAGE && (
        <View style={styles.pager}>
          <Button title="‹ Previous" variant="ghost" disabled={page === 0 || loading} onPress={() => setPage(page - 1)} testID="page-prev" />
          <Text style={styles.count}>Page {page + 1} of {pages}</Text>
          <Button title="Next ›" variant="ghost" disabled={page + 1 >= pages || loading} onPress={() => setPage(page + 1)} testID="page-next" />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  third: { flexGrow: 1, flexBasis: 140 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space(2) },
  count: { color: colors.muted, fontSize: 14 },
  bulk: { borderColor: colors.primary, borderWidth: 2 },
  bulkTitle: { fontSize: 16, fontWeight: '800', color: colors.primary },
  table: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
  head: { backgroundColor: '#F7F4EE' },
  headText: { fontSize: 13.5, color: colors.muted, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(4), paddingVertical: space(3) },
  rowMain: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3) },
  div: { borderTopWidth: 1, borderTopColor: '#EFEBE3' },
  picked: { backgroundColor: '#FFF8E6' },
  thumb: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EEE' },
  noThumb: { alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  code: { fontSize: 13, fontWeight: '600', color: colors.muted },
  sub: { fontSize: 13, color: colors.muted },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flexBasis: 220, flexGrow: 1 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space(3) },
});
