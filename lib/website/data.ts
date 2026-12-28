// Data-access boundary for the ZeroTacky public website (`/website`, `/shows`, `/shows/[slug]`, `/gyms`).
// - Uses `readSyncEnv()` + `createSyncClient(env)` so these functions run identically in Server Components
//   and in the browser.
// - When Supabase env vars are present, `listPublicShows` and `getPublicShowBySlug` read publicly listed
//   (`is_public_listed = true`, `is_demo = false`) meets from Supabase.
// - When Supabase env vars are absent, falls back to the in-memory `DEMO_SHOW_RECORDS` fixtures so the
//   offline demo build keeps working with no backend.
// - When Supabase env vars are present, demo fixtures are appended with `isDemoFixture: true` unless
//   `process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS === '0'` (Kurt 10/19: on by default so visitors have shows to click
//   through; every demo row carries the Demo badge and registration is disabled on it).

import type { MeetListingRow } from '../promoter/db';
import { createSyncClient, readSyncEnv, type SyncClient } from '../sync/client';
import type { AthleteRow, DivisionRow, EventRow, ResultRow } from '../sync/mapping';
import { buildShowHistoryEntry, type ShowHistoryEntry, type ShowHistoryRow } from './showHistory';
import type { ReportOrigins } from './meetReport';
import type { ArchiveForProfile } from './archive';
import { EMPTY_PROFILE_LINKS, mapProfileLinks, type ProfileLinks } from './profileLinks';
import { latestServerAt } from '../sync/meetApi';
import {
  DEMO_GYM_LISTINGS,
  DEMO_PERSONAS,
  DEMO_SHOW_RECORDS,
  toPublicShowSummary,
} from './fixtures';
import { mapGymRowToListing, PUBLIC_GYM_COLS, sortListingsForDisplay, type GymRow } from './supabaseGyms';
import { EXTERNAL_SHOW_COLS, externalRowToSummary, isoToday, type ExternalShowRow } from './externalShows';
import { cleanUsernameParam, mapPublicProfileRow, PUBLIC_PROFILE_COLS, sortAthletes, type PublicAthlete, type PublicProfileRow } from './athletes';
import {
  mapMeetBundleToPublicShowRecord,
  type ImportedPlacingRow,
  mapMeetRowToPublicShowSummary,
  PUBLIC_SHOW_MEET_COLS,
  type HostGymRef,
} from './supabaseShows';
import type {
  DemoPersonaProfile,
  PublicShowRecord,
  PublicShowSummary,
  StrongmanGymListing,
} from './types';

export type DataSourceMode = 'demo' | 'live_supabase';

export interface DataResult<T> {
  source: DataSourceMode;
  data: T | null;
  error: string | null;
}

export interface ShowDataOptions {
  mode?: DataSourceMode;
  client?: SyncClient | null;
  includeDemoShows?: boolean;
}

export function shouldIncludeDemoShows(opts?: ShowDataOptions): boolean {
  if (opts?.includeDemoShows !== undefined) return opts.includeDemoShows;
  return process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS !== '0';
}

// Astra R-L3 (10/19): route params arrive already decoded, so a literal "%" (or "100%25") made decodeURIComponent throw
// and the OG image routes answered 500. Decode once, keep the raw text when the escape is malformed, never throw.
export function cleanSlug(slug: string | null | undefined): string {
  const raw = (slug ?? '').trim();
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* malformed escape: compare as typed */ }
  return decoded.trim().toLowerCase();
}

// 026: host gyms for a set of meets, keyed by gym id. One read for the whole list; a gym that left the directory
// (status 'removed') is simply absent, so the show falls back to its typed venue. A failure here must not take the
// shows down with it, so it returns an empty map on error.
async function loadHostGyms(client: SyncClient, meets: Pick<MeetListingRow, 'host_gym_id'>[]): Promise<Map<string, HostGymRef>> {
  const ids = Array.from(new Set(meets.map((m) => m.host_gym_id).filter((id): id is string => Boolean(id))));
  const out = new Map<string, HostGymRef>();
  if (ids.length === 0) return out;
  try {
    const rows = await client.select<Pick<GymRow, 'id' | 'slug' | 'name'>>(
      'gyms',
      `select=id,slug,name&id=in.(${ids.join(',')})&status=in.(unclaimed,claimed)`
    );
    for (const g of rows ?? []) out.set(g.id, { slug: g.slug, name: g.name });
  } catch {
    /* show pages render without the gym link */
  }
  return out;
}

