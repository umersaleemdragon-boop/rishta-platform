import { StyleSheet, Text, View } from 'react-native';
import { ENUM_LABELS, useI18n, useTr } from '../lib/i18n';
import { useLookups } from '../lib/lookups';
import type { ParsedRishta } from '../lib/parseRishta';
import { colors, radius, space } from '../lib/theme';

export const WA_DRAFT_KEY = 'zaujyn.waDraft';

const MISSING: Record<string, [string, string]> = {
  name: ['Name', 'نام'], gender: ['Boy or girl', 'لڑکا یا لڑکی'], age: ['Age / date of birth', 'عمر / تاریخ پیدائش'],
  height: ['Height', 'قد'], sect: ['Sect', 'مسلک'], education: ['Education', 'تعلیم'], city: ['City', 'شہر'],
};

// What the reader found in a pasted message, so the person can check it before saving.
export function ParsedRishtaSummary({ r }: { r: ParsedRishta }) {
  const { lang } = useI18n();
  const tr = useTr();
  const { options } = useLookups();
  const pretty = (v: string) => (/^[a-z_]+$/.test(v) ? v.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : v);
  const look = (cat: string, v?: string) => (v ? options(cat, lang).find((o) => o.value === v)?.label ?? pretty(v) : undefined);
  const en = (group: string, v?: string) => (v ? ENUM_LABELS[group]?.[v]?.[lang] ?? v : undefined);
  const h = (x?: { ft: string; inch: string }) => (x ? `${x.ft}' ${x.inch}"` : undefined);
  const age = r.dob ? `${r.dob_estimated ? '≈ ' : ''}${r.dob.d}/${r.dob.m}/${r.dob.y}` : undefined;
  const sib = r.brothers_count != null || r.sisters_count != null
    ? tr(`${r.brothers_count ?? 0} brothers, ${r.sisters_count ?? 0} sisters`, `${r.brothers_count ?? 0} بھائی، ${r.sisters_count ?? 0} بہنیں`)
      + (r.married_siblings ? tr(` (${r.married_siblings} married)`, ` (${r.married_siblings} شادی شدہ)`) : '')
    : undefined;
  const range = (a?: number | string, b?: number | string) => (a || b ? `${a ?? '…'} – ${b ?? '…'}` : undefined);

  const rows: [string, string | undefined][] = [
    [tr('Name', 'نام'), r.first_name],
    [tr('Boy / girl', 'لڑکا / لڑکی'), en('gender', r.gender)],
    [tr('Date of birth', 'تاریخ پیدائش'), age],
    [tr('Height', 'قد'), h(r.height)],
    [tr('Marital status', 'ازدواجی حیثیت'), en('marital_status', r.marital_status)],
    [tr('Sect', 'مسلک'), look('sect', r.sect)],
    [tr('Caste', 'ذات'), look('caste', r.caste)],
    [tr('Language', 'زبان'), look('mother_tongue', r.mother_tongue)],
    [tr('City', 'شہر'), [look('city', r.city), r.country && r.country !== 'pakistan' ? look('country', r.country) : null].filter(Boolean).join(', ') || undefined],
    [tr('Education', 'تعلیم'), [en('education_level', r.education_level), r.degree_title].filter(Boolean).join(' · ') || undefined],
    [tr('Work', 'کام'), r.profession],
    [tr('Income', 'آمدن'), r.monthly_income_pkr ? `Rs ${r.monthly_income_pkr.toLocaleString()}` : undefined],
    [tr('Father', 'والد'), r.father_occupation],
    [tr('Mother', 'والدہ'), r.mother_occupation],
    [tr('Siblings', 'بہن بھائی'), sib],
    [tr('House', 'گھر'), [en('house_ownership', r.house_ownership), r.house_size].filter(Boolean).join(', ') || undefined],
    [tr('Phone (private)', 'فون (خفیہ)'), r.contact_phone],
    [tr('File no.', 'فائل نمبر'), r.legacy_ref],
    [tr('Wants: age', 'ڈیمانڈ: عمر'), range(r.pref.age_min, r.pref.age_max)],
    [tr('Wants: height', 'ڈیمانڈ: قد'), range(h(r.pref.height_min), h(r.pref.height_max))],
    [tr('Wants: caste', 'ڈیمانڈ: ذات'), r.pref.castes.map((c) => look('caste', c)).join(', ') || undefined],
    [tr('Wants: city', 'ڈیمانڈ: شہر'), r.pref.cities.map((c) => look('city', c)).join(', ') || undefined],
    [tr('Wants: education', 'ڈیمانڈ: تعلیم'), en('education_level', r.pref.education_min)],
  ];
  const found = rows.filter(([, v]) => v);

  return (
    <View style={{ gap: space(2) }}>
      <View style={styles.box}>
        {found.map(([k, v]) => (
          <View key={k} style={styles.row}>
            <Text style={styles.k}>{k}</Text>
            <Text style={styles.v}>{v}</Text>
          </View>
        ))}
      </View>
      {r.missing.length > 0 && (
        <View style={[styles.box, styles.warn]}>
          <Text style={styles.warnText}>
            {tr('Not found in the message — please fill in: ', 'پیغام میں نہیں ملا — براہِ کرم خود بھریں: ')}
            {r.missing.map((m) => MISSING[m]?.[lang === 'ur' ? 1 : 0] ?? m).join(lang === 'ur' ? '، ' : ', ')}
          </Text>
        </View>
      )}
      {r.dob_estimated && (
        <Text style={styles.note}>{tr('≈ Date of birth worked out from the age. Correct it if you know the exact date.',
          '≈ تاریخ پیدائش عمر سے اندازاً لگائی گئی ہے۔ درست تاریخ معلوم ہو تو بدل دیں۔')}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), gap: 6 },
  row: { flexDirection: 'row', gap: space(2), flexWrap: 'wrap' },
  k: { width: 130, color: colors.muted, fontSize: 14 },
  v: { flex: 1, minWidth: 160, color: colors.text, fontSize: 14, fontWeight: '600' },
  warn: { backgroundColor: colors.dangerBg, borderColor: '#F5C2BD' },
  warnText: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  note: { color: colors.muted, fontSize: 13 },
});
