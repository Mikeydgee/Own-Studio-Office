import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { canSignOff, drawingGateBlockedMessage, drawingSupportNotice, evaluateDrawingGate, gateStateLabel } from '../lib/drawing-gate.ts';

test('drawing gate passes only when every active drawing has a signed-off check', () => {
  assert.deepEqual(evaluateDrawingGate([]), { ok: true, blocked: 0, message: 'No drawing files need a check before issue.' });
  assert.equal(evaluateDrawingGate([{ id: 'a', name: 'Plan.pdf', checkStatus: 'signed-off' }]).ok, true);
  const blocked = evaluateDrawingGate([
    { id: 'a', name: 'Plan.pdf', checkStatus: 'signed-off' },
    { id: 'b', name: 'Elevation.pdf', checkStatus: 'unchecked' }
  ]);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, 1);
  assert.equal(blocked.message, drawingGateBlockedMessage);
  const voided = evaluateDrawingGate([
    { id: 'a', name: 'Plan.pdf', checkStatus: 'signed-off' },
    { id: 'b', name: 'Old.pdf', checkStatus: 'unchecked', voided: true }
  ]);
  assert.equal(voided.ok, true);
  assert.equal(evaluateDrawingGate([{ id: 'c', name: 'Failed.pdf', checkStatus: 'failed' }]).ok, false);
});

test('sign-off needs a complete check and an owner reason for open high findings', () => {
  assert.equal(canSignOff({ status: 'running', findings: [] }).allowed, false);
  assert.equal(canSignOff({ status: 'failed', findings: [] }).allowed, false);
  const ready = canSignOff({ status: 'complete', findings: [{ severity: 'medium', status: 'open' }] });
  assert.equal(ready.allowed, true);
  assert.equal(ready.needsReason, false);
  const blocked = canSignOff({ status: 'complete', findings: [
    { severity: 'high', status: 'open' }, { severity: 'high', status: 'resolved' }
  ] });
  assert.equal(blocked.allowed, true);
  assert.equal(blocked.needsReason, true);
  assert.match(blocked.message, /1 high-severity finding/);
  assert.equal(canSignOff({ status: 'complete', findings: [{ severity: 'high', status: 'resolved' }] }).needsReason, false);
  assert.equal(gateStateLabel('signed-off'), 'Signed off');
  assert.equal(gateStateLabel('unknown'), 'Waiting for check');
});

test('document issue and client publication call the drawing gate', async () => {
  const actions = await readFile(new URL('../app/templates/document-actions.ts', import.meta.url), 'utf8');
  const viewer = await readFile(new URL('../app/projects/[id]/client-viewer/actions.ts', import.meta.url), 'utf8');
  const page = await readFile(new URL('../app/projects/[id]/drawings/page.tsx', import.meta.url), 'utf8');
  assert.match(actions, /drawingGateForProject\(db, project\)/);
  assert.match(actions, /if \(!drawingGate\.ok\) return \{ error: drawingGate\.message \}/);
  assert.match(viewer, /drawingGateForProject\(db, project\)/);
  assert.match(viewer, /gate-blocked/);
  assert.equal(drawingSupportNotice, 'Decision support. Check with building control or an approved inspector.');
  assert.match(page, /drawingSupportNotice/);
  assert.match(page, /DrawingAnnotator/);
});
