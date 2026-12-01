import { test, describe, expect } from 'bun:test';

const ROOT = process.env.ZT_ROOT || '..';
const D = await import(`${ROOT}/lib/website/data.ts`);
const F = await import(`${ROOT}/lib/website/filters.ts`);
const SA = await import(`${ROOT}/lib/website/standingsAdapter.ts`);
const FX = await import(`${ROOT}/lib/promoter/fixtures.ts`);
const C = await import(`${ROOT}/lib/sync/client.ts`);
const M = await import(`${ROOT}/lib/sync/mapping.ts`);

// Builds an in-memory SyncClient backed by seeded meets (2 listed, 1 unlisted, 1 demo)
function createFakeShowsBackend() {
  const seedMeets = FX.createSeedMeets();
  const meets = [];
  const divisions = [];
  const events = [];
  const athletes = [];
  const results = [];
  // 026: directory gyms; the first seed meet is hosted by the listed one, the third by a removed one.
  const gyms = [
    { id: 'gym-listed', slug: 'northbank-barbell-erie-pa', name: 'Northbank Barbell', status: 'claimed' },
    { id: 'gym-removed', slug: 'gone-gym', name: 'Gone Gym', status: 'removed' },
  ];

  seedMeets.forEach((seed, idx) => {
    const rows = M.stateToRows(seed.state, {
      meetId: seed.summary.serverId,
      slug: seed.summary.slug,
      stations: seed.state.meet.stations,
      isDemo: false,
    });
    const l = seed.summary.listing;
    meets.push({
      ...rows.meet,
      competition_status: l.competitionStatus,
      registration_status: l.registrationStatus,
      results_status: l.resultsStatus,
      // Make the 2nd seed meet unlisted so we verify listPublicShows filters it out
      is_public_listed: idx !== 1,
      venue: l.venue,
      federation: l.federation,
      entry_fee_display: l.entryFeeDisplay,
      registration_deadline: l.registrationDeadline,
      athlete_cap: l.athleteCap,
      promoter_contact: l.promoterContact,
      host_gym_id: idx === 0 ? 'gym-listed' : idx === 2 ? 'gym-removed' : null,
      updated_at: seed.summary.updatedAt,
    });
    divisions.push(...rows.divisions);
    events.push(...rows.events);
    athletes.push(...rows.athletes);
    results.push(...rows.results);
  });

  // Also add a demo meet with is_public_listed: true to verify is_demo=eq.false excludes it
  meets.push({
    ...meets[0],
    id: 'srv-demo-hidden',
    slug: 'hidden-demo-meet',
    name: 'Hidden Demo Meet',
    is_demo: true,
    is_public_listed: true,
  });

  // 038: external listings; one listed future row, one pending, one listed but past
  const extBase = {
    city: 'Harrisburg', state: 'PA', facility_name: 'Keystone Barbell', federation: 'USS',
    divisions_note: 'Novice, Open, Masters', source: 'promoter', updated_at: '2026-11-03T12:00:00Z',
  };
  const externalShows = [
    { ...extBase, id: 'ext-1', name: 'Keystone Classic', date: '2099-05-02', registration_url: 'https://www.ironpodium.com/events/keystone', status: 'listed' },
    { ...extBase, id: 'ext-2', name: 'Pending Show', date: '2099-06-06', registration_url: 'https://example.com/pending', status: 'pending' },
    { ...extBase, id: 'ext-3', name: 'Old Show', date: '2020-01-01', registration_url: 'https://example.com/old', status: 'listed' },
  ];

  const fetchImpl = async (url) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    let rows = [];

    if (table === 'meets') {
      // 037: the slug lookup sends or=(is_public_listed.eq.true,results_submitted_at.not.is.null); the list sends is_public_listed=eq.true
      const orParam = u.searchParams.get('or');
      rows = meets.filter((m) => (orParam ? m.is_public_listed === true || m.results_submitted_at != null : m.is_public_listed === true) && m.is_demo === false);
      const slugParam = u.searchParams.get('slug');
      if (slugParam?.startsWith('eq.')) {
        const target = slugParam.slice(3).toLowerCase();
        rows = rows.filter((m) => m.slug.toLowerCase() === target);
      }
    } else if (table === 'gyms') {
      const idParam = u.searchParams.get('id');
      const statusParam = u.searchParams.get('status');
      rows = gyms.filter((g) => !statusParam?.startsWith('in.(') || statusParam.slice(4, -1).split(',').includes(g.status));
      if (idParam?.startsWith('in.(')) {
        const ids = new Set(idParam.slice(4, -1).split(','));
        rows = rows.filter((g) => ids.has(g.id));
      }
    } else if (table === 'external_shows') {
      // 038: the list asks for status=eq.listed&date=gte.<today>; pending/hidden and past rows must stay out
      const statusParam = u.searchParams.get('status');
      const dateParam = u.searchParams.get('date');
      rows = externalShows.filter(
        (e) =>
          (!statusParam?.startsWith('eq.') || e.status === statusParam.slice(3)) &&
          (!dateParam?.startsWith('gte.') || e.date >= dateParam.slice(4))
      );
    } else if (table === 'divisions' || table === 'events' || table === 'athletes' || table === 'results') {
      const source =
        table === 'divisions'
          ? divisions
          : table === 'events'
          ? events
          : table === 'athletes'
          ? athletes
          : results;
      const meetIdParam = u.searchParams.get('meet_id');
      if (meetIdParam?.startsWith('eq.')) {
        const id = meetIdParam.slice(3);
        rows = source.filter((r) => r.meet_id === id);
      } else if (meetIdParam?.startsWith('in.(')) {
        const ids = new Set(meetIdParam.slice(4, -1).split(','));
        rows = source.filter((r) => ids.has(r.meet_id));
      }
    }

    const text = JSON.stringify(rows);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => JSON.parse(text),
      text: async () => text,
    };
  };

  const client = C.createSyncClient({
    url: 'https://fake.supabase.co',
    anonKey: 'ANON',
    fetchImpl,
  });
  client.__meets = meets;   // 037 test reaches in to stamp results_submitted_at
  return client;
}

