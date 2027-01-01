import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { deleteSpaceInput, readSpaceInput, uploadSpaceInput } = await import('../lib/space-vision-server.ts');
hooks.deregister();

const projectId = '20000000-0000-4000-8000-000000000001';
const roomId = '30000000-0000-4000-8000-000000000001';

function fakeDb(project: unknown, room: unknown = null) {
  let calls = 0;
  const builder = (result: unknown) => {
    const query: Record<string, unknown> = {
      eq: () => query,
      maybeSingle: async () => result
    };
    return query;
  };
  return {
    get calls() { return calls; },
    from(table: string) {
      calls += 1;
      return { select: () => builder(table === 'studio_project_rooms' ? room : project) };
    }
  } as never;
}

test('space input upload rejects bad projects, rooms, names and file bytes before storage', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('image')]);
  const validProject = { data: { id: projectId }, error: null };
  const validRoom = { data: { id: roomId }, error: null };
  const upload = (db: unknown, input: Record<string, unknown>) => uploadSpaceInput(db as never, input as never);

  assert.deepEqual(await upload(fakeDb(validProject), { projectId: 'bad', kind: 'plan', file: { name: 'plan.png', content: png } }),
    { ok: false, error: 'Choose a project and an image kind.' });
  assert.deepEqual(await upload(fakeDb(validProject), { projectId, kind: 'video', file: { name: 'plan.png', content: png } }),
    { ok: false, error: 'Choose a project and an image kind.' });
  assert.deepEqual(await upload(fakeDb(validProject), { projectId, roomId: 'bad', kind: 'plan', file: { name: 'plan.png', content: png } }),
    { ok: false, error: 'Choose a room from this project.' });
  assert.deepEqual(await upload(fakeDb({ data: null, error: null }), { projectId, kind: 'plan', file: { name: 'plan.png', content: png } }),
    { ok: false, error: 'The project could not be opened.' });
  assert.deepEqual(await upload(fakeDb(validProject, { data: null, error: null }), { projectId, roomId, kind: 'plan', file: { name: 'plan.png', content: png } }),
    { ok: false, error: 'That room is not active on this project.' });
  assert.deepEqual(await upload(fakeDb(validProject, validRoom), { projectId, roomId, kind: 'plan', file: { name: ' ', content: png } }),
    { ok: false, error: 'Give the image a name and try again.' });
  assert.deepEqual(await upload(fakeDb(validProject), { projectId, kind: 'plan', file: { name: 'plan.pdf', content: Buffer.from('%PDF-1.7') } }),
    { ok: false, error: 'Use a JPEG, PNG or WebP image.' });
  assert.deepEqual(await upload(fakeDb(validProject), { projectId, kind: 'plan', file: { name: 'plan.png', content: Buffer.alloc(0) } }),
    { ok: false, error: 'The image is empty.' });
  assert.deepEqual(await upload(fakeDb(validProject), { projectId, kind: 'plan', file: { name: 'plan.png', content: Buffer.alloc(12 * 1024 * 1024 + 1, 1) } }),
    { ok: false, error: 'Choose an image under 12 MB.' });
});

test('space input reading and deletion reject bad ids and staff callers', async () => {
  assert.deepEqual(await readSpaceInput(fakeDb({ data: null, error: null }) as never, 'bad'), { ok: false, error: 'That image could not be found.' });
  assert.deepEqual(await readSpaceInput(fakeDb({ data: null, error: null }) as never, projectId), { ok: false, error: 'That image could not be found.' });
  assert.equal(await deleteSpaceInput(fakeDb({ data: null, error: null }) as never, projectId, false), false);
  assert.equal(await deleteSpaceInput(fakeDb({ data: null, error: null }) as never, 'bad', true), false);
});
