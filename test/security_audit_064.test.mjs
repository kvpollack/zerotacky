// Security audit 12/28 (Astra Part A, SEC-01 to SEC-17). Three kinds of check:
//   1. the 064 migration and the LATEST body of each function it touches, read as text (the house pattern);
//   2. the client pieces: random PINs, link sanitising, magic links, transfer / invite arguments, the publish path;
//   3. build and repo settings: response headers, type errors failing the build, dependencies, the workflow.
// The SQL behaviour itself (who can do what after 064) is exercised against a real Postgres rebuild of all
// migrations (a PGlite harness kept outside the repo, 122 checks on 12/28); these checks keep the text from drifting.
import { test, describe } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, process.env.ZT_ROOT || '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const dir = join(ROOT, 'supabase');
const files = readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const strip = (s) => s.replace(/--[^\n]*/g, '');
const sql = files.map((f) => ({ f, raw: readFileSync(join(dir, f), 'utf8') })).map((x) => ({ ...x, body: strip(x.raw) }));
const m064 = sql.find((x) => x.f.startsWith('064_'));

/** The last `create or replace function <name>(` across the migrations, comments stripped: { file, body }. */
function latest(name) {
  let out = null;
  for (const { f, body } of sql) {
    const re = new RegExp(`create (?:or replace )?function\\s+${name}\\s*\\(`, 'g');
    for (const m of body.matchAll(re)) {
      const rest = body.slice(m.index);
      const a = rest.indexOf('$$'); const b = rest.indexOf('$$', a + 2);
      out = { file: f, body: rest.slice(0, b + 2) };
    }
  }
  assert.ok(out, `${name} is defined somewhere`);
  return out;
}

