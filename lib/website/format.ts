import type { EventDef, MeetUnits } from '@/lib/types';
import { mirrorWeight, mirrorWeightLabel, weightUnit } from '@/lib/units';

// Reader-facing formatting for the public site (MS-14, 10/26).

/** Full ISO instant -> the reader's local date and time, e.g. "Oct 26, 2026, 11:42 PM". '' when unparsable.
 *  Client-side only in practice: the server's zone would differ, so callers render it after mount. */
export function formatLocalDateTime(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Display placeholders that sometimes stand in for missing address data (LT-05). Never part of a search. */
const PLACEHOLDERS = new Set(['not provided', 'tbd', 'tba', 'n/a', 'unknown', 'pending', '']);
const real = (p: string | undefined): string => {
  const t = (p ?? '').trim();
  return PLACEHOLDERS.has(t.toLowerCase()) ? '' : t;
};

/** Google Maps search link for a venue; null when there is nothing real to search for (no invented addresses,
 *  no placeholders). Demo fixtures pass `demo: true` and get no link: their venues are made up (LT-06). */
export function directionsUrl(v: { facilityName?: string; streetAddress?: string; city?: string; state?: string; postalCode?: string }, opts: { demo?: boolean } = {}): string | null {
  if (opts.demo) return null;
  const street = real(v.streetAddress), city = real(v.city), state = real(v.state);
  if (!street && !(city && state)) return null;
  const parts = [real(v.facilityName), street, city, state, real(v.postalCode)].filter(Boolean);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
}


/** What an athlete in `divisionId` lifts in `ev`, as the show page prints it. Mirrors the pit-crew callout when the
 *  promoter wrote one, else the division weight (with unit mode and light tier), else a height-only setup, else the
 *  fixed implement description. '' when the promoter provided nothing (the caller labels that explicitly). */
// Show page weight matrix (UI group C, 12/1, merged audit row 14). The cell printed its value in 22 px pen and then,
// for a promoter callout, the setup line underneath said the same thing again in 12 px ("44\" Yoke Bar · 100 lb Keg"
// over "Yoke Crossbar Height: 44\" Yoke Bar (100 lb Keg)"). A second line stays only when it adds something: the
// other unit under a load, a height the first line does not carry. `numeric` is true for a plain load with its unit
// ("250 lbs", "60 kg (light 50)", "120 lbs / hand"): only those are set at display size; descriptions read at 15/22.
const NUMERIC_LOAD = /^~?\d[\d.,]*\s*(lbs?|kg)( added| \/ hand)?( \(light \d[\d.,]*\))?$/i;
const lineTokens = (s: string): string[] => (s.toLowerCase().match(/[a-z0-9.]+/g) ?? []).map((t) => (t.length > 2 && /[a-z]s$/.test(t) ? t.slice(0, -1) : t));

/** True when at least three quarters of the line's words are already in `main`. A "Label: value" line is judged on its value. */
export function repeatsLine(line: string, main: string): boolean {
  const value = line.includes(': ') ? line.slice(line.indexOf(': ') + 2) : line;
  const words = lineTokens(value);
  if (words.length === 0 || !main) return false;
  const have = new Set(lineTokens(main));
  return words.filter((w) => have.has(w)).length / words.length >= 0.75;
}

/** `load` is the figure drawn at display size; `note` is a trailing parenthetical on a plain load ("(light 50)"), drawn
 *  at body size under it so a narrow column does not wrap the figure over three lines. For a description, load = main. */
export interface WeightCell { main: string; numeric: boolean; load: string; note: string; lines: string[] }

export function weightCell(ev: EventDef, divisionId: string, units: MeetUnits = 'imperial'): WeightCell {
  const w = eventWeightDisplay(ev, divisionId, units);
  const lines = [w.kg, w.setup].filter((s): s is string => Boolean(s) && !repeatsLine(s as string, w.main));
  const numeric = NUMERIC_LOAD.test(w.main.trim());
  const split = numeric ? /^(.*?)\s*\(([^()]*)\)$/.exec(w.main.trim()) : null;
  return { main: w.main, numeric, load: split ? split[1] : w.main, note: split ? split[2] : '', lines };
}

export function eventWeightDisplay(ev: EventDef, divisionId: string, units: MeetUnits = 'imperial'): { main: string; setup?: string; kg?: string } {
  const mainWeight = ev.divisionWeights?.[divisionId];
  const lightWeight = ev.divisionLightWeights?.[divisionId];
  const defaultHeight = ev.divisionDefaultHeights?.[divisionId];
  const callout = ev.pitCrewCallout?.byDivision?.[divisionId]?.headline;
  let main = '';
  let kg: string | undefined;
  if (callout) main = callout;
  else if (typeof mainWeight === 'number' && mainWeight > 0) {
    main = `${mainWeight} ${weightUnit(units, { plural: true })}${ev.weightIsAddedPlatesOnly ? ' added' : ev.weightEntryMode === 'per_hand' ? ' / hand' : ''}`;
    if (ev.hasTrumpWeight && typeof lightWeight === 'number' && lightWeight > 0) main += ` (light ${lightWeight})`;
    // Event spec starter (11/4): kilograms beside the pound figure, light tier included. Not for callouts or heights.
    // 059: on a metric meet the mirror is pounds beside the kilogram figure; the field keeps its `kg` name.
    kg = mirrorWeightLabel(mainWeight, units) + (ev.hasTrumpWeight && typeof lightWeight === 'number' && lightWeight > 0 ? ` (light ${mirrorWeight(lightWeight, units)})` : '');
  } else if (ev.weightIsAddedPlatesOnly && mainWeight === 0 && defaultHeight) main = defaultHeight;
  else if (ev.fixedImplementDescription) main = ev.fixedImplementDescription;
  const setup = defaultHeight && defaultHeight !== main ? `${ev.heightLabel || 'Setup'}: ${defaultHeight}` : undefined;
  return { main, ...(setup ? { setup } : {}), ...(kg ? { kg } : {}) };
}
