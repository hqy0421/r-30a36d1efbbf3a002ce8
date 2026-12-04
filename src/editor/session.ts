import { controlPoint, faultIndex } from '../model/section.js';
import type { Control, Point, Section } from '../model/section.js';
import { topologyIssue } from '../topology/contacts.js';

export type Draft = { section: Section; issue?: string; snapped?: boolean };

export function propose(section: Section, control: Control, point: Point, snapRadius: number): Draft {
  const original = controlPoint(section, control);
  if (!original || !Number.isFinite(point.x) || !Number.isFinite(point.z)) {
    return { section, issue: '控制点位置无效。' };
  }
  const atFault = control.index === faultIndex(section, control.side);
  const crossing = control.side === 'west' ? point.x > section.fault.station : point.x < section.fault.station;
  if (crossing && (!atFault || Math.abs(point.x - section.fault.station) > snapRadius)) {
    return { section, issue: '仅断层端点可以在断层附近成对吸附。' };
  }
  const z = Math.round(point.z);
  if (z === original.z) return { section, snapped: crossing };
  const next = structuredClone(section);
  const horizon = next.horizons.find(item => item.id === control.horizon)!;
  horizon.depth[control.side][control.index] = z;
  if (atFault) {
    const partner = control.side === 'west' ? 'east' : 'west';
    horizon.depth[partner][faultIndex(next, partner)] = z + (partner === 'east' ? next.fault.throw : -next.fault.throw);
  }
  const issue = topologyIssue(next);
  return issue ? { section, issue } : { section: next, snapped: crossing };
}

export function proposeThrow(section: Section, value: number): Draft {
  if (value === section.fault.throw) return { section };
  if (!Number.isInteger(value)) return { section, issue: '错距须为整数米。' };
  const next = structuredClone(section);
  next.fault.throw = value;
  for (const horizon of next.horizons) {
    horizon.depth.east[0] = horizon.depth.west[faultIndex(next, 'west')] + value;
  }
  const issue = topologyIssue(next);
  return issue ? { section, issue } : { section: next };
}

export type Document = { section: Section; exaggeration: number };

function insertionKeys(section: Section): string[] {
  const marked = section.insertedStations;
  if (!marked) return [];
  return [...marked.west.map(station => 'west:' + station), ...marked.east.map(station => 'east:' + station)];
}

function depthAtKey(section: Section, key: string): number[] | undefined {
  const [side, rawStation] = key.split(':') as ['west' | 'east', string];
  const station = Number(rawStation);
  const index = section.stations[side].indexOf(station);
  if (index < 0) return undefined;
  return section.horizons.map(horizon => horizon.depth[side][index]);
}

/**
 * 两级撤销的第一步：若 {@link edited} 相对 {@link inserted} 仅改动了某个插入控制站的层界深度，
 * 返回把该站深度恢复为插入时刻、其余结构保持 {@link edited} 的新剖面；否则返回 undefined。
 */
export function restoredInsertionDepths(inserted: Section, edited: Section): Section | undefined {
  const keys = new Set(insertionKeys(inserted));
  for (const key of keys) {
    const original = depthAtKey(inserted, key);
    const current = depthAtKey(edited, key);
    if (!original || !current) continue;
    if (original.some((depth, index) => depth !== current[index])) {
      const corrected = structuredClone(edited);
      const [side, rawStation] = key.split(':') as ['west' | 'east', string];
      const stationIndex = corrected.stations[side].indexOf(Number(rawStation));
      corrected.horizons.forEach((horizon, index) => {
        horizon.depth[side][stationIndex] = original[index];
      });
      return corrected;
    }
  }
  return undefined;
}

export class Session {
  #past: Document[] = [];
  #future: Document[] = [];
  #current: Document;
  #coalesceKey: string | undefined;

  constructor(document: Document) {
    this.#current = document;
  }

  get current(): Document { return this.#current; }
  get canUndo(): boolean { return this.#past.length > 0; }
  get canRedo(): boolean { return this.#future.length > 0; }
  get redoPreview(): Document | undefined { return this.#future.at(-1); }

  view(exaggeration: number): void {
    this.#current = { ...this.#current, exaggeration };
  }

  /**
   * 两级撤销的第一步：正常回退一稿后，把编辑后稿件压回重做栈，
   * 再把当前稿替换为"恢复插入深度"的中间态，使重做也能逐级还原。
   */
  stageUndoCheckpoint(edited: Document, restored: Document): void {
    this.#future.push(edited);
    this.#current = restored;
    this.#coalesceKey = undefined;
  }

  commit(document: Document, coalesceKey?: string): void {
    if (document.section === this.#current.section && document.exaggeration === this.#current.exaggeration) return;
    if (coalesceKey !== undefined && this.#coalesceKey === coalesceKey) {
      this.#current = document;
      return;
    }
    this.#past.push(this.#current);
    this.#current = document;
    this.#future = [];
    this.#coalesceKey = coalesceKey;
  }

  undo(): void {
    const previous = this.#past.pop();
    if (!previous) return;
    this.#future.push(this.#current);
    this.#current = previous;
    this.#coalesceKey = undefined;
  }

  redo(): void {
    const next = this.#future.pop();
    if (!next) return;
    this.#past.push(this.#current);
    this.#current = next;
    this.#coalesceKey = undefined;
  }
}
