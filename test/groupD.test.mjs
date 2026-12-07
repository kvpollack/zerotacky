// UI group D (12/2): the promoter and owner forms. Scope: audits/ui-audit-merged-part2-2026-11-27.md section 5 D
// (S1 one field grammar, S5 one disabled key, S7 one save bar in the meet editor, S8 the same bar on Account and
// My Gym, S10 the colour refusal as one line with a fix key, S14 one header line and one heading tier, S16 a locked
// choice). Behaviour of the pure helpers, plus source guards that keep each surface on the shared part.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const Z = process.env.ZT_ROOT || '..';
const SB = await import(`${Z}/lib/website/saveBar.ts`);
const P = await import(`${Z}/lib/theme/promoter.ts`);
const C = await import(`${Z}/lib/theme/color.ts`);

describe('S7 the words on the save bar', () => {
  const now = new Date(2026, 11, 2, 14, 30);
  test('a save today prints the clock time only', () => {
    assert.equal(SB.savedAtLabel(new Date(2026, 11, 2, 14, 2), now, 'en-US'), 'Saved 2:02 PM');
  });
  test('a save on another day prints the day, and the year when it differs', () => {
    assert.equal(SB.savedAtLabel(new Date(2026, 11, 1, 9, 5), now, 'en-US'), 'Saved Dec 1, 9:05 AM');
    assert.equal(SB.savedAtLabel(new Date(2025, 9, 24, 9, 5), now, 'en-US'), 'Saved Oct 24, 2025, 9:05 AM');
  });
  test('no time, no line', () => {
    for (const v of [null, undefined, '', 'not a date']) assert.equal(SB.savedAtLabel(v, now, 'en-US'), null);
  });
  test('an ISO string from the server is read as a time', () => {
    assert.match(SB.savedAtLabel(new Date(2026, 11, 2, 8, 0).toISOString(), now, 'en-US'), /^Saved 8:00 AM$/);
  });
  test('the unsaved line names the tabs in order and is empty when clean', () => {
    assert.equal(SB.unsavedLabel(['Meet', 'Listing']), 'Unsaved: Meet, Listing');
    assert.equal(SB.unsavedLabel([]), '');
  });
});

describe('S7 which builder tabs are dirty', () => {
  const saved = {
    meet: { name: 'All Out', units: 'lb', stations: [{ id: 'A', label: 'Station A', events: ['e1'] }] },
    divisions: [{ id: 'd1', name: 'Open', flight: 'A' }, { id: 'd2', name: 'Novice', flight: 'A' }],
    events: [{ id: 'e1', name: 'Log' }],
    athletes: [{ id: 'a1', name: 'Amber' }],
  };
  const copy = () => JSON.parse(JSON.stringify(saved));
  test('a clean copy has none', () => assert.deepEqual(SB.dirtyBuilderTabs(saved, copy()), []));
  test('the meet name is the Meet tab', () => {
    const w = copy(); w.meet.name = 'All Out 2026';
    assert.deepEqual(SB.dirtyBuilderTabs(saved, w), ['meet']);
  });
  test('a station label or its event order is the Stations tab, not Meet', () => {
    const w = copy(); w.meet.stations[0].label = 'Platform 1';
    assert.deepEqual(SB.dirtyBuilderTabs(saved, w), ['stations']);
  });
  test("a division's station is the Stations tab, its name the Divisions tab", () => {
    const a = copy(); a.divisions[1].flight = 'B';
    assert.deepEqual(SB.dirtyBuilderTabs(saved, a), ['stations']);
    const b = copy(); b.divisions[1].name = 'Novice Women';
    assert.deepEqual(SB.dirtyBuilderTabs(saved, b), ['divisions']);
  });
  test('several tabs come back in tab order', () => {
    const w = copy(); w.athletes.push({ id: 'a2', name: 'Emily' }); w.events[0].name = 'Axle'; w.meet.units = 'kg';
    assert.deepEqual(SB.dirtyBuilderTabs(saved, w), ['meet', 'events', 'athletes']);
  });
  test('a missing part does not throw', () => {
    assert.deepEqual(SB.dirtyBuilderTabs({ meet: null, divisions: null, events: null, athletes: null }, { meet: null, divisions: null, events: null, athletes: null }), []);
  });
});

