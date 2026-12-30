import assert from 'node:assert/strict';
import { test } from 'node:test';

const project = '08d94460-c032-4ab3-99a3-3a5b2df37c4e';
const other = '67d54e7d-e893-412f-9aad-d194a48b2fe4';
const kitchen = '67d54e7d-e893-412f-9aad-d194a48b2fe5';
const current = { projectId: project, roomId: kitchen };

test('a follow-up retains the selected project and room; explicitly general clears both', async () => {
  const { chooseWorkContext } = await import('../lib/studio-work-context.ts');
  assert.deepEqual(chooseWorkContext({ text: 'And the cabinets?', previous: current }), { ok: true, scope: current });
  assert.deepEqual(chooseWorkContext({ text: 'General priorities', previous: current, selectedProject: '' }),
    { ok: true, scope: null });
});

test('switching projects clears the previous room and refuses ambiguous links', async () => {
  const { chooseWorkContext } = await import('../lib/studio-work-context.ts');
  assert.deepEqual(chooseWorkContext({ text: `Look at /projects/${other}`, previous: current }),
    { ok: true, scope: { projectId: other, roomId: null } });
  assert.equal(chooseWorkContext({ text: `Compare /projects/${project} /projects/${other}`, previous: current }).ok, false);
  assert.equal(chooseWorkContext({ text: `Look at /projects/${other}`, selectedProject: project, selectedRoom: kitchen }).ok, false);
  assert.equal(chooseWorkContext({ text: 'Plan', selectedProject: '', selectedRoom: kitchen }).ok, false);
});
