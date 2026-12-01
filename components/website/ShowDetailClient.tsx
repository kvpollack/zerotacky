'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import FollowShowButton from './FollowShowButton';
import ClaimResultClient from './ClaimResultClient';
import { Cap, Key, KeyButton, WebCell, keyClass, textLink, TitleBand } from './sheet';
import SponsorStrip from './SponsorStrip';
import GroupPickerClient from './GroupPickerClient';
import { ResultCardSizes, ResultCardToggle } from './ResultCardButton';
import { showsGroupPicker } from '@/lib/website/groupPicker';
import { describeTiebreaker } from '@/lib/engine/tiebreak';
import { scoringTypeLabel, usesTimeCap } from '@/lib/engine/eventKinds';
import { meetStatus } from '@/lib/website/meetStatus';
import { useUtcToday } from '@/lib/website/useUtcToday';
import { PodiumBlocks, ResultsStats } from './ResultsBlocks';
import { formatShowDate } from '@/lib/website/showHistory';
import { directionsUrl, formatLocalDateTime, weightCell } from '@/lib/website/format';
import { specSegments } from '@/lib/events/spec';
import { normalizeUnits, weightUnit } from '@/lib/units';
import { showTrainingNeeds, trainForShowHref } from '@/lib/website/trainFor';
import { prepSheetHref } from '@/lib/website/prepSheet';
import { buildMeetReport, reportHref } from '@/lib/website/meetReport';
import { safeVideoUrl, specNotes } from '@/lib/events/spec';
import { longIsoDate, missingLine, placeLine, shortIsoDate, splitFee, venueWithPlace } from '@/lib/website/sheetFormat';
import { hasScheduleTimes, icsHref, scheduleTimeZone, scheduleTimeline, shiftIsoDate, timeZoneLabel } from '@/lib/website/schedule';
import type { DivisionResultsView, PublicShowRecord } from '@/lib/website/types';

// Show sheet (UI transition Phase 3, 11/2; mockup hybrid/web_show.html). Promoter band in the show's accent (the
// frame resolves it; refused or absent = ink), facts strip, then the sections the 10/26 page had, drawn as ruled
// blocks: live callout, podiums, event-by-event standings, the events x divisions matrix (events as rows, divisions
// as columns: Kurt 10/17, 10/27, so an athlete reads their column top to bottom), venue / schedule / rules and the
// registration block. Copy unchanged.
interface ShowDetailClientProps {
  show: PublicShowRecord;
  divisionResults: DivisionResultsView[];
  /** The UTC day the server rendered with (lib/website/useUtcToday.ts). */
  today: string;
}


const GROUPING_LABELS: Record<PublicShowRecord['divisionGroupingStyle'], string> = {
  inclusive_strength_groups: 'Inclusive strength groups',
  traditional_weight_classes: 'Traditional weight classes',
  mixed: 'Mixed',
};

// numerals set in pen, like a filled-in value
const NUM = 'font-sheet text-pen';
const FACT_V = 'text-[15px] font-bold leading-snug text-ink';
const FACT_S = 'block text-[13px] font-normal text-ink-muted';
const TH = 'text-left text-xs tracking-[0.06em] uppercase font-normal text-ink-muted px-3 py-2.5 border border-rule bg-sheet';
const TD = 'px-3 py-2.5 border border-rule align-top';
const DT = 'text-xs tracking-[0.06em] uppercase text-ink-muted';
const DD = 'text-[15px] text-ink leading-snug';

