// UI group E (12/2, part 2 audit S9 the account hub, S11 My Meets triage, S15 five editor tabs, S17 the desk and the
// registrations list on a phone, S18 results in the editor, S19 a hidden results flag, S20 the import page's gym band,
// S21 one admin band, S22 a decided list with undo, and Kurt's two decisions: the phone nav and the colour fix key).
// Behaviour of the pure helpers, plus source guards that keep each surface on the shared part.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const Z = process.env.ZT_ROOT || '..';
const T = await import(`${Z}/lib/promoter/triage.ts`);
const H = await import(`${Z}/lib/website/accountHub.ts`);
const ER = await import(`${Z}/lib/promoter/editorResults.ts`);
const G = await import(`${Z}/lib/website/myGym.ts`);
const XF = await import(`${Z}/lib/exportFederation.ts`);
const R = await import(`${Z}/lib/website/meetReport.ts`);
const S = await import(`${Z}/lib/website/standingsAdapter.ts`);
const F = await import(`${Z}/lib/website/fixtures.ts`);

const TODAY = '2026-12-02';
const meet = (over = {}, listing = {}) => ({
  serverId: 'm1', slug: 'm1', name: 'Meet', date: '2026-12-20', athleteCount: 0, pendingCount: 0,
  ...over,
  listing: { competitionStatus: 'upcoming', registrationStatus: 'open', resultsStatus: 'not_started', registrationDeadline: null, athleteCap: null,
    isPublicListed: true, resultsSubmittedAt: null, importedFrom: null, federation: '', ...listing },
});
const ids = (m) => T.meetNeeds(m, TODAY).map((n) => n.id);

describe('S11 what a meet needs from its promoter', () => {
  test('an upcoming meet with nothing waiting needs nothing', () => assert.deepEqual(T.meetNeeds(meet(), TODAY), []));
  test('pending entries are counted, in pen before the day and in red from the day on', () => {
    const before = T.meetNeeds(meet({ pendingCount: 3 }), TODAY);
    assert.deepEqual(before, [{ id: 'entries', text: '3 registrations to review', tone: 'pen' }]);
    assert.equal(T.meetNeeds(meet({ pendingCount: 1, date: TODAY }), TODAY)[0].text, '1 registration to review');
    assert.equal(T.meetNeeds(meet({ pendingCount: 1, date: TODAY }), TODAY)[0].tone, 'red');
    assert.equal(T.meetNeeds(meet({ pendingCount: 3, date: '2026-11-14' }), TODAY)[0].tone, 'red');   // staging: Iron Harbor
  });
  test('a show still stored as upcoming after its date says so in red', () => {
    const n = T.meetNeeds(meet({ date: '2026-10-24' }), TODAY);
    assert.deepEqual(n.map((x) => [x.id, x.tone]), [['date', 'red']]);
  });
  test('a deadline inside the week is named; further out, past, or with entries closed it is not', () => {
    assert.equal(T.meetNeeds(meet({}, { registrationDeadline: TODAY }), TODAY)[0].text, 'Registration closes today');
    assert.equal(T.meetNeeds(meet({}, { registrationDeadline: '2026-12-03' }), TODAY)[0].text, 'Registration closes tomorrow');
    assert.equal(T.meetNeeds(meet({}, { registrationDeadline: '2026-12-09' }), TODAY)[0].text, 'Registration closes in 7 days');
    assert.deepEqual(ids(meet({}, { registrationDeadline: '2026-12-10' })), []);
    assert.deepEqual(ids(meet({}, { registrationDeadline: '2026-12-01' })), []);
    assert.deepEqual(ids(meet({}, { registrationDeadline: '2026-12-03', registrationStatus: 'closed' })), []);
  });
  test('a completed show: not final, then not sent to a federation that expects it', () => {
    assert.deepEqual(ids(meet({ date: '2026-11-28' }, { competitionStatus: 'completed', resultsStatus: 'provisional' })), ['final']);
    assert.deepEqual(ids(meet({ date: '2026-11-28' }, { competitionStatus: 'completed', resultsStatus: 'final' })), []);
    assert.deepEqual(ids(meet({ date: '2026-11-28' }, { competitionStatus: 'completed', resultsStatus: 'final', federation: 'Unsanctioned' })), []);
    const sc = (date) => T.meetNeeds(meet({ date }, { competitionStatus: 'completed', resultsStatus: 'final', federation: 'Strongman Corporation' }), TODAY);
    assert.deepEqual(sc('2026-11-28').map((x) => [x.id, x.tone]), [['federation', 'pen']]);
    assert.deepEqual(sc('2026-11-20').map((x) => [x.id, x.tone]), [['federation', 'red']]);   // past the seven days
    assert.deepEqual(ids(meet({ date: '2026-11-20' }, { competitionStatus: 'completed', resultsStatus: 'final', federation: 'USS', resultsSubmittedAt: '2026-11-21T10:00:00Z' })), []);
    assert.equal(T.meetNeeds(meet({ date: '2026-11-01' }, { competitionStatus: 'completed', resultsStatus: 'final', federation: 'USS' }), TODAY)[0].tone, 'pen');   // no window on file for USS
  });
  test('an imported show owes nothing', () => {
    assert.deepEqual(ids(meet({ date: '2024-06-01' }, { competitionStatus: 'completed', resultsStatus: 'provisional', importedFrom: 'ironpodium', federation: 'USS' })), []);
  });
  test('the federation window is the exporter\'s number', () => assert.equal(T.FEDERATION_WINDOW_DAYS, XF.SC_RESULTS_WINDOW_DAYS));
  test('sanctioned means a named federation', () => {
    for (const f of ['', '  ', null, undefined, 'Unsanctioned', 'un-sanctioned', 'None', 'N/A', 'not sanctioned']) assert.equal(T.isSanctioned(f), false, String(f));
    for (const f of ['USS', 'Strongman Corporation', 'OSG']) assert.equal(T.isSanctioned(f), true, f);
  });
});

