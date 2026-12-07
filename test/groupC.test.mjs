// UI group C (12/1): public content order and one status function. Scope: audits/ui-audit-merged-part2-2026-11-27.md
// section 5 C (S13, S18 public half, S25) and audits/ui-audit-merged-2026-11-13.md rows 7, 8, 12, 14, 15, 16, 17, 19, 23.
// Behaviour of the pure helpers, plus source guards that keep each surface on the shared function.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const Z = process.env.ZT_ROOT || '..';
const MS = await import(`${Z}/lib/website/meetStatus.ts`);
const SF = await import(`${Z}/lib/website/sheetFormat.ts`);
const FMT = await import(`${Z}/lib/website/format.ts`);
const FILTERS = await import(`${Z}/lib/website/filters.ts`);
const RULES = await import(`${Z}/lib/promoter/rules.ts`);

const TODAY = '2026-12-01';
const base = { competitionStatus: 'upcoming', registrationStatus: 'open', resultsStatus: 'not_started' };
const st = (o, today = TODAY) => MS.meetStatus({ ...base, ...o }, today);

describe('S13 one status function: the competition word', () => {
  test('an upcoming show keeps the word through meet day and the day after', () => {
    assert.equal(st({ date: '2026-12-05' }).competition, 'Upcoming');
    assert.equal(st({ date: '2026-12-01' }).phase, 'upcoming');
    assert.equal(st({ date: '2026-11-30' }).phase, 'upcoming');   // a day of grace: UTC rolls over on the evening of meet day
  });
  test('a show still stored as upcoming two days after its date reads Date passed', () => {
    const s = st({ date: '2026-10-24', athleteCap: 15, rosterCount: 15 });   // staging: All Out Strongfest
    assert.equal(s.phase, 'date_passed');
    assert.equal(s.competition, 'Date passed');
    assert.equal(s.headline, 'Date passed · No results posted');
    assert.equal(s.takesEntries, false);
    assert.equal(s.closedBy, 'date');
    assert.match(s.registrationDetail, /Sat 24 Oct 2026/);
  });
  test('stored statuses the promoter set are never overridden by the calendar', () => {
    for (const c of ['live', 'completed', 'postponed', 'cancelled']) assert.equal(st({ competitionStatus: c, date: '2026-01-01' }).phase, c);
    assert.equal(st({ competitionStatus: 'live', date: '2026-01-01' }).competition, 'Live now');
  });
  test('no date on file, or the data layer filler, never reads Date passed', () => {
    for (const d of [undefined, null, '', 'Not provided', '11/14/2026']) assert.equal(st({ date: d }).phase, 'upcoming');
  });
  test('a demo fixture is frozen: its sample dates do not age it', () => {
    const s = st({ date: '2026-01-10', registrationDeadline: '2026-01-01', frozen: true });
    assert.equal(s.phase, 'upcoming');
    assert.equal(s.registrationState, 'open');
  });
});

