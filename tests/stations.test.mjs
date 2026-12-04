import test from 'node:test';
import assert from 'node:assert/strict';
import { controlPoint, controls, syntheticSection } from '../dist/src/model/section.js';
import { depthAt } from '../dist/src/model/inspection.js';
import { insertStation, isInsertedStation, removeInserted } from '../dist/src/model/stations.js';
import { propose, restoredInsertionDepths, Session } from '../dist/src/editor/session.js';
import { topologyIssue } from '../dist/src/topology/contacts.js';
import { readSnapshot, writeSnapshot } from '../dist/src/release/package.js';
import { artwork } from '../dist/src/scene/profile.js';

const initial = () => ({ section: syntheticSection(), exaggeration: 1 });

test('inserting a station keeps every horizon on the original segment and leaves neighbors fixed', () => {
  const source = syntheticSection();
  const draft = insertStation(source, 'west', 1020);
  assert.equal(draft.issue, undefined);
  const next = draft.section;
  assert.deepEqual(next.stations.west, [960, 1000, 1020, 1040, 1090]);
  assert.equal(next.stations.east.length, source.stations.east.length);
  for (const horizon of next.horizons) {
    const original = source.horizons.find(h => h.id === horizon.id);
    const expected = depthAt(source, original, 'west', 1020);
    assert.equal(horizon.depth.west[2], expected);
  }
  // 凝灰岩底界在 1000–1040 之间：46 → 52，1020 处应为 49
  assert.equal(next.horizons[1].depth.west[2], 49);
  // 原测点深度与里程一律不变
  for (const horizon of next.horizons) {
    const original = source.horizons.find(h => h.id === horizon.id);
    [0, 1, 3, 4].forEach((nextIndex, offset) => {
      const sourceIndex = [0, 1, 2, 3][offset];
      assert.equal(horizon.depth.west[nextIndex], original.depth.west[sourceIndex]);
    });
    assert.deepEqual(horizon.depth.east, original.depth.east);
  }
  assert.equal(topologyIssue(next), undefined);
  assert.ok(isInsertedStation(next, 'west', 2));
  assert.ok(!isInsertedStation(next, 'west', 1));
});

test('duplicate stations, fault position and out-of-range requests are rejected', () => {
  const source = syntheticSection();
  for (const request of [1000, 1090, 960, 1250, 1200]) {
    const side = request <= 1090 ? 'west' : 'east';
    const draft = insertStation(source, side, request);
    assert.ok(draft.issue, '应拒绝里程 ' + request);
    assert.equal(draft.section, source);
  }
  // 非整数里程就近取整后仍落在两站之间
  const rounded = insertStation(source, 'east', 1160.4);
  assert.equal(rounded.issue, undefined);
  assert.equal(rounded.section.stations.east[2], 1160);
});

test('the other block and the original fault endpoints never move', () => {
  const source = syntheticSection();
  const next = insertStation(source, 'west', 1020).section;
  assert.deepEqual(next.stations.east, source.stations.east);
  const westFaultBefore = source.horizons.map(h => h.depth.west.at(-1));
  const westFaultAfter = next.horizons.map(h => h.depth.west.at(-1));
  assert.deepEqual(westFaultAfter, westFaultBefore);
  assert.equal(topologyIssue(next), undefined);
});

test('removing an inserted station restores the exact pre-insertion section', () => {
  const source = syntheticSection();
  const inserted = insertStation(source, 'west', 1020).section;
  const removed = removeInserted(inserted, 'west', 1020);
  assert.deepEqual(removed, source);
  // 不能移除实测站
  assert.equal(removeInserted(source, 'west', 1000), source);
});

test('first undo restores insertion depths, second undo removes the station', () => {
  const start = initial();
  const session = new Session(start);
  const inserted = insertStation(start.section, 'west', 1020).section;
  session.commit({ ...start, section: inserted });
  const index = inserted.stations.west.indexOf(1020);
  const control = { horizon: 'tuff-base', side: 'west', index };
  const insertionDepth = inserted.horizons[1].depth.west[index];
  const moved = propose(inserted, control, { x: 1020, z: insertionDepth + 6 }, 12).section;
  session.commit({ ...session.current, section: moved }, 'inserted:west:1020');
  assert.equal(moved.horizons[1].depth.west[index], insertionDepth + 6);

  // 第一次撤销：站点仍在，深度回到插入时刻
  const edited = session.current;
  session.undo();
  const restored = restoredInsertionDepths(session.current.section, edited.section);
  assert.ok(restored);
  session.stageUndoCheckpoint(edited, { ...session.current, section: restored });
  assert.ok(session.current.section.stations.west.includes(1020));
  assert.equal(session.current.section.horizons[1].depth.west[index], insertionDepth);

  // 重做先回到编辑后的深度，再重做回到插入前（站点移除）
  session.redo();
  assert.equal(session.current.section.horizons[1].depth.west[index], insertionDepth + 6);
  session.undo();
  session.undo();

  // 第二次撤销：站点被移除
  assert.ok(!session.current.section.stations.west.includes(1020));
  assert.deepEqual(session.current.section, start.section);
  // 重做把站点连同插入深度一起带回
  session.redo();
  assert.ok(session.current.section.stations.west.includes(1020));
  assert.equal(session.current.section.horizons[1].depth.west[index], insertionDepth);
});

