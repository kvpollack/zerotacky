// Meet-level operations on top of the PostgREST client. Pure except for the network.
import type { AppState, Result, MeetUnits } from '../types';
import type { SyncClient } from './client';
import { stateToRows, rowsToState, rowToResult, rowToAthlete, resultToRow, athleteToRow } from './mapping';
import type { MeetRow, DivisionRow, EventRow, AthleteRow, ResultRow, PublishExtra } from './mapping';
import { parseTheme, type ZtTheme } from '../website/theme';
import { httpsUrlOk, parseSponsors, type MeetSponsor } from '../website/extras';

export interface LiveStateRow {
  meet_id: string;
  station: string;
  current_event_id: string | null;
  current_division_id: string | null;
  current_athlete_id: string | null;
  lane2_athlete_id: string | null;
  updated_at: string;
  updated_by: string | null;
}

// 036: one row per meet telling the venue TV which sheet to draw and whether the room is dark.
export interface TvControlRow {
  meet_id: string;
  sheet: 'a' | 'b';
  mode: 'home' | 'dark';
  updated_at: string;
  updated_by: string | null;
}

export interface RemoteMeet {
  state: AppState;
  slug: string;
  joinCode?: string;       // only present when fetched via join code (zt_meet_by_join_code); the column is not
                           // readable through the public select, nor is admin_pin
  stations: MeetRow['stations'];
  isDemo: boolean;
  competitionStatus: string | null;   // meets.competition_status; the board shows Final and drops Up Now once completed (Astra DR-02)
  resultsStatus: string | null;
  latestServerAt: string | null;   // max results.server_at seen; starting pull watermark
  updatedAt: string | null;        // meets.updated_at; config watermark (see pullChanges / fetchMeetConfig)
  theme?: ZtTheme | null;          // 030: the show's colours for the public board (not the scorer phones)
  venue?: { facilityName?: string; city?: string; state?: string } | null;   // listing venue (005); the TV title block
  federation?: string | null;
  hostGymId?: string | null;       // the CLIENT cell on the TV reads the gym's name
  sponsors?: MeetSponsor[] | null; // 046 (#14): sponsor strip on the TV idle sheet and the phone board footer
  livestreamUrl?: string | null;   // 046 (#17): Watch live link in the phone board footer
}

// What a linked judge phone needs when the admin republishes: meet settings + divisions + events.
export interface MeetConfig { meet: AppState['meet']; divisions: AppState['divisions']; events: AppState['events']; updatedAt: string | null }

// Public columns only (join_code and admin_pin are revoked from anon in the schema).
const MEET_COLS = 'id,slug,name,date,run_order_method,tiebreaker_rule,available_plates,collar_weight_per_pair,stations,is_demo,competition_status,results_status,updated_at,theme,venue,federation,host_gym_id,sponsors,livestream_url,division_format,units';

export function latestServerAt(rows: { server_at?: string }[]): string | null {
  let m: string | null = null;
  for (const r of rows) if (r.server_at && (!m || r.server_at > m)) m = r.server_at;
  return m;
}

async function fetchChildren(client: SyncClient, meetId: string) {
  const q = `meet_id=eq.${meetId}`;
  const [divisions, events, athletes, results] = await Promise.all([
    client.select<DivisionRow>('divisions', `${q}&order=sort_order.asc`),
    client.select<EventRow>('events', `${q}&order=event_number.asc`),
    client.select<AthleteRow>('athletes', q),
    client.select<ResultRow>('results', q),
  ]);
  return { divisions, events, athletes, results };
}

function toRemoteMeet(meet: MeetRow, kids: Awaited<ReturnType<typeof fetchChildren>>): RemoteMeet {
  return {
    state: rowsToState({ meet, ...kids }),
    slug: meet.slug,
    joinCode: meet.join_code,
    stations: meet.stations,
    isDemo: meet.is_demo,
    // lifecycle columns ride along in MEET_COLS; typed loosely here because lib/promoter/db.ts narrows them (DR-02)
    competitionStatus: (meet as { competition_status?: string | null }).competition_status ?? null,
    resultsStatus: (meet as { results_status?: string | null }).results_status ?? null,
    latestServerAt: latestServerAt(kids.results),
    updatedAt: meet.updated_at ?? null,
    theme: parseTheme((meet as { theme?: unknown }).theme),
    venue: (meet as { venue?: RemoteMeet['venue'] }).venue ?? null,
    federation: (meet as { federation?: string | null }).federation ?? null,
    hostGymId: (meet as { host_gym_id?: string | null }).host_gym_id ?? null,
    sponsors: parseSponsors((meet as { sponsors?: unknown }).sponsors),
    livestreamUrl: ((u) => (httpsUrlOk(u) ? u : null))((meet as { livestream_url?: unknown }).livestream_url),
  };
}