describe('S13 one status function: registration', () => {
  test('open past its deadline is closed, and says which day', () => {
    const s = st({ date: '2026-11-14', registrationDeadline: '2026-11-07', athleteCap: 40, rosterCount: 3 }, '2026-11-10');   // staging: Iron Harbor
    assert.equal(s.registrationState, 'closed');
    assert.equal(s.closedBy, 'deadline');
    assert.equal(s.registration, 'Closed');
    assert.equal(s.registrationPhrase, 'Registration closed');
    assert.equal(s.headline, 'Upcoming · Registration closed');
    assert.equal(s.takesEntries, false);
    assert.match(s.registrationDetail, /Sat 07 Nov 2026/);
  });
  test('the deadline day itself still takes entries', () => {
    assert.equal(st({ date: '2026-11-14', registrationDeadline: '2026-11-07' }, '2026-11-07').takesEntries, true);
  });
  test('open at the cap reads Full and a new entry joins the waitlist', () => {
    const s = st({ date: '2026-12-20', athleteCap: 15, rosterCount: 15 });
    assert.equal(s.registrationState, 'full');
    assert.equal(s.registration, 'Full · Waitlist');
    assert.equal(s.headline, 'Upcoming · Full · Waitlist open');
    assert.equal(s.takesEntries, true);
    assert.equal(s.waitlisted, true);
  });
  test('a surface that has not loaded the roster cannot say Full', () => {
    assert.equal(st({ date: '2026-12-20', athleteCap: 15 }).registrationState, 'open');
  });
  test('each stored registration status has one short word and one phrase, none of them N/A', () => {
    const want = { open: ['Open', 'Registration open'], closed: ['Closed', 'Registration closed'], waitlist: ['Waitlist only', 'Waitlist only'],
      day_of_only: ['Day-of entry only', 'Day-of entry only'], not_provided: ['Not provided', 'Registration details not provided'], not_applicable: [null, null] };
    for (const [k, [short, phrase]] of Object.entries(want)) {
      const s = st({ date: '2026-12-20', registrationStatus: k });
      assert.equal(s.registration, short, k);
      assert.equal(s.registrationPhrase, phrase, k);
      assert.ok(!/N\/A/i.test(`${s.registration} ${s.registrationPhrase} ${s.headline} ${s.registrationDetail}`), k);
    }
  });
  test('a finished or cancelled show takes no entries whatever the stored registration status', () => {
    assert.equal(st({ competitionStatus: 'completed', resultsStatus: 'final' }).takesEntries, false);
    assert.equal(st({ competitionStatus: 'cancelled' }).takesEntries, false);
    assert.equal(st({ competitionStatus: 'completed', resultsStatus: 'final' }).headline, 'Completed · Final results');
    assert.equal(st({ competitionStatus: 'cancelled' }).headline, 'Cancelled');
  });
  test('the form gate agrees with the submit-time rule across the cases', () => {
    const cases = [];
    for (const registrationStatus of ['open', 'closed', 'waitlist', 'day_of_only', 'not_provided', 'not_applicable']) {
      for (const registrationDeadline of [null, '2026-11-07', '2026-12-01', '2026-12-25']) {
        for (const [athleteCap, acceptedCount] of [[null, 9], [15, 3], [15, 15], [15, 20]]) cases.push({ registrationStatus, registrationDeadline, athleteCap, acceptedCount });
      }
    }
    assert.equal(cases.length, 96);
    for (const c of cases) {
      const meet = { name: 'Test Open', acceptedCount: c.acceptedCount, listing: { registrationStatus: c.registrationStatus, registrationDeadline: c.registrationDeadline, athleteCap: c.athleteCap } };
      const gate = RULES.decideRegistrationOutcome(meet, TODAY);
      const s = st({ date: '2026-12-27', registrationStatus: c.registrationStatus, registrationDeadline: c.registrationDeadline, athleteCap: c.athleteCap, rosterCount: c.acceptedCount });
      assert.equal(s.takesEntries, gate.error === null, JSON.stringify(c));
      assert.equal(s.waitlisted, gate.status === 'waitlist', JSON.stringify(c));
    }
  });
});