describe('S19 results the public cannot open', () => {
  const done = { competitionStatus: 'completed', resultsStatus: 'final' };
  test('completed, results in, unlisted and not sent: hidden', () => {
    const m = meet({ date: '2026-11-28' }, { ...done, isPublicListed: false });   // staging: DRY RUN 2
    assert.equal(T.resultsHidden(m), true);
    assert.deepEqual(ids(m), ['hidden']);
  });
  test('listed, or marked as sent (037 opens the page), or with no results yet: not hidden', () => {
    assert.equal(T.resultsHidden(meet({}, { ...done, isPublicListed: true })), false);
    assert.equal(T.resultsHidden(meet({}, { ...done, isPublicListed: false, resultsSubmittedAt: '2026-11-29T10:00:00Z' })), false);
    assert.equal(T.resultsHidden(meet({}, { competitionStatus: 'completed', resultsStatus: 'not_started', isPublicListed: false })), false);
    assert.equal(T.resultsHidden(meet({}, { isPublicListed: false })), false);
  });
});

describe('S11 the order of My Meets', () => {
  const rows = [
    meet({ serverId: 'done-old', date: '2024-06-01' }, { competitionStatus: 'completed' }),
    meet({ serverId: 'far', date: '2027-03-01' }),
    meet({ serverId: 'nodate', date: '' }),
    meet({ serverId: 'passed', date: '2026-10-24' }),
    meet({ serverId: 'live', date: '2026-12-02' }, { competitionStatus: 'live' }),
    meet({ serverId: 'done-new', date: '2026-11-28' }, { competitionStatus: 'completed' }),
    meet({ serverId: 'soon', date: '2026-12-05' }),
    meet({ serverId: 'off', date: '2026-12-01' }, { competitionStatus: 'cancelled' }),
  ];
  const t = T.triageMeets(rows, TODAY);
  test('ahead first: live, then by date with a passed date leading and no date last', () => {
    assert.deepEqual(t.upcoming.map((m) => m.serverId), ['live', 'passed', 'soon', 'far', 'nodate']);
  });
  test('over second: completed and cancelled, newest first', () => {
    assert.deepEqual(t.completed.map((m) => m.serverId), ['off', 'done-new', 'done-old']);
  });
  test('every meet lands in exactly one group, and ties keep the server order', () => {
    assert.equal(t.upcoming.length + t.completed.length, rows.length);
    const same = T.triageMeets([meet({ serverId: 'a' }), meet({ serverId: 'b' })], TODAY);
    assert.deepEqual(same.upcoming.map((m) => m.serverId), ['a', 'b']);
    assert.deepEqual(T.triageMeets([], TODAY), { upcoming: [], completed: [] });
  });
});

