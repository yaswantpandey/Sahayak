import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { api } from './api.ts';

let clientPromise: Promise<SupabaseClient> | null = null;

/**
 * The hosted application uses one auth client per browser tab.
 * sessionStorage restores login after refresh without sharing the
 * refresh token across unrelated tabs or browser restarts.
 */
export function getHostedSupabaseClient(): Promise<SupabaseClient> {
  if (!clientPromise) {
    clientPromise = api.getAuthConfig().then((config) => {
      if (!config.supabaseConfigured || !config.supabaseUrl || !config.publishableKey) {
        throw new Error('Supabase authentication is not configured.');
      }
      if (typeof window === 'undefined') {
        throw new Error('Hosted Supabase client is browser-only.');
      }
      return createClient(config.supabaseUrl, config.publishableKey, {
        auth: {
          storage: window.sessionStorage,
          storageKey: 'sahayak-hosted-auth-v1',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      });
    }).catch((error: unknown) => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

export async function signOutHosted(): Promise<void> {
  const client = await getHostedSupabaseClient();
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
