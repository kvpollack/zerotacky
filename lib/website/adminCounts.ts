// UI group E (12/2, part 2 audit S21 and S9): how many items wait in each admin queue. One reader for the admin band
// across /website/admin/* and the admin row of the account hub. Each count comes from the queue's own RPC (all three
// are admin-gated on the server); a queue that cannot be read prints no number rather than a zero.
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAdminClaims } from './myGym';
import { fetchAdminArchiveLinks } from './archive';

export type AdminQueueId = 'claims' | 'shows' | 'archive';
export type AdminCounts = Record<AdminQueueId, number | null>;
export const ADMIN_QUEUES: ReadonlyArray<{ id: AdminQueueId; label: string; title: string; href: string }> = [
  { id: 'claims', label: 'Claims', title: 'Gym claims queue', href: '/website/admin/claims' },
  { id: 'shows', label: 'Shows', title: 'Show listings queue', href: '/website/admin/shows' },
  { id: 'archive', label: 'Archive', title: 'Archive name requests', href: '/website/admin/archive' },
];

export async function fetchAdminCounts(sb: SupabaseClient): Promise<AdminCounts> {
  const quiet = async (fn: () => Promise<number>): Promise<number | null> => { try { return await fn(); } catch { return null; } };
  const [claims, shows, archive] = await Promise.all([
    quiet(async () => (await fetchAdminClaims(sb)).length),
    quiet(async () => {
      const { data, error } = await sb.rpc('zt_admin_external_shows');
      if (error) throw error;
      return ((data ?? []) as Array<{ status: string }>).filter((r) => r.status === 'pending').length;
    }),
    quiet(async () => (await fetchAdminArchiveLinks(sb)).length),
  ]);
  return { claims, shows, archive };
}
