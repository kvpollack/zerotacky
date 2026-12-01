// Gym page equipment list (UI group C, 12/1, merged audit row 8). Items grouped under their category in a fixed order
// (Strongman, then Powerlifting, then anything else by name), and one line for the items that have no sizes on file
// instead of "Size / weight range not provided" under each of them. Pure; test/groupC.test.mjs.
import type { GymEquipmentItem } from './types';

export interface EquipmentGroup { label: string; items: GymEquipmentItem[] }
export interface GroupedEquipment { total: number; withDetails: number; groups: EquipmentGroup[]; missingLine: string }

const ORDER = ['strongman', 'powerlifting'];
const rank = (label: string): number => { const i = ORDER.indexOf(label.toLowerCase()); return i < 0 ? ORDER.length : i; };

export function groupEquipment(items: GymEquipmentItem[]): GroupedEquipment {
  const map = new Map<string, EquipmentGroup>();
  for (const item of items) {
    const label = (item.category ?? '').trim() || 'Other';
    const key = label.toLowerCase();
    if (!map.has(key)) map.set(key, { label: label.charAt(0).toUpperCase() + label.slice(1), items: [] });
    map.get(key)!.items.push(item);
  }
  const groups = [...map.values()].sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
  const withDetails = items.filter((i) => (i.details ?? '').trim()).length;
  const missing = items.length - withDetails;
  const missingLine = missing === 0 ? ''
    : missing === items.length ? 'Sizes and weights not supplied.'
    : `Sizes and weights not supplied for ${missing} of ${items.length} items.`;
  return { total: items.length, withDetails, groups, missingLine };
}