describe('S9 the account hub', () => {
  const card = (over = {}) => ({ id: 'c', userId: 'u', federation: 'uss', federationOther: null, memberNumber: '1', expiresOn: '2027-03-01', imagePath: 'p', createdAt: '', ...over });
  test('membership: nothing on file, valid, soon, expired, and the latest card leads', () => {
    assert.deepEqual([H.membershipCell([], TODAY).value, H.membershipCell([], TODAY).tone], ['No card on file', 'muted']);
    assert.equal(H.membershipCell([card()], TODAY).tone, 'ink');
    assert.match(H.membershipCell([card()], TODAY).detail, /^Expires 2027-03-01$/);
    assert.equal(H.membershipCell([card({ expiresOn: '2026-12-20' })], TODAY).tone, 'pen');
    assert.equal(H.membershipCell([card({ expiresOn: '2026-11-01' })], TODAY).tone, 'red');
    const two = H.membershipCell([card({ expiresOn: '2026-11-01' }), card({ federation: 'other', federationOther: 'OSG', expiresOn: '2027-06-01' })], TODAY);
    assert.equal(two.value, 'OSG');
    assert.match(two.detail, /1 more on file$/);
  });
  const entry = (over = {}) => ({ meetServerId: 'x', slug: 'x', name: 'Entered Open', date: '2026-12-12', competitionStatus: 'upcoming', resultsStatus: 'not_started', isPublicListed: true,
    kind: 'registration', following: false, registrationStatus: 'accepted', waitlisted: false, divisionName: 'Open', createdAt: '', ...over });
  test('meets: the nearest date ahead wins, whoever runs it', () => {
    const c = H.meetsCell([meet({ name: 'My Show', date: '2026-12-20' })], [entry()], TODAY);
    assert.equal(c.value, 'Entered Open');
    assert.match(c.detail, /you are entered$/);
    assert.equal(H.meetsCell([meet({ name: 'My Show', date: '2026-12-05' })], [entry()], TODAY).value, 'My Show');
    assert.match(H.meetsCell([], [entry({ registrationStatus: 'pending' })], TODAY).detail, /your entry is pending$/);
    assert.match(H.meetsCell([], [entry({ registrationStatus: 'pending', waitlisted: true })], TODAY).detail, /you are on the waitlist$/);
  });
  test('meets: declined, withdrawn, followed-only, completed and past meets are not "next"', () => {
    for (const e of [entry({ registrationStatus: 'declined' }), entry({ registrationStatus: 'withdrawn' }), entry({ kind: 'follow', registrationStatus: null }),
      entry({ competitionStatus: 'completed' }), entry({ date: '2026-11-01' }), entry({ date: '' })]) {
      assert.equal(H.meetsCell([], [e], TODAY).value, e.kind === 'follow' ? 'No meets yet' : 'No upcoming meet');
    }
  });
  test('meets: entries waiting on the account are counted and set in pen, with or without a next meet', () => {
    const a = H.meetsCell([meet({ name: 'My Show', pendingCount: 2 })], [], TODAY);
    assert.equal(a.tone, 'pen');
    assert.match(a.detail, /you run it · 2 registrations to review in My Meets$/);
    const b = H.meetsCell([meet({ date: '2026-11-14', pendingCount: 3 })], [], TODAY);
    assert.deepEqual([b.value, b.detail, b.tone], ['No upcoming meet', '3 registrations to review in My Meets', 'pen']);
    assert.deepEqual([H.meetsCell([], [], TODAY).value, H.meetsCell([], [], TODAY).tone], ['No meets yet', 'muted']);
  });
  test('gym: an owned listing, a new one in review, a claim in review, a removed one, none', () => {
    assert.deepEqual(H.gymCell([{ name: 'Hercules', status: 'claimed' }], []), { value: 'Hercules', detail: 'Listed in the Gym Directory', tone: 'ink' });
    assert.equal(H.gymCell([{ name: 'New', status: 'pending' }], []).detail, 'New listing, waiting for review');
    assert.match(H.gymCell([{ name: 'New', status: 'pending' }, { name: 'Hercules', status: 'claimed' }], []).detail, /^Listed in the Gym Directory · 1 more$/);
    assert.deepEqual(H.gymCell([], [{ status: 'rejected', gymName: 'A' }, { status: 'pending', gymName: '580 Barbell' }]), { value: '580 Barbell', detail: 'Claim sent, waiting for review', tone: 'pen' });
    assert.equal(H.gymCell([{ name: 'Gone', status: 'removed' }], []).value, 'Listing removed');
    assert.equal(H.gymCell([], [{ status: 'rejected', gymName: 'A' }]).value, 'No gym yet');
  });
});