describe('S13 one status function: results, rows, chips, scorer', () => {
  test('only completed + final prints official places', () => {
    const f = (c, r) => st({ competitionStatus: c, registrationStatus: 'closed', resultsStatus: r }).officialFinal;
    assert.equal(f('upcoming', 'not_started'), false);
    assert.equal(f('live', 'in_progress'), false);
    assert.equal(f('completed', 'provisional'), false);
    assert.equal(f('live', 'final'), false);
    assert.equal(f('completed', 'final'), true);
  });
  test('results words', () => {
    assert.equal(st({ resultsStatus: 'not_started' }).results, 'No results yet');
    assert.equal(st({ competitionStatus: 'live', resultsStatus: 'in_progress' }).results, 'Live standings, provisional');
    assert.equal(st({ competitionStatus: 'completed', resultsStatus: 'provisional' }).headline, 'Completed · Provisional results');
    assert.equal(st({ competitionStatus: 'completed', resultsStatus: 'final' }).results, 'Final results');
  });
  test('show rows: one phrase, live in pen, external shows register elsewhere', () => {
    assert.deepEqual(MS.showRowStatus({ competitionStatus: 'live', registrationStatus: 'closed', resultsStatus: 'in_progress' }, TODAY), { text: 'Live now · Provisional standings', live: true });
    assert.deepEqual(MS.showRowStatus({ date: '2026-12-05', ...base }, TODAY), { text: 'Upcoming · Registration open', live: false });
    assert.equal(MS.showRowStatus({ date: '2026-10-24', ...base }, TODAY).text, 'Date passed · No results posted');
    assert.equal(MS.showRowStatus({ date: '2026-10-24', ...base, isDemoFixture: true }, TODAY).text, 'Upcoming · Registration open');
    assert.deepEqual(MS.showRowStatus({ date: '2026-10-24', ...base, externalUrl: 'https://example.com' }, TODAY), { text: 'Upcoming · Registers elsewhere', live: false });
  });
  test('the Upcoming filter leaves out a show whose date has passed; All keeps it', () => {
    const mk = (slug, date) => ({ slug, name: slug, date, ...base, venue: { city: 'York', state: 'PA', country: 'US' }, implementTags: [], divisionLabels: [] });
    const shows = [mk('next', '2026-12-05'), mk('stale', '2026-10-24')];
    assert.deepEqual(FILTERS.filterPublicShows(shows, { competitionStatus: 'upcoming', today: TODAY }).map((s) => s.slug), ['next']);
    assert.deepEqual(FILTERS.filterPublicShows(shows, { competitionStatus: 'ALL', today: TODAY }).map((s) => s.slug), ['next', 'stale']);
  });
  test('the chip word for a list of shows', () => {
    assert.equal(MS.competitionWord('upcoming', '2026-12-05', { today: TODAY }), 'Upcoming');
    assert.equal(MS.competitionWord('upcoming', '2026-10-24', { today: TODAY }), 'Date passed');
    assert.equal(MS.competitionWord('completed', '2024-06-01', { today: TODAY }), 'Completed');
    assert.equal(MS.competitionWord('results_pending'), 'results pending');
    assert.equal(MS.competitionWord(''), '');
  });
  test('the scorer REV word: Final only from the server flag', () => {
    assert.equal(MS.scorerRevWord('final', false), 'Final');
    assert.equal(MS.scorerRevWord('final', true), 'Final');
    assert.equal(MS.scorerRevWord('provisional', true), 'Locked');
    assert.equal(MS.scorerRevWord('in_progress', false), 'Provisional');
    assert.equal(MS.scorerRevWord(null, false), 'Provisional');       // unlinked phone
    assert.equal(MS.scorerRevWord(undefined, true), 'Locked');
  });
  test('every surface reads the one function, and the three old mappers are gone', () => {
    for (const f of ['components/promoter/PromoterMeetDetailClient.tsx', 'components/register/RegisterClient.tsx',
      'components/website/ShowDetailClient.tsx']) {
      assert.ok(/import \{[^}]*\bmeetStatus\b[^}]*\} from '@\/lib\/website\/meetStatus'/.test(read(f)), `${f} imports meetStatus`);
    }
    // UI group E (12/2, S11): My Meets reads the status through the triage helper, which is the same one function.
    const dash = read('components/promoter/PromoterDashboardClient.tsx');
    assert.ok(/import \{[^}]*\bsummaryStatus\b[^}]*\} from '@\/lib\/promoter\/triage'/.test(dash), 'My Meets reads summaryStatus');
    const triage = read('lib/promoter/triage.ts');
    assert.ok(/import \{[^}]*\bmeetStatus\b[^}]*\} from '\.\.\/website\/meetStatus'/.test(triage), 'triage imports meetStatus');
    assert.ok(/export function summaryStatus[^{]*\{\s*return meetStatus\(/.test(triage), 'summaryStatus is meetStatus');
    for (const f of ['components/scorer/ScorerShell.tsx', 'components/judge/JudgePad.tsx']) assert.ok(read(f).includes('scorerRevWord('), `${f} uses scorerRevWord`);
    assert.ok(read('components/website/ShowRows.tsx').includes("from '@/lib/website/meetStatus'"));
    for (const f of ['app/gyms/[slug]/page.tsx', 'app/athletes/[username]/page.tsx', 'components/promoter/AthleteMeetsSection.tsx']) assert.ok(read(f).includes('competitionWord('), `${f} uses competitionWord`);
    assert.ok(!/export function describeShowLifecycle/.test(read('lib/website/filters.ts')));
    assert.ok(!/export function competitionStatusLabel/.test(read('lib/website/profileLinks.ts')));
    assert.ok(!/export function showRowStatus/.test(read('lib/website/sheetFormat.ts')));
    assert.ok(!/'Locked' : 'Provisional'/.test(read('components/scorer/ScorerShell.tsx') + read('components/judge/JudgePad.tsx')), 'no inline REV word');
  });
  test('the sync link keeps results_status from the pull, and the scorer passes it to the title block', () => {
    const ctl = read('lib/sync/controller.ts');
    assert.ok(/resultsStatus\?: string \| null;/.test(ctl));
    assert.ok(ctl.includes('this.link = { ...this.link, competitionStatus, resultsStatus }'));
    assert.ok(read('components/strongman-app.jsx').includes('resultsStatus={sync.link?.resultsStatus ?? null}'));
  });
  test('the show band prints the status once and the register page reads the same call', () => {
    const show = read('components/website/ShowDetailClient.tsx');
    assert.ok(show.includes("status={[status.headline, show.isDemoFixture && 'Demo Fixture (Sample Data)']}"));
    assert.ok(!show.includes('Registration Status:'), 'no second registration status line');
    assert.ok(!/<Cap>Registration<\/Cap>/.test(show), 'no registration fact cell');
    const reg = read('components/register/RegisterClient.tsx');
    assert.ok(reg.includes('status.headline'));
    assert.ok(reg.includes('status.registrationDetail'));
    assert.ok(!reg.includes('decideRegistrationOutcome'), 'the page gate is the status function; the submit gate stays in the api');
  });
});

