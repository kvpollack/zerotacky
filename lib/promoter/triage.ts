// UI group E (12/2, part 2 audit S11 and S19): what a promoter's dashboard says about each meet. Pure, so it is
// unit-tested (test/groupE.test.mjs). The dashboard sorts its rows with `triageMeets` and prints `meetNeeds` as the
// one "Needs you" line of a row. Every word about where a meet stands still comes from meetStatus (group C, S13).

import type { PromoterMeetSummary } from './contract';
import { meetStatus, utcToday, type MeetStatus } from '../website/meetStatus';

/** Strongman Corporation's results window, in days. The same number as SC_RESULTS_WINDOW_DAYS in lib/exportFederation
 *  (test/groupE.test.mjs holds them equal); repeated here so the dashboard does not load the scoring engine for it. */
export const FEDERATION_WINDOW_DAYS = 7;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayNumber = (iso: string): number | null => {
  const m = ISO_DAY.exec(iso);
  return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000) : null;
};
/** Whole days from `from` to `to` (negative when `to` is earlier); null when either is not a date. */
export function daysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = dayNumber(from ?? ''), b = dayNumber(to ?? '');
  return a === null || b === null ? null : b - a;
}

export function summaryStatus(m: PromoterMeetSummary, today: string = utcToday()): MeetStatus {
  return meetStatus({
    date: m.date,
    competitionStatus: m.listing.competitionStatus,
    registrationStatus: m.listing.registrationStatus,
    resultsStatus: m.listing.resultsStatus,
    registrationDeadline: m.listing.registrationDeadline,
    athleteCap: m.listing.athleteCap,
    rosterCount: m.athleteCount,
  }, today);
}

export type MeetNeedId = 'entries' | 'closes' | 'date' | 'final' | 'federation' | 'hidden';
/** One thing the meet is waiting on its promoter for. `red` = overdue; everything else is set in pen. */
export interface MeetNeed { id: MeetNeedId; text: string; tone: 'pen' | 'red' }

/** How soon a registration deadline has to be before the row mentions it. */
export const CLOSES_SOON_DAYS = 7;

/** A named federation other than "unsanctioned": the only shows whose results are owed to anyone. */
export function isSanctioned(federation: string | null | undefined): boolean {
  const f = (federation ?? '').trim();
  return f.length > 0 && !/^(un-?sanctioned|none|n\/?a|not sanctioned|no federation)$/i.test(f);
}

/** S19: a completed show with results that the public cannot open. The show page of an unlisted meet answers only
 *  once its results are marked as sent to the federation (migration 037); until then the results are hidden. */
export function resultsHidden(m: PromoterMeetSummary): boolean {
  const l = m.listing;
  return l.competitionStatus === 'completed' && l.resultsStatus !== 'not_started' && !l.isPublicListed && !l.resultsSubmittedAt;
}

export function meetNeeds(m: PromoterMeetSummary, today: string = utcToday()): MeetNeed[] {
  const l = m.listing;
  const st = summaryStatus(m, today);
  const out: MeetNeed[] = [];
  const sinceMeet = daysBetween(m.date, today);   // > 0 once the meet day is behind us
  if (m.pendingCount > 0) {
    // Entries nobody answered are overdue once the show's day has come.
    const late = st.phase === 'date_passed' || st.phase === 'completed' || (sinceMeet !== null && sinceMeet >= 0);
    out.push({ id: 'entries', text: `${m.pendingCount} registration${m.pendingCount === 1 ? '' : 's'} to review`, tone: late ? 'red' : 'pen' });
  }
  if (st.phase === 'date_passed') {
    out.push({ id: 'date', text: 'Date passed: mark it completed or move the date', tone: 'red' });
  }
  if (st.phase === 'upcoming' && (st.registrationState === 'open' || st.registrationState === 'full')) {
    const left = daysBetween(today, l.registrationDeadline);
    if (left !== null && left >= 0 && left <= CLOSES_SOON_DAYS) {
      out.push({ id: 'closes', text: left === 0 ? 'Registration closes today' : left === 1 ? 'Registration closes tomorrow' : `Registration closes in ${left} days`, tone: 'pen' });
    }
  }
  if (l.competitionStatus === 'completed' && !l.importedFrom) {
    if (l.resultsStatus !== 'final') {
      out.push({ id: 'final', text: 'Results not marked final', tone: 'pen' });
    } else if (!l.resultsSubmittedAt && isSanctioned(l.federation)) {
      // Strongman Corporation's window is the one rule the site knows; past it the line is overdue.
      const sc = /strongman\s+corp/i.test(l.federation ?? '');
      out.push({ id: 'federation', text: 'Results not sent to federation', tone: sc && sinceMeet !== null && sinceMeet > FEDERATION_WINDOW_DAYS ? 'red' : 'pen' });
    }
  }
  if (resultsHidden(m)) out.push({ id: 'hidden', text: 'Results hidden: unlisted', tone: 'pen' });
  return out;
}

export interface TriagedMeets<T extends PromoterMeetSummary = PromoterMeetSummary> { upcoming: T[]; completed: T[] }

/** S11 order: what is still ahead first (a live meet, then by date, oldest first, so a show whose date has passed
 *  leads; no date last), then what is over (completed and cancelled, newest first). Ties keep the server's order. */
export function triageMeets<T extends PromoterMeetSummary>(meets: readonly T[], today: string = utcToday()): TriagedMeets<T> {
  const rows = meets.map((m, i) => ({ m, i, st: summaryStatus(m, today), day: dayNumber(m.date) }));
  const over = (p: MeetStatus['phase']) => p === 'completed' || p === 'cancelled';
  const upcoming = rows.filter((r) => !over(r.st.phase)).sort((a, b) =>
    Number(b.st.phase === 'live') - Number(a.st.phase === 'live')
    || (a.day ?? Infinity) - (b.day ?? Infinity)
    || a.i - b.i);
  const completed = rows.filter((r) => over(r.st.phase)).sort((a, b) => (b.day ?? -Infinity) - (a.day ?? -Infinity) || a.i - b.i);
  return { upcoming: upcoming.map((r) => r.m), completed: completed.map((r) => r.m) };
}
