import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, day, PersonLink, type ProfileLabel } from '../../../components/adminDone';
import { MemberPicker, STAGES, type Picked } from '../../../components/adminPick';
import { EmptyState, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Card = {
  kind: 'suggestion' | 'interest' | 'conversation'; id: string; a: ProfileLabel; b: ProfileLabel; at: string;
  status?: string; note?: string | null; by?: string | null; stage?: string; started_at?: string; messages?: number;
  next_meeting?: string | null; a_confirmed?: boolean; b_confirmed?: boolean; reminders?: number;
};
type Board = { columns: Record<string, Card[]>; counts: Record<string, number> };

const plain = (p: ProfileLabel | null) => (p ? `${p.name} · ${p.code} · ${p.gender === 'female' ? 'F' : 'M'}${p.city ? ` · ${p.city}` : ''}` : '(removed profile)');
const PERIODS = [{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '365', label: '1 year' }];

export default function Rishtas() {
  const params = useLocalSearchParams<{ q?: string }>();
  const { width } = useWindowDimensions();
  const wide = width >= 1000;
  const [q, setQ] = useState(params.q ? String(params.q) : '');
  const [days, setDays] = useState('90');
  const [board, setBoard] = useState<Board | null>(null);
  const [col, setCol] = useState('chatting');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [intro, setIntro] = useState(false);
  const [ia, setIa] = useState<Picked | null>(null);
  const [ib, setIb] = useState<Picked | null>(null);
  const [inote, setInote] = useState('');

  const load = useCallback(async (term = q, d = days) => {
    const { data, error } = await supabase.rpc('admin_rishta_board', { p_search: term.trim() || null, p_days: Number(d) });
    if (error) setErr(adminError(error.message)); else { setErr(null); setBoard(data as Board); }
  }, [q, days]);
  useFocusEffect(useCallback(() => { load(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps

  const introduce = async (a: string, b: string, note: string | null, names: string) => {
    if (!ask(`Introduce ${names}? A chat opens between the two families and both are told.`)) return;
    const { data, error } = await supabase.rpc('admin_introduce', { p_a: a, p_b: b, p_note: note });
    if (error) { setErr(adminError(error.hint || error.message)); return; }
    setOk(`Introduced ${names}.`); setIntro(false); setIa(null); setIb(null); setInote('');
    router.push(`/admin/rishta/${data as string}`);
  };

  const card = (c: Card) => (
    <Pressable key={`${c.kind}-${c.id}`} testID="rishta-card" style={styles.card}
      onPress={c.kind === 'conversation' ? () => router.push(`/admin/rishta/${c.id}`) : undefined}
      accessibilityRole={c.kind === 'conversation' ? 'link' : undefined}>
      {c.kind === 'conversation' ? <Text style={styles.name}>{plain(c.a)}</Text> : <PersonLink p={c.a} />}
      <Text style={styles.and}>{c.kind === 'interest' ? 'sent interest to' : c.kind === 'suggestion' ? 'was suggested' : '&'}</Text>
      {c.kind === 'conversation' ? <Text style={styles.name}>{plain(c.b)}</Text> : <PersonLink p={c.b} />}
      <Text style={styles.meta}>
        {c.kind === 'conversation'
          ? `Since ${day(c.started_at)} · ${c.messages ?? 0} messages`
          : `${day(c.at)}${c.by ? ` · by ${c.by}` : ''}${c.status ? ` · ${c.status.replace(/_/g, ' ')}` : ''}`}
      </Text>
      {c.note ? <Text style={styles.meta} numberOfLines={2}>“{c.note}”</Text> : null}
      <View style={styles.tags}>
        {c.next_meeting ? <Tag label={`Meeting ${day(c.next_meeting)}`} tone="gold" icon="calendar-outline" /> : null}
        {c.stage === 'chatting' && (c.a_confirmed || c.b_confirmed) ? <Tag label="One family confirmed" tone="green" /> : null}
        {c.reminders ? <Tag label={`${c.reminders} reminder${c.reminders > 1 ? 's' : ''}`} tone="navy" icon="alarm-outline" /> : null}
      </View>
      {c.kind !== 'conversation' && (
        <Button title="Introduce families" variant="secondary" testID="card-introduce"
          onPress={() => introduce(c.a.id, c.b.id, null, `${c.a.name} and ${c.b.name}`)} />
      )}
    </Pressable>
  );

  const column = (key: string, label: string, tone: string) => {
    const items = board?.columns[key] ?? [];
    const total = board?.counts[key];
    return (
      <View key={key} style={[styles.col, wide && { width: 270 }]} testID={`col-${key}`}>
        <View style={[styles.colHead, { borderTopColor: tone }]}>
          <Text style={styles.colTitle}>{label}</Text>
          <Text style={styles.colCount}>{total ?? items.length}</Text>
        </View>
        {items.length === 0 ? <Text style={styles.empty}>Nothing here</Text> : items.map(card)}
        {total != null && total > items.length && key !== 'closed' ? <Text style={styles.meta}>Showing newest {items.length}. Search to find others.</Text> : null}
      </View>
    );
  };

  return (
    <>
      <PageTitle title="Rishtas" sub="Every rishta from suggestion to nikah. Tap a card to arrange a meeting or move it to the next stage." />
      {err && <Banner kind="error">{err}</Banner>}
      {ok && <Banner kind="success">{ok}</Banner>}
      <Panel>
        <Row style={{ alignItems: 'flex-end' }}>
          <View style={{ flex: 1, minWidth: 220 }}>
            <Field label="Search" value={q} onChangeText={setQ} placeholder="Name or code" testID="rishta-search"
              onSubmitEditing={() => load()} required />
          </View>
          <Button title="Search" variant="secondary" onPress={() => load()} />
          <Button title={intro ? 'Close' : '+ Introduce two families'} onPress={() => setIntro(!intro)} testID="intro-open" />
        </Row>
        <ChipSelect label="Show suggestions, interests and closed rishtas from the last" options={PERIODS} value={days}
          onChange={(v) => { const x = v ?? '90'; setDays(x); load(q, x); }} />
      </Panel>

      {intro && (
        <Panel>
          <Text style={styles.h}>Introduce two families</Text>
          <Text style={styles.meta}>Both profiles must be live. A chat opens between them, both families are told, and the rishta appears under Chatting.</Text>
          <MemberPicker label="First family" value={ia} onChange={setIa} testID="intro-a" />
          <MemberPicker label="Second family" value={ib} onChange={setIb} testID="intro-b"
            gender={ia ? (ia.gender === 'female' ? 'male' : 'female') : undefined} />
          <Field label="Note shown in their chat" value={inote} onChangeText={setInote} placeholder="e.g. Both families spoke to us on the phone" />
          <Button title="Introduce" disabled={!ia || !ib} testID="intro-save"
            onPress={() => ia && ib && introduce(ia.id, ib.id, inote.trim() || null, `${ia.name} and ${ib.name}`)} />
        </Panel>
      )}

      {!board ? <Text style={styles.meta}>Loading…</Text> : wide ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space(3), paddingBottom: space(3) }}>
          {STAGES.map((s) => column(s.key, s.label, s.tone))}
        </ScrollView>
      ) : (
        <>
          <ChipSelect label="Stage" value={col} onChange={(v) => v && setCol(v)}
            options={STAGES.map((s) => ({ value: s.key, label: `${s.label} (${board.counts[s.key] ?? board.columns[s.key]?.length ?? 0})` }))} />
          {(() => { const s = STAGES.find((x) => x.key === col)!; return column(s.key, s.label, s.tone); })()}
        </>
      )}
      {board && Object.values(board.columns).every((c) => c.length === 0) && (
        <EmptyState icon="heart-outline" text="No rishtas yet. Suggest matches from a member's page, or introduce two families." />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  h: { fontSize: 17, fontWeight: '800', color: colors.text },
  col: { gap: space(2), minWidth: 0 },
  colHead: { borderTopWidth: 4, backgroundColor: '#fff', borderRadius: radius.md, paddingVertical: space(2), paddingHorizontal: space(3),
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: colors.border },
  colTitle: { fontWeight: '800', color: colors.text, fontSize: 15 },
  colCount: { fontWeight: '800', color: colors.muted },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), gap: 4 },
  name: { color: colors.text, fontWeight: '700' },
  and: { color: colors.muted, fontSize: 12 },
  meta: { color: colors.muted, fontSize: 13 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  empty: { color: colors.muted, fontSize: 13, paddingHorizontal: space(2), paddingVertical: space(3), textAlign: 'center' },
});