describe('row 14 show page', () => {
  test('missingLine says everything a block lacks once', () => {
    assert.equal(SF.missingLine(['schedule', 'rules']), 'Schedule, rules: not provided by the promoter');
    assert.equal(SF.missingLine([false, 'entry fee', null, 'promoter contact', undefined]), 'Entry fee, promoter contact: not provided by the promoter');
    assert.equal(SF.missingLine(['weights by division'], 'by the source'), 'Weights by division: not provided by the source');
    assert.equal(SF.missingLine([false, null]), '');
  });
  test('a second line that repeats the first is dropped; one that adds something stays', () => {
    assert.equal(FMT.repeatsLine('Yoke Crossbar Height: 44" Yoke Bar (100 lb Keg)', '44" Yoke Bar · 100 lb Keg'), true);
    assert.equal(FMT.repeatsLine('Basket Keg Count & Load: 8 Empty Kegs (0 Plates)', '8 Empty Kegs (No Added Plates)'), true);
    assert.equal(FMT.repeatsLine('Basket Keg Count & Load: 11 Kegs + 50 lb Plates (~355 lbs)', '11 Kegs + 50 lbs Plates (~355 lbs Total)'), true);
    assert.equal(FMT.repeatsLine('132 lb (light 110)', '60 kg (light 50)'), false);
    assert.equal(FMT.repeatsLine('Bar height: 48 in', '250 lbs'), false);
    assert.equal(FMT.repeatsLine('', '250 lbs'), false);
  });
  test('weightCell: a plain load is numeric and keeps its unit mirror; a callout is a description with no echo', () => {
    const ev = { divisionWeights: { a: 250 }, divisionDefaultHeights: { a: '48 in' }, heightLabel: 'Bar height' };
    const load = FMT.weightCell(ev, 'a', 'imperial');
    assert.equal(load.main, '250 lbs');
    assert.equal(load.numeric, true);
    assert.equal(load.lines.length, 2);
    assert.ok(load.lines.some((l) => /kg/.test(l)) && load.lines.includes('Bar height: 48 in'));
    const callout = FMT.weightCell({ pitCrewCallout: { byDivision: { a: { headline: '44" Yoke Bar · 100 lb Keg' } } }, divisionDefaultHeights: { a: '44" Yoke Bar (100 lb Keg)' }, heightLabel: 'Yoke Crossbar Height' }, 'a', 'imperial');
    assert.equal(callout.numeric, false);
    assert.deepEqual(callout.lines, []);
    assert.deepEqual(FMT.weightCell({}, 'a', 'imperial'), { main: '', numeric: false, load: '', note: '', lines: [] });
    // a light tier is a note under the figure, not part of the display-size text
    const light = FMT.weightCell({ divisionWeights: { a: 60 }, divisionLightWeights: { a: 50 }, hasTrumpWeight: true }, 'a', 'metric');
    assert.deepEqual([light.load, light.note, light.numeric], ['60 kg', 'light 50', true]);
    assert.deepEqual([load.load, load.note], ['250 lbs', '']);
    assert.deepEqual([callout.load, callout.note], [callout.main, '']);
    for (const [s, n] of [['60 kg (light 50)', true], ['120 lbs / hand', true], ['90 lbs added', true], ['Group 1 Vehicle · Compact Car', false], ['8 Empty Kegs', false]]) {
      const cell = FMT.weightCell({ pitCrewCallout: { byDivision: { a: { headline: s } } } }, 'a', 'imperial');
      assert.equal(cell.numeric, n, s);
    }
  });
  test('the page prints one stamp, no per-field filler, and the claim prompt is not a ruled block', () => {
    const show = read('components/website/ShowDetailClient.tsx');
    assert.equal((show.match(/Last updated:/g) || []).length, 1);
    assert.ok(!show.includes('Snapshot updated'));
    assert.ok(!/\|\| 'Not provided'\}<\/dd>/.test(show), 'no "Not provided" under a label in the venue or registration lists');
    for (const id of ['missing-venue', 'missing-registration', 'missing-weights']) assert.ok(show.includes(`'${id}'`) || show.includes(`"${id}"`), id);
    assert.ok(show.includes("w.numeric ? `${NUM} text-[22px] leading-[26px]` : 'text-[15px] leading-[22px] text-ink'"));
    const claim = read('components/website/ClaimResultClient.tsx');
    assert.ok(!claim.includes('zt-block'));
  });
});

