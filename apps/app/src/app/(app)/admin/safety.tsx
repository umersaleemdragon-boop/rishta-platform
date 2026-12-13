import { useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { adminError, PageTitle, Panel } from '../../../components/admin';
import { ask, day, PersonLink, signUrls, when, type ProfileLabel } from '../../../components/adminDone';
import { Tag } from '../../../components/kit';
import { Chip, Chips } from '../../../components/shopAdminUi';
import { Banner, Button, Field } from '../../../components/ui';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, radius, space } from '../../../lib/theme';
import { thumbPath } from '../../../lib/upload';

type Safety = {
  days: number; alert: number; full_numbers: boolean;
  same_phone: { phone: string; blocked: boolean; profiles: ProfileLabel[] }[];
  same_photo: { paths: string[]; profiles: ProfileLabel[] }[];
  same_person: { name: string; dob: string; profiles: ProfileLabel[] }[];
  heavy_viewers: { profile: ProfileLabel; total: number; busiest_day: number; last_at: string }[];
  staff_reveals: { name: string; count: number; last_at: string }[];
  reported: { profile: ProfileLabel; total: number; open: number; reasons: string[]; last_at: string }[];
  blocked: { phone: string; key: string | null; reason: string; at: string; by: string | null; profiles: ProfileLabel[] }[];
};
const REASON: Record<string, string> = { fake_profile: 'Fake profile', agent_or_middleman: 'Agent / middleman', harassment: 'Harassment',
  asking_for_money: 'Asking for money', inappropriate_content: 'Inappropriate content', already_married: 'Already married', other: 'Other' };

