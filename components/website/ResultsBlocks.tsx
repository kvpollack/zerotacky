// Shared results layout (UI group C, 12/1: part 2 audit S18 and merged audit row 23). The post-meet report had the
// cleanest view of a meet's results (a stats strip, then two-column podiums); the public show page drew its own
// podium cards and no stats. Both pages now draw these two blocks, so one meet's results read the same in both
// places. The report's layout is unchanged: the markup moved here from MeetReportClient as it was.
import React from 'react';
import { Cap, WebCell } from './sheet';
import type { MeetReport, ReportDivision } from '@/lib/website/meetReport';

const NUM = 'font-sheet text-pen';
const NOTE = 'text-[13px] leading-snug text-ink-muted';
const place = (p: { place: number; tied: boolean }) => `${p.tied ? 'T' : ''}${p.place}`;

/** The field in five numbers: entered, scored, scratched, divisions, events. `headingAs`: the meet editor's Results
 *  tab already has its one h2, so there the hidden heading is an h3 (UI group E, 12/3). */
export function ResultsStats({ totals, headingId = 'field-heading', headingAs: Head = 'h2' }: { totals: MeetReport['totals']; headingId?: string; headingAs?: 'h2' | 'h3' }) {
  const cells: [string, number][] = [
    ['Athletes entered', totals.entered],
    ['Scored', totals.scored],
    ['Scratched', totals.scratched],
    ['Divisions', totals.divisions],
    ['Events', totals.events],
  ];
  return (
    <section aria-labelledby={headingId} className="zt-block grid-cols-2 md:grid-cols-5" data-testid="results-stats">
      <Head id={headingId} className="sr-only">The field</Head>
      {cells.map(([label, n]) => (
        <WebCell key={label} pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
          <Cap>{label}</Cap>
          <div className={`${NUM} text-[28px] leading-none`}>{n}</div>
        </WebCell>
      ))}
    </section>
  );
}

/** One cell per division: the top three with points and event wins. */
export function PodiumBlocks({ divisions }: { divisions: ReportDivision[] }) {
  return (
    <div className={`zt-block grid-cols-1 ${divisions.length > 1 ? 'md:grid-cols-2' : ''}`} data-testid="results-podiums">
      {divisions.map((d) => (
        <WebCell key={d.id} pad="none" className="gap-0">
          <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-rule">
            <h3 className="text-base font-bold text-ink">{d.name}</h3>
            <span className={NOTE}>{d.entered} entered · {d.scored} scored{d.scratched ? ` · ${d.scratched} scratched` : ''}</span>
          </div>
          {d.podium.length === 0 ? (
            <p className={`${NOTE} px-5 py-4`}>No scored finishers.</p>
          ) : (
            <ol>
              {d.podium.map((p) => (
                <li key={`${p.place}-${p.name}`} className="grid grid-cols-[48px_1fr_auto] items-center gap-3 px-5 py-2.5 border-b border-rule last:border-b-0">
                  <span className={`${NUM} text-[24px] leading-none`}>{place(p)}</span>
                  <span className="font-bold text-[15px] text-ink truncate">{p.name}</span>
                  <span className={NOTE}>{p.points} pts · {p.eventWins} event win{p.eventWins === 1 ? '' : 's'}</span>
                </li>
              ))}
            </ol>
          )}
        </WebCell>
      ))}
    </div>
  );
}