describe('S10 the colour refusal and its fix', () => {
  test('a colour that passes has no verdict and no fix', () => {
    assert.equal(P.paintVerdict('#1d3aa8'), null);
    assert.equal(P.nearestSafeAccent('#1d3aa8'), null);
    assert.equal(P.paintVerdict(null), null);
  });
  // Kurt 12/2 (built with group E): the line always prints; the fix key is offered only when the fix stays in the
  // typed colour's family (lightness and strength kept, hue moved by at most SAME_FAMILY_MAX_TURN degrees).
  test('the red pen itself is refused and said once; no key, because no red passes', () => {
    const v = P.paintVerdict('#c8102e');
    assert.ok(v && v.line.startsWith('Too close to the no-lift red'));
    assert.equal(v.safe, null);
    const near = P.nearestSafeAccent('#c8102e');
    assert.match(near, /^#[0-9a-f]{6}$/);
    assert.equal(P.resolveAccent(near, 'home').refused, false);
    assert.equal(P.resolveAccent(near, 'dark').refused, false);
  });
  test('a teal a few degrees off keeps its key, and the key passes in both modes', () => {
    const v = P.paintVerdict('#2dd4bf');   // the Gym Chalk & Concrete preset
    assert.ok(v);
    assert.match(v.safe, /^#[0-9a-f]{6}$/);
    assert.equal(P.paintRefused(v.safe), null);
    const a = C.rgbToOklch(C.hexToRgb('#2dd4bf')), b = C.rgbToOklch(C.hexToRgb(v.safe));
    const turn = Math.abs(((b.h - a.h + 540) % 360) - 180);
    assert.ok(turn <= P.SAME_FAMILY_MAX_TURN + 1, `hue turned ${turn}`);
  });
  test('a gold, an amber and a red whose nearest passing colour is a pink get the line and no key', () => {
    for (const hex of ['#d4af37', '#d97706', '#f59e0b', '#facc15', '#fb923c', '#b91c1c', '#000000']) {
      const v = P.paintVerdict(hex);
      assert.ok(v, `${hex} is not refused`);
      assert.equal(v.safe, null, `${hex} still offers ${v.safe}`);
      assert.ok(P.nearestSafeAccent(hex), `${hex} lost its nearest passing colour`);
    }
  });
  test('whenever a key is offered it passes and stays within the family turn', () => {
    // A sweep round the hue wheel at three lightnesses and two strengths: the key is rare (a 16-step RGB grid of
    // 4,096 colours offers none), so the sweep is what finds the colours sitting just outside the refusal.
    let keys = 0, refused = 0;
    for (const l of [0.5, 0.65, 0.8]) for (const c of [0.1, 0.16]) for (let h = 0; h < 360; h += 2) {
      const hex = C.oklchToHexClipped({ l, c, h });
      const v = P.paintVerdict(hex);
      if (!v) continue;
      refused++;
      if (!v.safe) continue;
      keys++;
      assert.equal(P.paintRefused(v.safe), null, `${hex} -> ${v.safe} is still refused`);
      const a = C.rgbToOklch(C.hexToRgb(hex)), f = C.rgbToOklch(C.hexToRgb(v.safe));
      const turn = Math.abs(((f.h - a.h + 540) % 360) - 180);
      assert.ok(turn <= P.SAME_FAMILY_MAX_TURN + 3, `${hex} -> ${v.safe} turned ${turn}`);
    }
    assert.ok(refused > 0, 'the sweep never met a refused colour');
    assert.ok(keys > 0, 'the sweep never offered a key');
    assert.ok(keys < refused, 'every refused colour got a key');
    for (const hex of ['#14b8a6', '#0d9488', '#9f1239']) assert.ok(P.paintVerdict(hex)?.safe, `${hex} lost its key`);
  });
  test('the fix keeps the lightness and strength of the typed colour and only turns the hue', () => {
    const typed = C.rgbToOklch(C.hexToRgb('#c8102e'));
    const fixed = C.rgbToOklch(C.hexToRgb(P.nearestSafeAccent('#c8102e')));
    assert.ok(Math.abs(fixed.l - typed.l) < 0.08, `lightness moved ${typed.l} -> ${fixed.l}`);
    const turn = Math.abs(((fixed.h - typed.h + 540) % 360) - 180);
    assert.ok(turn > 0 && turn <= 120, `hue turned ${turn}`);
  });
  test('every refused colour on a 9 x 9 x 9 grid gets a fix that passes', () => {
    const steps = [0, 32, 64, 96, 128, 160, 192, 224, 255];
    let refused = 0;
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const hex = C.rgbToHex([r, g, b]);
      if (!P.paintRefused(hex)) { assert.equal(P.nearestSafeAccent(hex), null, hex); continue; }
      refused++;
      const safe = P.nearestSafeAccent(hex);
      assert.ok(safe, `no fix for ${hex}`);
      assert.equal(P.paintRefused(safe), null, `${hex} -> ${safe} is still refused`);
    }
    assert.ok(refused > 0, 'the grid never met a refused colour');
  });
});

describe('source guards', () => {
  const WEB_DIRS = ['components/website', 'components/promoter', 'components/register', 'components/auth'];
  test('S5 no website key dims itself: the one rule in globals.css draws the hatch', () => {
    const files = WEB_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith('.tsx')).map((f) => `${d}/${f}`)).concat('app/join/JoinClient.tsx');
    for (const f of files) assert.ok(!/disabled:opacity-\d/.test(read(f)), `${f} still dims a disabled key`);
    const css = read('app/globals.css');
    assert.ok(css.includes("[data-zt-web] :is(button, a, [role='button']):is(:disabled, [aria-disabled='true'])"), 'the hatch rule is gone');
    assert.ok(css.includes('[data-zt-web] fieldset:disabled { opacity: 1; }'));
  });
  test('S7 the meet editor saves from one bar', () => {
    const ed = read('components/promoter/PromoterMeetDetailClient.tsx');
    assert.ok(ed.includes('<SaveBar') && ed.includes('data-meet-header') && ed.includes('data-dirty-dot'));
    assert.ok(ed.includes('dirtyBuilderTabs(') && ed.includes('unsavedLabel(') && ed.includes('savedAtLabel('));
    assert.ok(ed.includes('reasonId="meet-save-why"'), 'the Save key that is off no longer points at its reason');
    assert.ok(!ed.includes('Unsaved meet builder changes'), 'the old banner is back');
    const listing = read('components/promoter/ListingSection.tsx');
    assert.ok(!/Save Listing Settings/i.test(listing), 'the Listing tab has its own Save key again');
    assert.ok(listing.includes('useImperativeHandle'));
    const staff = read('components/promoter/StaffSection.tsx');
    assert.ok(!/>\s*Save staff\s*</i.test(staff), 'the Staff block has its own Save key again');
    assert.ok(staff.includes('useImperativeHandle'));
  });
  test('S7 the first-show guide points at the bar', () => {
    const g = read('lib/website/firstShow.ts');
    assert.ok(!/Save Changes|Save Listing Settings/.test(g));
    assert.ok(g.includes('Save in the bar at the bottom'));
  });
  test('S8 Account and My Gym end with the same bar', () => {
    for (const f of ['components/website/AccountClient.tsx', 'components/website/MyGymClient.tsx']) {
      const src = read(f);
      assert.ok(src.includes('<SaveBar') && src.includes('onDiscard='), `${f} has no save bar with Discard`);
      assert.ok(!/<button type="submit"[^>]*>\s*Save (profile|listing)/.test(src), `${f} kept its own Save key`);
    }
    const bar = read('components/website/SaveBar.tsx');
    assert.ok(bar.includes('data-save-bar') && bar.includes('sticky bottom-0') && bar.includes('min-h-12') && bar.includes('data-saved-at'));
    assert.ok(bar.includes('!!savedLabel'), 'the bar leaves the window after a save, so the saved time is out of view');
    for (const f of ['components/website/AccountClient.tsx', 'components/website/MyGymClient.tsx']) assert.ok(read(f).includes('savedLabel={savedAtLabel('), `${f} does not print the saved time`);
  });
  test('S10 the picker says a refusal once, with the fix key, and the previews carry no sentence', () => {
    const src = read('components/website/PaintPicker.tsx');
    assert.ok(src.includes('data-paint-note') && src.includes('data-paint-fix') && src.includes('paintVerdict('));
    assert.ok(!src.includes('describePaint('), 'a preview prints its own note again');
    assert.ok(!src.includes('!border-0'), 'the hex field lost its frame');
  });
  test('S1 the scorer form parts carry the website hooks', () => {
    const parts = read('components/scorer/parts.tsx');
    for (const hook of ['zt-field-label', 'zt-field-note', 'zt-cell-input', 'zt-cell-key', 'zt-tab-head', 'data-lock']) assert.ok(parts.includes(hook), `parts.tsx lost ${hook}`);
    // the scorer keeps main's exact cell (pixel-checked); the website frames it from the base layer
    assert.ok(parts.includes("const INPUT = 'zt-input zt-cell-input font-sheet !min-h-[32px] !py-1 !px-1.5 !border-0 !text-[15px] disabled:opacity-50';"), 'the scorer cell changed');
    const css = read('app/globals.css');
    assert.ok(!/^\.zt-cell-input \{/m.test(css), 'an unscoped .zt-cell-input rule changes the scorer');
    assert.ok(/@layer base \{\s*\[data-zt-web\] \.zt-field \.zt-cell-input \{[^}]*!important/.test(css), 'the website frame left the base layer');
    assert.ok(css.includes('.zt-web-only { display: none; }'));
  });
  test('S14 every tab of the meet editor opens with one heading class', () => {
    // UI group E (12/2, S15): five tabs. The editor numbers them itself; a part inside a tab is a zt-sub-head.
    const where = [
      ['components/promoter/ListingSection.tsx', '{tabNumber}. Show Listing', 'zt-tab-head'],
      ['components/promoter/PromoterMeetDetailClient.tsx', "{tabNo('setup')}. Setup", 'zt-tab-head'],
      ['components/promoter/PromoterMeetDetailClient.tsx', "{tabNo('entries')}. Entries", 'zt-tab-head'],
      ['components/promoter/PromoterMeetDetailClient.tsx', "{tabNo('meetday')}. Meet Day", 'zt-tab-head'],
      ['components/promoter/PromoterMeetDetailClient.tsx', "{tabNo('results')}. Results", 'zt-tab-head'],
      ['components/promoter/RegistrationsSection.tsx', 'Registrations ({registrations.length})', 'zt-sub-head'],
    ];
    for (const [f, text, cls] of where) {
      const src = read(f); const i = src.indexOf(text);
      assert.ok(i > 0, `${f} lost its heading "${text}"`);
      assert.ok(src.slice(Math.max(0, i - 80), i).includes(cls), `${f}: "${text}" is not a ${cls}`);
    }
    assert.ok(read('components/scorer/MeetSetupSheet.tsx').includes('headAs('));
  });
});
