// Promoter paint: three clamped slots on public screens (CLIENT cell, card header band, live row) and the
// ground around the sheet. Never the judge pad, never a state colour. Rules from the design study
// (D03/D07 briefs, 10/31) as Kurt locked them on 11/2:
//   accent  home: OKLCH L 0.30-0.50, C <= 0.20 (white label reaches 4.5:1)   dark: L 0.65-0.80, C <= 0.20 (black label)
//   ground  home: L 0.80-0.92, C <= 0.05                                       dark: L 0.18-0.30, C <= 0.05
//   refusal: after clamping, CAM02-UCS deltaE < 20 from the red pen with normal, deutan or protan vision.
//            A refused accent leaves the slots in ink; the meet name may carry the colour as text instead.
import { deltaEAs, hexToRgb, labelFor, oklchToHexClipped, rgbToOklch, type Vision } from './color';

export type Mode = 'home' | 'dark';
export const INK: Record<Mode, string> = { home: '#111111', dark: '#f2f2f2' };
export const INK_LABEL: Record<Mode, string> = { home: '#ffffff', dark: '#000000' };
export const RED_PEN: Record<Mode, string> = { home: '#c8102e', dark: '#ff5a4f' };
export const GROUND: Record<Mode, string> = { home: '#d6d6d6', dark: '#2b2b2b' };
export const MIN_DELTA_E = 20;
const VISIONS: Vision[] = ['normal', 'deutan', 'protan'];

const clampTo = (hex: string, lo: number, hi: number, cMax: number): string => {
  const o = rgbToOklch(hexToRgb(hex));
  return oklchToHexClipped({ l: Math.min(hi, Math.max(lo, o.l)), c: Math.min(cMax, o.c), h: o.h });
};

export function clampAccent(hex: string, mode: Mode): string {
  return mode === 'home' ? clampTo(hex, 0.3, 0.5, 0.2) : clampTo(hex, 0.65, 0.8, 0.2);
}
export function clampGround(hex: string, mode: Mode): string {
  return mode === 'home' ? clampTo(hex, 0.8, 0.92, 0.05) : clampTo(hex, 0.18, 0.3, 0.05);
}

export type AccentResult = {
  /** Fill for the three slots (ink when refused). */
  accent: string;
  /** Text on that fill. */
  label: string;
  /** The clamped colour, even when refused (so the meet name can still carry it as text). */
  clamped: string;
  refused: boolean;
  /** Smallest deltaE to the red pen across the three visions. */
  deltaE: number;
  /** Which vision failed, when refused. */
  failedAs?: Vision;
  reason?: string;
};

/** Resolve a promoter's primary colour for the three accent slots. `null`/`undefined` = no paint = ink. */
export function resolveAccent(hex: string | null | undefined, mode: Mode): AccentResult {
  if (!hex) return { accent: INK[mode], label: INK_LABEL[mode], clamped: INK[mode], refused: false, deltaE: Infinity };
  const clamped = clampAccent(hex, mode);
  let worst = Infinity, failedAs: Vision | undefined;
  for (const v of VISIONS) {
    const d = deltaEAs(clamped, RED_PEN[mode], v);
    if (d < worst) { worst = d; failedAs = v; }
  }
  if (worst < MIN_DELTA_E) {
    return {
      accent: INK[mode], label: INK_LABEL[mode], clamped, refused: true, deltaE: worst, failedAs,
      reason: `That colour sits too close to the no-lift red${failedAs === 'normal' ? '' : ` for ${failedAs} colour vision`}. Pick another, or we set your name in it instead.`,
    };
  }
  return { accent: clamped, label: labelFor(clamped), clamped, refused: false, deltaE: worst };
}

/** Refused in daylight or on the dark board (the slots stay in ink in that mode). */
export function paintRefused(hex: string | null | undefined): AccentResult | null {
  if (!hex) return null;
  const home = resolveAccent(hex, 'home');
  if (home.refused) return home;
  const dark = resolveAccent(hex, 'dark');
  return dark.refused ? dark : null;
}