describe('website data: listPublicShows & getPublicShowBySlug', () => {
  test('fallback to fixture shows when backend env is absent', async () => {
    const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const savedKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    try {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

      const listRes = await D.listPublicShows();
      expect(listRes.source).toBe('demo');
      expect(listRes.error).toBeNull();
      expect(listRes.data.length).toBe(5);

      const detailRes = await D.getPublicShowBySlug('riverside-iron-fest-2026');
      expect(detailRes.source).toBe('demo');
      expect(detailRes.data.name).toBe('Riverside Iron Fest 2026 (Demo Upcoming)');
    } finally {
      if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
      if (savedKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = savedKey;
    }
  });

  test('with a live backend returns only listed non-demo meets and works with filterPublicShows and standingsAdapter', async () => {
    const client = createFakeShowsBackend();
    const savedDemoFlag = process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS;
    try {
      process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS = '0';

      const res = await D.listPublicShows({ client });
      expect(res.source).toBe('live_supabase');
      expect(res.error).toBeNull();
      // 2 listed non-demo meets (iron-furnace-classic-2026 and susquehanna-summer-anvil-2026), then the one listed
      // future external show (038); the pending and past external rows stay out
      expect(res.data.map((s) => s.slug)).toEqual([
        'iron-furnace-classic-2026',
        'susquehanna-summer-anvil-2026',
        'ext-ext-1',
      ]);
      const ext = res.data[2];
      expect(ext.externalUrl).toBe('https://www.ironpodium.com/events/keystone');
      expect(ext.externalHost).toBe('ironpodium.com');
      expect(ext.competitionStatus).toBe('upcoming');
      expect(ext.divisionLabels).toEqual(['Novice', 'Open', 'Masters']);

      // Existing filters in lib/website/filters.ts work on mapped rows; the external row passes the upcoming and PA filters
      // `today` is pinned (UI group C, 12/1): the Upcoming filter now leaves out a show whose date has passed, and this
      // fixture's date is fixed.
      const upcoming = F.filterPublicShows(res.data, { competitionStatus: 'upcoming', today: '2026-01-01' });
      expect(upcoming.map((s) => s.slug)).toEqual(['iron-furnace-classic-2026', 'ext-ext-1']);

      const byState = F.filterPublicShows(res.data, { state: 'PA' });
      expect(byState.length).toBe(3);
      // An implement filter drops the external row (no implement tags)
      expect(F.filterPublicShows(res.data, { implementTag: 'Log' }).some((s) => s.externalUrl)).toBe(false);

      // Unlisted meet returns null on getPublicShowBySlug
      const unlisted = await D.getPublicShowBySlug('steel-river-showdown-2026', { client });
      expect(unlisted.data).toBeNull();

      // 037 retention: once results are submitted to the federation, the unlisted show page still resolves
      const row = client.__meets.find((m) => m.slug === 'steel-river-showdown-2026');
      row.results_submitted_at = '2026-11-03T15:00:00.000Z';
      const kept = await D.getPublicShowBySlug('steel-river-showdown-2026', { client });
      expect(kept.data).not.toBeNull();
      expect(kept.data.isPublicListed).toBe(false);
      expect(kept.data.resultsSubmittedAt).toBe('2026-11-03T15:00:00.000Z');
      expect((await D.listPublicShows({ client })).data.some((s) => s.slug === 'steel-river-showdown-2026')).toBe(false);
      row.results_submitted_at = null;

      // Completed finalized meet maps standings cleanly through buildAllDivisionResultsViews
      const completed = await D.getPublicShowBySlug('susquehanna-summer-anvil-2026', { client });
      expect(completed.error).toBeNull();
      expect(completed.data.resultsStatus).toBe('final');
      const views = SA.buildAllDivisionResultsViews(completed.data);
      expect(views.length).toBe(2);
      expect(views[0].isOfficialFinal).toBe(true);
      expect(views[0].standings[0].overallPlace).toBe(1);
    } finally {
      if (savedDemoFlag === undefined) delete process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS;
      else process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS = savedDemoFlag;
    }
  });

  test('appends demo fixtures with isDemoFixture: true by default (NEXT_PUBLIC_ZT_DEMO_SHOWS unset) and when set to "1"', async () => {
    const client = createFakeShowsBackend();
    const savedDemoFlag = process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS;
    try {
      delete process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS;
      const byDefault = await D.listPublicShows({ client });
      expect(byDefault.data.filter((s) => s.isDemoFixture).length).toBe(5);
      process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS = '1';
      const withDemos = await D.listPublicShows({ client });
      expect(withDemos.error).toBeNull();
      expect(withDemos.data.length).toBe(2 + 1 + 5);   // 2 meets + 1 listed external show (038) + 5 demo fixtures
      const demoRows = withDemos.data.filter((s) => s.isDemoFixture);
      expect(demoRows.length).toBe(5);
    } finally {
      if (savedDemoFlag === undefined) delete process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS;
      else process.env.NEXT_PUBLIC_ZT_DEMO_SHOWS = savedDemoFlag;
    }
  });
});

describe('host gym on public shows (026)', () => {
  test('listPublicShows attaches slug + name for a listed host gym and nothing for a removed or unset one', async () => {
    const client = createFakeShowsBackend();
    const res = await D.listPublicShows({ client, includeDemoShows: false });
    expect(res.error).toBeNull();
    const bySlug = new Map(res.data.map((s) => [s.slug, s]));
    const hosted = res.data.filter((s) => s.hostGymSlug);
    expect(hosted.length).toBe(1);
    expect(hosted[0].hostGymSlug).toBe('northbank-barbell-erie-pa');
    expect(hosted[0].hostGymName).toBe('Northbank Barbell');
    for (const s of res.data) if (s !== hosted[0]) expect(s.hostGymSlug).toBeUndefined();
    expect(bySlug.size).toBe(res.data.length);
  });

  test('getPublicShowBySlug carries the host gym so the show page can link /gyms/<slug>', async () => {
    const client = createFakeShowsBackend();
    const list = await D.listPublicShows({ client, includeDemoShows: false });
    const hosted = list.data.find((s) => s.hostGymSlug);
    const res = await D.getPublicShowBySlug(hosted.slug, { client, includeDemoShows: false });
    expect(res.data.hostGymSlug).toBe('northbank-barbell-erie-pa');
    expect(res.data.hostGymName).toBe('Northbank Barbell');
    const other = list.data.find((s) => !s.hostGymSlug);
    const res2 = await D.getPublicShowBySlug(other.slug, { client, includeDemoShows: false });
    expect(res2.data.hostGymSlug).toBeUndefined();
  });
});

