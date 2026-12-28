// 051 meet transfers (Kurt 11/9): request/accept handoff of a meet to another account by @username. 064 (security audit
// SEC-02): the sender leaves the meet on acceptance unless the new owner keeps them as an admin, and a departure
// replaces the join code and admin PIN. Thin wrappers over the RPCs; shapes mirror zt_transfer_json / zt_meet_members.
import type { SupabaseClient } from '@supabase/supabase-js';

export type TransferStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
export interface TransferParty { username: string | null; displayName: string | null }
export interface MeetTransfer {
  id: string;
  meetId: string;
  status: TransferStatus;
  createdAt: string;
  decidedAt: string | null;
  meet: { name: string; slug: string; date: string | null; athletes: number } | null;
  from: TransferParty | null;
  to: TransferParty | null;
  mine: boolean;
  forMe: boolean;
}
export interface MyTransfers { incoming: MeetTransfer[]; outgoing: MeetTransfer[]; settled: MeetTransfer[] }
export interface TransferState { isOwner: boolean; owner: TransferParty | null; pending: MeetTransfer | null }

export const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = {
  pending: 'Waiting on their answer',
  accepted: 'Accepted',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

export function partyLabel(p: TransferParty | null | undefined): string {
  if (!p) return 'an account';
  if (p.username && p.displayName) return `${p.displayName} (@${p.username})`;
  return p.username ? `@${p.username}` : p.displayName ?? 'an account';
}

/** "@Jess_Test " -> "jess_test"; empty when nothing usable was typed. */
export function cleanTransferUsername(raw: string): string {
  return raw.trim().replace(/^@/, '').toLowerCase();
}

function rpcErr(e: unknown): string {
  return e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
}

export async function fetchTransferState(sb: SupabaseClient, meetId: string): Promise<TransferState | null> {
  const { data, error } = await sb.rpc('zt_meet_transfer_state', { p_meet_id: meetId });
  if (error) throw new Error(rpcErr(error));
  return (data as TransferState | null) ?? null;
}
export async function requestTransfer(sb: SupabaseClient, meetId: string, username: string): Promise<MeetTransfer> {
  const { data, error } = await sb.rpc('zt_request_meet_transfer', { p_meet_id: meetId, p_username: cleanTransferUsername(username) });
  if (error) throw new Error(rpcErr(error));
  return data as MeetTransfer;
}
export async function cancelTransfer(sb: SupabaseClient, id: string): Promise<MeetTransfer> {
  const { data, error } = await sb.rpc('zt_cancel_meet_transfer', { p_id: id });
  if (error) throw new Error(rpcErr(error));
  return data as MeetTransfer;
}
export async function respondTransfer(sb: SupabaseClient, id: string, accept: boolean, keepPreviousOwner = false): Promise<MeetTransfer> {
  const { data, error } = await sb.rpc('zt_respond_meet_transfer', { p_id: id, p_accept: accept, p_keep_previous_owner: accept && keepPreviousOwner });
  if (error) throw new Error(rpcErr(error));
  return data as MeetTransfer;
}
export async function fetchMyTransfers(sb: SupabaseClient): Promise<MyTransfers> {
  const { data, error } = await sb.rpc('zt_my_meet_transfers');
  if (error) throw new Error(rpcErr(error));
  const d = (data ?? {}) as Partial<MyTransfers>;
  return { incoming: d.incoming ?? [], outgoing: d.outgoing ?? [], settled: d.settled ?? [] };
}

// ---- 064: who is on a meet, and removing them ----
export interface MeetMember { userId: string; role: 'owner' | 'admin'; username: string | null; displayName: string | null; isMe: boolean }

/** Members of a meet, owner first. Empty for an account that is not on the meet. */
export async function fetchMeetMembers(sb: SupabaseClient, meetId: string): Promise<MeetMember[]> {
  const { data, error } = await sb.rpc('zt_meet_members', { p_meet_id: meetId });
  if (error) throw new Error(rpcErr(error));
  return (data ?? []) as MeetMember[];
}
/** The owner removes an admin, or an admin leaves. The server replaces the meet's join code and admin PIN. */
export async function removeMeetMember(sb: SupabaseClient, meetId: string, userId: string): Promise<void> {
  const { error } = await sb.rpc('zt_remove_meet_member', { p_meet_id: meetId, p_user_id: userId });
  if (error) throw new Error(rpcErr(error));
}

export const SECRETS_REPLACED_NOTE = 'This meet has a new join code and admin PIN. Give them to your meet-day phones from the Meet Day and Setup tabs.';
