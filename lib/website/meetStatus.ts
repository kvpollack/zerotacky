// One status function (UI group C, 12/1, part 2 audit S13). Every surface that says where a meet stands reads it from
// here: the promoter dashboard, the title bands on the show and register pages, the register body, the show rows, the
// gym and athlete show lists, and the scorer's title block. Before this each surface mapped the three stored statuses
// on its own, so Iron Harbor read "Registration open" on the dashboard and in the band while the register body said
// entries closed on the deadline, and a show whose date had passed still read "Upcoming".
//
// The stored statuses are what the promoter set. This function adds what the calendar and the roster say:
//   - an "upcoming" show more than a day past its date reads "Date passed" (the promoter has not marked it completed);
//   - "open" registration is closed once the deadline has passed (the server refuses those entries too), full once the
//     roster is at the cap (a new entry joins the waitlist), and closed once the show is over or its date has passed.
// Pure: no Date locale calls beyond the default `today`, so the server and the browser agree. test/groupC.test.mjs.

import type { ResultsFinalizationStatus, ShowCompetitionStatus, ShowRegistrationStatus } from './types';
import { longIsoDate, registrationShort } from './sheetFormat';

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today as YYYY-MM-DD on the UTC calendar, the same clock the registration rules and the server use. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(iso: string, n: number): string {
  const m = ISO_DAY.exec(iso);
  if (!m) return iso;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().slice(0, 10);
}

export interface MeetStatusInput {
  /** YYYY-MM-DD; anything else (blank, "Not provided") means no date on file. */
  date?: string | null;
  competitionStatus: ShowCompetitionStatus;
  registrationStatus: ShowRegistrationStatus;
  resultsStatus: ResultsFinalizationStatus;
  registrationDeadline?: string | null;
  athleteCap?: number | null;
  /** Roster rows holding a spot (accepted entries plus hand-added athletes). Leave out where it is not loaded: the
   *  show then cannot read "Full" on that surface. */
  rosterCount?: number | null;
  /** A demo fixture is a frozen sample of one lifecycle stage: the calendar does not move it. */
  frozen?: boolean;
}

export type MeetPhase = 'upcoming' | 'date_passed' | 'live' | 'completed' | 'postponed' | 'cancelled';
export type RegistrationState = 'open' | 'full' | 'waitlist' | 'closed' | 'day_of' | 'not_provided';
export type RegistrationClosedBy = 'promoter' | 'deadline' | 'date' | 'over';

export interface MeetStatus {
  phase: MeetPhase;
  /** "Upcoming", "Date passed", "Live now", "Completed", "Postponed", "Cancelled". */
  competition: string;
  /** null when registration does not apply to the show (imported or scored-only): the caller drops the slot. */
  registrationState: RegistrationState | null;
  closedBy: RegistrationClosedBy | null;
  /** After a "Registration" label: "Open", "Full · Waitlist", "Waitlist only", "Closed", "Day-of entry only". */
  registration: string | null;
  /** Standing alone: "Registration open", "Full · Waitlist open", "Registration closed". */
  registrationPhrase: string | null;
  /** One sentence saying why the form is not taking entries; '' while it is. */
  registrationDetail: string;
  /** The form takes a submission today (open, full or waitlist-only). */
  takesEntries: boolean;
  /** A new entry joins the waitlist (the show is full, or the promoter set waitlist only). */
  waitlisted: boolean;
  /** "No results yet", "Live standings, provisional", "Provisional results", "Final results". */
  results: string;
  /** Completed and marked final by the promoter: the only state that prints official places. */
  officialFinal: boolean;
  /** One phrase for a title band or a list row. */
  headline: string;
}

const COMPETITION: Record<MeetPhase, string> = {
  upcoming: 'Upcoming', date_passed: 'Date passed', live: 'Live now', completed: 'Completed', postponed: 'Postponed', cancelled: 'Cancelled',
};
const RESULTS: Record<ResultsFinalizationStatus, string> = {
  not_started: 'No results yet', in_progress: 'Live standings, provisional', provisional: 'Provisional results', final: 'Final results',
};
const PHRASE: Record<RegistrationState, string> = {
  open: 'Registration open', full: 'Full · Waitlist open', waitlist: 'Waitlist only', closed: 'Registration closed',
  day_of: 'Day-of entry only', not_provided: 'Registration details not provided',
};

