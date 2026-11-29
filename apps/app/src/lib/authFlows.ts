import { Platform } from 'react-native';
import type { TKey } from './i18n';
import { otpErrorKey } from './phone';
import { emailRedirectTo, supabase } from './supabase';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD = 8;

// Supabase auth error -> translation key shown to the member.
export function authErrorKey(err: { message?: string; status?: number; code?: string }): TKey {
  const m = (err.message ?? '').toLowerCase();
  if (err.code === 'invalid_credentials' || m.includes('invalid login credentials')) return 'wrongPassword';
  if (err.code === 'email_not_confirmed' || m.includes('email not confirmed')) return 'emailNotConfirmed';
  if (err.code === 'user_already_exists' || m.includes('already registered')) return 'alreadyRegistered';
  if (err.code === 'weak_password' || m.includes('password should be')) return 'passwordTooShort';
  return otpErrorKey(err);
}

export async function signInWithPassword(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
}

// Returns 'confirm' when a confirmation email was sent, 'exists' if the email is taken, 'session' if signed in directly.
export async function signUpWithPassword(email: string, password: string) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim().toLowerCase(), password, options: { emailRedirectTo },
  });
  if (error) return { error };
  // Supabase hides whether an email exists: an existing account comes back with no identities.
  if (data.user && (data.user.identities?.length ?? 0) === 0) return { result: 'exists' as const };
  return { result: data.session ? ('session' as const) : ('confirm' as const) };
}

export async function sendPasswordReset(email: string) {
  const redirectTo = Platform.OS === 'web' && typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined;
  return supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
}

// Web: full-page redirect to Google and back; the session arrives in the URL.
export async function signInWithGoogle() {
  return supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: emailRedirectTo } });
}
