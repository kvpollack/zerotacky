// UI group B (11/30): meet day and scorer, part 2 audit S27 to S35 (audits/ui-audit-merged-part2-2026-11-27.md).
// Pure helpers are tested directly; layout rules that a refactor could quietly undo are guarded at the source.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ZT_ROOT || '..';
const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(HERE, p), 'utf8');
const M = await import(`${ROOT}/components/scorer/scorerModel.ts`);
const P = await import(`${ROOT}/components/judge/padModel.ts`);
const J = await import(`${ROOT}/lib/sync/replacedMeet.ts`);

describe('S27 the strip and the judge keys stay on screen', () => {
  const shell = read('components/scorer/ScorerShell.tsx');
  const pad = read('components/judge/JudgePad.tsx');
  test('the nav strip is fixed to the bottom, not sticky, and the page reserves its height', () => {
    assert.ok(/<nav aria-label="Scorer" className=\{`\$\{FIXED_BAR\} bottom-0/.test(shell));
    assert.ok(!/<nav[^>]*sticky/.test(shell));
    assert.ok(shell.includes("height: `calc(var(--zt-strip) - 10px + ${judgeBar ? JUDGE_BAR_PX : 0}px)`"));
    assert.ok(P.FIXED_BAR.split(' ').includes('fixed'));
  });
  test('the judge keys are a fixed bar above the strip inside the shell, at the reserved height', () => {
    assert.ok(pad.includes("pinKeys ? `${FIXED_BAR} bottom-[var(--zt-strip)]`"));
    assert.ok(pad.includes('style={pinKeys ? { height: JUDGE_BAR_PX } : undefined}'));
    assert.equal(P.JUDGE_BAR_PX, 112 + 16 + 2);
    assert.ok(/<JudgePad[\s\S]{0,120}pinKeys/.test(read('components/strongman-app.jsx')));
    assert.ok(read('components/strongman-app.jsx').includes("judgeBar={activeTab === 'judge' && isMeetReadyToRun}"));
  });
  test('the clock keys sit under the clock, above the sync notice and the run order, so the bar never covers them', () => {
    const at = (s) => { const i = pad.indexOf(s); assert.ok(i > 0, s); return i; };
    assert.ok(at('id="athlete-status-menu"') < at('data-testid="clock-keys"'));
    assert.ok(at('data-testid="clock-keys"') < at('{syncTrouble && ('));
    assert.ok(at('{syncTrouble && (') < at('data-testid="order-toggle"'));
    assert.ok(at('data-testid="order-toggle"') < at('data-testid="lock-key"'));
  });
});

describe('S29 the lock key is the pen key', () => {
  const pad = read('components/judge/JudgePad.tsx');
  test('LOCK SCORE is a pen fill and the run-order switch is a text toggle', () => {
    assert.ok(pad.includes('onClick={lockAndAdvance} data-testid="lock-key" className={`${PEN} w-full'));
    // The tag holds an arrow function, so read the className that follows the test id rather than matching to '>'.
    const at = pad.indexOf('data-testid="order-toggle"');
    assert.ok(at > 0);
    const toggle = /className=("[^"]*"|\{`[^`]*`\})/.exec(pad.slice(at))[0];
    assert.ok(toggle.includes('underline') && !toggle.includes('LINE') && !toggle.includes('KEY'));
    assert.equal((pad.match(/setOrderPinned\(!showOrder\)/g) || []).length, 1);
  });
});

describe('S32 phone width and tap targets in the header', () => {
  const shell = read('components/scorer/ScorerShell.tsx');
  test('the zone ruler and its padding start at 600 px', () => {
    assert.equal((shell.match(/data-zt-ruler className="[^"]*hidden min-\[600px\]:flex/g) || []).length, 2);
    assert.ok(shell.includes('min-[600px]:pl-4 min-[600px]:pt-4'));
  });
  test('station keys and both select cells are 44 px', () => {
    assert.ok(/role="tab" aria-selected=\{on\}[^\n]{0,80}className=\{`min-h-\[44px\]/.test(shell));
    assert.equal((shell.match(/<select[\s\S]*?className="[^"]*block w-full min-h-\[44px\]/g) || []).length, 2);
    assert.ok(!shell.includes('min-h-[30px]'));
  });
});

describe('S33 Meet Setup steps carry a word', () => {
  test('every section has a short label of at most 8 characters', () => {
    for (const s of M.SETUP_SECTIONS) assert.ok(s.short && s.short.length <= 8, s.id);
    assert.equal(new Set(M.SETUP_SECTIONS.map((s) => s.short)).size, M.SETUP_SECTIONS.length);
  });
  test('the strip prints the number and the word for every step, and the full name to a screen reader', () => {
    const src = read('components/scorer/MeetSetupSheet.tsx');
    assert.ok(src.includes('{s.short}</span>') && src.includes('aria-label={`${s.n}. ${s.label}`}'));
    assert.ok(!src.includes("{on && <span"));
  });
  test('carried from group A: the PIN and slug placeholders, and the reason on locked units keys', () => {
    const src = read('components/scorer/MeetSetupSheet.tsx');
    assert.ok(!src.includes('Set on the publishing phone"') && !src.includes('placeholder="meet-slug"'));
    assert.ok(src.includes('placeholder="e.g. keystone-open-2026"'));
    assert.ok(src.includes("describedBy={unitsLocked ? 'units-locked-why' : undefined}") && src.includes('<Note id="units-locked-why"'));
  });
});

describe('S34 the total wins the eye', () => {
  test('TOTAL is ink bold and a step larger; event points are pen at the regular weight', () => {
    const src = read('components/scorer/StandingsSheet.tsx');
    assert.ok(src.includes("data-testid=\"total-pts\" className={`text-ink font-bold ${tv ? 'text-[28px]' : 'text-[17px]'}`}"));
    assert.ok(src.includes("font-normal ${num} ${b ? 'text-pen' : 'text-ink-muted'}"));
  });
});

describe('S30 / S31 TV keys say what they do', () => {
  test('the status line reads the board, not the key', () => {
    assert.equal(M.tvNowLine({ sheet: 'a', mode: 'home' }, true), 'TV now: Sheet A \u00b7 Bright');
    assert.equal(M.tvNowLine({ sheet: 'b', mode: 'dark' }, true), 'TV now: Sheet B \u00b7 Dark');
    assert.equal(M.tvNowLine(null, true), 'TV now: checking');
    assert.equal(M.tvNowLine(null, true, true), 'TV now: could not read the board');
    assert.equal(M.tvNowLine({ sheet: 'a', mode: 'home' }, false), 'TV now: not linked');
  });
  test('a tap claims "Live on TV" only when the server row read back matches it', () => {
    const A = { sheet: 'a', mode: 'home' }, B = { sheet: 'b', mode: 'home' };
    assert.equal(M.tvSendOutcome(B, B, 0), 'sent');
    assert.equal(M.tvSendOutcome(B, B, 3), 'sent');               // other rows waiting do not matter once the board has it
    assert.equal(M.tvSendOutcome(B, undefined, 1), 'queued');     // airplane mode: could not read, write still on the phone
    assert.equal(M.tvSendOutcome(B, undefined, 0), 'queued');     // could not read: never claim it landed
    assert.equal(M.tvSendOutcome(B, A, 1), 'queued');             // read worked, the write has not gone out yet
    assert.equal(M.tvSendOutcome(B, A, 0), 'error');              // nothing waiting and the board still differs: refused
    assert.equal(M.tvSendOutcome(B, { sheet: 'b', mode: 'dark' }, 0), 'error');
  });
  test('the control reads the row back after every tap; a queued key stays chosen, a refused one goes back', () => {
    const src = read('components/scorer/LiveControl.tsx');
    assert.ok(src.includes('const outcome = tvSendOutcome(next, server, pending.current);'));
    assert.ok(src.includes("if (outcome !== 'queued') setWant(null);"));
    assert.ok(!/setTvState\('sent'\)/.test(src), 'sent is only ever set from tvSendOutcome');
    assert.ok(read('lib/sync/controller.ts').includes('return readTvControlStrict(this.o.client, this.link.meetId);'));
    assert.ok(/status === 404\) return null;\s*throw e;/.test(read('lib/sync/meetApi.ts')));
    assert.equal((src.match(/<KeyGroup check ariaLabel="TV /g) || []).length, 2);
    assert.ok(src.indexOf('TV Board</Sec>') < src.indexOf('Volunteer Phone Role Lock</Sec>'));
    assert.ok(src.indexOf('Volunteer Phone Role Lock</Sec>') < src.indexOf('{p.publishKey}'));
  });
  test('Pit Crew has the summary only; the keys are on the admin Control tab', () => {
    const app = read('components/strongman-app.jsx');
    const pit = app.slice(app.indexOf("activeTab === 'pitcrew'"), app.indexOf("activeTab === 'control'"));
    assert.ok(pit.includes('part="summary"') && !pit.includes('publishKey') && !pit.includes('part="control"'));
    assert.ok(app.includes("activeTab === 'control' && roleLock === 'admin' && isMeetReadyToRun"));
  });
});

describe('S35 join page', () => {
  test('a warning only when another real or scored meet is on the phone', () => {
    assert.equal(J.replacedMeet(null, 'm1'), null);
    assert.equal(J.replacedMeet({ meet: { id: 'm1', name: 'Same' }, results: [1] }, 'm1'), null);
    assert.equal(J.replacedMeet({ meet: { id: 'demo', name: 'Demo', isDemo: true }, results: [] }, 'm1'), null);
    assert.deepEqual(J.replacedMeet({ meet: { id: 'demo', name: 'Demo', isDemo: true }, results: [1, 2] }, 'm1'), { name: 'Demo', scores: 2 });
    assert.deepEqual(J.replacedMeet({ meet: { id: 'm0', name: 'Iron Harbor' }, results: [] }, 'm1'), { name: 'Iron Harbor', scores: 0 });
  });
  test('four equal outline role keys, the note above them, a readable date', () => {
    const src = read('app/join/JoinClient.tsx');
    assert.equal((src.match(/<RoleButton /g) || []).length, 4);
    assert.ok(!/<RoleButton[^>]*variant=/.test(src) && src.includes("keyClass('line', 'w-full min-h-14"));
    assert.ok(src.indexOf('data-testid="join-replaces"') < src.indexOf('What is this phone for?'));
    assert.ok(src.includes('longIsoDate(remote.state.meet.date)'));
  });
});
