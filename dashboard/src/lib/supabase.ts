import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  SUPABASE_CONFIGURED,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from "../config";

/**
 * Supabase is used only for the admin email/password login.  Session
 * persistence is handled by the auth provider so a user token and an admin
 * session never linger at the same time.
 */
export const supabase: SupabaseClient | null = SUPABASE_CONFIGURED
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;