export default function SafetyPage() {
  const { staffRole } = useSession();
  const boss = staffRole === 'super_admin';
  const [days, setDays] = useState(7);
  const [s, setS] = useState<Safety | null>(null);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (d = days) => {
    const { data, error } = await supabase.rpc('admin_safety', { p_days: d });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message, error.hint) }); return; }
    const v = data as Safety;
    setS(v);
    const paths = v.same_photo.flatMap((x) => x.paths);
    if (paths.length) setThumbs(await signUrls('profile-photos', paths.map(thumbPath)));
  }, [days]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function block(p = phone, r = reason) {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('admin_block_number', { p_phone: p, p_reason: r });
    setBusy(false);
    if (error) { setMsg({ kind: 'error', text: adminError(error.message, error.hint) }); return; }
    setMsg({ kind: 'success', text: `${data as string} is blocked. It can no longer be used on a profile or for a WhatsApp check.` });
    setPhone(''); setReason(''); load();
  }
  async function unblock(key: string) {
    if (!ask(`Remove ${key} from the blocked list?`)) return;
    const { error } = await supabase.rpc('admin_unblock_number', { p_phone: key });
    if (error) { setMsg({ kind: 'error', text: adminError(error.message, error.hint) }); return; }
    setMsg({ kind: 'success', text: `${key} can be used again.` }); load();
  }

  const people = (list: ProfileLabel[]) => <View style={{ gap: 2 }}>{list.map((p) => <PersonLink key={p.id} p={p} />)}</View>;

  return (
    <>
      <PageTitle title="Safety" sub="Possible fake or repeated profiles, members opening many numbers, reported profiles, and numbers that are not allowed." />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Panel>
        <Chips label="Look back">
          {[1, 7, 30, 90].map((d) => <Chip key={d} label={d === 1 ? 'Today' : `${d} days`} on={days === d} onPress={() => { setDays(d); load(d); }} />)}
        </Chips>
        <Text style={styles.muted}>
          “Look back” is for number views and staff reveals. The other lists check all profiles.{' '}
          {s ? `A member is listed when they opened ${s.alert} or more numbers in one day${boss ? ' (change this in Settings)' : ''}.` : ''}
        </Text>
        {s && !s.full_numbers && <Text style={styles.muted}>Phone numbers are partly hidden for your role.</Text>}
      </Panel>
      {!s ? <Text style={styles.muted}>Loading…</Text> : (
        <>
          <Box title="Same phone number on several profiles" count={s.same_phone.length} testID="same-phone"
            help="The same contact, WhatsApp or login number. Could be one family with two children, or one person making several profiles.">
            {s.same_phone.map((x) => (
              <Row key={x.phone}>
                <View style={{ width: 150, gap: 4 }}>
                  <Text style={styles.strong} selectable>{x.phone}</Text>
                  {x.blocked && <Tag label="blocked" tone="red" />}
                </View>
                <View style={{ flex: 1 }}>{people(x.profiles)}</View>
                {boss && !x.blocked && <Button title="Block number" variant="ghost" onPress={() => { setPhone(x.phone); setReason('Used on several profiles'); }} />}
              </Row>
            ))}
          </Box>

          <Box title="The same photo on different profiles" count={s.same_photo.length} testID="same-photo"
            help="Exactly the same picture file uploaded to more than one profile. Often a photo taken from someone else.">
            {s.same_photo.map((x, i) => (
              <Row key={i}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {x.paths.slice(0, 3).map((p) => thumbs.get(thumbPath(p))
                    ? <Image key={p} source={{ uri: thumbs.get(thumbPath(p)) }} style={styles.thumb} accessibilityLabel="Photo" />
                    : <View key={p} style={[styles.thumb, { backgroundColor: '#eee' }]} />)}
                </View>
                <View style={{ flex: 1 }}>{people(x.profiles)}</View>
              </Row>
            ))}
          </Box>

          <Box title="Maybe the same person twice" count={s.same_person.length} testID="same-person"
            help="Same first name, gender and date of birth. Open both and compare before acting.">
            {s.same_person.map((x, i) => (
              <Row key={i}>
                <Text style={[styles.strong, { width: 150, textTransform: 'capitalize' }]}>{x.name}, born {day(x.dob)}</Text>
                <View style={{ flex: 1 }}>{people(x.profiles)}</View>
              </Row>
            ))}
          </Box>

          <Box title="Members opening many numbers" count={s.heavy_viewers.length} testID="heavy-viewers"
            help="Premium members who used “View number” a lot. Many in one day can mean an agent collecting numbers.">
            {s.heavy_viewers.map((x) => (
              <Row key={x.profile.id}>
                <View style={{ flex: 1 }}><PersonLink p={x.profile} /></View>
                <Text style={styles.muted}>{x.busiest_day} on the busiest day · {x.total} in {s.days === 1 ? 'today' : `${s.days} days`} · last {when(x.last_at)}</Text>
              </Row>
            ))}
          </Box>

          <Box title="Staff who opened private numbers" count={s.staff_reveals.length} testID="staff-reveals"
            help="Each time a staff member pressed “Reveal” on a member's contact details.">
            {s.staff_reveals.map((x) => (
              <Row key={x.name}>
                <Text style={[styles.strong, { flex: 1 }]}>{x.name}</Text>
                <Text style={styles.muted}>{x.count} times · last {when(x.last_at)}</Text>
              </Row>
            ))}
          </Box>

          <Box title="Reported profiles" count={s.reported.length} testID="reported"
            help="Profiles with an open report, or reported more than once. Handle reports on the member's page.">
            {s.reported.map((x) => (
              <Row key={x.profile.id}>
                <View style={{ flex: 1, gap: 4 }}>
                  <PersonLink p={x.profile} />
                  <Text style={styles.muted}>{x.reasons.map((r) => REASON[r] ?? r).join(', ')}</Text>
                </View>
                {x.open > 0 && <Tag label={`${x.open} open`} tone="red" />}
                <Text style={styles.muted}>{x.total} report{x.total === 1 ? '' : 's'} · last {day(x.last_at)}</Text>
              </Row>
            ))}
          </Box>

          <Box title="Blocked numbers" count={s.blocked.length} testID="blocked" alwaysOpen
            help="These numbers cannot be saved as a contact or WhatsApp number on any profile, or used for a WhatsApp check.">
            {boss && (
              <View style={styles.form}>
                <View style={{ flexGrow: 1, flexBasis: 180 }}><Field label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0300 1234567" testID="block-phone" /></View>
                <View style={{ flexGrow: 2, flexBasis: 240 }}><Field label="Reason" value={reason} onChangeText={setReason} maxLength={300} placeholder="Made fake profiles" testID="block-reason" /></View>
                <View style={{ justifyContent: 'flex-end', paddingBottom: 4 }}>
                  <Button title="Block" variant="danger" onPress={() => block()} loading={busy} disabled={phone.trim().length < 7 || reason.trim().length < 3} testID="block-number" />
                </View>
              </View>
            )}
            {s.blocked.map((b) => (
              <Row key={b.phone + b.at}>
                <View style={{ width: 150 }}><Text style={styles.strong} selectable>{b.phone}</Text></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text>{b.reason}</Text>
                  <Text style={styles.muted}>{b.by ? `${b.by} · ` : ''}{day(b.at)}</Text>
                  {b.profiles.length > 0 && <Text style={[styles.muted, { color: colors.danger }]}>Still saved on:</Text>}
                  {b.profiles.length > 0 && people(b.profiles)}
                </View>
                {boss && b.key && <Button title="Unblock" variant="ghost" onPress={() => unblock(b.key as string)} />}
              </Row>
            ))}
          </Box>
          <Text style={styles.muted}>A CNIC can only be verified on one profile: the system already refuses a CNIC that is used on another profile.</Text>
        </>
      )}
    </>
  );
}

function Box({ title, count, help, children, testID, alwaysOpen }: { title: string; count: number; help: string; children: ReactNode; testID: string; alwaysOpen?: boolean }) {
  return (
    <Panel>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2), flexWrap: 'wrap' }} testID={testID}>
        <Text style={styles.h2}>{title}</Text>
        <Tag label={count === 0 ? 'none' : String(count)} tone={count === 0 ? 'green' : 'gold'} />
      </View>
      <Text style={styles.muted}>{help}</Text>
      {(count > 0 || alwaysOpen) && <View style={{ gap: space(2) }}>{children}</View>}
    </Panel>
  );
}
function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: colors.primary },
  muted: { fontSize: 13, color: colors.muted },
  strong: { fontSize: 14, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), borderTopWidth: 1, borderTopColor: '#EFEBE3', paddingTop: space(2) },
  thumb: { width: 48, height: 48, borderRadius: radius.md },
  form: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
});
