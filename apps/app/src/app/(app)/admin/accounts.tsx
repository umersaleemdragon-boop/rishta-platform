import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PageTitle, Panel } from '../../../components/admin';
import { EmptyState, Tag } from '../../../components/kit';
import { Banner, Button, ChipSelect, Field, Row } from '../../../components/ui';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';

type Method = 'jazzcash' | 'easypaisa' | 'bank_transfer';
type Account = { id: string; method: Method; account_title: string; account_number: string; bank_name: string | null;
  iban: string | null; instructions: string | null; is_active: boolean; sort_order: number };

const METHODS: { value: Method; label: string }[] = [
  { value: 'jazzcash', label: 'JazzCash' }, { value: 'easypaisa', label: 'Easypaisa' }, { value: 'bank_transfer', label: 'Bank transfer' },
];
const label = (m: string) => METHODS.find((x) => x.value === m)?.label ?? m;

// Where members send money. Shown on the member "Upgrade" page. Super admin + accountant.
export default function PaymentAccounts() {
  const [rows, setRows] = useState<Account[]>([]);
  const [method, setMethod] = useState<Method | null>('jazzcash');
  const [title, setTitle] = useState('');
  const [number, setNumber] = useState('');
  const [bank, setBank] = useState('');
  const [iban, setIban] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('payment_accounts').select('*').order('sort_order').order('created_at');
    if (error) setMsg({ kind: 'error', text: error.message });
    setRows((data ?? []) as Account[]);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function add() {
    if (!method || title.trim().length < 2 || number.trim().length < 4) {
      return setMsg({ kind: 'error', text: 'Enter the account title and account / mobile number.' });
    }
    if (method === 'bank_transfer' && !bank.trim()) return setMsg({ kind: 'error', text: 'Enter the bank name.' });
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('payment_accounts').insert({
      method, account_title: title.trim(), account_number: number.trim(),
      bank_name: method === 'bank_transfer' ? bank.trim() : null,
      iban: method === 'bank_transfer' && iban.trim() ? iban.replace(/\s/g, '').toUpperCase() : null,
      instructions: note.trim() || null, sort_order: rows.length,
    });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.message });
    setTitle(''); setNumber(''); setBank(''); setIban(''); setNote('');
    setMsg({ kind: 'success', text: 'Account added. Members now see it on the Upgrade page.' }); load();
  }

  async function toggle(a: Account) {
    const { error } = await supabase.from('payment_accounts').update({ is_active: !a.is_active }).eq('id', a.id);
    if (error) setMsg({ kind: 'error', text: error.message }); else load();
  }
  async function remove(a: Account) {
    const { error } = await supabase.from('payment_accounts').delete().eq('id', a.id);
    if (error) setMsg({ kind: 'error', text: error.message.includes('foreign key') ? 'This account has payments linked to it. Hide it instead.' : error.message });
    else load();
  }

  return (
    <>
      <PageTitle title="Payment accounts" sub="Where members send money. These appear on the member Upgrade page." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}

      {rows.length === 0 ? <EmptyState icon="wallet-outline" text="No accounts yet. Members can't pay online until you add one." /> : (
        <View style={{ gap: space(2) }}>
          {rows.map((a) => (
            <View key={a.id} style={[styles.row, !a.is_active && { opacity: 0.55 }]}>
              <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
                <Row style={{ alignItems: 'center' }}>
                  <Text style={styles.name}>{label(a.method)}</Text>
                  {!a.is_active && <Tag label="hidden" tone="grey" />}
                </Row>
                <Text style={styles.v} selectable>{a.account_title} · {a.account_number}</Text>
                {a.bank_name && <Text style={styles.sub} selectable>{a.bank_name}{a.iban ? ` · IBAN ${a.iban}` : ''}</Text>}
                {a.instructions && <Text style={styles.sub}>{a.instructions}</Text>}
              </View>
              <Row>
                <Button title={a.is_active ? 'Hide' : 'Show'} variant="secondary" onPress={() => toggle(a)} />
                <Button title="Delete" variant="ghost" onPress={() => remove(a)} />
              </Row>
            </View>
          ))}
        </View>
      )}

      <Panel>
        <Text style={styles.h2}>Add an account</Text>
        <ChipSelect label="Method" value={method} onChange={(v) => setMethod(v as Method | null)} options={METHODS} />
        <Field label="Account title (name on the account)" value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. Zaujyn / Muhammad Saleem" />
        <Field label={method === 'bank_transfer' ? 'Account number' : 'Mobile account number'} value={number} onChangeText={setNumber}
          keyboardType={method === 'bank_transfer' ? 'default' : 'phone-pad'} maxLength={40} placeholder={method === 'bank_transfer' ? '' : '0300 1234567'} />
        {method === 'bank_transfer' && (
          <>
            <Field label="Bank name" value={bank} onChangeText={setBank} maxLength={80} placeholder="e.g. Meezan Bank" />
            <Field label="IBAN (optional)" value={iban} onChangeText={setIban} maxLength={40} autoCapitalize="characters" placeholder="PK36 MEZN 0000 0000 0000 0000" />
          </>
        )}
        <Field label="Note for members (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="e.g. Write your profile code in the payment reference" />
        <Button title="Add account" onPress={add} loading={busy} />
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), backgroundColor: '#fff',
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space(4) },
  name: { fontSize: 16, fontWeight: '800', color: colors.primary },
  v: { fontSize: 14.5, fontWeight: '600', color: colors.text },
  sub: { fontSize: 13.5, color: colors.muted },
});
