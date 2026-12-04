import { depthAt } from './inspection.js';
import type { Horizon, Pair, Section, Side } from './section.js';

export function insertedStations(section: Section): Pair<number[]> {
  const value = section.insertedStations;
  return {
    west: Array.isArray(value?.west) ? value.west : [],
    east: Array.isArray(value?.east) ? value.east : [],
  };
}

export function isInsertedStation(section: Section, side: Side, index: number): boolean {
  const station = section.stations[side][index];
  return station !== undefined && insertedStations(section)[side].includes(station);
}

export function isMeasuredStation(section: Section, side: Side, station: number): boolean {
  return section.stations[side].includes(station) && !insertedStations(section)[side].includes(station);
}

export function insertionIndex(section: Section, side: Side, station: number): number {
  const axis = section.stations[side];
  let index = 0;
  while (index < axis.length && axis[index] < station) index += 1;
  return index;
}

export type StationDraft = { section: Section; index: number; issue?: string };

export function insertStation(source: Section, side: Side, rawStation: number): StationDraft {
  if (!Number.isFinite(rawStation)) return { section: source, index: -1, issue: '插入里程须是有效数值。' };
  const station = Math.round(rawStation);
  const axis = source.stations[side];
  if (axis.includes(station)) {
    return { section: source, index: -1,
      issue: station + ' m 已有控制站（断层里程由原断层端点占据），里程不能重复。' };
  }
  if (station <= axis[0] || station >= axis.at(-1)!) {
    return { section: source, index: -1, issue: '只能在断块两站之间的线段内插入控制站，端点不得新增。' };
  }
  const next = structuredClone(source) as Section;
  const index = insertionIndex(next, side, station);
  next.stations[side].splice(index, 0, station);
  for (const horizon of next.horizons as Horizon[]) {
    const depth = depthAt(source, horizon, side, station);
    horizon.depth[side].splice(index, 0, depth);
  }
  const marked = insertedStations(next);
  marked[side].push(station);
  marked[side].sort((a, b) => a - b);
  next.insertedStations = marked;
  return { section: next, index };
}

export function removeInserted(source: Section, side: Side, station: number): Section {
  if (!insertedStations(source)[side].includes(station)) return source;
  const next = structuredClone(source) as Section;
  const index = next.stations[side].indexOf(station);
  if (index < 0) return source;
  next.stations[side].splice(index, 1);
  for (const horizon of next.horizons) horizon.depth[side].splice(index, 1);
  const marked = insertedStations(next);
  marked[side] = marked[side].filter(item => item !== station);
  if (marked.west.length === 0 && marked.east.length === 0) delete next.insertedStations;
  else next.insertedStations = marked;
  return next;
}
