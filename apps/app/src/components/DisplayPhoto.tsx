import { useEffect, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import { fetchPhotoUrls } from '../lib/upload';
import { themeFor } from '../lib/theme';
import { Avatar } from './kit';

// A member's display picture (any picture they chose, checked by staff). Paid
// members see it without asking; free members and anyone without one see the
// letter avatar. Real photos are still shared only on request (PhotoViewer).
const cache = new Map<string, string | null>();

export function DisplayPhoto({ owner, viewer, name, size = 60, show, gender }: {
  owner: string; viewer?: string | null; name: string; size?: number; show: boolean; gender?: string | null;
}) {
  const g = themeFor(gender);
  const key = `${owner}:${viewer ?? ''}`;
  const [url, setUrl] = useState<string | null>(cache.get(key) ?? null);

  useEffect(() => {
    if (!show || !viewer || cache.has(key)) return;
    let alive = true;
    fetchPhotoUrls(owner, viewer)
      .then((list) => { const u = list[0]?.url ?? null; cache.set(key, u); if (alive) setUrl(u); })
      .catch(() => cache.set(key, null));
    return () => { alive = false; };
  }, [key, owner, viewer, show]);

  if (!show || !url) return <Avatar name={name} size={size} locked gender={gender} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', ...(g ? { borderWidth: 2, borderColor: g.ring } : null) }}
      {...(Platform.OS === 'web' ? ({ onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault() } as object) : {})}>
      <Image source={{ uri: url }} style={{ width: size, height: size }} resizeMode="cover" accessibilityLabel={name} />
    </View>
  );
}
