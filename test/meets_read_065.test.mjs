// Security audit 12/28, SEC-06 (065_meets_read.sql): the meets table no longer answers a request that names nothing
// with unlisted meets. Four kinds of check:
//   1. the 065 migration text (the house pattern);
//   2. the client: withSlug sends x-zt-slug, and only a value a header can hold;
//   3. behaviour against the fake server, which models the 065 policy: a stranger, a link holder, a linked phone;
//   4. every read of meets in app code names the slug or the join code, apart from the listed-shows query.
// The SQL behaviour itself is exercised against a real Postgres rebuild of all migrations (the PGlite harness kept
// outside the repo, 50 checks for 065 on 12/28); these checks keep the text and the callers from drifting.
import { test, describe } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fakeServer } from './fake_supabase.mjs';

const ROOT = join(import.meta.dir, process.env.ZT_ROOT || '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const C = await import('../lib/sync/client.ts');
const A = await import('../lib/sync/meetApi.ts');
const K = await import('../lib/sync/controller.ts');
const L = await import('../lib/landing.ts');
const { getGroupsSeedState } = await import('./fixtures/groupsSeed.ts');

const dir = join(ROOT, 'supabase');
const files = readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const strip = (s) => s.replace(/--[^\n]*/g, '');
const sql = files.map((f) => ({ f, body: strip(readFileSync(join(dir, f), 'utf8')) }));
const m065 = sql.find((x) => x.f.startsWith('065_'));
const flat = (s) => s.replace(/\s+/g, ' ');

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const CFG = { url: 'https://x.supabase.co', anonKey: 'A' };

describe('065 migration text', () => {
  test('065 exists and no later migration redefines the meets read policy', () => {
    assert.ok(m065, '065_*.sql is present');
    const last = sql.filter((x) => /create policy\s+meets_read\s+on\s+meets/.test(x.body)).pop();
    assert.equal(last.f, m065.f, 'the newest meets_read is the 065 one');
  });

  test('the policy is listed, named slug, join code, or owner/member, and nothing wider', () => {
    const m = flat(m065.body).match(/create policy meets_read on meets for select using \((.*?)\);/);
    assert.ok(m, 'create policy meets_read ... using (...) is present');
    assert.equal(m[1].trim(), "is_public_listed or (zt_request_slug() <> '' and slug = zt_request_slug()) or zt_has_join(id) or zt_is_owner_or_member(id)");
    assert.match(m065.body, /drop policy if exists meets_read on meets;/);
    assert.doesNotMatch(flat(m065.body), /using \(\s*true\s*\)/);
  });

  test('the slug reader is capped, tolerates a missing or empty headers setting, and runs for anon', () => {
    const fn = flat(m065.body).match(/create or replace function zt_request_slug\(\) returns text language sql stable as \$\$(.*?)\$\$/);
    assert.ok(fn, 'zt_request_slug is defined');
    assert.match(fn[1], /left\(/);
    assert.match(fn[1], /, 200\)/);
    assert.match(fn[1], /nullif\(current_setting\('request\.headers', true\), ''\)::jsonb ->> 'x-zt-slug'/);
    assert.match(m065.body, /grant execute on function zt_request_slug\(\) to anon, authenticated;/);
  });

  test('the join-code and grant readers read an empty headers setting as no header', () => {
    for (const [fn, header] of [['zt_join_code', 'x-zt-join'], ['zt_grant_token', 'x-zt-grant']]) {
      const m = flat(m065.body).match(new RegExp(`create or replace function ${fn}\\(\\) returns text language sql stable as \\$\\$(.*?)\\$\\$`));
      assert.ok(m, `${fn} is redefined in 065`);
      assert.ok(m[1].includes(`nullif(current_setting('request.headers', true), '')::jsonb ->> '${header}'`), `${fn} reads ${header} through nullif`);
    }
  });

  test('the results guard no longer depends on what the caller may read', () => {
    assert.match(m065.body, /alter function zt_guard_results\(\) security definer;/);
    assert.match(m065.body, /alter function zt_guard_results\(\) set search_path = public;/);
    const later = sql.filter((x) => x.f > m065.f && /function\s+zt_guard_results\s*\(/.test(x.body));
    assert.deepEqual(later.map((x) => x.f), [], 'a later create or replace would need to restate security definer');
  });

  test('the file states the deploy order', () => {
    assert.match(read('supabase', m065.f), /DEPLOY ORDER: the app first, then this file/);
  });
});

describe('client: x-zt-slug', () => {
  function recorder() {
    const calls = [];
    const f = async (url, init) => { calls.push({ url: String(url), headers: init?.headers ?? {} }); return { ok: true, status: 200, statusText: '', json: async () => [], text: async () => '[]' }; };
    return { f, calls };
  }

  test('a plain client sends no x-zt-slug; withSlug sends it on every call and leaves the base client alone', async () => {
    const { f, calls } = recorder();
    const base = C.createSyncClient({ ...CFG, fetchImpl: f });
    const named = base.withSlug('spring-open');
    await base.select('meets', 'select=id');
    await named.select('meets', 'slug=eq.spring-open&select=id');
    await named.select('athletes', 'meet_id=eq.m1');
    await base.select('meets', 'select=id');
    assert.equal('x-zt-slug' in calls[0].headers, false);
    assert.equal(calls[1].headers['x-zt-slug'], 'spring-open');
    assert.equal(calls[2].headers['x-zt-slug'], 'spring-open');
    assert.equal('x-zt-slug' in calls[3].headers, false);
  });

  test('withSlug keeps the join code, the grant and the session, and each of those keeps the slug', async () => {
    const { f, calls } = recorder();
    const base = C.createSyncClient({ ...CFG, fetchImpl: f });
    await base.withJoinCode('JC1', 'G1').withAccessToken('JWT').withSlug('s1').select('meets', 'select=id');
    await base.withSlug('s1').withJoinCode('JC1', 'G1').withAccessToken('JWT').select('meets', 'select=id');
    for (const c of calls) {
      assert.equal(c.headers['x-zt-slug'], 's1');
      assert.equal(c.headers['x-zt-join'], 'JC1');
      assert.equal(c.headers['x-zt-grant'], 'G1');
      assert.equal(c.headers.Authorization, 'Bearer JWT');
    }
  });

  test('withSlug(null) and a value a header cannot hold send nothing', async () => {
    const { f, calls } = recorder();
    const base = C.createSyncClient({ ...CFG, fetchImpl: f }).withSlug('s1');
    for (const bad of [null, undefined, '', '   ', 'two words', 'a\r\nx-evil: 1', 'caf\u00e9', '-leading', 'a'.repeat(201), 'a/b', 'a,b']) {
      await base.withSlug(bad).select('meets', 'select=id');
    }
    for (const c of calls) assert.equal('x-zt-slug' in c.headers, false, JSON.stringify(c.headers));
  });

  test('slugHeader accepts the slugs the app makes and trims', () => {
    assert.equal(C.slugHeader('all-out-strongfest-2026'), 'all-out-strongfest-2026');
    assert.equal(C.slugHeader('  Spring_Open.2027~b  '), 'Spring_Open.2027~b');
    assert.equal(C.slugHeader('a'.repeat(200)), 'a'.repeat(200));
    assert.equal(C.slugHeader('a'.repeat(201)), undefined);
    assert.equal(C.slugHeader('a b'), undefined);
    assert.equal(C.slugHeader(undefined), undefined);
  });
});

describe('behaviour against the 065 policy (fake server)', () => {
  // Two published meets: one listed, one not. The admin phone is signed in; everyone else is anonymous.
  async function world() {
    const srv = fakeServer();
    const mk = (id) => {
      const storage = memStorage();
      const box = { state: getGroupsSeedState(), storage };
      box.client = C.createSyncClient({ ...CFG, fetchImpl: (u, i) => srv.fetchImpl(u, i) });
      box.ctl = new K.SyncController({ client: box.client, storage, deviceId: id, getState: () => box.state, onIncoming: (p) => { box.state = { ...box.state, ...p }; }, now: () => Date.now() });
      box.ctl.setAccessToken(`TOKEN_${id}`, `user-${id}`);
      return box;
    };
    const a1 = mk('admin1'); await a1.ctl.publish({ slug: 'listed-show' });
    const a2 = mk('admin2'); await a2.ctl.publish({ slug: 'private-show' });
    const listed = srv.db.meets.find((m) => m.slug === 'listed-show');
    const hidden = srv.db.meets.find((m) => m.slug === 'private-show');
    listed.is_public_listed = true;
    hidden.is_public_listed = false;
    const anon = C.createSyncClient({ ...CFG, fetchImpl: (u, i) => srv.fetchImpl(u, i) });
    return { srv, anon, listed, hidden, a1, a2 };
  }

  test('a request that names nothing lists listed meets only, by any filter', async () => {
    const { anon, listed, hidden } = await world();
    assert.deepEqual((await anon.select('meets', 'select=id,slug')).map((m) => m.slug), ['listed-show']);
    assert.deepEqual(await anon.select('meets', `id=eq.${hidden.id}&select=id,venue,promoter_contact`), []);
    assert.deepEqual(await anon.select('meets', 'slug=eq.private-show&select=id'), []);
    assert.deepEqual(await anon.select('meets', 'is_public_listed=eq.false&select=id'), []);
    assert.equal((await anon.select('meets', `id=eq.${listed.id}&select=id`)).length, 1);
  });

  test('naming a slug reads that meet and no other unlisted one', async () => {
    const { anon, hidden } = await world();
    const rows = await anon.withSlug('private-show').select('meets', 'select=id,slug');
    assert.deepEqual(rows.map((m) => m.slug).sort(), ['listed-show', 'private-show']);
    assert.deepEqual(await anon.withSlug('some-other-show').select('meets', `id=eq.${hidden.id}&select=id`), []);
    assert.deepEqual(await anon.withJoinCode('WRONG1').select('meets', `id=eq.${hidden.id}&select=id`), []);
  });

  test('the board path: fetchMeetBySlug finds an unlisted meet from a plain client, and its polls read the config', async () => {
    const { anon, hidden } = await world();
    const remote = await A.fetchMeetBySlug(anon, 'private-show');
    assert.ok(remote, 'the link holder gets the meet');
    assert.equal(remote.slug, 'private-show');
    assert.equal(remote.updatedAt, hidden.updated_at);
    assert.ok(remote.state.athletes.length > 0, 'with its roster');
    const board = anon.withSlug('private-show');
    assert.ok(await A.fetchMeetConfig(board, hidden.id), 'the board client reads the config by id');
    assert.equal((await A.pullChanges(board, hidden.id, null)).meetUpdatedAt, hidden.updated_at);
    assert.equal(await A.fetchMeetConfig(anon, hidden.id), null, 'a client that names nothing does not');
    assert.equal(await A.fetchMeetBySlug(anon, 'no-such-show'), null);
  });

  test('the owner reads an unlisted meet with the session alone', async () => {
    const { a1, a2, hidden } = await world();
    assert.equal((await a2.client.withAccessToken('TOKEN_admin2').select('meets', `id=eq.${hidden.id}&select=id`)).length, 1);
    assert.deepEqual(await a1.client.withAccessToken('TOKEN_admin1').select('meets', `id=eq.${hidden.id}&select=id`), [], 'another account does not');
  });

  test('a linked phone on an unlisted meet: every meets read in a tick carries the join code, and a setup change arrives', async () => {
    const { srv, hidden, a2 } = await world();
    const storage = memStorage();
    const box = { state: { meet: {}, divisions: [], events: [], athletes: [], results: [] } };
    const seen = [];
    const patches = [];
    const client = C.createSyncClient({ ...CFG, fetchImpl: (u, i) => { if (i.method === 'GET' && new URL(u).pathname.endsWith('/meets')) seen.push(i.headers); return srv.fetchImpl(u, i); } });
    const ctl = new K.SyncController({ client, storage, deviceId: 'judge1', getState: () => box.state, onIncoming: (p) => { patches.push(p); }, now: () => Date.now() });
    const remote = await ctl.lookupJoinCode(hidden.join_code);
    box.state = remote.state;
    ctl.attach(remote);
    await ctl.tick();
    a2.state = { ...a2.state, meet: { ...a2.state.meet, name: 'Renamed Private Show' } };
    await a2.ctl.publish({ slug: 'private-show' });
    seen.length = 0; patches.length = 0;
    await ctl.tick();
    assert.ok(seen.length >= 2, 'the tick read meets (the change probe, then the config)');
    for (const h of seen) {
      assert.equal(h['x-zt-join'], hidden.join_code);
      assert.equal('x-zt-grant' in h, false, 'the grant stays off reads');
    }
    assert.equal(patches.find((p) => p.config)?.config.meet.name, 'Renamed Private Show', 'the re-read config reached the phone');
  });

  test('the landing resume card reads an unlisted meet through the stored join code', async () => {
    const { srv, anon, hidden } = await world();
    const storage = memStorage();
    const ctl = new K.SyncController({ client: anon, storage, deviceId: 'judge2', getState: () => ({ meet: {}, divisions: [], events: [], athletes: [], results: [] }), onIncoming: () => {}, now: () => Date.now() });
    ctl.attach(await ctl.lookupJoinCode(hidden.join_code));
    hidden.competition_status = 'completed';
    assert.equal(await L.refreshResumeStatus(storage, anon), true, 'the phone sees that the meet is over');
    assert.equal(K.readLink(storage).competitionStatus, 'completed', 'and stores it on the link');
    // the same link with a code that is no longer the meet's reads nothing, and the card is left alone
    const stale = memStorage();
    K.writeLink(stale, { ...K.readLink(storage), joinCode: 'OLD999', competitionStatus: null });
    assert.equal(await L.refreshResumeStatus(stale, anon), false);
    assert.equal(K.readLink(stale).competitionStatus, null);
    assert.equal(srv.db.meets.find((m) => m.id === hidden.id).is_public_listed, false);
  });
});

describe('every meets read in app code names its meet', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|js|jsx|mjs)$/.test(n) ? [p] : [];
  });
  const sources = ['lib', 'app', 'components', 'hooks'].flatMap((d) => walk(join(ROOT, d)));
  const rel = (p) => p.slice(ROOT.length + 1).replace(/\\/g, '/');
  // each `.select<...>('meets', <query>` with the expression it is called on and the start of its query
  function meetsReads(src) {
    const out = [];
    const re = /([A-Za-z_$][\w$.]*(?:\([^()]*\))?(?:\s*\.\s*[A-Za-z_$][\w$]*\([^()]*\))*|\([^()]*(?:\([^()]*\)[^()]*)*\))\s*\.select(?:<[^<>()]*>)?\(\s*(?:\/\/[^\n]*\n\s*)*'meets',\s*(?:\/\/[^\n]*\n\s*)*`([^`]*)`/g;
    for (const m of src.matchAll(re)) out.push({ on: m[1].replace(/\s+/g, ''), query: m[2] });
    return out;
  }

  test('the scan finds the nine read sites', () => {
    const found = sources.flatMap((p) => meetsReads(readFileSync(p, 'utf8')).map((r) => ({ file: rel(p), ...r })));
    const by = (f) => found.filter((r) => r.file === f).length;
    assert.equal(by('lib/website/data.ts'), 4);
    assert.equal(by('lib/sync/meetApi.ts'), 3);
    assert.equal(by('lib/landing.ts'), 1);
    assert.equal(by('app/register/[slug]/page.tsx'), 1);
    assert.equal(found.length, 9, JSON.stringify(found.map((r) => `${r.file}: ${r.on}`)));
    // no meets read built another way: a raw REST path, a plain-string query, an SDK-style from(), an embedded select
    const raw = sources.filter((p) => /rest\/v1\/meets|\.from\(\s*['"`]meets['"`]|[,=]meets[!(]|\.select(?:<[^<>()]*>)?\(\s*["']meets["']\s*,\s*["']/.test(readFileSync(p, 'utf8')));
    assert.deepEqual(raw.map(rel), []);
  });

  test('a read by slug or id is made on withSlug or withJoinCode; only the listed query runs on the bare client', () => {
    const bare = [];
    for (const p of sources) {
      for (const r of meetsReads(readFileSync(p, 'utf8'))) {
        if (/withSlug\(|withJoinCode\(/.test(r.on)) continue;
        bare.push({ file: rel(p), query: r.query.slice(0, 40) });
      }
    }
    // meetApi's two reads by id take the caller's client: the controller passes its join-code reader and the board
    // passes a client opened withSlug (both checked below).
    assert.deepEqual(bare, [
      { file: 'lib/sync/meetApi.ts', query: 'id=eq.${meetId}&select=updated_at,compet' },
      { file: 'lib/sync/meetApi.ts', query: 'id=eq.${meetId}&select=${MEET_COLS}&limi' },
      { file: 'lib/website/data.ts', query: 'is_public_listed=eq.true&is_demo=eq.fals' },
    ].sort((a, b) => a.file.localeCompare(b.file) || 0));
  });

  test('the callers of the two by-id reads pass a client that names the meet', () => {
    const ctl = read('lib', 'sync', 'controller.ts');
    assert.match(ctl, /private get reader\(\): SyncClient \{\s*return this\.link \? this\.o\.client\.withJoinCode\(this\.link\.joinCode, null\) : this\.o\.client;/);
    for (const m of ctl.matchAll(/\b(pullChanges|fetchMeetConfig)\(([^,]+),/g)) assert.equal(m[2].trim(), 'this.reader', `${m[1]} in the controller`);
    const board = read('app', 'm', '[slug]', 'ScoreboardClient.tsx');
    assert.match(board, /createSyncClient\(env\)\.withSlug\(slug\) : null\), \[env, slug\]\)/);
    for (const m of board.matchAll(/\b(pullChanges|fetchMeetConfig|fetchMeetBySlug)\(([^,]+),/g)) assert.equal(m[2].trim(), 'client', `${m[1]} on the board`);
    const callers = sources.filter((p) => /\b(pullChanges|fetchMeetConfig)\(/.test(readFileSync(p, 'utf8'))).map(rel).sort();
    assert.deepEqual(callers, ['app/m/[slug]/ScoreboardClient.tsx', 'lib/sync/controller.ts', 'lib/sync/meetApi.ts']);
  });

  test('the dump script names the slug', () => {
    const py = read('scripts', 'dump_meet.py');
    assert.match(py, /"x-zt-slug": slug/);
    assert.match(py, /api\.get_all\("meets",[^\n]*slug=slug\)/);
  });
});
