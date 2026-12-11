import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Lazy, shared service-role client for the transactions engine
// (cron sync, OAuth token refresh, movement recording). Mirrors
// src/lib/automations/admin-client.ts. Service role bypasses RLS;
// every query still filters by account_id explicitly.
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}