export default function ShowDetailClient({ show, divisionResults, today: serverToday }: ShowDetailClientProps) {
  const units = normalizeUnits(show.state.meet.units);   // 059: lb/ft or kg/m labels throughout this page
  const sortedDivisions = [...show.state.divisions].sort((a, b) => a.sortOrder - b.sortOrder);
  const sortedEvents = [...show.state.events].sort((a, b) => a.eventNumber - b.eventNumber);
  const trainHref = trainForShowHref(show, showTrainingNeeds(sortedEvents));

  const [selectedDivId, setSelectedDivId] = useState<string>(sortedDivisions[0]?.id ?? 'ALL');
  const [cardFor, setCardFor] = useState<string | null>(null); // standings row whose result-card strip is open (11/10)

  // One status function (UI group C, 12/1, S13; lib/website/meetStatus.ts). The band says where the show stands, once
  // (merged audit row 14: "Registration Closed" printed three to four times on this page). The same call decides
  // whether the Register key shows, so the band, the key and the register page cannot disagree.
  const today = useUtcToday(serverToday);
  const status = meetStatus({
    date: show.date,
    competitionStatus: show.competitionStatus,
    registrationStatus: show.registrationStatus,
    resultsStatus: show.resultsStatus,
    registrationDeadline: show.registration.registrationDeadline,
    athleteCap: show.registration.athleteCap,
    rosterCount: show.state.athletes.length,
    frozen: Boolean(show.isDemoFixture),
  }, today);
  const canRegisterInApp = status.takesEntries;
  const hasResults = show.competitionStatus === 'completed' || show.competitionStatus === 'live';
  // The report's totals and podiums, for the shared results blocks (S18).
  const report = useMemo(() => buildMeetReport(show, divisionResults, null), [show, divisionResults]);

  const visibleDivisionResults =
    selectedDivId === 'ALL'
      ? divisionResults
      : divisionResults.filter((d) => d.division.id === selectedDivId);

  const athleteCount = show.state.athletes.length;
  const directions = directionsUrl(show.venue, { demo: show.isDemoFixture });
  const liveHref = show.liveScoreboardPath || `/m/${show.slug}`;
  const fee = splitFee(show.registration.entryFeeDisplay);
  const anyWeights = sortedEvents.some((ev) => sortedDivisions.some((div) => weightCell(ev, div.id, units).main));
  const address = [show.venue.streetAddress, [placeLine(show.venue.city, show.venue.state), show.venue.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const hasSchedule = hasScheduleTimes(show.schedule) || Boolean(show.scheduleNotes);
  const deadline = show.registration.registrationDeadline || '';
  const promoterLabel = show.promoterName || show.hostGymName || '';
  // An imported archive show has no promoter on ZeroTacky and takes no entries: its gaps are the source's, and the
  // registration-only fields (fee, deadline, weigh-in policy) are not missing, they do not apply.
  const missingWho = show.importedFrom ? 'by the source' : 'by the promoter';
  const regApplies = status.registrationState !== null;
  const venueMissing = missingLine([!show.venue.facilityName && 'venue name', !address && 'address', !hasSchedule && 'schedule', !show.rulesSummary && 'rules'], missingWho);
  const registrationMissing = missingLine([
    regApplies && !(fee.amount || fee.note) && 'entry fee', regApplies && !deadline && 'registration deadline', !show.registration.promoterContact && 'promoter contact',
    regApplies && !show.registration.weighInNotes && 'weigh-in policy', !promoterLabel && 'promoter name',
  ], missingWho);
  const whyNoEntries = !status.takesEntries && !show.isDemoFixture && !show.registration.externalRegistrationUrl
    && status.phase !== 'completed' && status.phase !== 'cancelled' ? status.registrationDetail : '';

  return (
    <div className="flex flex-col gap-7">
      {/* Back Link */}
      <div>
        <Link href="/shows" className="inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.04em] text-ink-muted hover:text-ink no-underline">
          <span aria-hidden="true">←</span>
          Back to Show Directory
        </Link>
      </div>

      {/* Promoter band: the one place on this page the show's colour fills */}
      <div>
        <TitleBand
          name={show.name}
          meta={[show.date && show.date !== 'Not provided' ? longIsoDate(show.date) : 'Date not set', venueWithPlace(show.venue)]}
          status={[status.headline, show.isDemoFixture && 'Demo Fixture (Sample Data)']}
        />

        {/* Facts strip. The Registration cell is gone (the band carries the status once, row 14) and the Athletes cell
            steps aside once there are results, where the stats strip below counts the field. */}
        <section aria-label="Show facts" className={`zt-block border-t-0 grid-cols-2 ${hasResults ? 'md:grid-cols-4' : 'md:grid-cols-3 lg:grid-cols-5'}`}>
          <WebCell pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
            <Cap>Date</Cap>
            <div className={`${NUM} text-[28px] leading-none`}>{show.date && show.date !== 'Not provided' ? shortIsoDate(show.date) : <span className="text-ink-muted text-[15px] font-sans">Not set</span>}</div>
          </WebCell>
          <WebCell pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
            <Cap>Venue</Cap>
            {show.venue.facilityName ? (
              <div className={FACT_V}>
                {show.venue.facilityName}
                {placeLine(show.venue.city, show.venue.state) && <span className={FACT_S}>{placeLine(show.venue.city, show.venue.state)}</span>}
              </div>
            ) : (
              <div className={FACT_V}>{placeLine(show.venue.city, show.venue.state) || <span className="font-normal text-ink-muted">Not set</span>}</div>
            )}
          </WebCell>
          <WebCell pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
            <Cap>Federation / Format</Cap>
            {show.federation ? (
              <div className={FACT_V}>
                {show.federation}
                <span className={FACT_S}>{GROUPING_LABELS[show.divisionGroupingStyle]}</span>
              </div>
            ) : (
              <div className={FACT_V}>{GROUPING_LABELS[show.divisionGroupingStyle]}</div>
            )}
          </WebCell>
          {!hasResults && (
            <WebCell pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
              <Cap>Athletes</Cap>
              <div className={`${NUM} text-[28px] leading-none`}>
                {athleteCount}
                {show.registration.athleteCap ? <span className="font-sans text-[13px] text-ink-muted"> / {show.registration.athleteCap} cap</span> : null}
              </div>
            </WebCell>
          )}
          <WebCell pad="sm" className="min-h-[84px] justify-center gap-1 px-4">
            <Cap>Live board</Cap>
            {show.liveScoreboardPath ? (
              <Link href={show.liveScoreboardPath} className="text-[13px] font-bold text-pen underline underline-offset-4 decoration-1 break-all leading-snug">{show.liveScoreboardPath}</Link>
            ) : (
              <div className={`${FACT_V} text-ink-muted font-normal`}>Not published</div>
            )}
          </WebCell>
        </section>

        {show.lastUpdatedIso && (
          <div className="text-[12px] text-ink-muted mt-2">
            Last updated: <UpdatedStamp iso={show.lastUpdatedIso} />
          </div>
        )}
      </div>

      {show.statusBannerNote && (
        <div role="note" className="zt-block grid-cols-1">
          <WebCell className="gap-1">
            <Cap>Note</Cap>
            <p className="text-[15px] font-bold text-ink">{show.statusBannerNote}</p>
          </WebCell>
        </div>
      )}

      {/* 053: adopted archive show; the credit line is the disclaimer, on every view of this page */}
      {show.importedFrom && (
        <div role="note" className="zt-block grid-cols-1" data-testid="imported-disclaimer">
          <WebCell className="gap-1">
            <Cap>Imported results</Cap>
            <p className="text-[15px] font-bold text-ink">{show.importedFrom.credit}</p>
            <p className="text-[13px] leading-snug text-ink-muted">Placings and marks are shown as the source published them. Athletes can claim their results from this show like any other.</p>
          </WebCell>
        </div>
      )}

      {/* SECTION A: LIVE SHOW CALLOUT */}
      {show.competitionStatus === 'live' && (
        <section aria-label="Live competition status" className="zt-block grid-cols-1">
          <WebCell className="gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-[13px] font-bold uppercase tracking-[0.04em] text-pen">
                <span className="w-2.5 h-2.5 bg-pen animate-pulse" aria-hidden="true" />
                <span>Live Competition In Progress • Provisional Standings</span>
              </div>
            </div>
            <p className="text-[15px] leading-[1.55] text-ink max-w-[760px]">
              Spectators can view real-time station callouts and auto-refreshing standings at{' '}
              <Link href={liveHref} className={`${textLink} text-pen`}>{liveHref}</Link>{' '}
              with no login or volunteer join code required. All live rankings remain provisional
              until the promoter finalizes results.
            </p>
          </WebCell>
        </section>
      )}

      {/* SECTIONS B + C: RESULTS (UI group C, 12/1: merged audit row 23, part 2 audit S18). The page drew a podium card
          per division and then the standings table straight under it, the same three athletes in the same order back
          to back. Now: the report's stats strip (shared, ResultsBlocks), the division filter, and the standings table,
          whose top three carry the podium's 28 px place numerals and whose header row carries the Finalized tag. The
          podium cells (the report's, shared) print for All Divisions only, where they are the overview of a long page.
          The division filter used to sit inside the completed-only block, so a live show could only ever show its
          first division; it is here for live shows too. */}
      {hasResults && (
        <section aria-labelledby="scoreboard-breakdown-heading" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 id="scoreboard-breakdown-heading" className="text-[22px] font-bold leading-tight text-ink">
                {show.competitionStatus === 'live' ? 'Live standings' : 'Results'}{show.isDemoFixture ? ' (demo)' : ''}
              </h2>
              <p className="text-[13px] text-ink-muted mt-1">
                {status.officialFinal ? '' : 'Places can still change: the promoter has not marked these results final. '}
                Tiebreaker: {describeTiebreaker(show.state.meet.tiebreakerRule).short}.
              </p>
            </div>
            {/* #19 (11/8): the printable post-meet report for the host gym and the promoter. */}
            {show.competitionStatus === 'completed' && (
              <Key href={reportHref(show.slug)} variant="line" className="!min-h-10 !px-4 !text-[12px] shrink-0">Post-meet report</Key>
            )}
          </div>

          <ResultsStats totals={report.totals} headingId="results-field-heading" />

          {sortedDivisions.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter results by division">
              <KeyButton variant={selectedDivId === 'ALL' ? 'ink' : 'line'} className="min-h-9 px-3 text-xs" onClick={() => setSelectedDivId('ALL')} aria-pressed={selectedDivId === 'ALL'}>
                All Divisions ({sortedDivisions.length})
              </KeyButton>
              {sortedDivisions.map((div) => (
                <KeyButton key={div.id} variant={selectedDivId === div.id ? 'ink' : 'line'} className="min-h-9 px-3 text-xs" onClick={() => setSelectedDivId(div.id)} aria-pressed={selectedDivId === div.id}>
                  {div.name}
                </KeyButton>
              ))}
            </div>
          )}

          {status.officialFinal && selectedDivId === 'ALL' && sortedDivisions.length > 1 && (
            <PodiumBlocks divisions={report.divisions} />
          )}

          {visibleDivisionResults.map((divView) => (
            <div key={divView.division.id}>
              <div className="flex items-end justify-between gap-2 mb-2">
                <h3 className="text-base font-bold text-ink">
                  {divView.division.name} <span className="font-normal text-ink-muted text-[13px]">· {divView.standings.length} athlete{divView.standings.length === 1 ? '' : 's'}</span>
                </h3>
                <span className={`text-xs uppercase tracking-[0.06em] ${divView.isOfficialFinal ? 'font-bold text-ink' : 'text-ink-muted'}`} data-testid="standings-tag">
                  {divView.isOfficialFinal ? 'Finalized' : 'Provisional'}
                </span>
              </div>

              {/* The scroll wrapper is `relative` (11/27): the sr-only "Share" header in the last column is position:absolute.
                  Without a positioned wrapper it escapes the clip and widens the document to the table's full width
                  (1,137 px on a 390 px phone), so a phone loads the page zoomed out. test/directory.test.mjs holds
                  this for every scroll wrapper. */}
              {divView.standings.length === 0 ? (
                <p className="text-[13px] text-ink-muted">No athletes or scores recorded for this division.</p>
              ) : (
                <div className="relative overflow-x-auto max-w-full min-w-0 [contain:inline-size] border-2 border-rule">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr>
                        <th scope="col" className={TH}>Place</th>
                        <th scope="col" className={TH}>Athlete</th>
                        {sortedEvents.map((ev) => (
                          <th key={ev.id} scope="col" className={`${TH} whitespace-nowrap`}>
                            Ev {ev.eventNumber}: {ev.name}
                          </th>
                        ))}
                        <th scope="col" className={`${TH} text-right`}>Wins</th>
                        <th scope="col" className={`${TH} text-right`}>Total Pts</th>
                        <th scope="col" className={TH}><span className="sr-only">Share</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {divView.standings.map((row) => (
                        <React.Fragment key={row.athleteId}>
                        <tr>
                          <td className={`${TD} ${NUM} ${row.overallPlace <= 3 && row.totalPoints > 0 ? 'text-[28px]' : 'text-xl'} leading-none whitespace-nowrap`}>
                            {row.isTiedOverall ? `T${row.overallPlace}` : row.overallPlace}
                          </td>
                          <td className={`${TD} font-bold text-ink whitespace-nowrap`}>
                            {row.athleteName}
                            {row.status === 'withdrawn' && (
                              <span className="ml-2 text-[11px] uppercase tracking-[0.04em] text-redpen font-bold">Scratched</span>
                            )}
                          </td>
                          {sortedEvents.map((ev) => {
                            const cell = row.eventBreakdown[ev.id];
                            return (
                              <td key={ev.id} className={`${TD} whitespace-nowrap`}>
                                {cell ? (
                                  <div>
                                    <span className={`${NUM} text-base`}>{cell.display}</span>
                                    <span className="ml-1.5 text-[11px] text-ink-muted">
                                      ({cell.points} pts{cell.isTied ? ' • Tie' : ''})
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-ink-muted">—</span>
                                )}
                              </td>
                            );
                          })}
                          <td className={`${TD} text-right ${NUM} text-base`}>{row.eventWins}</td>
                          <td className={`${TD} text-right ${NUM} text-xl leading-none`}>{row.totalPoints}</td>
                          <td className={`${TD} align-middle`}>
                            {/* IG result card (11/10): the athlete's own finish as a PNG for the share sheet. */}
                            {!(row.status === 'withdrawn' && row.totalPoints === 0) && (
                              <ResultCardToggle open={cardFor === row.athleteId} onToggle={() => setCardFor((v) => (v === row.athleteId ? null : row.athleteId))} athleteId={row.athleteId} />
                            )}
                          </td>
                        </tr>
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {/* Result-card strip for the row whose Share card key is open; outside the table so it never scrolls
                  sideways with the events (11/10). */}
              {(() => {
                const open = cardFor ? divView.standings.find((r) => r.athleteId === cardFor) : undefined;
                return open ? (
                  <div className="border-2 border-t-0 border-rule bg-sheet px-3 py-2.5" data-testid="result-card-strip">
                    <div className="text-[12px] font-bold text-ink mb-1.5">{open.athleteName}: result card</div>
                    <ResultCardSizes slug={show.slug} athleteId={open.athleteId} athleteName={open.athleteName} meetName={show.name} />
                  </div>
                ) : null;
              })()}
            </div>
          ))}

          {show.competitionStatus === 'completed' && (
            <ClaimResultClient meetServerId={show.id} athletes={show.state.athletes} divisions={show.state.divisions} isDemoFixture={!!show.isDemoFixture} resultsFinal={show.resultsStatus === 'final'} />
          )}
        </section>
      )}

      {/* SECTION D: EVENTS, RULES & DIVISION WEIGHT MATRIX (Always available on the persistent URL).
          Kurt 10/17 / 10/27: one matrix, events as rows and divisions as columns, so an athlete reads their column
          top to bottom. Scrolls sideways on phones with the event column pinned. Implement specs and rising-bar
          progressions are footnotes under the table. */}
      <section aria-labelledby="events-weights-heading">
        {/* Which group fits me? (gaps #13, 11/10): non-traditional divisions on upcoming shows only (054: the promoter's
            division format decides; standard weight classes never see it). */}
        {showsGroupPicker(show, sortedEvents.length) && (
          <GroupPickerClient slug={show.slug} divisions={show.state.divisions} events={show.state.events} canRegister={canRegisterInApp} isDemoFixture={!!show.isDemoFixture} units={units} />
        )}
        <div className="mb-2.5 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 id="events-weights-heading" className="text-[22px] font-bold leading-tight text-ink">
              {sortedEvents.length === 0 ? 'Events' : anyWeights ? `Events & Weights by Division (${sortedEvents.length} Events)` : `Events (${sortedEvents.length})`}
            </h2>
            {/* Row 14: a show with no weights on file (an imported archive show) printed "Not provided" in every cell,
                65 times on the Scarlet page. One line says it; the table keeps the events. */}
            <p className="text-[13px] text-ink-muted mt-1" data-testid={anyWeights ? undefined : 'missing-weights'}>
              {anyWeights
                ? 'Find your division across the top and read down.'
                : `${missingLine(sortedEvents.length === 0 ? ['events', 'weights'] : ['weights by division'], missingWho)}.`}
            </p>
          </div>
          {/* Comp-prep sheet (11/5, gaps #15): the same events as a printable training sheet with a CSV, for the division
              picked in the standings strip (or all). */}
          {sortedEvents.length > 0 && (
            <Key href={prepSheetHref(show.slug, selectedDivId)} variant="line" className="!min-h-10 !px-4 !text-[12px] shrink-0">Prep sheet</Key>
          )}
        </div>

        {sortedEvents.length > 0 && (
        <div className="border-2 border-rule min-w-0 max-w-full">
          <div className="relative overflow-x-auto max-w-full min-w-0 [contain:inline-size]">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={`${TH} ${anyWeights ? 'sticky left-0 z-10 min-w-[13rem]' : ''}`}>Event</th>
                  {anyWeights && sortedDivisions.map((div) => (
                    <th key={div.id} scope="col" className={`${TH} text-ink font-bold normal-case tracking-normal text-[15px] min-w-[9rem] whitespace-nowrap`}>
                      {div.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedEvents.map((ev) => {
                  const cells = sortedDivisions.map((div) => ({ div, w: weightCell(ev, div.id, units) }));
                  const rowHasWeights = cells.some((c) => c.w.main);
                  return (
                  <tr key={ev.id}>
                    <th scope="row" className={`${TD} ${anyWeights ? 'sticky left-0 z-10' : ''} bg-sheet text-left font-normal`}>
                      <div className="flex items-baseline gap-2">
                        <span className={`${NUM} text-base`}>E{ev.eventNumber}</span>
                        <span className="font-bold text-[15px] text-ink">{ev.name}</span>
                      </div>
                      <div className="text-[12px] text-ink-muted mt-1">
                        {scoringTypeLabel(ev, 'long')}{usesTimeCap(ev) ? ` · ${ev.timeCapSeconds}s cap` : ''}
                        {ev.lanes === 2 ? ' · 2 lanes' : ''}
                      </div>
                      {/* Event spec starter (11/4): implement, course and equipment rules, with a video link when given */}
                      {(specSegments(ev.spec, units).length > 0 || safeVideoUrl(ev.spec?.videoUrl)) && (
                        <div className="text-[12px] text-ink mt-1 whitespace-normal">
                          {specSegments(ev.spec, units).join(' · ')}
                          {safeVideoUrl(ev.spec?.videoUrl) && (
                            <>
                              {specSegments(ev.spec, units).length > 0 ? ' · ' : ''}
                              <a href={safeVideoUrl(ev.spec?.videoUrl) ?? undefined} target="_blank" rel="noopener noreferrer" className={textLink}>Video</a>
                            </>
                          )}
                        </div>
                      )}
                    </th>
                    {/* Row 14: a plain load with its unit is the pen value at 22/26; a description (a promoter callout,
                        a fixed implement) reads at 15/22 in ink. The line under it prints only when it adds something
                        (lib/website/format.ts weightCell). A row with nothing on file says so once across the row. */}
                    {anyWeights && !rowHasWeights && (
                      <td className={`${TD} text-ink-muted`} colSpan={sortedDivisions.length}>Not provided</td>
                    )}
                    {anyWeights && rowHasWeights && cells.map(({ div, w }) => (
                      <td key={div.id} className={TD}>
                        <div className={!w.main ? 'text-ink-muted' : w.numeric ? `${NUM} text-[22px] leading-[26px]` : 'text-[15px] leading-[22px] text-ink'}>{w.load || 'Not provided'}</div>
                        {w.note && <div className="text-[15px] leading-[22px] text-ink" data-testid="weight-note">{w.note}</div>}
                        {w.lines.map((line) => (
                          <div key={line} className="text-[12px] text-ink-muted mt-1">{line}</div>
                        ))}
                      </td>
                    ))}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {sortedEvents.some((ev) => ev.fixedImplementDescription || specNotes(ev.spec) || (ev.maxFormat === 'rising_bar' && ev.risingBarWeights)) && (
            <ul className="border-t border-rule px-3 py-2.5 space-y-1 text-[13px] text-ink">
              {sortedEvents.map((ev) => (
                <React.Fragment key={ev.id}>
                  {ev.fixedImplementDescription && (
                    <li><span className="text-ink-muted">Ev {ev.eventNumber} implement:</span> {ev.fixedImplementDescription}</li>
                  )}
                  {specNotes(ev.spec) && (
                    <li><span className="text-ink-muted">Ev {ev.eventNumber} notes:</span> {specNotes(ev.spec)}</li>
                  )}
                  {ev.maxFormat === 'rising_bar' && ev.risingBarWeights && (
                    <li><span className="text-ink-muted">Ev {ev.eventNumber} rising bar:</span> <span className={NUM}>{ev.risingBarWeights.join(` ${weightUnit(units)} → `)}</span> {weightUnit(units)}</li>
                  )}
                </React.Fragment>
              ))}
            </ul>
          )}
        </div>
        )}
      </section>

      {/* SECTION E: VENUE, SCHEDULE & REGISTRATION INFO. Text on the left, the registration block on the right.
          Row 14 (UI group C, 12/1): what is on file prints; everything that is not prints once per block as one muted
          line ("Schedule, rules: not provided by the promoter") instead of a "Not provided" under each label. The
          registration status is in the title band only; this block gives the reason when the form is not taking
          entries, where the Register key would be. One "Last updated" stamp, under the facts strip. */}
      <section className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-7 items-start">
        <div className="px-1">
          <h2 className="text-[22px] font-bold leading-tight text-ink mb-3">Venue, Schedule &amp; Rules Summary</h2>
          <dl className="space-y-4">
            {(show.venue.facilityName || address) && (
              <div>
                <dt className={DT}>Facility &amp; Address</dt>
                <dd className={`${DD} mt-1`}>
                  {show.venue.facilityName && <div className="font-bold">{show.venue.facilityName}</div>}
                  {address && <div>{address}</div>}
                  {/* MS-14: a map link built from the address on file; nothing is invented when the address is missing or
                      a placeholder, and demo fixtures (made-up venues) get none (Astra LT-05/06) */}
                  {directions && (
                    <a href={directions} target="_blank" rel="noopener noreferrer" className={`${textLink} inline-flex items-center gap-1 mt-1 text-[13px]`}>
                      Directions ↗
                    </a>
                  )}
                </dd>
              </div>
            )}
            {hasSchedule && (
              <div>
                <dt className={DT}>Meet-Day Schedule</dt>
                <dd className={`${DD} mt-1 leading-[1.55] max-w-[760px]`}>
                  {/* 044 (gaps #7a): the promoter's structured timeline, else the legacy free-text note. */}
                  {hasScheduleTimes(show.schedule) ? (
                    <>
                      <table className="w-full max-w-[520px] text-[14px] border-collapse">
                        <tbody>
                          {scheduleTimeline(show.schedule).map((row) => (
                            <tr key={row.label} className="border-b border-rule last:border-b-0">
                              <th scope="row" className="text-left font-normal text-ink-muted py-1.5 pr-4 align-top">
                                {row.label}
                                {row.dayBefore && show.date ? <span className="block text-[12px]">{longIsoDate(shiftIsoDate(show.date, -1))}</span> : null}
                              </th>
                              <td className={`${NUM} text-[15px] py-1.5 text-right whitespace-nowrap align-top`}>{row.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="text-[12px] text-ink-muted mt-1.5">
                        Times are {timeZoneLabel(scheduleTimeZone(show.schedule, show.venue.state))}.
                        {show.schedule?.notes ? <span className="block mt-1 text-[13px] text-ink">{show.schedule.notes}</span> : null}
                      </div>
                      {!show.isDemoFixture && show.date ? (
                        <a href={icsHref(show.slug)} className={`${textLink} inline-flex items-center gap-1 mt-2 text-[13px]`} download>
                          Add to calendar (.ics)
                        </a>
                      ) : null}
                    </>
                  ) : (
                    show.scheduleNotes
                  )}
                </dd>
              </div>
            )}
            {show.rulesSummary && (
              <div>
                <dt className={DT}>Rules &amp; Scoring Format</dt>
                <dd className={`${DD} mt-1 leading-[1.55] max-w-[760px]`}>{show.rulesSummary}</dd>
              </div>
            )}
          </dl>
          {venueMissing && <p className="text-[13px] leading-snug text-ink-muted mt-4" data-testid="missing-venue">{venueMissing}.</p>}
        </div>

        <div className="zt-block grid-cols-1">
          <WebCell pad="lg" className="gap-3.5">
            <Cap as="h2">{regApplies ? 'Registration & Weigh-In Details' : 'Show Links'}</Cap>
            {(fee.amount || fee.note) && (
              <div>
                {fee.amount ? (
                  <div className={`${NUM} text-[44px] leading-none`}>
                    {fee.amount}
                    {fee.note && <span className="block sm:inline font-sans text-[15px] text-ink mt-1.5 sm:mt-0 sm:ml-2.5">{fee.note}</span>}
                  </div>
                ) : (
                  <div className="text-[15px] font-bold text-ink">{fee.note}</div>
                )}
                <div className="text-[13px] text-ink-muted mt-1.5">Entry fee</div>
              </div>
            )}
            {(deadline || show.registration.promoterContact || show.registration.weighInNotes) && (
              <dl className="text-[13px] leading-[1.5] space-y-1.5">
                {deadline && <div><dt className="inline text-ink-muted">Registration deadline: </dt><dd className="inline font-bold text-ink">{longIsoDate(deadline)}</dd></div>}
                {show.registration.promoterContact && <div><dt className="inline text-ink-muted">Promoter contact: </dt><dd className="inline text-ink">{show.registration.promoterContact}</dd></div>}
                {show.registration.weighInNotes && <div><dt className="inline text-ink-muted">Weigh-in / grouping policy: </dt><dd className="inline text-ink">{show.registration.weighInNotes}</dd></div>}
              </dl>
            )}
            {registrationMissing && <p className="text-[13px] leading-snug text-ink-muted" data-testid="missing-registration">{registrationMissing}.</p>}

            {/* Why there is no Register key, in the place the key would be. Not on a finished show (the band says
                Completed), a demo, or a show that registers on another site. */}
            {whyNoEntries && <p className="text-[14px] leading-snug text-ink" data-testid="registration-reason">{whyNoEntries}</p>}

            {/* Lifecycle Action Bar */}
            <div className="flex flex-wrap gap-2.5 mt-1">
              {show.isDemoFixture ? (
                <span className="inline-flex items-center min-h-12 px-5 border-2 border-rule-subtle text-sm font-bold uppercase tracking-[0.04em] text-ink-muted">
                  Demo show: no registration
                </span>
              ) : show.registration.externalRegistrationUrl ? (
                <a href={show.registration.externalRegistrationUrl} target="_blank" rel="noopener noreferrer" className={keyClass('pen')}>
                  External Registration Page ↗
                </a>
              ) : canRegisterInApp ? (
                <Key href={`/register/${show.slug}`} variant="pen">
                  {status.waitlisted ? 'Join Waitlist →' : 'Register Now →'}
                </Key>
              ) : null}
              <FollowShowButton slug={show.slug} isDemoFixture={!!show.isDemoFixture} />
              {show.liveScoreboardPath && (
                <Key href={show.liveScoreboardPath} variant="ink">Open Public Live Scoreboard</Key>
              )}
              {/* 046 (#17): the promoter's stream, any https link */}
              {show.livestreamUrl && (
                <a href={show.livestreamUrl} target="_blank" rel="noopener noreferrer" className={keyClass('line')}>Watch live ↗</a>
              )}
              {/* Train for this show (11/5): the gym directory ranked by this show's event implements; only when the
                  promoter has specced at least one event with a mappable implement. */}
              {trainHref && (
                <Key href={trainHref} variant="line">Find a gym to train for this show</Key>
              )}
            </div>
          </WebCell>
          {(promoterLabel || show.hostGymSlug) && (
            <WebCell pad="lg" className="gap-1.5">
              <Cap>Promoter</Cap>
              {promoterLabel && <div className="text-base font-bold text-ink">{promoterLabel}</div>}
              {show.hostGymSlug && (
                <Link href={`/gyms/${show.hostGymSlug}`} className={`${textLink} text-[13px]`}>
                  Host Gym: {show.hostGymName || show.venue.facilityName} →
                </Link>
              )}
            </WebCell>
          )}
        </div>
        {/* 046 (#14): sponsor strip, only when the promoter listed any */}
        {show.sponsors?.length ? (
          <WebCell pad="lg" className="border-t border-rule">
            <SponsorStrip sponsors={show.sponsors} />
          </WebCell>
        ) : null}
      </section>
    </div>
  );
}

// MS-14: the ISO instant from the server, shown in the reader's local time once mounted. The server render (and the
// first client paint) shows the date only, which is the same string in every zone, so hydration stays clean.
function UpdatedStamp({ iso }: { iso: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <time dateTime={iso}>{mounted ? formatLocalDateTime(iso) || formatShowDate(iso) : formatShowDate(iso)}</time>;
}
