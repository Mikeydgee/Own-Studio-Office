import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawingsRevisionView } from '../lib/drawings-revision-view.ts';

const emptyCategories = {
  rooms: { added: [], removed: [], changed: [] },
  dimensions: { added: [], removed: [], changed: [] },
  openings: { added: [], removed: [], changed: [] },
  drawingLabels: { added: [], removed: [], changed: [] }
};

const options = [
  { id: 'f2', label: 'A-101 · Rev P2 · Kitchen plan.pdf', kind: 'drawing', revision: 'P2' },
  { id: 'f1', label: 'A-101 · Rev P1 · Kitchen plan.pdf', kind: 'drawing', revision: 'P1' }
];

function result(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    mode: 'drawings',
    options,
    fromId: 'f1',
    toId: 'f2',
    comparison: {
      status: 'identical', mode: 'drawings', summary: '', from: { id: 'f1', label: 'P1' },
      to: { id: 'f2', label: 'P2' }, categories: emptyCategories,
      counts: { added: 0, removed: 0, changed: 0 }, identical: true, missing: []
    },
    ...overrides
  };
}

test('drawings revision view reports identical revisions and selected options', () => {
  const view = drawingsRevisionView({ comparison: result(), carries: { ok: true, carried: 2, stale: 1 } });
  assert.equal(view.ok, true);
  assert.equal(view.status, 'identical');
  assert.equal(view.statusLabel, 'Identical');
  assert.match(view.summary, /No differences/);
  assert.deepEqual(view.options.map((option) => option.selected), [true, true]);
  assert.equal(view.fromId, 'f1');
  assert.equal(view.toId, 'f2');
  assert.equal(view.categorySections.length, 4);
  assert.ok(view.categorySections.every((section) => section.label && section.empty));
  assert.equal(view.counts.carried, 2);
  assert.equal(view.counts.stale, 1);
  assert.equal(view.carryAvailable, true);
  assert.equal(view.carryLabel, '2 marks carried forward · 1 stale mark');
  assert.equal(view.empty, false);
});

test('drawings revision view groups added, removed and changed rows for all four categories', () => {
  const view = drawingsRevisionView({
    comparison: result({
      comparison: {
        status: 'different', mode: 'drawings', summary: 'Two revisions differ.',
        from: { id: 'f1', label: 'P1' }, to: { id: 'f2', label: 'P2' },
        categories: {
          rooms: { added: [{ key: 'room-utility', label: 'Utility', before: null, after: 'Utility' }], removed: [], changed: [] },
          dimensions: {
            added: [],
            removed: [],
            changed: [{ key: 'kitchen|room-length', label: 'Kitchen · room length', before: '3200 mm', after: '3400 mm' }]
          },
          openings: { added: [{ key: 'window-2', label: 'Rear window', before: null, after: '1800 × 1200 mm' }], removed: [{ key: 'door-1', label: 'Side door', before: '800 mm', after: null }], changed: [] },
          drawingLabels: { added: [], removed: [], changed: [{ key: 'title', label: 'Drawing title', before: 'Kitchen plan', after: 'Kitchen and utility plan' }] }
        },
        counts: { added: 2, removed: 1, changed: 2 }, identical: false, missing: []
      }
    }),
    carries: { ok: true, carried: 1, stale: 0 }
  });
  assert.equal(view.status, 'different');
  assert.equal(view.statusLabel, 'Differences found');
  assert.match(view.summary, /Two revisions differ/);
  assert.deepEqual(view.counts, { added: 2, removed: 1, changed: 2, carried: 1, stale: 0 });
  const byKey = Object.fromEntries(view.categorySections.map((section) => [section.key, section]));
  assert.equal(byKey.rooms.added[0].after, 'Utility');
  assert.equal(byKey.rooms.added[0].before, '—');
  assert.equal(byKey.dimensions.changed[0].before, '3200 mm');
  assert.equal(byKey.dimensions.changed[0].after, '3400 mm');
  assert.equal(byKey.openings.added[0].before, '—');
  assert.equal(byKey.openings.removed[0].after, '—');
  assert.equal(byKey.drawingLabels.changed[0].after, 'Kitchen and utility plan');
  assert.equal(byKey.dimensions.empty, false);
  assert.equal(byKey.rooms.empty, false);
  assert.equal(view.empty, false);
});