export async function fetchMeetBySlug(client: SyncClient, slug: string): Promise<RemoteMeet | null> {
  const meets = await client.select<MeetRow>('meets', `slug=eq.${encodeURIComponent(slug)}&select=${MEET_COLS}&limit=1`);
  if (meets.length === 0) return null;
  return toRemoteMeet(meets[0], await fetchChildren(client, meets[0].id));
}

// Join code -> full meet row (incl. join_code; admin_pin is null since 007) via a security-definer RPC, so the codes
// never travel in a public select. Returns null for an unknown code.
export async function fetchMeetByJoinCode(client: SyncClient, code: string): Promise<RemoteMeet | null> {
  const meet = await client.rpc<MeetRow | null>('zt_meet_by_join_code', { p_code: code.trim().toUpperCase() });
  if (!meet || !meet.id) return null;
  return toRemoteMeet(meet, await fetchChildren(client, meet.id));
}

// Publish the full meet (promoter/admin phone). Goes through the zt_publish_meet RPC, which identifies the caller
// server-side from the client's access token (auth.uid(); 024 retired the legacy publish key), upserts meet +
// divisions + events + athletes (authoritative: stale children are removed) and merges results last-writer-wins.
// Returns the remote meet id and its join code.
export async function publishMeet(client: SyncClient, state: AppState, extra: PublishExtra): Promise<{ id: string; joinCode: string; updatedAt: string | null }> {
  const rows = stateToRows(state, extra);
  const out = await client.rpc<{ id: string; join_code: string; updated_at?: string | null }>('zt_publish_meet', {
    p_meet: rows.meet,
    p_divisions: rows.divisions,
    p_events: rows.events,
    p_athletes: rows.athletes,
    p_results: rows.results,
  });
  return { id: out.id, joinCode: out.join_code, updatedAt: out.updated_at ?? null };   // 061 returns the new config stamp
}

// 007: a joined phone verifies the admin PIN server-side (throttled per join code). Older servers (main) still return
// admin_pin from the join RPC and have no such function; the caller falls back to the local compare then.
// 011: a correct PIN returns a grant token (the phone sends it as x-zt-grant on every write); a wrong one returns null.
export async function checkAdminPin(client: SyncClient, joinCode: string, pin: string, deviceId: string | null = null): Promise<string | null> {
  const out = await client.rpc<string | null>('zt_check_admin_pin', { p_code: joinCode, p_pin: pin, p_device_id: deviceId });
  return typeof out === 'string' && out.length > 0 ? out : null;
}

export async function revokeGrant(client: SyncClient, token: string): Promise<void> {
  await client.rpc('zt_revoke_grant', { p_token: token });
}

const CHILD_KEY = 'meet_id,id';

export async function pushResults(client: SyncClient, meetId: string, results: Result[], deviceId: string, units?: MeetUnits): Promise<void> {
  if (results.length === 0) return;
  await client.upsert('results', results.map((r) => resultToRow(r, meetId, deviceId, units)) as unknown as Record<string, unknown>[], CHILD_KEY);
}

export async function pushAthletes(client: SyncClient, meetId: string, athletes: AppState['athletes']): Promise<void> {
  if (athletes.length === 0) return;
  await client.upsert('athletes', athletes.map((a) => athleteToRow(a, meetId)) as unknown as Record<string, unknown>[], CHILD_KEY);
}

