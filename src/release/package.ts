import type { Document } from '../editor/session.js';
import type { Section } from '../model/section.js';
import { artwork, projection, width } from '../scene/profile.js';
import { topologyIssue } from '../topology/contacts.js';

export const scales = [0.5, 1, 1.8, 2.5] as const;
const format = 'stratasketch/2';
const legacyFormat = 'stratasketch/1';

export function writeSnapshot(document: Document): string {
  return JSON.stringify({ format, ...document }, null, 2);
}

export function writeSvg({ section, exaggeration }: Document): string {
  const { height } = projection(section, exaggeration);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '" viewBox="0 0 ' + width + ' ' + height + '">' + artwork(section, exaggeration) + '</svg>\n';
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(Number.isFinite);
}

function named(value: unknown): value is { id: string; label: string } & Record<string, unknown> {
  return record(value) && typeof value.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(value.id) &&
    typeof value.label === 'string' && value.label.trim().length > 0;
}

function isSection(value: unknown): value is Section {
  const insertedOk = value && typeof value === 'object' && !Array.isArray(value) &&
    (value.insertedStations === undefined ||
      (record(value.insertedStations) && finiteList(value.insertedStations.west) && finiteList(value.insertedStations.east)));
  return record(value) && typeof value.title === 'string' && value.title.trim().length > 0 &&
    record(value.reference) && Number.isFinite(value.reference.station) && Number.isFinite(value.reference.elevation) &&
    record(value.fault) && Number.isFinite(value.fault.station) && Number.isInteger(value.fault.throw) &&
    record(value.stations) && finiteList(value.stations.west) && finiteList(value.stations.east) &&
    Array.isArray(value.horizons) && value.horizons.every(item => named(item) &&
      record(item.depth) && finiteList(item.depth.west) && finiteList(item.depth.east)) &&
    Array.isArray(value.units) && value.units.every(item => named(item) && typeof item.color === 'string' &&
      /^#[0-9a-f]{6}$/i.test(item.color)) && insertedOk;
}

export function readSnapshot(source: string): Document {
  const value: unknown = JSON.parse(source);
  if (!record(value) || (value.format !== format && value.format !== legacyFormat) ||
      !scales.some(scale => scale === value.exaggeration) ||
      !isSection(value.section)) {
    throw new Error('快照版本、字段或比例无效。');
  }
  const section = value.section;
  if (value.format === format && section.insertedStations === undefined) {
    section.insertedStations = { west: [], east: [] };
  }
  if (section.insertedStations !== undefined) {
    for (const side of ['west', 'east'] as const) {
      const marked = section.insertedStations[side];
      if (marked.some(station => !section.stations[side].includes(station))) {
        throw new Error('插入控制站必须对应当前站点里程。');
      }
      if (new Set(marked).size !== marked.length) throw new Error('插入控制站里程不能重复。');
    }
  }
  const issue = topologyIssue(section);
  if (issue) throw new Error(issue);
  return { section, exaggeration: Number(value.exaggeration) };
}