describe('row 23 + S18 results', () => {
  test('the report and the show page draw the same stats strip and podium cells', () => {
    const blocks = read('components/website/ResultsBlocks.tsx');
    assert.ok(blocks.includes('data-testid="results-stats"') && blocks.includes('export function PodiumBlocks'));
    for (const f of ['components/website/MeetReportClient.tsx', 'components/website/ShowDetailClient.tsx']) {
      const src = read(f);
      assert.ok(src.includes('<ResultsStats ') && src.includes('<PodiumBlocks '), f);
    }
  });
  test('podium cells print for All Divisions only, and the standings table carries the place numerals and the tag', () => {
    const show = read('components/website/ShowDetailClient.tsx');
    assert.ok(show.includes("status.officialFinal && selectedDivId === 'ALL' && sortedDivisions.length > 1"));
    assert.ok(!show.includes('completed-results-heading'), 'the separate podium section is gone');
    assert.ok(show.includes("row.overallPlace <= 3 && row.totalPoints > 0 ? 'text-[28px]' : 'text-xl'"));
    assert.ok(show.includes("divView.isOfficialFinal ? 'Finalized' : 'Provisional'"));
  });
});

// ---------- rows 7, 8, 12, 15, 16, 17, 19 and S25 (second half of group C) ----------
const EQ = await import(`${Z}/lib/website/equipmentGroups.ts`);
const PR = await import(`${Z}/lib/website/prBoard.ts`);
const FS = await import(`${Z}/lib/website/firstShow.ts`);