// Incremental pull: results written since `sinceIso` by the server clock (server_at, inclusive: a row that
// shares the watermark's timestamp is re-read rather than missed; mergeResults makes that a no-op), plus the
// full athlete list (small). Client-stamped updated_at is only used for last-writer-wins.
export async function pullChanges(client: SyncClient, meetId: string, sinceIso: string | null) {
  const q = `meet_id=eq.${meetId}` + (sinceIso ? `&server_at=gte.${encodeURIComponent(sinceIso)}` : '');
  const [resultRows, athleteRows, meetRows] = await Promise.all([
    client.select<ResultRow>('results', `${q}&order=server_at.asc`),
    client.select<AthleteRow>('athletes', `meet_id=eq.${meetId}`),
    client.select<{ updated_at: string; competition_status?: string | null; results_status?: string | null }>('meets', `id=eq.${meetId}&select=updated_at,competition_status,results_status&limit=1`),
  ]);
  const results = resultRows.map(rowToResult);
  const latestIso = latestServerAt(resultRows) ?? sinceIso;
  return {
    results, athletes: athleteRows.map(rowToAthlete), latestIso, meetUpdatedAt: meetRows[0]?.updated_at ?? null,
    competitionStatus: meetRows[0]?.competition_status ?? null, resultsStatus: meetRows[0]?.results_status ?? null,
  };
}

// Full config re-read after pullChanges reports a newer meets.updated_at (admin republished weights, events,
// stations...). Public columns only, so admin_pin is absent: callers keep the local one.
export async function fetchMeetConfig(client: SyncClient, meetId: string): Promise<MeetConfig | null> {
  const [meets, divisions, events] = await Promise.all([
    client.select<MeetRow>('meets', `id=eq.${meetId}&select=${MEET_COLS}&limit=1`),
    client.select<DivisionRow>('divisions', `meet_id=eq.${meetId}&order=sort_order.asc`),
    client.select<EventRow>('events', `meet_id=eq.${meetId}&order=event_number.asc`),
  ]);
  if (meets.length === 0) return null;
  const st = rowsToState({ meet: meets[0], divisions, events, athletes: [], results: [] });
  return { meet: st.meet, divisions: st.divisions, events: st.events, updatedAt: meets[0].updated_at ?? null };
}

export async function setLiveState(client: SyncClient, row: Omit<LiveStateRow, 'updated_at'>): Promise<void> {
  await client.upsert('live_state', [{ ...row, updated_at: new Date().toISOString() } as unknown as Record<string, unknown>], 'meet_id,station');
}

export async function getLiveState(client: SyncClient, meetId: string): Promise<LiveStateRow[]> {
  return client.select<LiveStateRow>('live_state', `meet_id=eq.${meetId}`);
}

// 036 tv_control: null when the scorer has never set it (the TV then falls back to its link's ?sheet= / ?mode=).
// A server without the table (main before 036) answers 404; the TV treats that as "no row" too.
export async function getTvControl(client: SyncClient, meetId: string): Promise<TvControlRow | null> {
  try {
    const rows = await client.select<TvControlRow>('tv_control', `meet_id=eq.${meetId}&limit=1`);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

/** The same row for the scorer's Control tab (UI group B, 11/30), which has to tell "no row yet" from "could not ask":
 *  an empty answer or a 404 (a server before 036) is null, any other failure is thrown. The TV keeps `getTvControl`,
 *  where a failed read rightly falls back to the link's own sheet. */
export async function readTvControlStrict(client: SyncClient, meetId: string): Promise<TvControlRow | null> {
  try {
    const rows = await client.select<TvControlRow>('tv_control', `meet_id=eq.${meetId}&limit=1`);
    return rows[0] ?? null;
  } catch (e) {
    if ((e as { status?: number } | null)?.status === 404) return null;
    throw e;
  }
}

export async function setTvControl(client: SyncClient, row: Omit<TvControlRow, 'updated_at'>): Promise<void> {
  await client.upsert('tv_control', [{ ...row, updated_at: new Date().toISOString() } as unknown as Record<string, unknown>], 'meet_id');
}

/** Public gym name for the TV's CLIENT cell; null when unknown. */
export async function getGymName(client: SyncClient, gymId: string): Promise<string | null> {
  try {
    const rows = await client.select<{ name: string }>('gyms', `id=eq.${gymId}&select=name&limit=1`);
    return rows[0]?.name ?? null;
  } catch {
    return null;
  }
}
