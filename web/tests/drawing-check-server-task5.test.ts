import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

type Row = Record<string, unknown>;

function fakeDb(state: Record<string, Row[]>) {
  let sequence = 0;
  class Query {
    table: string;
    operation = 'select';
    payload: Row | Row[] | null = null;
    filters: ((row: Row) => boolean)[] = [];
    take = 500;

    constructor(table: string) {
      this.table = table;
      if (!state[table]) state[table] = [];
    }

    select() { return this; }
    eq(column: string, value: unknown) { this.filters.push((row) => row[column] === value); return this; }
    neq(column: string, value: unknown) { this.filters.push((row) => row[column] !== value); return this; }
    in(column: string, values: unknown[]) {
      const wanted = new Set(values);
      this.filters.push((row) => wanted.has(row[column]));
      return this;
    }
    not(column: string, operator: string, value: unknown) {
      if (operator === 'is' && value === null) this.filters.push((row) => row[column] !== null && row[column] !== undefined);
      return this;
    }
    order() { return this; }
    limit(count: number) { this.take = count; return this; }
    insert(row: Row | Row[]) { this.operation = 'insert'; this.payload = row; return this; }
    upsert(row: Row | Row[]) { this.operation = 'upsert'; this.payload = row; return this; }
    update(patch: Row) { this.operation = 'update'; this.payload = patch; return this; }
    delete() { this.operation = 'delete'; return this; }
    maybeSingle() { return this.run(false); }
    single() { return this.run(false); }
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return this.run(true).then(resolve, reject);
    }
    async run(many: boolean): Promise<{ data: unknown; error: null }> {
      const rows = state[this.table];
      const matches = (row: Row) => this.filters.every((filter) => filter(row));
      if (this.operation === 'select') {
        const out = rows.filter(matches).slice(0, this.take);
        return { data: many ? out : out[0] ?? null, error: null };
      }
      if (this.operation === 'insert' || this.operation === 'upsert') {
        const inserted: Row[] = [];
        const inputs = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
        for (const input of inputs) {
          if (this.operation === 'upsert' && rows.some((row) =>
            row.old_annotation_id === input.old_annotation_id && row.to_drawing_file_id === input.to_drawing_file_id)) continue;
          sequence += 1;
          const row = { ...input, id: input.id ?? `gen-${sequence}` };
          rows.push(row);
          inserted.push(row);
        }
        return { data: many ? inserted : inserted[0] ?? null, error: null };
      }
      if (this.operation === 'update') {
        const changed: Row[] = [];
        for (const row of rows) {
          if (!matches(row)) continue;
          Object.assign(row, this.payload as Row);
          changed.push(row);
        }
        return { data: many ? changed : changed[0] ?? null, error: null };
      }
      const removed = rows.filter(matches);
      state[this.table] = rows.filter((row) => !matches(row));
      return { data: many ? removed : removed[0] ?? null, error: null };
    }
  }
  return {
    state,
    from(table: string) { return new Query(table); }
  };
}

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only' ? { url: 'data:text/javascript,', shortCircuit: true } : next(specifier, context);
  }
});
const { carryForwardAnnotations, readAnnotationCarrySummary } = await import('../lib/annotation-carry-server.ts');
const { revisionComparisonFor } = await import('../lib/revision-compare-server.ts');
const { nationFromJurisdiction, sourceScopeFor } = await import('../lib/drawing-check-server.ts');
hooks.deregister();

const project = '20000000-0000-4000-8000-000000000001';
const fromFile = '40000000-0000-4000-8000-000000000001';
const toFile = '40000000-0000-4000-8000-000000000002';

test('drawing checks resolve only the project nation and commercial scope', () => {
  assert.equal(nationFromJurisdiction('england-other'), 'england');
  assert.equal(nationFromJurisdiction('england-london'), 'england');
  assert.equal(nationFromJurisdiction('scotland'), 'scotland');
  assert.equal(nationFromJurisdiction('wales'), 'wales');
  assert.equal(nationFromJurisdiction('northern-ireland'), 'northern-ireland');
  assert.equal(nationFromJurisdiction('france'), null);
  assert.equal(nationFromJurisdiction(null), null);
  assert.equal(sourceScopeFor('new-home', null), 'domestic');
  assert.equal(sourceScopeFor('commercial', null), 'commercial');
  assert.equal(sourceScopeFor('existing', 'offices'), 'commercial');
});

