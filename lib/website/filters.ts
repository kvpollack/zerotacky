// Pure filtering, sorting, and lifecycle badge helpers for shows and gyms.
// Unit-tested in test/website.test.mjs.

import { haversineMiles } from '../geo/geo';
import { meetStatus } from './meetStatus';
import type {
  GymFilterQuery,
  PublicShowSummary,
  ShowFilterQuery,
  StrongmanGymListing,
} from './types';

// 'ALL' (any case) or empty means "no filter"; anything else is a lowercased value to match.
function normalizeChoice(v: string | undefined): string {
  const t = (v ?? '').trim();
  return !t || t.toUpperCase() === 'ALL' ? 'ALL' : t.toLowerCase();
}

export function filterPublicShows(
  shows: PublicShowSummary[],
  query: ShowFilterQuery
): PublicShowSummary[] {
  const search = (query.search ?? '').trim().toLowerCase();
  const status = query.competitionStatus ?? 'ALL';
  const state = (query.state ?? 'ALL').trim().toUpperCase();
  const implementTag = normalizeChoice(query.implementTag);
  const federation = normalizeChoice(query.federation);
  const divQuery = (query.divisionQuery ?? '').trim().toLowerCase();

  return shows.filter((show) => {
    // UI group C (12/1, S13): the Upcoming filter does not list a show whose row reads "Date passed" (stored as
    // upcoming, a day or more past its date). Those rows stay under All.
    if (status !== 'ALL') {
      if (show.competitionStatus !== status) return false;
      if (status === 'upcoming' && !show.externalUrl
        && meetStatus({ ...show, frozen: Boolean(show.isDemoFixture) }, query.today).phase === 'date_passed') return false;
    }

    if (state !== 'ALL' && show.venue.state.toUpperCase() !== state) {
      return false;
    }

    if (
      implementTag !== 'ALL' &&
      !show.implementTags.some((t) => t.toLowerCase() === implementTag)
    ) {
      return false;
    }

    if (federation !== 'ALL') {
      const showFed = (show.federation ?? 'unsanctioned').toLowerCase();
      if (showFed !== federation) return false;
    }

    if (divQuery) {
      const matchesDivision = show.divisionLabels.some((d) =>
        d.toLowerCase().includes(divQuery)
      );
      if (!matchesDivision) return false;
    }

    if (search) {
      const haystack = [
        show.name,
        show.venue.facilityName ?? '',
        show.venue.city,
        show.venue.state,
        show.federation ?? '',
        ...show.divisionLabels,
        ...show.implementTags,
      ]
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(search)) return false;
    }

    return true;
  });
}

export function filterPublicGyms(
  gyms: StrongmanGymListing[],
  query: GymFilterQuery
): StrongmanGymListing[] {
  const search = (query.search ?? '').trim().toLowerCase();
  const state = (query.state ?? 'ALL').trim().toUpperCase();
  const implementTag = normalizeChoice(query.implementTag);
  const dayPassOnly = Boolean(query.dayPassOnly);
  const introOnly = Boolean(query.introOnly);
  const origin = query.origin ?? null;
  const radius = origin && query.radiusMiles && query.radiusMiles > 0 ? query.radiusMiles : null;

  const kept = gyms.filter((gym) => {
    if (origin) {
      const d = gymDistanceMiles(gym, origin);
      if (d === null || (radius !== null && d > radius)) return false;
    }

    if (state !== 'ALL' && gym.state.toUpperCase() !== state) {
      return false;
    }

    if (
      implementTag !== 'ALL' &&
      !gym.implementTags.some((t) => t.toLowerCase() === implementTag)
    ) {
      return false;
    }

    if (dayPassOnly) {
      if (
        gym.dayPassAvailability !== 'available' &&
        gym.dayPassAvailability !== 'by_appointment'
      ) {
        return false;
      }
    }

    // 058: a newcomer wants a gym that will teach them; "on request" counts, "no" and unknown do not.
    if (introOnly && gym.introSessions !== 'yes' && gym.introSessions !== 'on_request') {
      return false;
    }

    if (search) {
      const haystack = [
        gym.name,
        gym.city,
        gym.state,
        ...gym.implementTags,
        ...gym.equipment.map((e) => `${e.name} ${e.details ?? ''}`),
      ]
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(search)) return false;
    }

    return true;
  });

  if (!origin) return kept;
  return [...kept].sort((a, b) => (gymDistanceMiles(a, origin) ?? Infinity) - (gymDistanceMiles(b, origin) ?? Infinity));
}

export function gymDistanceMiles(gym: Pick<StrongmanGymListing, 'lat' | 'lng'>, origin: { lat: number; lng: number }): number | null {
  if (typeof gym.lat !== 'number' || typeof gym.lng !== 'number') return null;
  return haversineMiles({ lat: gym.lat, lng: gym.lng }, origin);
}

export function collectDistinctImplementTags(
  items: Array<{ implementTags: string[] }>
): string[] {
  const set = new Set<string>();
  for (const item of items) {
    for (const tag of item.implementTags) {
      if (tag.trim()) set.add(tag.trim());
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function collectDistinctStates(
  items: Array<{ state?: string; venue?: { state: string } }>
): string[] {
  const set = new Set<string>();
  for (const item of items) {
    const st = item.state ?? item.venue?.state;
    if (st?.trim()) set.add(st.trim().toUpperCase());
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

// describeShowLifecycle lived here until UI group C (12/1, S13). Status words, the registration gate and the
// official-podium rule now come from the one status function: lib/website/meetStatus.ts.
