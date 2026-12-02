// UI group D (12/2, part 2 audit S7 / S8): the words on the save bar and which meet-editor tabs hold unsaved work.
// Pure, so they are unit-tested (test/groupD.test.mjs). The bar itself is components/website/SaveBar.tsx.

/** What a section with its own draft hands the bar: save it (the error, or null) and put it back as saved. */
export interface SaveHandle { save: () => Promise<{ error: string | null }>; reset: () => void }

/** 'Saved 2:02 PM' for a time today, 'Saved Dec 1, 2:02 PM' for another day (the year too when it differs), null when
 *  there is no time to print. Clock times follow the rest of the site (hour and minute in the reader's locale). */
export function savedAtLabel(at: string | number | Date | null | undefined, now: Date = new Date(), locale?: string): string | null {
  if (at === null || at === undefined || at === '') return null;
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  const loc = locale ?? [];
  const time = d.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `Saved ${time}`;
  const day = d.toLocaleDateString(loc, d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return `Saved ${day}, ${time}`;
}

/** 'Unsaved: Meet, Listing'. Empty when nothing is. */
export function unsavedLabel(tabs: readonly string[]): string {
  return tabs.length > 0 ? `Unsaved: ${tabs.join(', ')}` : '';
}

export type BuilderTab = 'meet' | 'divisions' | 'events' | 'stations' | 'athletes';
type BuilderState = { meet: unknown; divisions: unknown; events: unknown; athletes: unknown };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Which of the five builder tabs differ between the saved meet and the working copy, in tab order. The stations and
 *  their event order live on the meet, and a division's station is its `flight`, so both count for Stations rather
 *  than for Meet or Divisions. Compares the same four parts as isMeetStateDirty (lib/promoter/rules.ts). */
export function dirtyBuilderTabs(saved: BuilderState, working: BuilderState): BuilderTab[] {
  const meetPart = (s: BuilderState) => { const { stations: _stations, ...rest } = rec(s.meet); return JSON.stringify(rest); };
  const stationPart = (s: BuilderState) => JSON.stringify([rec(s.meet).stations ?? null, list(s.divisions).map((d) => [rec(d).id, rec(d).flight])]);
  const divisionPart = (s: BuilderState) => JSON.stringify(list(s.divisions).map((d) => { const { flight: _flight, ...rest } = rec(d); return rest; }));
  const out: BuilderTab[] = [];
  if (meetPart(saved) !== meetPart(working)) out.push('meet');
  if (divisionPart(saved) !== divisionPart(working)) out.push('divisions');
  if (JSON.stringify(saved.events) !== JSON.stringify(working.events)) out.push('events');
  if (stationPart(saved) !== stationPart(working)) out.push('stations');
  if (JSON.stringify(saved.athletes) !== JSON.stringify(working.athletes)) out.push('athletes');
  return out;
}