describe('S15 five tabs', () => {
  test('the tabs, in the order a show is run', () => {
    assert.deepEqual(ER.EDITOR_TABS.map((t) => t.id), ['setup', 'listing', 'entries', 'meetday', 'results']);
    assert.deepEqual(ER.EDITOR_TABS.map((t) => t.label), ['Setup', 'Listing', 'Entries', 'Meet Day', 'Results']);
  });
  test('the roster lives on Entries; the other four builder sections stack on Setup', () => {
    for (const s of ['meet', 'divisions', 'events', 'stations']) assert.equal(ER.tabOfBuilderSection(s), 'setup');
    assert.equal(ER.tabOfBuilderSection('athletes'), 'entries');
  });
  test('Results appears with the first score or once the meet is completed', () => {
    assert.equal(ER.showsResultsTab({ competitionStatus: 'upcoming' }, 0), false);
    assert.equal(ER.showsResultsTab({ competitionStatus: 'live' }, 1), true);
    assert.equal(ER.showsResultsTab({ competitionStatus: 'completed' }, 0), true);
  });
});

describe('S18 results in the editor are the public page\'s results', () => {
  const completed = F.DEMO_SHOW_RECORDS.find((s) => s.competitionStatus === 'completed' && s.resultsStatus === 'final');
  const upcoming = F.DEMO_SHOW_RECORDS.find((s) => s.competitionStatus === 'upcoming');
  test('same totals and the same podiums as the post-meet report', () => {
    const report = R.buildMeetReport(completed, S.buildAllDivisionResultsViews(completed), null);
    const e = ER.editorResults({ name: completed.name, slug: completed.slug, date: completed.date }, completed.state, completed);
    assert.deepEqual(e.totals, report.totals);
    assert.deepEqual(e.divisions, report.divisions);
    assert.equal(e.isFinal, true);
    assert.equal(e.hasScores, true);
    assert.ok(e.divisions.some((d) => d.podium.length > 0));
  });
  test('provisional is not final; no scores means no podiums', () => {
    const e = ER.editorResults({ name: 'x', slug: 'x', date: '2026-12-20' }, completed.state, { competitionStatus: 'completed', resultsStatus: 'provisional' });
    assert.equal(e.isFinal, false);
    const u = ER.editorResults({ name: upcoming.name, slug: upcoming.slug, date: upcoming.date }, { ...upcoming.state, results: [] }, upcoming);
    assert.equal(u.hasScores, false);
    assert.ok(u.divisions.every((d) => d.podium.length === 0));
    assert.equal(u.totals.scored, 0);
  });
});

