import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User, Session } from '@supabase/supabase-js';

// Declare Clarity on window so TypeScript doesn't complain
declare global {
  interface Window {
    clarity?: (...args: unknown[]) => void;
  }
}

/** Tell Microsoft Clarity who the current user is */
function identifyForClarity(user: User) {
  if (typeof window.clarity === 'function') {
    window.clarity('identify', user.id, null, null, user.email);
  }
}

/** JSON comparison that is cheap enough for the small metadata objects on a user. */
function sameJson(a: unknown, b: unknown) {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

/**
 * True when two auth users describe the same account with the same visible data.
 * supabase-js emits SIGNED_IN on every tab refocus and TOKEN_REFRESHED about hourly,
 * each with a freshly parsed user object. Keeping the previous object in that case
 * stops every `[user]` effect in the app from re-running for nothing.
 */
function isSameUser(a: User, b: User) {
  return (
    a.id === b.id &&
    a.email === b.email &&
    a.phone === b.phone &&
    a.email_confirmed_at === b.email_confirmed_at &&
    sameJson(a.user_metadata, b.user_metadata) &&
    sameJson(a.app_metadata, b.app_metadata)
  );
}

function keepIfSame(prev: User | null, next: User | null): User | null {
  if (prev && next && isSameUser(prev, next)) return prev;
  return next;
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, newSession) => {
        setSession(newSession);
        setUser((prev) => keepIfSame(prev, newSession?.user ?? null));
        setLoading(false);

        if (newSession?.user) {
          // Link this browser session to the real user in Clarity
          identifyForClarity(newSession.user);

          // Sync display name & avatar from Google metadata to profiles
          const meta = newSession.user.user_metadata;
          const fullName = meta?.full_name || meta?.name || null;
          const avatar = meta?.avatar_url || meta?.picture || null;
          setDisplayName(fullName || newSession.user.email || null);
          setAvatarUrl(avatar);

          // Update profile in background (don't block)
          setTimeout(() => {
            supabase
              .from('profiles')
              .update({
                display_name: fullName || newSession.user.email || null,
                avatar_url: avatar,
              })
              .eq('id', newSession.user.id)
              .then();
          }, 0);
        } else {
          setDisplayName(null);
          setAvatarUrl(null);
        }
      }
    );

    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      setSession(initialSession);
      setUser((prev) => keepIfSame(prev, initialSession?.user ?? null));
      if (initialSession?.user) {
        // Identify returning user in Clarity on page load
        identifyForClarity(initialSession.user);

        const meta = initialSession.user.user_metadata;
        const fullName = meta?.full_name || meta?.name || null;
        const avatar = meta?.avatar_url || meta?.picture || null;
        setDisplayName(fullName || initialSession.user.email || null);
        setAvatarUrl(avatar);
      }
      setLoading(false);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signInWithGoogle = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + '/onboarding' },
    });
    if (error) throw error;
  };

  const signInWithEmail = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  };

  const signUpWithEmail = async (email: string, password: string) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin + '/onboarding' },
    });
    if (error) throw error;
  };

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  };

  return {
    user,
    session,
    loading,
    displayName,
    avatarUrl,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signOut,
  };
}