function resolveClient(opts?: ShowDataOptions): SyncClient | null {
  if (opts?.mode === 'demo') return null;
  if (opts?.client !== undefined) return opts.client;
  const env = readSyncEnv();
  return env ? createSyncClient(env) : null;
}

export async function listPublicShows(
  opts: ShowDataOptions = {}
): Promise<DataResult<PublicShowSummary[]>> {
  if (opts.mode === 'demo') {
    return {
      source: 'demo',
      data: DEMO_SHOW_RECORDS.map(toPublicShowSummary),
      error: null,
    };
  }

  const client = resolveClient(opts);
  if (!client) {
    if (opts.mode === 'live_supabase') {
      return {
        source: 'live_supabase',
        data: null,
        error: 'Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY) are not configured.',
      };
    }
    // Astra R-L2 (10/19): a build with demos switched off lists nothing here rather than the fixtures.
    return {
      source: 'demo',
      data: shouldIncludeDemoShows(opts) ? DEMO_SHOW_RECORDS.map(toPublicShowSummary) : [],
      error: null,
    };
  }

  try {
    const meets = await client.select<MeetListingRow>(
      'meets',
      `is_public_listed=eq.true&is_demo=eq.false&select=${PUBLIC_SHOW_MEET_COLS}&order=date.asc.nullslast`
    );

    let liveSummaries: PublicShowSummary[] = [];
    if (meets.length > 0) {
      const idList = meets.map((m) => m.id).join(',');
      const inFilter = `meet_id=in.(${idList})`;
      const [divisions, events, hostGyms] = await Promise.all([
        client.select<DivisionRow>('divisions', `${inFilter}&order=sort_order.asc`),
        client.select<EventRow>('events', `${inFilter}&order=event_number.asc`),
        loadHostGyms(client, meets),
      ]);

      const divsByMeet = new Map<string, DivisionRow[]>();
      for (const d of divisions ?? []) {
        const list = divsByMeet.get(d.meet_id) ?? [];
        list.push(d);
        divsByMeet.set(d.meet_id, list);
      }

      const evsByMeet = new Map<string, EventRow[]>();
      for (const e of events ?? []) {
        const list = evsByMeet.get(e.meet_id) ?? [];
        list.push(e);
        evsByMeet.set(e.meet_id, list);
      }

      liveSummaries = meets.map((m) =>
        mapMeetRowToPublicShowSummary(m, divsByMeet.get(m.id) ?? [], evsByMeet.get(m.id) ?? [], m.host_gym_id ? hostGyms.get(m.host_gym_id) : null)
      );
    }

    // 038: shows registered elsewhere, curated by admins; upcoming only, after the real meets in date order
    try {
      const external = await client.select<ExternalShowRow>(
        'external_shows',
        `status=eq.listed&date=gte.${isoToday()}&select=${EXTERNAL_SHOW_COLS}&order=date.asc`
      );
      if (external && external.length > 0) liveSummaries = [...liveSummaries, ...external.map(externalRowToSummary)];
    } catch { /* the table may not exist on an older database; the meets still list */ }

    if (shouldIncludeDemoShows(opts)) {
      const liveSlugs = new Set(liveSummaries.map((s) => s.slug.toLowerCase()));
      const demoExtras = DEMO_SHOW_RECORDS.filter(
        (d) => !liveSlugs.has(d.slug.toLowerCase())
      ).map((d) => ({ ...toPublicShowSummary(d), isDemoFixture: true }));
      liveSummaries = [...liveSummaries, ...demoExtras];
    }

    return {
      source: 'live_supabase',
      data: liveSummaries,
      error: null,
    };
  } catch (err) {
    return {
      source: 'live_supabase',
      data: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getPublicShowBySlug(
  slug: string,
  opts: ShowDataOptions = {}
): Promise<DataResult<PublicShowRecord>> {
  const slugKey = cleanSlug(slug);
  if (!slugKey) {
    return { source: opts.mode === 'live_supabase' ? 'live_supabase' : 'demo', data: null, error: null };
  }

  if (opts.mode === 'demo') {
    const found = DEMO_SHOW_RECORDS.find((s) => s.slug.toLowerCase() === slugKey) ?? null;
    return { source: 'demo', data: found, error: null };
  }

  const client = resolveClient(opts);
  if (!client) {
    if (opts.mode === 'live_supabase') {
      return {
        source: 'live_supabase',
        data: null,
        error: 'Live Supabase sync is not configured on this build.',
      };
    }
    const found = shouldIncludeDemoShows(opts) ? DEMO_SHOW_RECORDS.find((s) => s.slug.toLowerCase() === slugKey) ?? null : null;
    return { source: 'demo', data: found, error: null };
  }

  try {
    const meets = await client.withSlug(slugKey).select<MeetListingRow>(   // 065: the slug is named, so the 037 case below still reads
      'meets',
      // 037 retention: an unlisted meet whose results were submitted to the federation keeps its show page (the URL
      // in the federation email must stay viewable for 365 days). /shows itself still lists only is_public_listed.
      `slug=eq.${encodeURIComponent(slugKey)}&or=(is_public_listed.eq.true,results_submitted_at.not.is.null)&is_demo=eq.false&select=${PUBLIC_SHOW_MEET_COLS}&limit=1`
    );

    if (!meets || meets.length === 0) {
      if (shouldIncludeDemoShows(opts)) {
        const demoFound = DEMO_SHOW_RECORDS.find((s) => s.slug.toLowerCase() === slugKey) ?? null;
        if (demoFound) {
          return {
            source: 'live_supabase',
            data: { ...demoFound, isDemoFixture: true },
            error: null,
          };
        }
      }
      return { source: 'live_supabase', data: null, error: null };
    }

    const meet = meets[0];
    const q = `meet_id=eq.${meet.id}`;
    const [divisions, events, athletes, results, hostGyms, importedPlacings] = await Promise.all([
      client.select<DivisionRow>('divisions', `${q}&order=sort_order.asc`),
      client.select<EventRow>('events', `${q}&order=event_number.asc`),
      client.select<AthleteRow>('athletes', q),
      client.select<ResultRow>('results', q),
      loadHostGyms(client, [meet]),
      // 053: an adopted archive show carries its published overall places; native meets have no rows here
      meet.imported_from ? client.select<ImportedPlacingRow>('meet_imported_placings', q) : Promise.resolve(null),
    ]);

    const mapped = mapMeetBundleToPublicShowRecord({
      meet,
      divisions: divisions ?? [],
      events: events ?? [],
      athletes: athletes ?? [],
      results: results ?? [],
      latestServerAt: latestServerAt(results ?? []),
      hostGym: meet.host_gym_id ? hostGyms.get(meet.host_gym_id) : null,
      importedPlacings,
    });

    return { source: 'live_supabase', data: mapped, error: null };
  } catch (err) {
    return {
      source: 'live_supabase',
      data: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Gyms (015, 10/20): with a backend the directory is the `gyms` table (Argon rounds, page-verified, unclaimed until the
// owner claims). The fictional fixtures only appear when no backend is configured, so a real directory never mixes
// made-up gyms into real results.
export async function listPublicGyms(opts: ShowDataOptions = {}): Promise<DataResult<StrongmanGymListing[]>> {
  const client = resolveClient(opts);
  if (!client) {
    return { source: 'demo', data: DEMO_GYM_LISTINGS, error: null };
  }
  try {
    const rows = await client.select<GymRow>(
      'gyms',
      `select=${PUBLIC_GYM_COLS}&status=in.(unclaimed,claimed)&order=state.asc,city.asc,name.asc&limit=2000`
    );
    return { source: 'live_supabase', data: sortListingsForDisplay(rows.map(mapGymRowToListing)), error: null };
  } catch (err) {
    return { source: 'live_supabase', data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getPublicGymBySlug(
  slug: string,
  opts: ShowDataOptions = {}
): Promise<DataResult<StrongmanGymListing>> {
  const slugKey = cleanSlug(slug);
  const client = resolveClient(opts);
  if (!client) {
    const found = DEMO_GYM_LISTINGS.find((g) => g.slug.toLowerCase() === slugKey) ?? null;
    return { source: 'demo', data: found, error: null };
  }
  try {
    const rows = await client.select<GymRow>(
      'gyms',
      `select=${PUBLIC_GYM_COLS}&slug=eq.${encodeURIComponent(slugKey)}&status=in.(unclaimed,claimed)&limit=1`
    );
    return { source: 'live_supabase', data: rows.length ? mapGymRowToListing(rows[0]) : null, error: null };
  } catch (err) {
    return { source: 'live_supabase', data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

// Athletes (020, 10/21): the zt_public_profiles view holds only opted-in rows. No demo fixtures on purpose; a build
// without a backend shows an empty directory rather than invented people.
export async function listPublicAthletes(opts: ShowDataOptions = {}): Promise<DataResult<PublicAthlete[]>> {
  const client = resolveClient(opts);
  if (!client) {
    return { source: 'demo', data: [], error: null };
  }
  const base = readSyncEnv()?.url ?? null;
  try {
    const rows = await client.select<PublicProfileRow>(
      'zt_public_profiles',
      `select=${PUBLIC_PROFILE_COLS}&order=display_name.asc,username.asc&limit=2000`
    );
    return { source: 'live_supabase', data: sortAthletes(rows.map((r) => mapPublicProfileRow(r, base))), error: null };
  } catch (err) {
    return { source: 'live_supabase', data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getPublicAthleteByUsername(
  username: string,
  opts: ShowDataOptions = {}
): Promise<DataResult<PublicAthlete>> {
  const key = cleanUsernameParam(username);
  const client = resolveClient(opts);
  if (!client) {
    return { source: 'demo', data: null, error: null };
  }
  if (!key) {
    return { source: 'live_supabase', data: null, error: null };
  }
  const base = readSyncEnv()?.url ?? null;
  try {
    const rows = await client.select<PublicProfileRow>(
      'zt_public_profiles',
      `select=${PUBLIC_PROFILE_COLS}&username=eq.${encodeURIComponent(key)}&limit=1`
    );
    return { source: 'live_supabase', data: rows.length ? mapPublicProfileRow(rows[0], base) : null, error: null };
  } catch (err) {
    return { source: 'live_supabase', data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

// Profile cross-links (029, 10/27): home gym, shows run, gyms owned. Empty for unknown or private usernames.
export async function getProfileLinks(username: string, opts: ShowDataOptions = {}): Promise<DataResult<ProfileLinks>> {
  const key = cleanUsernameParam(username);
  const client = resolveClient(opts);
  if (!client) return { source: 'demo', data: EMPTY_PROFILE_LINKS, error: null };
  if (!key) return { source: 'live_supabase', data: EMPTY_PROFILE_LINKS, error: null };
  try {
    const raw = await client.rpc<unknown>('zt_profile_links', { p_username: key });
    return { source: 'live_supabase', data: mapProfileLinks(raw), error: null };
  } catch (err) {
    return { source: 'live_supabase', data: EMPTY_PROFILE_LINKS, error: err instanceof Error ? err.message : String(err) };
  }
}

// Show history (023, 10/26): Final, non-demo shows a public profile competed in, with the placing computed from the
// public meet data by the board's engine. Empty for unknown or private usernames; a meet whose data fails to load
// is dropped rather than failing the page.
export async function getAthleteShowHistory(
  username: string,
  opts: ShowDataOptions = {}
): Promise<DataResult<ShowHistoryEntry[]>> {
  const key = cleanUsernameParam(username);
  const client = resolveClient(opts);
  if (!client) return { source: 'demo', data: [], error: null };
  if (!key) return { source: 'live_supabase', data: [], error: null };
  try {
    const rows = (await client.rpc<ShowHistoryRow[] | null>('zt_athlete_show_history', { p_username: key })) ?? [];
    const entries = await Promise.all(
      rows.map(async (row) => {
        try {
          const q = `meet_id=eq.${row.meet_id}`;
          const [meets, divisions, events, athletes, results] = await Promise.all([
            client.withSlug(row.slug).select<MeetListingRow>('meets', `id=eq.${row.meet_id}&select=${PUBLIC_SHOW_MEET_COLS}&limit=1`),   // 065: a finished meet may be unlisted
            client.select<DivisionRow>('divisions', `${q}&order=sort_order.asc`),
            client.select<EventRow>('events', `${q}&order=event_number.asc`),
            client.select<AthleteRow>('athletes', q),
            client.select<ResultRow>('results', q),
          ]);
          if (!meets?.length) return null;
          return buildShowHistoryEntry(row, { meet: meets[0], divisions: divisions ?? [], events: events ?? [], athletes: athletes ?? [], results: results ?? [] });
        } catch {
          return null;
        }
      })
    );
    return { source: 'live_supabase', data: entries.filter((e): e is ShowHistoryEntry => e !== null), error: null };
  } catch (err) {
    return { source: 'live_supabase', data: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// 049 (#19): where a show's field came from, counts only. Demo mode and fixtures have no links: null (the report omits
// the block). Any failure is also null; the rest of the report does not depend on it.
export async function getMeetReportOrigins(meetId: string, opts: ShowDataOptions = {}): Promise<ReportOrigins | null> {
  const client = resolveClient(opts);
  if (!client || !/^[0-9a-f-]{36}$/i.test(meetId)) return null;
  try {
    const row = await client.rpc<ReportOrigins | null>('zt_meet_report_origins', { p_meet_id: meetId });
    if (!row) return null;
    return { linked: row.linked ?? 0, public: row.public ?? 0, homeGyms: (row.homeGyms ?? []).map((g) => ({ name: g.name, slug: g.slug ?? null, n: g.n })) };
  } catch {
    return null;
  }
}

// #11 (11/9): archive competitions attached to a public profile through approved archive_links. Empty for demo
// personas, missing client or any error; the page simply shows no archive section.
export async function getArchiveForUsername(username: string, opts: ShowDataOptions = {}): Promise<ArchiveForProfile> {
  const empty: ArchiveForProfile = { keys: [], competitions: [] };
  const client = resolveClient(opts);
  const u = cleanUsernameParam(username);
  if (!client || !u) return empty;
  try {
    const row = await client.rpc<ArchiveForProfile | null>('zt_archive_for_username', { p_username: u });
    if (!row) return empty;
    return { keys: row.keys ?? [], competitions: row.competitions ?? [] };
  } catch {
    return empty;
  }
}

export function listDemoPersonas(): DemoPersonaProfile[] {
  return DEMO_PERSONAS;
}

// /m/<slug> for a demo fixture (Kurt 10/19): the public scoreboard renders the fixture's state read-only so
// visitors can see a live and a completed board without a server meet. null when demos are off or no match.
export function getDemoScoreboardState(slug: string): PublicShowRecord | null {
  if (!shouldIncludeDemoShows()) return null;
  const clean = cleanSlug(slug);
  return DEMO_SHOW_RECORDS.find((s) => s.slug.toLowerCase() === clean) ?? null;
}

// Server-side name and badge for /m/<slug> metadata and share cards (Astra R-M6, 10/19). A real meet that owns the slug
// wins; a demo fixture is used only when no server meet has it (or the server cannot be asked). The board itself already
// loads the real meet in the browser; this keeps the title and OG image telling the same story.
export interface ScoreboardMeta {
  name: string;
  badge: 'DEMO' | 'LIVE';
  source: 'live_supabase' | 'demo' | 'none';
}
export async function getScoreboardMeta(slug: string, opts: ShowDataOptions = {}): Promise<ScoreboardMeta | null> {
  const slugKey = cleanSlug(slug);
  if (!slugKey) return null;
  const client = resolveClient(opts);
  if (client) {
    try {
      const rows = await client.withSlug(slugKey).select<{ name: string; is_demo: boolean }>(
        'meets',
        `slug=eq.${encodeURIComponent(slugKey)}&select=name,is_demo&limit=1`
      );
      if (rows && rows.length > 0) {
        return { name: rows[0].name, badge: rows[0].is_demo ? 'DEMO' : 'LIVE', source: 'live_supabase' };
      }
    } catch { /* fall through to the fixture; the client-side board reports server errors itself */ }
  }
  const demo = shouldIncludeDemoShows(opts) ? DEMO_SHOW_RECORDS.find((s) => s.slug.toLowerCase() === slugKey) ?? null : null;
  return demo ? { name: demo.name, badge: 'DEMO', source: 'demo' } : null;
}