/** UI group D (12/2, S10): the nearest colour that is not refused in either mode. Same lightness and strength as the
 *  typed colour, the hue walked away from red one degree at a time, both ways. A colour too dark, too pale or too
 *  grey for the hue to move it (black lands on a dark grey that a red-green colour-blind eye can take for the red) is
 *  brought into range and strengthened first. `null` when the typed colour already passes. */
export function nearestSafeAccent(hex: string | null | undefined): string | null {
  return safeAccentSearch(hex)?.hex ?? null;
}

/** The search behind nearestSafeAccent, with how far it had to go: `turn` is the hue walked, in degrees, and `kept`
 *  says the lightness and strength of the typed colour were left alone (the first pass found it). */
function safeAccentSearch(hex: string | null | undefined): { hex: string; turn: number; kept: boolean } | null {
  if (!hex || !paintRefused(hex)) return null;
  const o = rgbToOklch(hexToRgb(hex));
  const mid = Math.min(0.8, Math.max(0.3, o.l));
  const passes = [[o.l, o.c], [mid, o.c], [mid, Math.max(o.c, 0.1)], [mid, 0.16]];
  for (let i = 0; i < passes.length; i++) {
    const [l, c] = passes[i];
    for (let d = 1; d <= 180; d++) {
      const pair = [o.h + d, o.h - d].map((h) => oklchToHexClipped({ l, c, h: ((h % 360) + 360) % 360 })).filter((x) => !paintRefused(x));
      if (pair.length === 0) continue;
      const room = (x: string) => Math.min(resolveAccent(x, 'home').deltaE, resolveAccent(x, 'dark').deltaE);
      const pick = pair.length === 1 ? pair[0] : room(pair[0]) >= room(pair[1]) ? pair[0] : pair[1];
      return { hex: pick, turn: d, kept: i === 0 };
    }
  }
  return null;
}

/** Kurt 12/2: the fix key is offered only when the fix is still the promoter's colour. A gold whose nearest passing
 *  colour is a pink is not a fix anyone asked for; a teal nudged a few degrees is. "Same family" here: the typed
 *  lightness and strength are kept and the hue moved by no more than this many degrees. */
export const SAME_FAMILY_MAX_TURN = 20;

/** The picker's one line for a refused colour, and the colour its fix key applies (null: no key, the line stands alone). */
export function paintVerdict(hex: string | null | undefined): { line: string; safe: string | null } | null {
  const r = paintRefused(hex);
  if (!r) return null;
  const who = r.failedAs && r.failedAs !== 'normal' ? ` for ${r.failedAs} colour vision` : '';
  const fix = safeAccentSearch(hex);
  const sameFamily = fix !== null && fix.kept && fix.turn <= SAME_FAMILY_MAX_TURN;
  return { line: `Too close to the no-lift red${who}. The three slots stay in ink until you change it.`, safe: sameFamily ? fix.hex : null };
}

/** Resolve a promoter's background colour for the ground around the sheet. */
export function resolveGround(hex: string | null | undefined, mode: Mode): string {
  return hex ? clampGround(hex, mode) : GROUND[mode];
}

/** What the paint picker tells the promoter about one colour in one mode: the refusal, or that we toned it, or nothing. */
export function describePaint(hex: string | null | undefined, mode: Mode): { result: AccentResult; note: string; tone: 'red' | 'muted' | 'none' } {
  const result = resolveAccent(hex, mode);
  if (!hex) return { result, note: '', tone: 'none' };
  if (result.refused) return { result, note: result.reason ?? '', tone: 'red' };
  const input = hex.trim().toLowerCase();
  if (result.clamped !== input) {
    return { result, note: `${mode === 'home' ? 'In daylight' : 'On the dark board'} we set it to ${result.clamped} so the label on it stays readable.`, tone: 'muted' };
  }
  return { result, note: '', tone: 'none' };
}