export function meetStatus(input: MeetStatusInput, today: string = utcToday()): MeetStatus {
  const date = !input.frozen && ISO_DAY.test(input.date ?? '') ? (input.date as string) : null;
  const stored = input.competitionStatus;
  // A day of grace: the UTC date rolls over during the evening of meet day in every US time zone.
  const phase: MeetPhase = stored === 'upcoming' && date !== null && today > addDays(date, 1) ? 'date_passed' : stored;

  const reg = input.registrationStatus;
  const deadline = !input.frozen && ISO_DAY.test(input.registrationDeadline ?? '') ? (input.registrationDeadline as string) : null;
  const cap = typeof input.athleteCap === 'number' ? input.athleteCap : null;
  const roster = typeof input.rosterCount === 'number' ? input.rosterCount : null;
  let registrationState: RegistrationState | null;
  let closedBy: RegistrationClosedBy | null = null;
  if (reg === 'not_applicable') registrationState = null;
  else if (reg === 'closed') { registrationState = 'closed'; closedBy = 'promoter'; }
  else if (reg === 'day_of_only') registrationState = 'day_of';
  else if (reg === 'not_provided') registrationState = 'not_provided';
  else if (phase === 'completed' || phase === 'cancelled') { registrationState = 'closed'; closedBy = 'over'; }
  else if (reg === 'open' && deadline !== null && today > deadline) { registrationState = 'closed'; closedBy = 'deadline'; }
  else if (phase === 'date_passed') { registrationState = 'closed'; closedBy = 'date'; }
  else if (reg === 'waitlist') registrationState = 'waitlist';
  else registrationState = cap !== null && roster !== null && roster >= cap ? 'full' : 'open';

  const registration = registrationState === null ? null
    : registrationState === 'open' || registrationState === 'full' ? registrationShort('open', { full: registrationState === 'full' })
    : registrationState === 'waitlist' ? registrationShort('waitlist')
    : registrationState === 'day_of' ? registrationShort('day_of_only')
    : registrationState === 'not_provided' ? registrationShort('not_provided')
    : registrationShort('closed');
  const registrationPhrase = registrationState === null ? null : PHRASE[registrationState];
  const registrationDetail =
    closedBy === 'deadline' ? `Entries closed on ${longIsoDate(deadline)}, the registration deadline. Contact the promoter about late entries.`
    : closedBy === 'date' ? `The competition date${date ? ` (${longIsoDate(date)})` : ''} has passed.`
    : closedBy === 'over' ? (phase === 'cancelled' ? 'This competition was cancelled.' : 'This competition is over.')
    : closedBy === 'promoter' ? 'The promoter has closed registration.'
    : registrationState === 'day_of' ? 'Entries are taken at the venue on competition day. Contact the promoter for details.'
    : registrationState === 'not_provided' ? 'The promoter has not said how to enter. Contact the promoter directly.'
    : registrationState === null ? 'This show does not take entries on ZeroTacky.'
    : '';

  const results = RESULTS[input.resultsStatus] ?? RESULTS.not_started;
  const officialFinal = stored === 'completed' && input.resultsStatus === 'final';
  const competition = COMPETITION[phase] ?? String(phase);
  const posted = input.resultsStatus === 'not_started' ? 'No results posted' : results;
  const headline =
    phase === 'cancelled' || phase === 'postponed' ? competition
    : phase === 'live' ? `${competition} · ${input.resultsStatus === 'final' ? results : 'Provisional standings'}`
    : phase === 'completed' || phase === 'date_passed' ? `${competition} · ${posted}`
    : registrationPhrase ? `${competition} · ${registrationPhrase}` : competition;

  return {
    phase, competition, registrationState, closedBy, registration, registrationPhrase, registrationDetail,
    takesEntries: registrationState === 'open' || registrationState === 'full' || registrationState === 'waitlist',
    waitlisted: registrationState === 'full' || registrationState === 'waitlist',
    results, officialFinal, headline,
  };
}

/** The competition word alone, for a chip beside a show in a list (gym hosting record, "Shows they run"). An unknown
 *  status prints as its own words, never blank chrome. */
export function competitionWord(status: string, date?: string | null, opts: { frozen?: boolean; today?: string } = {}): string {
  if (status in COMPETITION && status !== 'date_passed') {
    return meetStatus({ date, competitionStatus: status as ShowCompetitionStatus, registrationStatus: 'not_applicable', resultsStatus: 'not_started', frozen: opts.frozen }, opts.today ?? utcToday()).competition;
  }
  return status.replace(/_/g, ' ');
}

export type ShowRowStatus = { text: string; live: boolean };

/** One status phrase per row, the way the results table reads it. Live rows are set in pen. The list query does not
 *  load the roster, so a full show reads "Registration open" here and "Full" on its own page. */
export function showRowStatus(
  s: { date?: string | null; competitionStatus: ShowCompetitionStatus; registrationStatus: ShowRegistrationStatus; resultsStatus: ResultsFinalizationStatus; registrationDeadline?: string | null; externalUrl?: string; isDemoFixture?: boolean },
  today: string = utcToday()
): ShowRowStatus {
  if (s.externalUrl) return { text: 'Upcoming · Registers elsewhere', live: false };
  const st = meetStatus({ ...s, frozen: Boolean(s.isDemoFixture) }, today);
  return { text: st.headline, live: st.phase === 'live' };
}

/** The scorer's title block REV word. "Final" only when the server says the promoter marked the results final (a
 *  linked phone learns it on its next pull); a locked score on the judge pad reads "Locked"; anything else is
 *  provisional. An unlinked phone never knows the server's flag and stays provisional. */
export function scorerRevWord(resultsStatus: string | null | undefined, locked: boolean): 'Final' | 'Locked' | 'Provisional' {
  if (resultsStatus === 'final') return 'Final';
  return locked ? 'Locked' : 'Provisional';
}