describe('row 8: gym equipment grouped under its category, one line for missing sizes', () => {
  const item = (name, category, details) => ({ name, category, ...(details ? { details } : {}) });
  test('Strongman first, then Powerlifting, then the rest by name; items keep their order', () => {
    const g = EQ.groupEquipment([item('Combo rack', 'Powerlifting'), item('Sled', 'conditioning'), item('Log', 'Strongman'), item('Axle', 'strongman'), item('Chalk', '')]);
    assert.deepEqual(g.groups.map((x) => x.label), ['Strongman', 'Powerlifting', 'Conditioning', 'Other']);
    assert.deepEqual(g.groups[0].items.map((i) => i.name), ['Log', 'Axle']);
    assert.equal(g.total, 5);
  });
  test('the missing line counts what has no sizes and is empty when everything has them', () => {
    assert.equal(EQ.groupEquipment([item('Log', 'Strongman'), item('Axle', 'Strongman')]).missingLine, 'Sizes and weights not supplied.');
    assert.equal(EQ.groupEquipment([item('Log', 'Strongman', '10 and 12 in'), item('Axle', 'Strongman'), item('Yoke', 'Strongman')]).missingLine, 'Sizes and weights not supplied for 2 of 3 items.');
    assert.equal(EQ.groupEquipment([item('Log', 'Strongman', '10 in')]).missingLine, '');
    assert.deepEqual(EQ.groupEquipment([]), { total: 0, withDetails: 0, groups: [], missingLine: '' });
  });
  test('the gym page uses it, and the directory vocabulary module is untouched', () => {
    const page = read('app/gyms/[slug]/page.tsx');
    assert.ok(page.includes("from '@/lib/website/equipmentGroups'") && page.includes('groupEquipment(gym.equipment)'));
    assert.ok(page.includes('data-testid="equipment-missing"') && page.includes('data-testid="gym-claim-row"'));
    assert.ok(!/\{[^}]*'Size \/ weight range not provided'/.test(page), 'no per-item filler');
    const vocab = read('lib/website/gymEquipment.ts');
    assert.ok(vocab.includes('export const GYM_EQUIPMENT') && vocab.includes('export function sortEquipmentTags'));
  });
});

describe('row 17: athlete bests grouped by show', () => {
  test('bests from one show and division share a group; order follows the first best', () => {
    const b = (label, showHref, divisionName) => ({ label, showName: showHref, showHref, dateLabel: 'Sat 24 Oct 2026', divisionName });
    const g = PR.groupBestsByShow([b('Log', '/shows/a', 'Open'), b('Yoke', '/shows/b', 'Open'), b('Stones', '/shows/a', 'Open'), b('Keg', '/shows/a', 'Masters')]);
    assert.deepEqual(g.map((x) => [x.showHref, x.divisionName, x.items.length]), [['/shows/a', 'Open', 2], ['/shows/b', 'Open', 1], ['/shows/a', 'Masters', 1]]);
    assert.deepEqual(PR.groupBestsByShow([]), []);
  });
  test('the page leads with the competition record and keeps self-reported PRs out of a ruled block', () => {
    const page = read('app/athletes/[username]/page.tsx');
    assert.ok(page.includes('groupBestsByShow(') && page.includes('id="record-heading"') && page.includes('id="prs-heading"'));
    assert.ok(page.indexOf('id="record-heading"') < page.indexOf('id="prs-heading"'), 'record before PRs');
  });
});

