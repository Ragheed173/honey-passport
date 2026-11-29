import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createClient } from '@supabase/supabase-js';
import type { Session } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const client = url && key ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
}) : undefined;

type SessionState = { status: 'loading' } | { status: 'unconfigured' } |
  { status: 'ready'; session: Session | null };
const SessionContext = createContext<SessionState | null>(null);

export function StaffSession({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(client ? { status: 'loading' } : { status: 'unconfigured' });
  useEffect(() => {
    if (!client) return;
    const { data: { subscription } } = client.auth.onAuthStateChange((_, session) => {
      setState({ status: 'ready', session });
    });
    return () => subscription.unsubscribe();
  }, []);
  return <SessionContext.Provider value={state}>{children}</SessionContext.Provider>;
}

export function useStaffSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Staff route outside StaffSession');
  return session;
}

export async function signIn(email: string, password: string) {
  if (!client) throw new Error('Auth not configured');
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  if (!client) return;
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
