import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, useTr, type TKey } from '../lib/i18n';
import { friendlyError } from '../lib/profile';
import { supabase } from '../lib/supabase';
import { colors, radius, space, themeFor } from '../lib/theme';
import { fetchPhotoUrls, forgetPhotoUrls, pickImage, thumbPath, uploadImage, type PhotoUrl } from '../lib/upload';
import { EmptyState, Icon, Tag } from './kit';
import { Banner, Button, Row } from './ui';

type PhotoRow = { id: string; storage_path: string; status: string; is_primary: boolean; sort_order: number; is_display: boolean };
// Photos allowed per profile: set by staff in Settings (the database enforces the same number).
let maxCache: number | null = null;
function useMaxPhotos() {
  const [max, setMax] = useState(maxCache ?? 6);
  useEffect(() => {
    supabase.from('app_settings').select('value').eq('key', 'photo_rules').maybeSingle().then(({ data }) => {
      const n = Number((data?.value as { max_photos?: number } | undefined)?.max_photos);
      if (n >= 1) { maxCache = n; setMax(n); }
    });
  }, []);
  return max;
}

// Add / remove photos, pick the display picture, and (for bureau profiles) record whether
// the client agrees to show it on public pages. Used in the profile form and on the Photos page.
export function PhotoManager({ profileId, gender, publicConsent, compact }: {
  profileId: string; gender?: string | null; publicConsent?: boolean; compact?: boolean;
}) {
  const { t, lang } = useI18n();
  const tr = useTr();
  const th = themeFor(gender);
  const [rows, setRows] = useState<PhotoRow[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPublic, setIsPublic] = useState<boolean | null>(null);
  const MAX = useMaxPhotos();

  const load = useCallback(async () => {
    forgetPhotoUrls(profileId);
    const { data } = await supabase.from('profile_photos').select('id,storage_path,status,is_primary,sort_order,is_display')
      .eq('profile_id', profileId).order('is_primary', { ascending: false }).order('sort_order');
    setRows((data ?? []) as PhotoRow[]);
    try {
      const list: PhotoUrl[] = await fetchPhotoUrls(profileId, null, { thumb: true, fresh: true });
      setUrls(Object.fromEntries(list.map((p) => [p.id, p.url])));
    } catch { /* thumbnails optional */ }
    setLoading(false);
  }, [profileId]);

  useEffect(() => {
    load();
    if (publicConsent) {
      supabase.from('profiles').select('photos_public').eq('id', profileId).maybeSingle()
        .then(({ data }) => setIsPublic(!!(data as { photos_public?: boolean } | null)?.photos_public));
    }
  }, [load, profileId, publicConsent]);

  async function add() {
    setError(null);
    const img = await pickImage();
    if (!img) return;
    setBusy(true);
    try {
      const path = await uploadImage('profile-photos', profileId, img);
      const first = rows.length === 0;
      const hasDisplay = rows.some((r) => r.is_display);
      const { error: err } = await supabase.from('profile_photos').insert({
        profile_id: profileId, storage_path: path, is_primary: first, sort_order: rows.length, is_display: !hasDisplay,
      });
      if (err) {
        // not saved (for example the photo limit was reached): remove the uploaded file again
        await supabase.storage.from('profile-photos').remove([path, thumbPath(path)]);
        throw err;
      }
      await load();
    } catch (e) {
      setError(friendlyError(e as { message?: string }, lang));
    } finally { setBusy(false); }
  }

  async function remove(r: PhotoRow) {
    setError(null);
    const { error: err } = await supabase.from('profile_photos').delete().eq('id', r.id);
    if (err) { setError(friendlyError(err, lang)); return; }
    await supabase.storage.from('profile-photos').remove([r.storage_path, thumbPath(r.storage_path)]);
    load();
  }

  async function makeMain(r: PhotoRow) {
    setError(null);
    const { error: e1 } = await supabase.from('profile_photos').update({ is_primary: false }).eq('profile_id', profileId).neq('id', r.id);
    if (e1) { setError(friendlyError(e1, lang)); return; }
    const { error: e2 } = await supabase.from('profile_photos').update({ is_primary: true }).eq('id', r.id);
    if (e2) { setError(friendlyError(e2, lang)); load(); return; }
    load();
  }

  async function toggleDisplay(r: PhotoRow) {
    setError(null);
    const { error: e1 } = await supabase.from('profile_photos').update({ is_display: false }).eq('profile_id', profileId).eq('is_display', true);
    if (e1) { setError(friendlyError(e1, lang)); return; }
    if (!r.is_display) {
      const { error: e2 } = await supabase.from('profile_photos').update({ is_display: true }).eq('id', r.id);
      if (e2) { setError(friendlyError(e2, lang)); return; }
    }
    load();
  }

  async function setConsent(v: boolean) {
    setError(null);
    const prev = isPublic;
    setIsPublic(v);
    const { error: err } = await supabase.from('profiles').update({ photos_public: v }).eq('id', profileId);
    if (err) { setIsPublic(prev); setError(friendlyError(err, lang)); }
  }

  return (
    <View style={{ gap: space(3) }}>
      {error && <Banner kind="error">{error}</Banner>}
      {loading && <ActivityIndicator color={colors.primary} />}
      {!loading && rows.length === 0 && !compact && <EmptyState icon="images-outline" text={t('maxPhotos', { n: String(MAX) })} />}
      <View style={styles.grid}>
        {rows.map((r) => (
          <View key={r.id} style={[styles.tile, compact && styles.tileCompact, r.is_display && th && { borderColor: th.stripe, borderWidth: 2 }]}>
            {urls[r.id] ? <Image source={{ uri: urls[r.id] }} style={[styles.img, compact && styles.imgCompact]} resizeMode="cover" accessibilityLabel={t('myPhotos')} />
              : <View style={[styles.img, compact && styles.imgCompact, styles.center]}><ActivityIndicator color={colors.muted} /></View>}
            <View style={styles.meta}>
              <Row style={{ alignItems: 'center', gap: 6 }}>
                <Tag label={t(`photo_${r.status}` as TKey)} tone={r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'gold'} />
                {r.is_display && <Tag label={t('displayPic')} tone="gold" icon="eye-outline" />}
                {!compact && r.is_primary && <Tag label="★" tone="navy" />}
              </Row>
              {r.status !== 'rejected' && !r.is_display && (
                <Button title={t('displayPicOn')} variant="secondary" color={th?.accent} onPress={() => toggleDisplay(r)} testID="set-display" />
              )}
              <Row>
                {!compact && !r.is_primary && r.status !== 'rejected' && <Button title={t('makeMain')} variant="ghost" onPress={() => makeMain(r)} />}
                {r.is_display && <Button title={t('displayPicOff')} variant="ghost" onPress={() => toggleDisplay(r)} />}
                <Button title={t('removePhoto')} variant="ghost" onPress={() => remove(r)} />
              </Row>
            </View>
          </View>
        ))}
      </View>
      {rows.filter((r) => r.status !== 'rejected').length < MAX && (
        <Button title={`+ ${t('addPhoto')}`} variant={compact ? 'secondary' : 'primary'} color={th?.button} onPress={add} loading={busy} testID="add-photo" />
      )}
      <Text style={styles.note}>
        {tr('Up to 6 photos. Zaujyn checks each photo before anyone else can see it.', 'زیادہ سے زیادہ 6 تصاویر۔ زوجین ہر تصویر چیک کرتا ہے، اس کے بعد ہی کوئی اور دیکھ سکتا ہے۔')}
      </Text>

      {publicConsent && isPublic !== null && (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: isPublic }} onPress={() => setConsent(!isPublic)}
          style={[styles.consent, isPublic && styles.consentOn]} testID="photos-public">
          <View style={[styles.box, isPublic && styles.boxOn]}>{isPublic && <Icon name="checkmark" size={18} color="#fff" />}</View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.consentTitle}>
              {tr('The client agrees to show the display picture publicly', 'کلائنٹ ڈسپلے تصویر عوامی طور پر دکھانے پر راضی ہے')}
            </Text>
            <Text style={styles.consentHelp}>
              {isPublic
                ? tr('On: anyone with your bureau’s share link can see the display picture.', 'آن: آپ کے بیورو کا شیئر لنک رکھنے والا کوئی بھی ڈسپلے تصویر دیکھ سکتا ہے۔')
                : tr('Off: the share link shows a plain picture with a lock instead of the photo.', 'آف: شیئر لنک پر تصویر کی جگہ تالے والا سادہ نشان دکھے گا۔')}
            </Text>
          </View>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  tile: { flexGrow: 1, flexBasis: 150, maxWidth: 300, backgroundColor: '#fff', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  tileCompact: { flexBasis: 140, maxWidth: 220 },
  img: { width: '100%', aspectRatio: 3 / 4, backgroundColor: colors.chip },
  imgCompact: { aspectRatio: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  meta: { padding: space(2.5), gap: space(1.5) },
  note: { fontSize: 12.5, color: colors.muted, textAlign: 'center' },
  consent: { flexDirection: 'row', gap: space(3), alignItems: 'flex-start', padding: space(3.5), borderRadius: radius.md,
    borderWidth: 1.5, borderColor: colors.border, backgroundColor: '#fff' },
  consentOn: { borderColor: colors.success, backgroundColor: colors.successBg },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  boxOn: { backgroundColor: colors.success, borderColor: colors.success },
  consentTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  consentHelp: { fontSize: 13.5, color: colors.muted, lineHeight: 19 },
});