describe('S25: step 1 of the register form reports every field', () => {
  const meet = { name: 'Test Open', slug: 'test-open', date: '2026-12-05', divisions: [{ id: 'd1', name: 'Open' }], listing: { registrationStatus: 'open' } };
  const GOOD = { divisionId: 'd1', athleteName: 'Jordan Demo', email: 'jordan@example.com', emergencyContact: 'Taylor Demo 717-555-0199', dateOfBirth: '1990-05-01', guardian: null };
  const full = (o) => ({ slug: meet.slug, ...GOOD, ...o, waiverAccepted: true, waiverVersion: 'v1' });
  const fields = (o) => RULES.validateRegistrationFields({ ...GOOD, ...o }, meet, TODAY);

  test('an empty form names all five fields, division first', () => {
    const e = fields({ divisionId: '', athleteName: '', email: '', emergencyContact: '', dateOfBirth: '' });
    assert.deepEqual(Object.keys(e).sort(), ['athleteName', 'dateOfBirth', 'divisionId', 'email', 'emergencyContact']);
    assert.equal(RULES.firstRegistrationError(e), 'divisionId');
    assert.equal(RULES.firstRegistrationError(fields({ email: 'nope', dateOfBirth: '' })), 'email');
    assert.equal(RULES.firstRegistrationError(fields({})), null);
    assert.deepEqual(fields({}), {});
  });
  test('a minor with no guardian gets a line on each guardian field; an adult gets none', () => {
    const e = fields({ dateOfBirth: '2011-01-01', guardian: { name: '', contact: '' } });
    assert.deepEqual(Object.keys(e), ['guardianName', 'guardianContact']);
    assert.match(e.guardianName, /guardian full name/);
    assert.match(e.guardianContact, /phone number with at least 7 digits or an email/);
    assert.deepEqual(fields({ dateOfBirth: '2011-01-01', guardian: { name: 'Pat Demo', contact: 'pat@example.com' } }), {});
    assert.match(fields({ dateOfBirth: '2020-01-01' }).dateOfBirth, /at least 12/);
    assert.equal(fields({ dateOfBirth: '2020-01-01' }).guardianName, undefined);
  });
  test('clean per field means clean for the one-message validator, and its message is one of the field lines', () => {
    const values = {
      divisionId: ['d1', '', 'zz'],
      athleteName: ['Jordan Demo', ' ', 'J'],
      email: ['jordan@example.com', 'jordan@', ''],
      emergencyContact: ['Taylor Demo 717-555-0199', '717-555-0199', 'Taylor'],
      dateOfBirth: ['1990-05-01', '', '2011-01-01', '2020-01-01', '2999-01-01', '1890-01-01'],
      guardian: [null, { name: 'Pat Demo', contact: '717-555-0100' }, { name: 'Pat Demo', contact: 'x' }, { name: '', contact: '717-555-0100' }],
    };
    let n = 0;
    for (const divisionId of values.divisionId) for (const athleteName of values.athleteName) for (const email of values.email)
      for (const emergencyContact of values.emergencyContact) for (const dateOfBirth of values.dateOfBirth) for (const guardian of values.guardian) {
        const o = { divisionId, athleteName, email, emergencyContact, dateOfBirth, guardian };
        const e = RULES.validateRegistrationFields(o, meet);
        const one = RULES.validateRegistrationInput(full(o), meet);
        assert.equal(Object.keys(e).length === 0, one === null, JSON.stringify(o));
        if (one && one !== 'Please select a valid division for this meet.') assert.ok(Object.values(e).includes(one), `${one} | ${JSON.stringify(e)}`);
        n += 1;
      }
    assert.equal(n, 3 * 3 * 3 * 3 * 6 * 4);
  });
  test('the form turns the browser bubble off, keeps required, and prints the line under each field', () => {
    const src = read('components/register/RegisterClient.tsx');
    assert.ok(src.includes('<form onSubmit={goToStep2} noValidate'));
    assert.ok((src.match(/^\s+required$/gm) || []).length >= 6, 'required kept on the inputs');
    for (const f of RULES.REGISTRATION_FIELDS) assert.ok(src.includes(`<FieldError field="${f}" errors={fieldErrors} />`), f);
    assert.ok(src.includes('data-field-error={field}') && src.includes('text-[11px] font-bold uppercase') && src.includes('text-redpen'));
    assert.ok(src.includes('aria-invalid={fieldErrors.emergencyContact ? true : undefined}'));
    assert.ok(src.includes("describedBy('emergencyContact', 'reg-emergency-help')"));
    assert.ok(src.includes('el?.focus({ preventScroll: true });') && src.includes("el?.scrollIntoView({ block: 'center' });"));
  });
});

