import { getDocumentAsync } from 'expo-document-picker';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { readSheet } from 'read-excel-file/browser';
import { PageTitle, Panel } from '../../../components/admin';
import { Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row, YesNo } from '../../../components/ui';
import { parseRishtaMessage, splitRishtaMessages, toImportRow, type ParsedRishta } from '../../../lib/parseRishta';
import { supabase } from '../../../lib/supabase';
import { colors, space } from '../../../lib/theme';

type Result = { row: number; ok: boolean; public_code?: string; legacy_ref?: string; error?: string };

// Reads data-import/offline_clients_template.xlsx (sheet "Clients"): row 1 = field
// keys, row 2 = readable headers, data from row 3. Grey example rows are skipped.
function toCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

export default function ImportClients() {
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState('');
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick() {
    setError(null); setResults(null);
    const res = await getDocumentAsync({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    try {
      const blob = a.file ?? (await (await fetch(a.uri)).blob());
      const data = await readSheet(blob, 'Clients');
      const keys = (data[0] ?? []).map(toCell);
      if (!keys.includes('first_name') || !keys.includes('gender')) throw new Error('This is not the Zaujyn client template (sheet "Clients" with the key row).');
      const out = data.slice(2).map((r) => Object.fromEntries(keys.map((k, i) => [k, toCell(r[i])])))
        .filter((r) => Object.values(r).some(Boolean) && !/EXAMPLE ROW/i.test(r.staff_notes ?? ''));
      setRows(out); setFileName(a.name);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function runImport() {
    setBusy(true); setError(null);
    const all: Result[] = [];
    for (let i = 0; i < rows.length; i += 200) {
      const { data, error: err } = await supabase.rpc('admin_import_offline_profiles', { p_rows: rows.slice(i, i + 200) });
      if (err) { setError(err.message); break; }
      all.push(...((data ?? []) as Result[]).map((r) => ({ ...r, row: r.row + i + 2 })));
    }
    setResults(all); setBusy(false);
  }

  const okCount = results?.filter((r) => r.ok).length ?? 0;

  return (
    <>
      <PageTitle title="WhatsApp import" sub="Paste WhatsApp rishta messages, or upload the filled Excel template" />
      <PasteImport />
      <Panel>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.primary }}>Excel template</Text>
        <Text style={{ color: colors.text, lineHeight: 21 }}>
          1. Fill <Text style={{ fontWeight: '700' }}>offline_clients_template.xlsx</Text> (one client per row; delete the grey example rows).{'\n'}
          2. Upload it here and check the count.{'\n'}
          3. Import. Clients are bureau-managed, and stay hidden from members until “Agreed to be listed” is yes.
        </Text>
        <Button title={fileName ? `Change file (${fileName})` : 'Choose Excel file'} variant="secondary" onPress={pick} />
        {error && <Banner kind="error">{error}</Banner>}
        {rows.length > 0 && !results && (
          <>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.primary }}>{rows.length} clients ready to import</Text>
            <Text style={{ color: colors.muted }}>{rows.slice(0, 5).map((r) => `${r.legacy_ref || '—'} ${r.first_name}`).join(' · ')}{rows.length > 5 ? ' …' : ''}</Text>
            <Button title={`Import ${rows.length} clients`} onPress={runImport} loading={busy} />
          </>
        )}
      </Panel>
      {results && (
        <Panel>
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.primary }}>{okCount} imported · {results.length - okCount} need fixing</Text>
          {results.filter((r) => !r.ok).map((r) => (
            <View key={r.row} style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap' }}>
              <Tag label={`Excel row ${r.row + 1}`} tone="red" />
              <Text style={{ color: colors.text }}>{r.legacy_ref ? `${r.legacy_ref}: ` : ''}{r.error}</Text>
            </View>
          ))}
          {okCount > 0 && <Text style={{ color: colors.muted }}>New codes: {results.filter((r) => r.ok).map((r) => r.public_code).join(', ')}</Text>}
        </Panel>
      )}
    </>
  );
}

// ------------------------------------------------------------------ paste messages --

type Item = { msg: string; parsed: ParsedRishta; include: boolean; duplicate: boolean; name: string; gender: string; age: string };