test('repeated depth edits of one inserted station coalesce into a single undo step', () => {
  const start = initial();
  const session = new Session(start);
  const inserted = insertStation(start.section, 'east', 1160).section;
  session.commit({ ...start, section: inserted });
  const index = inserted.stations.east.indexOf(1160);
  const key = 'inserted:east:1160';
  const control = { horizon: 'sand-base', side: 'east', index };
  let section = inserted;
  for (const delta of [1, 1, 1]) {
    const z = section.horizons[2].depth.east[index];
    section = propose(section, control, { x: 1160, z: z + delta }, 12).section;
    session.commit({ ...session.current, section }, key);
  }
  // 历史只有：初始稿 → 插入稿；多次深度编辑被合并
  const editedDoc = session.current;
  session.undo();
  const restored = restoredInsertionDepths(session.current.section, editedDoc.section);
  assert.ok(restored);
  session.stageUndoCheckpoint(editedDoc, { ...session.current, section: restored });
  assert.ok(session.current.section.stations.east.includes(1160));
  assert.equal(session.current.section.horizons[2].depth.east[index],
    inserted.horizons[2].depth.east[index]);
  session.undo();
  assert.ok(!session.current.section.stations.east.includes(1160));
});

test('editing a measured station is never coalesced', () => {
  const start = initial();
  const session = new Session(start);
  const inserted = insertStation(start.section, 'west', 1020).section;
  session.commit({ ...start, section: inserted });
  const measured = { horizon: 'tuff-base', side: 'west', index: 1 };
  const point = controlPoint(inserted, measured);
  assert.ok(point);
  const moved = propose(inserted, measured, { x: point.x, z: point.z + 2 }, 12).section;
  session.commit({ ...session.current, section: moved }); // 无合并键
  session.undo();
  assert.deepEqual(session.current.section, inserted);
});

test('snapshots persist inserted stations and legacy v1 snapshots load as measured-only', () => {
  const inserted = insertStation(syntheticSection(), 'west', 1020).section;
  const document = { section: inserted, exaggeration: 1.8 };
  const roundTrip = readSnapshot(writeSnapshot(document));
  assert.deepEqual(roundTrip.section.insertedStations, { west: [1020], east: [] });
  assert.deepEqual(roundTrip, document);
  const legacy = JSON.stringify({
    format: 'stratasketch/1', exaggeration: 1, section: syntheticSection(),
  });
  const restored = readSnapshot(legacy);
  assert.equal(restored.section.insertedStations, undefined);
  assert.equal(topologyIssue(restored.section), undefined);
  // 悬空的插入站里程被拒绝
  const broken = JSON.parse(writeSnapshot(document));
  broken.section.insertedStations.west = [1234];
  assert.throws(() => readSnapshot(JSON.stringify(broken)), /插入控制站/);
});

test('interactive artwork marks inserted stations distinctly from measured circles', () => {
  const inserted = insertStation(syntheticSection(), 'west', 1020).section;
  const svg = artwork(inserted, 1, true, 0);
  const squares = (svg.match(/data-inserted="true"/g) ?? []).length;
  assert.equal(squares, inserted.horizons.length);
  const circles = (svg.match(/<circle data-control=/g) ?? []).length;
  assert.equal(circles, controls(inserted).length - inserted.horizons.length);
  const hitLines = (svg.match(/class="segment-hit"/g) ?? []).length;
  const segmentCount = inserted.stations.west.length - 1 + inserted.stations.east.length - 1;
  assert.equal(hitLines, segmentCount);
  assert.match(svg, /class="segment-hits"/);
  // 发布态（非交互）不出现控制点与热区
  const published = artwork(inserted, 1, false);
  assert.doesNotMatch(published, /data-control/);
  assert.doesNotMatch(published, /segment-hit/);
});