test('open marks copy to an empty new revision and resolved marks are skipped, leaving old marks unchanged', async () => {
  const oldOpen = { id: 'old-open', drawing_file_id: fromFile, x: 120, y: 240, kind: 'issue', text: 'Kitchen socket needs moving left', status: 'open' };
  const oldResolved = { id: 'old-resolved', drawing_file_id: fromFile, x: 400, y: 500, kind: 'note', text: 'Window checked', status: 'resolved' };
  const db = fakeDb({
    studio_drawing_files: [
      { id: fromFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000001' },
      { id: toFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000002' }
    ],
    studio_drawing_annotations: [{ ...oldOpen }, { ...oldResolved }],
    studio_annotation_carries: [],
    studio_project_rooms: [{ id: 'room-1', project_id: project, name: 'Kitchen' }]
  });
  const first = await carryForwardAnnotations(db as never, fromFile, toFile);
  assert.deepEqual(first, { ok: true, carried: 1, stale: 0, skippedResolved: 1 });
  const target = db.state.studio_drawing_annotations.filter((row) => row.drawing_file_id === toFile);
  assert.equal(target.length, 1);
  assert.equal(target[0].x, 120);
  assert.equal(target[0].y, 240);
  assert.equal(target[0].kind, 'issue');
  assert.equal(target[0].text, oldOpen.text);
  assert.equal(target[0].carried_from_annotation_id, 'old-open');
  assert.equal(target[0].carry_state, 'carried');
  assert.equal(db.state.studio_annotation_carries.length, 1);
  assert.equal(db.state.studio_annotation_carries[0].state, 'carried');
  assert.equal(db.state.studio_annotation_carries[0].score, 1);
  const original = db.state.studio_drawing_annotations.find((row) => row.id === 'old-open');
  assert.deepEqual(original, oldOpen, 'old drawing marks stay unchanged');
  assert.equal(db.state.studio_drawing_annotations.find((row) => row.id === 'old-resolved')?.status, 'resolved');
  const summary = await readAnnotationCarrySummary(db as never, project);
  assert.deepEqual(summary, { ok: true, carried: 1, stale: 0 });

  // Re-running for the same target is idempotent and creates no duplicate mark or carry row.
  const second = await carryForwardAnnotations(db as never, fromFile, toFile);
  assert.equal(second.ok, true);
  assert.equal(second.carried, 0);
  assert.equal(db.state.studio_drawing_annotations.filter((row) => row.drawing_file_id === toFile).length, 1);
  assert.equal(db.state.studio_annotation_carries.length, 1);
});

test('unmatched old open marks become stale without changing the old drawing', async () => {
  const oldOpen = { id: 'old-stale', drawing_file_id: fromFile, x: 100, y: 100, kind: 'issue', text: 'Kitchen socket needs moving left', status: 'open' };
  const newMark = { id: 'new-unrelated', drawing_file_id: toFile, x: 900, y: 900, kind: 'note', text: 'Check window reveal', status: 'open' };
  const db = fakeDb({
    studio_drawing_files: [
      { id: fromFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000001' },
      { id: toFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000002' }
    ],
    studio_drawing_annotations: [{ ...oldOpen }, { ...newMark }],
    studio_annotation_carries: [],
    studio_project_rooms: [{ id: 'room-1', project_id: project, name: 'Kitchen' }]
  });
  const result = await carryForwardAnnotations(db as never, fromFile, toFile);
  assert.deepEqual(result, { ok: true, carried: 0, stale: 1, skippedResolved: 0 });
  assert.equal(db.state.studio_annotation_carries[0].state, 'stale');
  assert.equal(db.state.studio_annotation_carries[0].new_annotation_id, null);
  assert.equal(db.state.studio_drawing_annotations.find((row) => row.id === 'old-stale')?.x, 100);
});

test('revision comparison uses drawing files first and falls back to space readings when none exist', async () => {
  assert.deepEqual(await revisionComparisonFor(fakeDb({}) as never, 'bad'), { ok: false, error: 'Choose a project first.' });

  const empty = await revisionComparisonFor(fakeDb({}) as never, project);
  assert.equal(empty.ok, true);
  if (!empty.ok) return;
  assert.equal(empty.mode, 'none');
  assert.equal(empty.comparison.status, 'empty');

  const readingDb = fakeDb({
    studio_space_inputs: [
      { id: '60000000-0000-4000-8000-000000000002', project_id: project, name: 'Plan B', kind: 'plan', created_at: '2027-01-02T10:00:00Z', reading: { summary: 'Kitchen window width 900 mm' } },
      { id: '60000000-0000-4000-8000-000000000001', project_id: project, name: 'Plan A', kind: 'plan', created_at: '2027-01-01T10:00:00Z', reading: { summary: 'Kitchen window width 1200 mm' } }
    ],
    studio_project_rooms: [{ id: 'room-1', project_id: project, name: 'Kitchen' }]
  });
  const readings = await revisionComparisonFor(readingDb as never, project);
  assert.equal(readings.ok, true);
  if (!readings.ok) return;
  assert.equal(readings.mode, 'space-readings');
  assert.equal(readings.options.length, 2);
  assert.equal(readings.fromId, '60000000-0000-4000-8000-000000000001');
  assert.equal(readings.toId, '60000000-0000-4000-8000-000000000002');
  assert.equal(readings.comparison.status, 'different');
  assert.equal(readings.comparison.categories.openings.changed.length, 1);
  assert.equal(readings.comparison.categories.openings.changed[0].before, 'width 1200 mm');
  assert.equal(readings.comparison.categories.openings.changed[0].after, 'width 900 mm');

  const drawingDb = fakeDb({
    studio_drawing_files: [
      { id: toFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000002', revision: 'B', name: 'Ground floor plan.pdf', created_at: '2027-01-02T10:00:00Z' },
      { id: fromFile, project_id: project, drawing_issue_id: '30000000-0000-4000-8000-000000000001', revision: 'A', name: 'Ground floor plan.pdf', created_at: '2027-01-01T10:00:00Z' }
    ],
    studio_drawing_issues: [
      { id: '30000000-0000-4000-8000-000000000001', project_id: project, drawing_ref: 'A-101', revision: 'A', voided_at: null },
      { id: '30000000-0000-4000-8000-000000000002', project_id: project, drawing_ref: 'A-101', revision: 'B', voided_at: null }
    ],
    studio_project_rooms: [{ id: 'room-1', project_id: project, name: 'Kitchen' }],
    studio_project_measurements: [
      { id: 'm1', project_id: project, room_id: 'room-1', measurement_key: 'room-length', value_mm: 4200, source_drawing_id: '30000000-0000-4000-8000-000000000001', source_drawing_revision: 'A' },
      { id: 'm2', project_id: project, room_id: 'room-1', measurement_key: 'room-length', value_mm: 4500, source_drawing_id: '30000000-0000-4000-8000-000000000002', source_drawing_revision: 'B' }
    ],
    studio_drawing_checks: [
      { id: 'c1', drawing_file_id: fromFile, status: 'complete', numeric_values: [{ metric: 'entranceDoorWidthMm', value: 850, unit: 'mm' }], created_at: '2027-01-01T11:00:00Z' },
      { id: 'c2', drawing_file_id: toFile, status: 'complete', numeric_values: [{ metric: 'entranceDoorWidthMm', value: 900, unit: 'mm' }], created_at: '2027-01-02T11:00:00Z' }
    ]
  });
  const drawings = await revisionComparisonFor(drawingDb as never, project);
  assert.equal(drawings.ok, true);
  if (!drawings.ok) return;
  assert.equal(drawings.mode, 'drawings');
  assert.equal(drawings.fromId, fromFile);
  assert.equal(drawings.toId, toFile);
  assert.equal(drawings.comparison.status, 'different');
  assert.equal(drawings.comparison.categories.dimensions.changed.some((row) => row.label.includes('room-length')), true);
  assert.equal(drawings.comparison.categories.openings.changed.some((row) => row.label.includes('entranceDoorWidthMm')), true);
  assert.equal(drawings.comparison.categories.drawingLabels.added.some((row) => row.label === 'Rev B'), true);
  assert.equal(drawings.comparison.categories.drawingLabels.removed.some((row) => row.label === 'Rev A'), true);
});