describe('S22 the decided list', () => {
  test('the label is the queue\'s own word for what was done', () => {
    assert.equal(G.decisionLabel({ action: 'approve', gym_prev_status: 'pending' }), 'Approved and published');
    assert.equal(G.decisionLabel({ action: 'approve', gym_prev_status: 'unclaimed' }), 'Claim approved');
    assert.equal(G.decisionLabel({ action: 'reject', gym_prev_status: 'pending' }), 'New listing rejected');
    assert.equal(G.decisionLabel({ action: 'reject', gym_prev_status: 'unclaimed' }), 'Claim rejected');
    assert.equal(G.decisionLabel({ action: 'handled', gym_prev_status: 'claimed' }), 'Report handled');
    assert.equal(G.decisionLabel({ action: 'dismiss', gym_prev_status: 'claimed' }), 'Report dismissed');
    assert.equal(G.decisionLabel({ action: 'remove', gym_prev_status: 'claimed' }), 'Listing removed');
  });
  test('a row with no Undo says why', () => {
    assert.equal(G.decisionLocked({ action: 'reject', can_undo: true, gym_status: 'unclaimed' }), null);
    assert.match(G.decisionLocked({ action: 'approve', can_undo: false, gym_status: 'claimed' }), /new owner has been emailed/);
    assert.match(G.decisionLocked({ action: 'handled', can_undo: false, gym_status: 'removed' }), /Undo the removal first/);
    assert.match(G.decisionLocked({ action: 'reject', can_undo: false, gym_status: 'claimed' }), /has changed since/);
  });
  test('a database without 063 leaves the list out instead of failing the page', async () => {
    const sb = (error, data = null) => ({ rpc: async () => ({ data, error }) });
    assert.equal(await G.fetchAdminDecisions(sb({ code: 'PGRST202' })), null);
    assert.equal(await G.fetchAdminDecisions(sb({ code: '42883' })), null);
    assert.deepEqual(await G.fetchAdminDecisions(sb(null, [])), []);
    await assert.rejects(() => G.fetchAdminDecisions(sb({ code: '42501', message: 'denied' })));
  });
  test('063 logs each of the four admin calls, lists seven days and refuses to undo an approval', () => {
    const sql = read('supabase/063_claims_decided.sql');
    for (const fn of ['zt_approve_gym_claim', 'zt_reject_gym_claim', 'zt_resolve_gym_report', 'zt_remove_gym', 'zt_list_gym_decisions', 'zt_undo_gym_decision', 'zt_gym_decision_undoable']) {
      assert.ok(sql.includes(fn), `063 lost ${fn}`);
    }
    assert.ok(/interval '7 days'/.test(sql));
    assert.ok(/enable row level security/i.test(sql));
    assert.ok(/notify pgrst/i.test(sql));
  });
});

