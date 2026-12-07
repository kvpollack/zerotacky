// UI group E (12/2, part 2 audit S18): the Results tab of the meet editor. It shows the same five numbers and the same
// podiums as the public show page and the post-meet report, and it gets them from the same code (the standings
// adapter and buildMeetReport), so a promoter never sees a different placing in the editor than the public sees.
// Pure, so it is unit-tested (test/groupE.test.mjs).

import type { AppState } from '../types';
import type { MeetListing } from './contract';
import type { PublicShowRecord } from '../website/types';
import { buildMeetReport, type MeetReport } from '../website/meetReport';
import { buildAllDivisionResultsViews } from '../website/standingsAdapter';

export interface EditorResults {
  totals: MeetReport['totals'];
  divisions: MeetReport['divisions'];
  /** Completed and marked final: the same test the public page uses before it calls a podium official. */
  isFinal: boolean;
  /** At least one score that is not a did-not-start. */
  hasScores: boolean;
}

export function editorResults(
  meet: { name: string; slug: string; date: string },
  state: AppState,
  listing: Pick<MeetListing, 'competitionStatus' | 'resultsStatus'>,
): EditorResults {
  // The adapter and the report builder take a PublicShowRecord. For the standings they read `state`, the two statuses
  // and supplied placements (none here: an imported show keeps its published placings, and the tab says so instead of
  // drawing podiums). Name, slug, date and venue only fill the report's header, which this tab does not print.
  const show = {
    ...meet,
    state,
    competitionStatus: listing.competitionStatus,
    resultsStatus: listing.resultsStatus,
    venue: { city: '', state: '', country: '' },
    isDemoFixture: false,
    suppliedDivisionPlacements: undefined,
  } as unknown as PublicShowRecord;
  const report = buildMeetReport(show, buildAllDivisionResultsViews(show), null);
  return {
    totals: report.totals,
    divisions: report.divisions,
    isFinal: listing.competitionStatus === 'completed' && listing.resultsStatus === 'final',
    hasScores: state.results.some((r) => !r.didNotStart),
  };
}

// S15: the five tabs of the meet editor, in the order a show is run, and which of them hold the builder's sections.
export type EditorTabId = 'setup' | 'listing' | 'entries' | 'meetday' | 'results';
export const EDITOR_TABS: ReadonlyArray<{ id: EditorTabId; label: string }> = [
  { id: 'setup', label: 'Setup' },
  { id: 'listing', label: 'Listing' },
  { id: 'entries', label: 'Entries' },
  { id: 'meetday', label: 'Meet Day' },
  { id: 'results', label: 'Results' },
];
/** The Results tab appears once there is something to show: the meet is completed, or a score is in. */
export function showsResultsTab(listing: Pick<MeetListing, 'competitionStatus'>, resultCount: number): boolean {
  return listing.competitionStatus === 'completed' || resultCount > 0;
}
/** Which tab a builder section lives on: Athletes is part of Entries, the other four stack on Setup. */
export function tabOfBuilderSection(section: 'meet' | 'divisions' | 'events' | 'stations' | 'athletes'): EditorTabId {
  return section === 'athletes' ? 'entries' : 'setup';
}
