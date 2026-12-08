export const colors = {
  primary: '#1F3A5F',      // deep navy
  primaryText: '#FFFFFF',
  accent: '#B8901F',       // muted gold
  bg: '#F7F5F0',           // warm off-white
  card: '#FFFFFF',
  text: '#1C1C1C',
  muted: '#5F6368',
  border: '#DDD8CE',
  chip: '#EFEBE3',
  danger: '#B3261E',
  dangerBg: '#FCEDEC',
  success: '#2E6B3A',
  successBg: '#E8F3EA',
  info: '#1F3A5F',
  infoBg: '#E8EEF5',
};
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const space = (n: number) => n * 4;

// Profile colours by gender: a soft, low-opacity light blue for boys and a soft light
// pink for girls (cards, accents and action buttons). Text colours pass WCAG AA (4.5:1).
export type Gender = 'male' | 'female';
export type GenderTheme = {
  card: string; border: string; stripe: string; soft: string; accent: string; button: string; ring: string;
};
export const genderTheme: Record<Gender, GenderTheme> = {
  male: { card: '#F4F8FE', border: '#D3E3F6', stripe: '#8DB6E6', soft: '#E4EEFB', accent: '#245E9E', button: '#2563A8', ring: '#A9C8EE' },
  female: { card: '#FEF5F8', border: '#F5D5E2', stripe: '#EDA3C1', soft: '#FBE5EE', accent: '#A93565', button: '#C2477A', ring: '#F0B5CC' },
};
export const themeFor = (g?: string | null): GenderTheme | null =>
  g === 'male' || g === 'female' ? genderTheme[g] : null;
export const oppositeGender = (g?: string | null): Gender | null => (g === 'male' ? 'female' : g === 'female' ? 'male' : null);
export const shadow = { boxShadow: '0 1px 2px rgba(16, 24, 40, 0.05), 0 2px 8px rgba(16, 24, 40, 0.04)' } as const;