function PasteImport() {
  const [text, setText] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [consent, setConsent] = useState<boolean | null>(null);
  const [results, setResults] = useState<(Result & { idx: number })[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function read() {
    setResults(null); setError(null);
    const seen = new Set<string>();
    try { setItems(splitRishtaMessages(text).map((msg) => {
      const key = msg.replace(/\s+/g, ' ').trim();
      const duplicate = seen.has(key); seen.add(key);
      return { msg, parsed: parseRishtaMessage(msg), include: !duplicate, duplicate, name: '', gender: '', age: '' };
    })); } catch { setError('Could not read the messages in this browser. Please use an up-to-date Chrome, Edge or Safari.'); }
  }
  const upd = (i: number, patch: Partial<Item>) => setItems((xs) => xs!.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const ready = (x: Item) => !!(x.parsed.first_name || x.name.trim()) && !!(x.parsed.gender || x.gender) && !!(x.parsed.dob || x.age);
  const chosen = (items ?? []).map((x, idx) => ({ x, idx })).filter(({ x }) => x.include);
  const notReady = chosen.filter(({ x }) => !ready(x)).length;

  async function runImport() {
    setBusy(true); setError(null);
    const rows = chosen.map(({ x }) => ({
      ...toImportRow(x.parsed, { first_name: x.name.trim() || undefined, gender: x.gender || undefined, age: x.age || undefined }),
      listing_consent: consent ? 'yes' : 'no',
      staff_notes: [toImportRow(x.parsed).staff_notes, `Original message:\n${x.msg.slice(0, 3000)}`].join('\n'),
    }));
    const out: (Result & { idx: number })[] = [];
    for (let i = 0; i < rows.length; i += 200) {
      const { data, error: err } = await supabase.rpc('admin_import_offline_profiles', { p_rows: rows.slice(i, i + 200) });
      if (err) { setError(err.message); break; }
      out.push(...((data ?? []) as Result[]).map((r) => ({ ...r, idx: chosen[i + r.row - 1].idx })));
    }
    setResults(out); setBusy(false);
  }

  const okCount = results?.filter((r) => r.ok).length ?? 0;
  return (
    <Panel>
      <Text style={{ fontSize: 16, fontWeight: '700', color: colors.primary }}>Paste WhatsApp messages</Text>
      <Text style={{ color: colors.muted, lineHeight: 20 }}>
        Paste one or many rishta messages (copied from WhatsApp, or typed with blank lines between them). Zaujyn reads names, age,
        height, caste, city, education, family and requirements. Check each one, fill anything marked red, then import.
        Phone numbers stay private; the original message is saved as a staff note.
      </Text>
      <Field label="Messages" required value={text} multiline maxLength={200000} onChangeText={(v) => { setText(v); setItems(null); setResults(null); }}
        placeholder={'Name: …\nAge: …\nHeight: …\n\n\nName: …'} />
      <Button title="Read messages" variant="secondary" onPress={read} disabled={text.trim().length < 20} />
      {items && items.length === 0 && <Banner kind="error">No rishta details found in the text.</Banner>}
      {items?.map((x, i) => {
        const r = x.parsed;
        const res = results?.find((y) => y.idx === i);
        const bits = [r.legacy_ref, r.gender, r.dob ? `${r.dob_estimated ? '≈' : ''}${r.dob.y}` : null, r.height ? `${r.height.ft}'${r.height.inch}"` : null,
          r.caste, r.sect, r.city, r.education_level, r.marital_status && r.marital_status !== 'never_married' ? r.marital_status : null]
          .filter(Boolean).map((v) => String(v).replace(/_/g, ' '));
        return (
          <View key={i} style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: space(3), gap: space(2), opacity: x.include ? 1 : 0.55 }}>
            <View style={{ flexDirection: 'row', gap: space(2), flexWrap: 'wrap', alignItems: 'center' }}>
              <Text style={{ fontWeight: '800', color: colors.text }}>#{i + 1} {r.first_name || x.name || '(no name)'}</Text>
              <Text style={{ color: colors.muted }}>{bits.join(' · ')}</Text>
              {x.duplicate && <Tag label="Duplicate" tone="gold" />}
              {!x.duplicate && r.legacy_ref && items!.some((y, j) => j < i && !y.duplicate && y.parsed.legacy_ref === r.legacy_ref) && <Tag label={`File no. ${r.legacy_ref} used twice`} tone="red" />}
              {r.missing.map((m) => <Tag key={m} label={`No ${m}`} tone="red" />)}
              {res && (res.ok ? <Tag label={`Imported ${res.public_code}`} tone="green" />
                : <Tag label={/legacy_ref/.test(res.error ?? '') ? `File no. ${r.legacy_ref} is already used` : res.error ?? 'Failed'} tone="red" />)}
            </View>
            {!results && (
              <>
                <ChipSelect label="Import this one" required value={x.include ? 'yes' : 'no'}
                  options={[{ value: 'yes', label: 'Import' }, { value: 'no', label: 'Skip' }]} onChange={(v) => upd(i, { include: v === 'yes' })} />
                {x.include && (
                  <Row style={{ flexWrap: 'wrap' }}>
                    {!r.first_name && <View style={{ minWidth: 200, flex: 1 }}><Field label="Name" required value={x.name} onChangeText={(v) => upd(i, { name: v })} maxLength={60} /></View>}
                    {!r.dob && <View style={{ width: 140 }}><Field label="Age" required value={x.age} keyboardType="number-pad" maxLength={2}
                      onChangeText={(v) => upd(i, { age: v.replace(/\D/g, '') })} /></View>}
                    {!r.gender && <View style={{ minWidth: 220 }}><ChipSelect label="Boy or girl" required value={x.gender}
                      options={[{ value: 'male', label: 'Boy' }, { value: 'female', label: 'Girl' }]} onChange={(v) => upd(i, { gender: v ?? '' })} /></View>}
                  </Row>
                )}
              </>
            )}
          </View>
        );
      })}
      {items && items.length > 0 && !results && (
        <>
          <YesNo label="These clients agreed to be shown to members" value={consent} onChange={setConsent} />
          {notReady > 0 && <Banner kind="error">{notReady} selected message{notReady > 1 ? 's need' : ' needs'} a name, age or boy/girl filled in.</Banner>}
          <Button title={`Import ${chosen.length} client${chosen.length === 1 ? '' : 's'}`} onPress={runImport} loading={busy}
            disabled={!chosen.length || notReady > 0 || consent === null} />
        </>
      )}
      {error && <Banner kind="error">{error}</Banner>}
      {results && <Banner kind={okCount === results.length ? 'success' : 'error'}>{okCount} imported · {results.length - okCount} failed. Open Profiles to add photos.</Banner>}
    </Panel>
  );
}