describe('source guards', () => {
  const css = read('app/globals.css');
  test('phone nav (Kurt 12/2): three columns below 640 px, no sideways scroll, no fade', () => {
    const shell = read('components/website/WebsiteShell.tsx');
    assert.ok(shell.includes('zt-nav-grid grid grid-cols-3 sm:flex'));
    assert.ok(/@media \(max-width: 639\.98px\) \{\s*\[data-zt-web\] \.zt-nav-grid > a \{[^}]*height: 44px/.test(css));
  });
  test('S21 the three admin pages open with the one band, and S9 the hub uses the same counts', () => {
    for (const f of ['components/website/AdminClaimsClient.tsx', 'components/website/AdminExternalShowsClient.tsx', 'components/website/AdminArchiveClient.tsx']) {
      const src = read(f);
      assert.ok(/import AdminBand from '(@\/components\/website|\.)\/AdminBand'/.test(src) && src.includes('<AdminBand active='), `${f} has no admin band`);
    }
    assert.ok(read('components/website/AdminBand.tsx').includes('fetchAdminCounts'));
    assert.ok(read('components/website/AccountHub.tsx').includes('fetchAdminCounts'));
    assert.ok(read('components/website/AccountClient.tsx').includes('<AccountHub '));
    assert.ok(!read('components/website/AccountClient.tsx').includes('function AdminLink'), 'the old admin link is back');
  });
  test('S22 Remove listing is the red key, alone at the right, and the decided list is on the page', () => {
    const src = read('components/website/AdminClaimsClient.tsx');
    assert.ok(src.includes("keyClass('danger'"));
    assert.ok(src.includes('data-destructive'));
    assert.ok(src.includes('data-decided'));
    assert.ok(src.includes('adminUndoDecision('));
    assert.ok(/danger: '[^']*border-redpen[^']*text-redpen/.test(read('components/website/sheet.tsx')), 'the danger key lost its red frame');
  });
  test('S15 the editor builds its tabs from the one list and has no eight-tab remnants', () => {
    const src = read('components/promoter/PromoterMeetDetailClient.tsx');
    assert.ok(src.includes('EDITOR_TABS'));
    for (const id of ['panel-setup', 'panel-listing', 'panel-entries', 'panel-meetday', 'panel-results']) assert.ok(src.includes(id), `no ${id}`);
    for (const old of ['panel-meet"', 'panel-divisions', 'panel-stations', 'panel-registrations', '8. Meet Day', '6. Athlete Registrations']) assert.ok(!src.includes(old), `still has ${old}`);
    assert.ok(src.includes('data-seg'));
    assert.ok(read('components/scorer/MeetSetupSheet.tsx').includes('zt-more-help'));
    assert.ok(css.includes('[data-zt-web] .zt-more-help > summary'));
  });
  test('S15 no copy still names a tab that is gone', () => {
    const files = ['lib/website/firstShow.ts', 'lib/website/howItWorks.ts', 'lib/email/registration.ts', 'app/join/JoinClient.tsx', 'components/promoter/MeetDaySection.tsx',
      'components/promoter/CheckInDeskSection.tsx', 'components/promoter/RegistrationsSection.tsx', 'components/promoter/ListingSection.tsx', 'components/promoter/PromoterDashboardClient.tsx'];
    for (const f of files) {
      const src = read(f).split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const gone of ['Registrations tab', 'Athletes tab', 'the Meet tab', 'Divisions tab', 'Events tab', 'Stations tab', 'eight tabs', 'eight numbered tabs', 'tab 7', 'Tab 8']) {
        assert.ok(!src.includes(gone), `${f} still says "${gone}"`);
      }
    }
  });
  test('S17 the desk and the registrations list stack on a phone', () => {
    for (const f of ['components/promoter/CheckInDeskSection.tsx', 'components/promoter/RegistrationsSection.tsx']) {
      const src = read(f);
      assert.ok(src.includes('zt-stack-table w-full'), `${f} is not a stack table`);
      const cells = src.match(/<td className="py-[^>]*>/g) ?? [];
      assert.ok(cells.length >= 8, `${f}: ${cells.length} cells`);
      for (const c of cells.slice(1)) assert.ok(c.includes('data-label='), `${f}: a cell has no label: ${c}`);
    }
    assert.ok(/\[data-zt-web\] \.zt-stack-table > thead \{ display: none; \}/.test(css));
    assert.ok(/td\[data-label\]::before \{ content: attr\(data-label\)/.test(css));
  });
  test('S18 the Results tab prints the public parts, and S19 / S20 keep their hooks', () => {
    const src = read('components/promoter/PromoterMeetDetailClient.tsx');
    for (const part of ['editorResults(', '<PodiumBlocks', '<ResultsStats', 'data-results-state', 'data-results-imported']) assert.ok(src.includes(part), `Results tab lost ${part}`);
    // One h2 per tab: the shared stats strip's hidden heading steps down to h3 in the editor and stays h2 on the public pages.
    assert.ok(src.includes('headingId="editor-field-heading" headingAs="h3"'));
    assert.ok(/headingAs: Head = 'h2'/.test(read('components/website/ResultsBlocks.tsx')));
    const dash = read('components/promoter/PromoterDashboardClient.tsx');
    for (const part of ['triageMeets(', 'meetNeeds(', 'data-needs', 'data-results-hidden', 'data-meet-group']) assert.ok(dash.includes(part), `My Meets lost ${part}`);
    assert.ok(read('components/promoter/ImportArchiveClient.tsx').includes('data-import-gym'));
  });
});