test('drawings revision view shows missing revisions clearly', () => {
  const view = drawingsRevisionView({
    comparison: result({
      options: [options[0]],
      fromId: 'f2',
      toId: null,
      comparison: {
        status: 'missing', mode: 'drawings', summary: '', from: { id: 'f2', label: 'P2' }, to: null,
        categories: emptyCategories, counts: { added: 0, removed: 0, changed: 0 }, identical: false,
        missing: ['from revision']
      }
    }),
    carries: { ok: true, carried: 0, stale: 0 }
  });
  assert.equal(view.status, 'missing');
  assert.equal(view.statusLabel, 'Missing revision');
  assert.deepEqual(view.missing, ['from revision']);
  assert.match(view.summary, /Missing revision: from revision/);
  assert.equal(view.empty, false);
  assert.equal(view.fromId, 'f2');
  assert.equal(view.toId, '');
});

test('drawings revision view handles empty comparisons and space readings without data', () => {
  const view = drawingsRevisionView({
    comparison: result({
      mode: 'none', options: [], fromId: null, toId: null,
      comparison: {
        status: 'empty', mode: 'none', summary: '', from: null, to: null,
        categories: emptyCategories, counts: { added: 0, removed: 0, changed: 0 }, identical: false, missing: []
      }
    }),
    carries: { ok: true, carried: 0, stale: 0 }
  });
  assert.equal(view.ok, true);
  assert.equal(view.status, 'empty');
  assert.equal(view.statusLabel, 'Nothing to compare');
  assert.equal(view.empty, true);
  assert.match(view.summary, /Upload two drawing revisions or two space readings/);
  assert.equal(view.options.length, 0);
});

test('drawings revision view labels the space-reading mode and unavailable carry counts', () => {
  const view = drawingsRevisionView({
    comparison: result({
      mode: 'space-readings', options: [{ id: 'r2', label: 'Plan reading 2', kind: 'space-reading' }, { id: 'r1', label: 'Plan reading 1', kind: 'space-reading' }],
      fromId: 'r1', toId: 'r2',
      comparison: { ...result().comparison, mode: 'space-readings', status: 'identical', summary: '' }
    }),
    carries: { ok: false, carried: 0, stale: 0, error: 'table missing' }
  });
  assert.equal(view.modeLabel, 'Space readings');
  assert.equal(view.carryAvailable, false);
  assert.equal(view.carryLabel, 'Carried-forward and stale annotation counts are unavailable.');
  assert.equal(view.counts.carried, 0);
});

test('drawings revision view fails safely on server errors and malformed input', () => {
  const failed = drawingsRevisionView({ comparison: { ok: false, error: 'Apply the migration.' }, carries: { ok: false, carried: 0, stale: 0 } });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.error, 'Apply the migration.');
  assert.equal(failed.empty, true);
  assert.equal(failed.categorySections.length, 4);

  const malformed = drawingsRevisionView({
    comparison: {
      ok: true, mode: 'space-readings', options: [null, { id: 4 }, { id: 'r1', label: 99 }], fromId: 5,
      comparison: { status: 'weird', categories: { rooms: { added: [{ label: 'x', before: {}, after: 5 }] } }, counts: { added: -3 } }
    },
    carries: { ok: true, carried: 'many', stale: -2 }
  });
  assert.equal(malformed.ok, true);
  assert.equal(malformed.status, 'empty');
  assert.equal(malformed.counts.added, 0);
  assert.equal(malformed.counts.carried, 0);
  assert.equal(malformed.options.length, 1);
  assert.equal(malformed.options[0].id, 'r1');
  assert.equal(malformed.options[0].label, '99');
  assert.equal(malformed.empty, true);

  const nil = drawingsRevisionView(null);
  assert.equal(nil.ok, false);
  assert.equal(nil.status, 'unavailable');
});
