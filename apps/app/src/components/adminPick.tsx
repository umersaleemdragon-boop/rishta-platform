import { createElement, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { colors, radius, space } from '../lib/theme';
import type { ProfileLabel } from './adminDone';
import { Field } from './ui';

// Shared bits for the staff panel's matchmaking pages (rishta board, meetings, messages, reminders).

export type Picked = ProfileLabel & { phone?: string | null };

// Search members by name, code or city and pick one.
export function MemberPicker({ label, value, onChange, gender, testID, optional }: {
  label: string; value: Picked | null; onChange: (p: Picked | null) => void; gender?: string; testID?: string; optional?: boolean;
}) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Picked[]>([]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setRows([]); return; }
    const t = setTimeout(async () => {
      const f: Record<string, string> = { q: term, status: 'active' };
      if (gender) f.gender = gender;
      const { data } = await supabase.rpc('admin_search_members', { p_f: f, p_sort: 'name', p_limit: 8, p_offset: 0 });
      const items = ((data as { items?: Record<string, string | null>[] } | null)?.items ?? []);
      setRows(items.map((m) => ({ id: m.id!, code: m.public_code!, name: m.first_name!, gender: m.gender!, city: m.city ?? null,
        status: m.status!, phone: m.contact_phone ?? m.phone ?? null })));
    }, 250);
    return () => clearTimeout(t);
  }, [q, gender]);

  if (value) {
    return (
      <View style={styles.picked}>
        <Text style={styles.pickedLabel}>{label}</Text>
        <View style={styles.pickedRow}>
          <Text style={styles.pickedText} testID={testID ? `${testID}-picked` : undefined}>
            {value.name} · {value.code} · {value.gender === 'female' ? 'Girl' : 'Boy'}{value.city ? ` · ${value.city}` : ''}
          </Text>
          <Text style={styles.change} onPress={() => { onChange(null); setQ(''); }} accessibilityRole="button">Change</Text>
        </View>
      </View>
    );
  }
  return (
    <View>
      <Field label={label} value={q} onChangeText={setQ} placeholder="Type a name, code or city" testID={testID} required={!optional} />
      {rows.length > 0 && (
        <View style={styles.results}>
          {rows.map((r) => (
            <Pressable key={r.id} onPress={() => onChange(r)} style={styles.result} accessibilityRole="button" testID={testID ? `${testID}-result` : undefined}>
              <Text style={{ color: colors.text }}>{r.name} · {r.code} · {r.gender === 'female' ? 'Girl' : 'Boy'}{r.city ? ` · ${r.city}` : ''}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

// "2026-12-14T16:30" in the browser's local time, for <input type="datetime-local">.
export function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(s: string): string | null {
  if (!s) return null;
  const d = new Date(s.length === 10 ? `${s}T09:00` : s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Date and time box. On the website this is the browser's own date-time picker.
export function DateTimeField({ label, value, onChange, testID }: { label: string; value: string; onChange: (v: string) => void; testID?: string }) {
  if (Platform.OS !== 'web') {
    return <Field label={label} value={value} onChangeText={onChange} placeholder="YYYY-MM-DD HH:MM" testID={testID} required />;
  }
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.pickedLabel}>{label} *</Text>
      {createElement('input', {
        type: 'datetime-local', value, 'data-testid': testID, 'aria-label': label,
        onChange: (e: { target: { value: string } }) => onChange(e.target.value),
        style: { fontSize: 16, padding: 10, borderRadius: 10, border: `1px solid ${colors.border}`, color: colors.text, background: '#fff', fontFamily: 'inherit', maxWidth: 320 },
      })}
    </View>
  );
}

// 0300 1234567 / +92 300 1234567 → 923001234567 (for wa.me links).
export const waNumber = (phone: string | null | undefined) => {
  const d = (phone ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('92')) return d;
  if (d.startsWith('0')) return `92${d.slice(1)}`;
  return d.length === 10 ? `92${d}` : d;
};
export const waLink = (phone: string | null | undefined, text: string) =>
  `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

export const STAGES = [
  { key: 'suggested', label: 'Suggested', tone: '#6B7280' },
  { key: 'interest', label: 'Interest sent', tone: '#8A6D1F' },
  { key: 'chatting', label: 'Chatting', tone: '#1F5F99' },
  { key: 'meeting_planned', label: 'Meeting', tone: '#6C3FA0' },
  { key: 'rishta_confirmed', label: 'Confirmed', tone: '#1E7A4C' },
  { key: 'engaged', label: 'Engaged', tone: '#B0457A' },
  { key: 'married', label: 'Married', tone: '#A0541C' },
  { key: 'closed', label: 'Closed', tone: '#8C8C8C' },
] as const;
export const stageLabel = (k: string) => STAGES.find((s) => s.key === k)?.label ?? k.replace(/_/g, ' ');
export const MEETING_TYPE: Record<string, string> = { video_call: 'Video call', in_person_family: 'Family meeting (in person)' };

const styles = StyleSheet.create({
  picked: { gap: 6 },
  pickedLabel: { fontSize: 14, fontWeight: '600', color: colors.text },
  pickedRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), flexWrap: 'wrap', backgroundColor: '#F4F1EA',
    borderRadius: radius.md, paddingVertical: space(2), paddingHorizontal: space(3) },
  pickedText: { color: colors.text, fontWeight: '600', flexShrink: 1 },
  change: { color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  results: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, marginTop: -space(2), backgroundColor: '#fff' },
  result: { paddingVertical: space(2), paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: '#F0ECE4' },
});
