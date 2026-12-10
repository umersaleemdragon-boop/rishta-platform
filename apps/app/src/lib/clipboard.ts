import { Platform } from 'react-native';

// Copies text on the web. Falls back to the old copy command for older phone browsers.
// Returns false when copying is not possible, so the screen can ask the person to copy by hand.
export async function copyText(text: string): Promise<boolean> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* try the fallback */ }
  try {
    const el = document.createElement('textarea');
    el.value = text; el.setAttribute('readonly', '');
    el.style.position = 'fixed'; el.style.opacity = '0';
    document.body.appendChild(el);
    el.select(); el.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
