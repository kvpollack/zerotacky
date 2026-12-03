// UI group E (12/2, part 2 audit S9): the words in the account hub strip. The account page opened on the profile form
// and said nothing about the account's own things; the strip prints three facts (membership card, next meet, gym) and,
// for an admin, the three queue counts. Roles stay self-declared (approved default 3): these are derived facts, read
// from the same tables the pages below read. Pure, so they are unit-tested (test/groupE.test.mjs).

import type { MyAthleteMeet, PromoterMeetSummary } from '../promoter/contract';
import { cardStatus, cardStatusLabel, federationLabel, type MembershipCard } from './membershipCards';
import { longIsoDate } from './sheetFormat';

/** One cell of the strip. `tone`: 'pen' = wants attention, 'red' = overdue or expired, 'muted' = nothing on file. */
export interface HubCell { value: string; detail: string; tone: 'ink' | 'pen' | 'red' | 'muted' }

export function membershipCell(cards: readonly MembershipCard[], today: string): HubCell {
  if (cards.length === 0) return { value: 'No card on file', detail: 'Add your federation card so promoters see it with your entry.', tone: 'muted' };
  const best = [...cards].sort((a, b) => b.expiresOn.localeCompare(a.expiresOn))[0];
  const st = cardStatus(best.expiresOn, today);
  const more = cards.length > 1 ? ` · ${cards.length - 1} more on file` : '';
  return { value: federationLabel(best, 'short'), detail: `${cardStatusLabel(st, best.expiresOn)}${more}`, tone: st === 'expired' ? 'red' : st === 'expiring' ? 'pen' : 'ink' };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ahead = (date: string, status: string, today: string) => ISO_DAY.test(date) && date >= today && status !== 'completed' && status !== 'cancelled';

/** The next meet on the calendar, whether the account runs it or is entered in it, and the entries waiting on it. */
export function meetsCell(promoted: readonly PromoterMeetSummary[], athlete: readonly MyAthleteMeet[], today: string): HubCell {
  const pending = promoted.reduce((n, m) => n + (m.pendingCount > 0 ? m.pendingCount : 0), 0);
  // "in My Meets": the count is across every meet the account runs, not only the next one named beside it.
  const waiting = pending > 0 ? `${pending} registration${pending === 1 ? '' : 's'} to review in My Meets` : '';
  const next = [
    ...promoted.filter((m) => ahead(m.date, m.listing.competitionStatus, today)).map((m) => ({ name: m.name, date: m.date, how: 'you run it', rank: 0 })),
    ...athlete.filter((m) => m.kind === 'registration' && m.registrationStatus !== 'declined' && m.registrationStatus !== 'withdrawn' && ahead(m.date, m.competitionStatus, today))
      .map((m) => ({ name: m.name, date: m.date, how: m.registrationStatus === 'accepted' ? 'you are entered' : m.waitlisted ? 'you are on the waitlist' : 'your entry is pending', rank: 1 })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank)[0];
  if (next) return { value: next.name, detail: [`${longIsoDate(next.date)}, ${next.how}`, waiting].filter(Boolean).join(' · '), tone: pending > 0 ? 'pen' : 'ink' };
  const count = promoted.length + athlete.filter((m) => m.kind === 'registration').length;
  if (waiting) return { value: 'No upcoming meet', detail: waiting, tone: 'pen' };
  return count > 0
    ? { value: 'No upcoming meet', detail: `${count} past or undated meet${count === 1 ? '' : 's'} on your list.`, tone: 'muted' }
    : { value: 'No meets yet', detail: 'Find a show to enter, or create one to run.', tone: 'muted' };
}

export interface HubGym { name: string; status: string }
export interface HubClaim { status: string; gymName: string | null }

/** The gym this account owns and where its listing stands; failing that, a claim still waiting. */
export function gymCell(gyms: readonly HubGym[], claims: readonly HubClaim[]): HubCell {
  const mine = gyms.filter((g) => g.status !== 'removed');
  if (mine.length > 0) {
    const g = mine.find((x) => x.status === 'claimed') ?? mine[0];
    const more = mine.length > 1 ? ` · ${mine.length - 1} more` : '';
    return g.status === 'pending'
      ? { value: g.name, detail: `New listing, waiting for review${more}`, tone: 'pen' }
      : { value: g.name, detail: `Listed in the Gym Directory${more}`, tone: 'ink' };
  }
  const open = claims.find((c) => c.status === 'pending');
  if (open) return { value: open.gymName ?? 'Your claim', detail: 'Claim sent, waiting for review', tone: 'pen' };
  if (gyms.length > 0) return { value: 'Listing removed', detail: `${gyms[0].name} is no longer in the directory.`, tone: 'muted' };
  return { value: 'No gym yet', detail: 'Own a gym? Claim it from its page in the Gym Directory.', tone: 'muted' };
}
