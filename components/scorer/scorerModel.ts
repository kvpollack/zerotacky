// Pure helpers for the Phase 5 scorer shell (no React): which nav tabs a role sees, the SHEET cell of the title
// block for each tab, the station chips, and the TV control state the live screen shows. Tested in test/scorer.test.mjs.
import type { Division, EventDef, Meet, Station } from '@/lib/types';

export type Tab = 'judge' | 'pitcrew' | 'standings' | 'control' | 'setup';
export type RoleLock = 'admin' | 'judge' | 'pitcrew' | 'spectator';

export type NavTab = { id: Tab; label: string; glyph: string };

const ROLES: Record<Tab, RoleLock[]> = {
  judge: ['admin', 'judge'],
  pitcrew: ['admin', 'pitcrew', 'judge', 'spectator'],
  standings: ['admin', 'judge', 'pitcrew', 'spectator'],
  control: ['admin'],
  setup: ['admin'],
};

/** The bottom strip, in order, filtered by role. Spectators see the floor view as "Next Up" (Kurt 10/19). Control
 *  (the phone role lock, the TV board, Publish) is the promoter's alone: it used to sit on top of Pit Crew, where a
 *  pit phone left at admin showed the keys (UI group B, 11/30, part 2 S31). */
export function navTabs(role: RoleLock): NavTab[] {
  const all: NavTab[] = [
    { id: 'judge', label: 'Judge Pad', glyph: '\u25A1' },
    { id: 'pitcrew', label: role === 'spectator' ? 'Next Up' : 'Pit Crew', glyph: '\u25B6' },
    { id: 'standings', label: 'Standings', glyph: '\u2261' },
    { id: 'control', label: 'Control', glyph: '\u25CE' },
    { id: 'setup', label: 'Meet Setup', glyph: '\u2630' },
  ];
  return all.filter((t) => ROLES[t.id].includes(role));
}

export const SETUP_SECTIONS = [
  { id: 'meet', n: 1, label: 'Meet Details & Rules', short: 'Details' },
  { id: 'divisions', n: 2, label: 'Divisions', short: 'Divs' },
  { id: 'events', n: 3, label: 'Events', short: 'Events' },
  { id: 'stations', n: 4, label: 'Stations & Floor Plan', short: 'Stations' },
  { id: 'athletes', n: 5, label: 'Athletes', short: 'Athletes' },
  { id: 'meets', n: 6, label: 'Meets, Demo Presets & Readiness Check', short: 'Meets' },
] as const;
export type SetupSectionId = (typeof SETUP_SECTIONS)[number]['id'];

/** SHEET cell of the title block. */
export function sheetLabel(tab: Tab, opts: { event?: EventDef | null; eventCount?: number; setupSection?: SetupSectionId }): string {
  switch (tab) {
    case 'judge':
    case 'pitcrew':
    case 'control':
      return opts.event ? `E${opts.event.eventNumber}${opts.eventCount ? ` of ${opts.eventCount}` : ''}` : 'No event';
    case 'standings':
      return 'Standings';
    case 'setup': {
      const s = SETUP_SECTIONS.find((x) => x.id === opts.setupSection);
      return `Setup ${s ? s.n : 1} of ${SETUP_SECTIONS.length}`;
    }
  }
}

/** Station chips: the meet's stations (or the two defaults) plus All. Mirrors the old Header. */
export function stationChips(meet: Pick<Meet, 'stations'>): Array<{ id: string; label: string }> {
  const stations: Station[] =
    Array.isArray(meet.stations) && meet.stations.length > 0
      ? meet.stations
      : [{ id: 'A', label: 'Station 1' } as Station, { id: 'B', label: 'Station 2' } as Station];
  return [...stations.map((s) => ({ id: s.id, label: s.label })), { id: 'ALL', label: 'All' }];
}

/** Division option text: the station in brackets, the way the old picker read. */
export function divisionOption(d: Division, stations: Array<{ id: string; label: string }>): string {
  const st = stations.find((s) => s.id === d.flight);
  return `[${st ? st.label : `Unassigned (${d.flight})`}] ${d.name}`;
}

export type TvSheet = 'a' | 'b';
export type TvMode = 'home' | 'dark';
export type TvControl = { sheet: TvSheet; mode: TvMode };
export const TV_DEFAULT: TvControl = { sheet: 'a', mode: 'home' };

export type TvSendState = 'idle' | 'saving' | 'sent' | 'queued' | 'error' | 'offline';

/** What the control screen shows while a TV change is in flight, once it has landed, or when it failed. */
export function tvControlWord(state: TvSendState): string {
  switch (state) {
    case 'saving': return 'Sending';
    case 'sent': return 'Live on TV';
    case 'queued': return 'Not on the TV yet';
    case 'error': return 'Not sent';
    case 'offline': return 'Join the meet to drive the TV';
    default: return '';
  }
}

/** The status line over the TV keys: what the board shows right now, from the server's row, never from a key that
 *  has only been tapped. `tv` is null until the row has been read. */
export function tvNowLine(tv: TvControl | null, linked: boolean, readFailed = false): string {
  if (!linked) return 'TV now: not linked';
  if (!tv) return readFailed ? 'TV now: could not read the board' : 'TV now: checking';
  return `TV now: Sheet ${tv.sheet === 'b' ? 'B' : 'A'} \u00b7 ${tv.mode === 'dark' ? 'Dark' : 'Bright'}`;
}

/** What a tapped TV key may claim. The write is queued and pushed by the sync loop, which never throws, so the only
 *  proof is the server's own row read back after the push. `server` is undefined when it could not be read.
 *  - the row matches the tap: sent
 *  - it could not be read, or writes are still waiting on this phone: queued (it goes out when the phone is back online)
 *  - nothing is waiting and the row still differs: the meet refused it (or another phone changed it since): error */
export function tvSendOutcome(want: TvControl, server: TvControl | null | undefined, pending: number): 'sent' | 'queued' | 'error' {
  if (server && server.sheet === want.sheet && server.mode === want.mode) return 'sent';
  if (server === undefined || pending > 0) return 'queued';
  return 'error';
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
export const ordinal = (n: number): string => ORDINAL[n - 1] ?? `${n}th`;