describe('rows 7, 12, 15, 16, 19: source guards', () => {
  test('row 7: the people directory draws each entry with its own rule and no filler cells', () => {
    const src = read('components/website/AthletesBrowser.tsx');
    assert.ok(src.includes('data-testid="people-grid"') && src.includes('max-w-[440px]'));
    assert.ok(!/aria-hidden="true" className="hidden (sm|md|lg):block/.test(src), 'no blank filler cells');
  });
  test('row 12: the landing keys follow the heading and FIND A SHOW is the pen key', () => {
    const src = read('app/website/page.tsx');
    assert.ok(src.includes('data-testid="hero-keys"'));
    assert.ok(src.includes('<Key href="/shows" variant="pen">Find a Show</Key>'));
    assert.ok(src.indexOf('<h1') < src.indexOf('data-testid="hero-keys"'));
    assert.equal((src.match(/variant="pen"/g) || []).length, 1, 'one pen key on the landing page');
  });
  test('row 15: FAQ rows are closed disclosures 48 px tall; a phone gets one jump control; three prerequisite lines', () => {
    const how = read('app/how-it-works/page.tsx');
    assert.ok(how.includes('<details') && how.includes('<summary className="flex min-h-12'));
    assert.ok(!how.includes('<details open') && !how.includes('<dd') && !how.includes('<dt'));
    const first = read('app/how-it-works/first-show/page.tsx');
    for (const [src, label] of [[how, 'Jump to section'], [first, 'Jump to step']]) {
      assert.ok(src.includes(`label="${label}"`) && src.includes('className="sm:hidden"') && src.includes('<div className="hidden sm:flex flex-wrap gap-2">'), label);
    }
    assert.equal(FS.FIRST_SHOW_INTRO.needs.length, 3);
    for (const n of FS.FIRST_SHOW_INTRO.needs) assert.ok(n.length <= 33, n);   // one line at 390 px in the mono face
    assert.ok(first.includes('data-testid="public-side-note"') && !first.includes('<WebCell className="bg-ground">'));
    assert.ok(read('components/website/JumpSelect.tsx').includes('window.location.hash = id'));
  });
  test('row 16: every guide screenshot links to the full-size picture and has a single 1 px rule', () => {
    const first = read('app/how-it-works/first-show/page.tsx');
    assert.ok(first.includes('<a href={img.src} target="_blank" rel="noopener noreferrer"'));
    assert.ok(first.includes('className={`${actionLink} self-start text-[13px]`}>View full-size</span>'));
    assert.ok(first.includes('className="w-full h-auto border border-rule"') && !first.includes('h-auto border-2'));
  });
  test('row 19: the gym claim form is one frame with a text switch, and the claim row sits with the band', () => {
    const claim = read('app/gyms/[slug]/claim/GymClaimClient.tsx');
    assert.ok(!claim.includes('role="tablist"') && claim.includes('data-testid="claim-mode-switch"') && claim.includes('data-testid="gym-claim-form"'));
  });
});