describe('064 migration text', () => {
  test('064 exists and is the newest migration', () => {
    assert.ok(m064, '064_*.sql is present');
    assert.equal(files[files.length - 1], m064.f);
  });

  test('SEC-01: random default, rotation, and a guard on every write of admin_pin', () => {
    assert.match(m064.body, /alter table meets alter column admin_pin set default zt_gen_pin\(\)/);
    assert.match(m064.body, /update meets set admin_pin = zt_gen_pin\(\) where admin_pin = '1050'/);
    assert.match(m064.body, /create trigger meets_pin_guard\s+before insert or update of admin_pin on meets/);
    const guard = latest('zt_meets_pin_guard').body;
    assert.match(guard, /new\.admin_pin = '1050'[\s\S]*raise exception/);
    assert.match(guard, /!~ '\^\[0-9\]\{4,6\}\$'/);
    assert.doesNotMatch(latest('zt_gen_pin').body, /\brandom\(\)/, 'PINs do not come from random()');
    assert.doesNotMatch(latest('gen_join_code').body, /\brandom\(\)/, 'join codes do not come from random()');
  });

  test('SEC-01: the latest publish and dashboard-save bodies hold no shared fallback PIN', () => {
    for (const fn of ['zt_publish_meet', 'zt_save_meet_config', 'zt_create_meet']) {
      const { file, body } = latest(fn);
      assert.doesNotMatch(body, /'1050'/, `${fn} (${file}) still names 1050`);
    }
    const pub = latest('zt_publish_meet');
    assert.equal(pub.file, m064.f);
    assert.match(pub.body, /if v_pin is null and v_cur_pin is null then\s+raise exception/);
    assert.match(pub.body, /coalesce\(v_pin, v_cur_pin\)/);
    assert.match(pub.body, /admin_pin = coalesce\(v_pin, meets\.admin_pin\)/);
  });

  test('SEC-01: 064 re-declares publish and save from 061 with only the PIN lines changed', () => {
    const norm = (s) => s.replace(/\s+/g, ' ');
    const body061 = (name) => { const x = sql.find((y) => y.f.startsWith('061_')).body; const i = x.search(new RegExp(`create or replace function ${name}\\s*\\(`)); const r = x.slice(i); const a = r.indexOf('$$'); return r.slice(0, r.indexOf('$$', a + 2) + 2); };
    const save = norm(latest('zt_save_meet_config').body);
    assert.equal(save, norm(body061('zt_save_meet_config')).replace("cur.admin_pin, '1050'),", 'cur.admin_pin),'));
    const pub = norm(latest('zt_publish_meet').body);
    const want = norm(body061('zt_publish_meet'))
      .replace('v_pin text; v_units text;', 'v_pin text; v_cur_pin text; v_units text;')
      .replace("coalesce(v_pin, '1050'),", 'coalesce(v_pin, v_cur_pin),')
      .replace("coalesce(v_pin, meets.admin_pin, '1050'),", 'coalesce(v_pin, meets.admin_pin),');
    const added = pub.slice(pub.indexOf("v_pin := nullif(trim(m.admin_pin), '');") + "v_pin := nullif(trim(m.admin_pin), '');".length, pub.indexOf('insert into meets (id, slug, name, date, owner_id, admin_pin,'));
    assert.equal(pub.replace(added, ' '), want, 'publish differs from 061 outside the PIN block');
    assert.match(added, /select admin_pin into v_cur_pin from meets where id = v_id;/);
  });

  test('SEC-02: the previous owner is not re-added unless asked, and a departure replaces the secrets', () => {
    for (const fn of ['zt_respond_meet_transfer', 'zt_redeem_invite']) {
      const { file, body } = latest(fn);
      assert.equal(file, m064.f);
      assert.match(body, /p_keep_previous_owner boolean default false/);
      assert.match(body, /if coalesce\(p_keep_previous_owner, false\) then[\s\S]*'admin'[\s\S]*else[\s\S]*delete from meet_members[\s\S]*perform zt_reset_meet_secrets/);
    }
    assert.doesNotMatch(latest('zt_redeem_invite').body, /values \(i\.target_id, i\.created_by, 'admin'\)/, 'the inviter is no longer added as admin');
    assert.match(m064.body, /drop function if exists zt_respond_meet_transfer\(uuid, boolean\);/);
    assert.match(m064.body, /drop function if exists zt_redeem_invite\(text\);/);
    const rm = latest('zt_remove_meet_member').body;
    assert.match(rm, /The owner cannot be removed/);
    assert.match(rm, /perform zt_reset_meet_secrets\(p_meet_id\)/);
    assert.doesNotMatch(rm, /'joinCode'|join_code/, 'the answer never returns the new code to a member who just left');
    assert.match(latest('zt_meet_members').body, /when zt_is_owner_or_member\(p_meet_id\) then/);
    assert.doesNotMatch(latest('zt_meet_members').body, /email/);
  });

  test('SEC-02 / SEC-16: join-code rotation is owner-only and checks the caller before locking the row', () => {
    const { file, body } = latest('zt_rotate_join_code');
    assert.equal(file, m064.f);
    assert.match(body, /Only the meet owner can rotate/);
    assert.ok(body.indexOf('Only the meet owner can rotate') < body.indexOf('for update'), 'permission check comes first');
    assert.match(latest('zt_meets_pin_guard').body, /auth\.uid\(\) <> old\.owner_id and not zt_is_admin\(\)[\s\S]*new\.admin_pin := old\.admin_pin/);
  });

  test('SEC-03: the PIN throttle keys on code and address, members skip it, the device id is not in the key', () => {
    const { file, body } = latest('zt_check_admin_pin');
    assert.equal(file, m064.f);
    assert.match(body, /if v_meet is null or not zt_is_owner_or_member\(v_meet\) then/);
    assert.match(body, /zt_rate_check\('pin:' \|\| v_code \|\| ':' \|\| zt_client_ip\(\), 10, interval '10 minutes'\)/);
    assert.match(body, /zt_rate_check\('pinall:' \|\| v_code, 30, interval '10 minutes'\)/);
    assert.doesNotMatch(body, /zt_rate_check\([^)]*p_device_id/);
  });

  test('SEC-05: direct insert on meets is revoked and its policy dropped', () => {
    assert.match(m064.body, /revoke insert, delete, truncate on meets from anon, authenticated;/);
    assert.match(m064.body, /drop policy if exists meets_insert on meets;/);
    for (const { f, body } of sql) if (f > m064.f) assert.doesNotMatch(body, /grant[^;]*\binsert\b[^;]*on meets to/, `${f} re-grants insert on meets`);
  });

  test('SEC-06 (part): no function derives a public name from the email in its latest body', () => {
    const { file, body } = latest('zt_public_meet_by_slug');
    assert.equal(file, m064.f);
    assert.doesNotMatch(body, /split_part\([^)]*email/);
    assert.match(body, /nullif\(trim\(p\.username\), ''\)/);
  });

  test('SEC-07: membership cards are readable until 7 days after the meet date', () => {
    for (const fn of ['zt_can_view_cards', 'zt_registration_cards']) {
      const { file, body } = latest(fn);
      assert.equal(file, m064.f);
      assert.match(body, /m\.date is null or m\.date >= current_date - 7/);
    }
  });

  test('SEC-08: the client address is never the first x-forwarded-for value', () => {
    const { file, body } = latest('zt_client_ip');
    assert.equal(file, m064.f);
    assert.match(body, /cf-connecting-ip/);
    assert.match(body, /parts\[array_length\(parts, 1\)\]/);
    assert.doesNotMatch(body, /split_part\([^;]*',', 1\)/);
  });

  test('SEC-09: wrong join codes are counted per address and the canary columns are still nulled', () => {
    const { file, body } = latest('zt_meet_by_join_code');
    assert.equal(file, m064.f);
    assert.match(body, /zt_rate_over\('codemiss:' \|\| v_ip, 20, interval '10 minutes'\)/);
    assert.match(body, /zt_rate_hit\('codemiss:' \|\| v_ip, interval '10 minutes'\)/);
    for (const col of ['admin_pin', 'staff', 'owner_id', 'auto_accept', 'reminders_enabled']) assert.match(body, new RegExp(`r\\.${col} := null`));
    assert.doesNotMatch(body, /\bstable\b/, 'the lookup writes a counter, so it cannot be stable');
  });

  test('SEC-11: the six internal helpers and the new internal functions are not callable from the API', () => {
    for (const sig of ['zt_team_json(teams, boolean)', 'zt_transfer_json(meet_transfers)', 'zt_invite_json(invites)', 'zt_invite_target_json(text, uuid)',
      'zt_archive_competitions_json(text)', 'zt_can_invite(text, uuid)', 'zt_gen_pin()', 'zt_reset_meet_secrets(uuid)', 'zt_rate_over(text, int, interval)', 'zt_rate_hit(text, interval)', 'zt_meets_pin_guard()']) {
      assert.ok(m064.body.includes(`revoke all on function ${sig} from public, anon, authenticated;`), `revoke for ${sig}`);
    }
    for (const sig of ['zt_meet_members(uuid)', 'zt_remove_meet_member(uuid, uuid)', 'zt_respond_meet_transfer(uuid, boolean, boolean)', 'zt_redeem_invite(text, boolean)']) {
      assert.ok(m064.body.includes(`revoke all on function ${sig} from public, anon;`), `anon revoke for ${sig}`);
      assert.ok(m064.body.includes(`grant execute on function ${sig} to authenticated;`), `grant for ${sig}`);
    }
  });

  test('SEC-12 / SEC-13: gym links are checked on change; claims are limited per address and per gym', () => {
    assert.match(m064.body, /create trigger gyms_url_guard before insert or update on gyms/);
    const g = latest('zt_gyms_url_guard').body;
    for (const col of ['website_url', 'day_pass_url', 'intro_sessions_url']) assert.ok(g.includes(`'${col}'`));
    assert.match(g, /\^https\?:\/\//);
    assert.match(g, /is distinct from \(to_jsonb\(old\) ->> k\)/, 'only a changed link is checked, so older rows keep saving');
    const c = latest('zt_file_gym_claim').body;
    assert.match(c, /zt_rate_check\('claim:ip:' \|\| v_ip, 5, interval '1 hour'\)/);
    assert.match(c, /zt_rate_check\('claim:gym:' \|\| p_gym_id::text, 20, interval '1 hour'\)/);
  });

  test('SEC-16: every security definer function in its latest form pins search_path', () => {
    const seen = new Map();
    for (const { f, body } of sql) {
      for (const m of body.matchAll(/create (?:or replace )?function\s+([a-z_0-9.]+)\s*\(/g)) {
        const rest = body.slice(m.index); const head = rest.slice(0, rest.indexOf('$$'));
        seen.set(m[1], { f, head });
      }
    }
    const loose = [...seen].filter(([, v]) => /security definer/.test(v.head) && !/set search_path/.test(v.head)).map(([k, v]) => `${k} (${v.f})`);
    assert.deepEqual(loose, []);
    assert.match(latest('zt_require_admin').body, /session_user not in \('authenticator', 'anon', 'authenticated'\)/);
  });
});

describe('client: PINs (SEC-01)', () => {
  test('randomPin is six digits, never the retired default, and varies', async () => {
    const { randomPin, isAcceptablePin, RETIRED_DEFAULT_PIN } = await import('../lib/pin.ts');
    const pins = Array.from({ length: 2000 }, () => randomPin());
    for (const p of pins) { assert.match(p, /^[0-9]{6}$/); assert.ok(isAcceptablePin(p)); }
    assert.ok(new Set(pins).size > 1950);
    assert.equal(RETIRED_DEFAULT_PIN, '1050');
    for (const bad of ['1050', '123', '1234567', '12a4', '', null, undefined, 1234]) assert.equal(isAcceptablePin(bad), false, String(bad));
    for (const good of ['0000', '4826', '135790']) assert.equal(isAcceptablePin(good), true);
  });

  test('a blank meet and the York preset start on a random PIN, different each time', async () => {
    const { createBlankMeet } = await import('../lib/meetBuilder.ts');
    const { getInitialSeedState } = await import('../lib/presets/index.ts');
    const a = createBlankMeet('A', '2027-01-01').meet.adminPin; const b = createBlankMeet('B', '2027-01-01').meet.adminPin;
    const y1 = getInitialSeedState('york-iron-2026').meet.adminPin; const y2 = getInitialSeedState('york-iron-2026').meet.adminPin;
    for (const p of [a, b, y1, y2]) { assert.match(p, /^[0-9]{6}$/); assert.notEqual(p, '1050'); }
    assert.ok(a !== b || y1 !== y2, 'two draws in a row match only one time in a million');
  });

  test('no source file hands out 1050 as a PIN any more', () => {
    for (const f of ['lib/meetBuilder.ts', 'lib/presets/york.ts', 'lib/promoter/fixtures.ts', 'lib/sync/controller.ts', 'components/scorer/MeetSetupSheet.tsx', 'components/setup/builder/MeetSection.jsx']) {
      assert.doesNotMatch(read(f).replace(/\/\/[^\n]*/g, ''), /'1050'/, f);
    }
  });

  test('publish: the server refusal for 1050 reaches the phone, and a PIN-less phone does not try a default afterwards', async () => {
    const C = await import('../lib/sync/client.ts'); const K = await import('../lib/sync/controller.ts');
    const { fakeServer } = await import('./fake_supabase.mjs');
    const { getGroupsSeedState } = await import('./fixtures/groupsSeed.ts');
    const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
    const phone = (srv, id, state) => { const box = { state }; const client = C.createSyncClient({ url: 'https://x.supabase.co', anonKey: 'A', fetchImpl: srv.fetchImpl }); box.ctl = new K.SyncController({ client, storage: mem(), deviceId: id, getState: () => box.state, onIncoming: (p) => { box.state = { ...box.state, ...p }; }, now: () => 1_760_100_000_000 }); box.ctl.setAccessToken(`TOKEN_${id}`, `user-${id}`); return box; };
    const srv = fakeServer();
    const seed = getGroupsSeedState();
    const old = phone(srv, 'a-old', { ...seed, meet: { ...seed.meet, adminPin: '1050' } });
    await assert.rejects(old.ctl.publish({ slug: 'sf', stations: [], isDemo: false }), /1050/);
    assert.match(old.ctl.status.publishError, /no longer accepted/);
    assert.equal(srv.db.meets.length, 0);
    const { adminPin: _drop, ...noPin } = seed.meet;
    const bare = phone(srv, 'a-bare', { ...seed, meet: noPin });
    await assert.rejects(bare.ctl.publish({ slug: 'sf', stations: [], isDemo: false }), /Set an admin PIN/);
    const good = phone(srv, 'a-good', seed);
    await good.ctl.publish({ slug: 'sf', stations: [], isDemo: false });
    assert.equal(srv.db.meets[0].admin_pin, seed.meet.adminPin);
    const before = srv.log.filter((e) => e.path.endsWith('/rpc/zt_check_admin_pin')).length;
    const again = phone(srv, 'a-good', { ...seed, meet: noPin });   // same account, a phone that holds no PIN
    await again.ctl.publish({ slug: 'sf', stations: [], isDemo: false });
    assert.equal(srv.db.meets[0].admin_pin, seed.meet.adminPin, 'the server PIN is kept');
    assert.equal(srv.log.filter((e) => e.path.endsWith('/rpc/zt_check_admin_pin')).length, before, 'no PIN, no guess');
  });
});

describe('client: transfers, invites, members (SEC-02)', () => {
  const fakeSb = (answer = {}) => { const calls = []; return { calls, rpc: async (fn, args) => { calls.push({ fn, args }); return { data: answer[fn] ?? null, error: null }; } }; };

  test('accept sends the keep choice, off by default; decline never keeps', async () => {
    const T = await import('../lib/website/meetTransfers.ts');
    const sb = fakeSb();
    await T.respondTransfer(sb, 't1', true);
    await T.respondTransfer(sb, 't1', true, true);
    await T.respondTransfer(sb, 't1', false, true);
    assert.deepEqual(sb.calls.map((c) => c.args), [
      { p_id: 't1', p_accept: true, p_keep_previous_owner: false },
      { p_id: 't1', p_accept: true, p_keep_previous_owner: true },
      { p_id: 't1', p_accept: false, p_keep_previous_owner: false },
    ]);
  });

  test('invite redemption sends the keep choice, off by default', async () => {
    const I = await import('../lib/website/invites.ts');
    const sb = fakeSb();
    await I.redeemInvite(sb, 'tok');
    await I.redeemInvite(sb, 'tok', true);
    assert.deepEqual(sb.calls.map((c) => c.args), [{ p_token: 'tok', p_keep_previous_owner: false }, { p_token: 'tok', p_keep_previous_owner: true }]);
  });

  test('members list and removal go through the two new RPCs', async () => {
    const T = await import('../lib/website/meetTransfers.ts');
    const sb = fakeSb({ zt_meet_members: [{ userId: 'u1', role: 'owner', username: 'a', displayName: 'A', isMe: true }] });
    assert.equal((await T.fetchMeetMembers(sb, 'm1')).length, 1);
    assert.deepEqual(await T.fetchMeetMembers(fakeSb(), 'm1'), []);
    await T.removeMeetMember(sb, 'm1', 'u2');
    assert.deepEqual(sb.calls.map((c) => c.fn), ['zt_meet_members', 'zt_remove_meet_member']);
    assert.deepEqual(sb.calls[1].args, { p_meet_id: 'm1', p_user_id: 'u2' });
  });

  test('the screens no longer promise that the sender stays', () => {
    for (const f of ['components/promoter/TransferSection.tsx', 'components/website/MeetTransfersSection.tsx', 'components/website/InviteClient.tsx', 'components/website/InviteLinks.tsx']) {
      assert.doesNotMatch(read(f), /(you|they) stay on the meet as an\s+admin|stays on the meet as an admin so you/i, f);
    }
    assert.match(read('components/website/InviteClient.tsx'), /needsAccept/);
  });
});

describe('client: links and magic links (SEC-12, SEC-14)', () => {
  test('httpUrl keeps http(s), fixes a bare domain, and drops every other scheme', async () => {
    const { httpUrl } = await import('../lib/website/safeUrl.ts');
    assert.equal(httpUrl('https://gym.example/pass?x=1'), 'https://gym.example/pass?x=1');
    assert.equal(httpUrl(' http://gym.example '), 'http://gym.example');
    assert.equal(httpUrl('www.gym.example'), 'https://www.gym.example');
    assert.equal(httpUrl('gym.example:8443/a'), 'https://gym.example:8443/a');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'mailto:a@b.co', 'vbscript:x', '/relative', 'not a url', 'https://user:pw@gym.example', 'localhost', '', null, undefined, 42]) {
      assert.equal(httpUrl(bad), undefined, String(bad));
    }
  });

  test('gym rows map their three links through httpUrl', () => {
    const src = read('lib/website/supabaseGyms.ts');
    for (const col of ['website_url', 'day_pass_url', 'intro_sessions_url']) assert.match(src, new RegExp(`httpUrl\\(row\\.${col}\\)`));
  });

  test('a magic link never creates an account, and the form gives the same answer for an unknown address', async () => {
    const src = read('lib/auth/useAuth.ts');
    assert.match(src, /signInWithOtp\(\{[^}]*options: \{[^}]*shouldCreateUser: false/);
    const { isUnknownOtpAccount } = await import('../lib/auth/useAuth.ts');
    assert.equal(isUnknownOtpAccount({ message: 'Signups not allowed for otp' }), true);
    assert.equal(isUnknownOtpAccount({ code: 'otp_disabled', message: 'x' }), true);
    assert.equal(isUnknownOtpAccount({ message: 'Email rate limit exceeded' }), false);
    assert.equal(isUnknownOtpAccount(null), false);
    assert.match(read('components/auth/SignInForm.tsx'), /If \$\{email\.trim\(\)\} has a ZeroTacky account/);
  });
});

describe('build and repo settings (SEC-04, SEC-15, SEC-16, SEC-17)', () => {
  test('every route sends the security headers; the full policy is report-only for now', async () => {
    const cfg = await import('../next.config.mjs');
    const rules = await cfg.default.headers();
    assert.equal(rules.length, 1);
    assert.equal(rules[0].source, '/:path*');
    const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
    assert.equal(h['X-Content-Type-Options'], 'nosniff');
    assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin');
    assert.equal(h['X-Frame-Options'], 'DENY');
    assert.match(h['Content-Security-Policy'], /frame-ancestors 'none'/);
    assert.doesNotMatch(h['Content-Security-Policy'], /script-src|default-src/, 'the enforced policy cannot block a script yet');
    const ro = h['Content-Security-Policy-Report-Only'];
    for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", 'connect-src', 'img-src']) assert.ok(ro.includes(d), d);
    assert.doesNotMatch(ro, /\*/, 'no wildcard source');
  });

  test('type errors fail the build', async () => {
    const cfg = await import('../next.config.mjs');
    assert.notEqual(cfg.default.typescript?.ignoreBuildErrors, true);
    assert.doesNotMatch(read('next.config.mjs').replace(/\/\/[^\n]*/g, ''), /ignoreBuildErrors/);
  });

  test('shadcn is a build-time dependency and Next is past 16.4.4', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.dependencies.shadcn, undefined);
    assert.ok(pkg.devDependencies.shadcn);
    const [maj, min, pat] = pkg.dependencies.next.replace(/^[^0-9]*/, '').split('.').map(Number);
    assert.ok(maj > 16 || (maj === 16 && (min > 4 || (min === 4 && pat >= 5))), `next ${pkg.dependencies.next}`);
    const lock = read('bun.lock');
    assert.ok(lock.includes(`"next@${pkg.dependencies.next}"`), 'bun.lock matches package.json');
    // One copy of each: an override left behind after a bump would pull the old release back in.
    assert.equal(pkg.overrides.next, pkg.dependencies.next, 'the next override follows the dependency');
    assert.equal(new Set(lock.match(/"next@\d[^"]*"/g)).size, 1, 'one next release in bun.lock');
    assert.equal(new Set(lock.match(/"postcss@\d[^"]*"/g)).size, 1, 'one postcss release in bun.lock');
    const [, pMin, pPat] = lock.match(/"postcss@(\d+)\.(\d+)\.(\d+)"/).slice(1).map(Number);
    assert.ok(pMin > 5 || (pMin === 5 && pPat > 23), 'postcss past 8.5.23');
  });

  test('the workflow has a read-only token and pins every action to a commit', () => {
    const y = read('.github/workflows/archive-refresh.yml');
    assert.match(y, /^permissions:\n  contents: read$/m);
    const uses = [...y.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
    assert.equal(uses.length, 3);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u);
    assert.match(y, /persist-credentials: false/);
  });
});
