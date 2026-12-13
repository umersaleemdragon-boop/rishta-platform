import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../lib/auth';
import { useTr } from '../lib/i18n';
import { supabase } from '../lib/supabase';
import { colors, space } from '../lib/theme';
import { Icon } from './kit';
import { Button, Card } from './ui';

type Msg = { id: string; created_at: string; data: { title?: string; body?: string } };

// Messages the Zaujyn team sent from the staff panel. Shown on the Me tab until the member taps "OK".
export function StaffMessages() {
  const { session } = useAuth();
  const tr = useTr();
  const uid = session?.user.id;
  const [rows, setRows] = useState<Msg[]>([]);

  useEffect(() => {
    if (!uid) return;
    const since = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    supabase.from('notifications').select('id, created_at, data').eq('user_id', uid).eq('type', 'staff_message')
      .is('read_at', null).gte('created_at', since).order('created_at', { ascending: false }).limit(5)
      .then(({ data }) => setRows((data ?? []) as Msg[]), () => setRows([]));
  }, [uid]);

  if (rows.length === 0) return null;
  const read = async (id: string) => {
    setRows((r) => r.filter((x) => x.id !== id));
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id);
  };
  return (
    <>
      {rows.map((m) => (
        <Card key={m.id} style={styles.card}>
          <View style={styles.head}>
            <Icon name="chatbubbles-outline" size={18} color={colors.primary} />
            <Text style={styles.from}>{tr('Message from the Zaujyn team', 'زوجین ٹیم کا پیغام')}</Text>
            <Text style={styles.date}>{new Date(m.created_at).toLocaleDateString()}</Text>
          </View>
          {m.data.title ? <Text style={styles.title} testID="staff-msg-title">{m.data.title}</Text> : null}
          {m.data.body ? <Text style={styles.body} selectable>{m.data.body}</Text> : null}
          <View style={{ alignSelf: 'flex-start' }}>
            <Button title={tr('OK, got it', 'ٹھیک ہے')} variant="secondary" onPress={() => read(m.id)} testID="staff-msg-ok" />
          </View>
        </Card>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  card: { borderColor: '#D9C48A', backgroundColor: '#FFFBF0', gap: space(2) },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  from: { flex: 1, color: colors.primary, fontWeight: '700', fontSize: 13 },
  date: { color: colors.muted, fontSize: 12 },
  title: { fontSize: 17, fontWeight: '800', color: colors.text },
  body: { fontSize: 15, color: colors.text, lineHeight: 22 },
});
