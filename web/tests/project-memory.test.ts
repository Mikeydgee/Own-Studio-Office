import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factAppliesToProject, projectMemoryFacts } from '../lib/project-memory.ts';

const projectId = '20000000-0000-4000-8000-000000000001';
const otherProject = '20000000-0000-4000-8000-000000000002';
const scope = {
  projectId,
  customerName: 'Alex Morgan',
  projectTitle: 'Maple House',
  otherCustomerNames: ['Test Client', 'Mike Gee', 'Alex Morgan']
};
const fact = (overrides: Partial<{
  text: string; area: string; subject: string | null; subjectId: string | null;
}> = {}) => ({
  text: 'Default general studio fact.', area: 'general', subject: null, subjectId: null, ...overrides
});

test('a project task reads studio-wide facts, its own project facts and its own customer facts', () => {
  assert.equal(factAppliesToProject(fact(), scope), true);
  assert.equal(factAppliesToProject(fact({ area: 'customer', subject: '  alex   MORGAN ' }), scope), true);
  assert.equal(factAppliesToProject(fact({
    area: 'document', subject: 'Kitchen drawings', subjectId: projectId
  }), scope), true);
  assert.equal(factAppliesToProject(fact({
    area: 'general', subject: null, subjectId: projectId
  }), scope), true);
});

test('a project task does not read facts for another customer or project', () => {
  assert.equal(factAppliesToProject(fact({ area: 'customer', subject: 'Test Client' }), scope), false);
  assert.equal(factAppliesToProject(fact({
    area: 'customer', subject: 'Alex Morgan', subjectId: otherProject
  }), scope), false);
  assert.equal(factAppliesToProject(fact({
    area: 'document', subject: 'Other drawings', subjectId: otherProject
  }), scope), false);
  assert.equal(factAppliesToProject(fact({
    area: 'process', subject: 'Supplier process', subjectId: null
  }), scope), false);
});

test('a general fact that names another known customer stays out', () => {
  assert.equal(factAppliesToProject(fact({ text: "Test Client's email is hello@example.test." }), scope), false);
  assert.equal(factAppliesToProject(fact({ text: "Alex Morgan's email is alex@example.test." }), scope), true);
  assert.equal(factAppliesToProject(fact({ text: 'Default payment terms are net 60.' }), scope), true);
});

test('project memory keeps order, removes duplicate text and respects the limit', () => {
  const facts = [
    fact({ text: 'Written off: Test Client likes oak.' }),
    fact({ text: 'The Harts? No, Alex Morgan prefers oak.' }),
    fact({ text: 'The Harts? No, Alex Morgan prefers oak.' }),
    fact({ text: 'Default payment terms are net 60.' }),
    fact({ area: 'customer', subject: 'Mike Gee', text: 'Mike Gee prefers painted timber.' }),
    fact({ area: 'customer', subject: 'Alex Morgan', text: 'Alex Morgan approved the sample.' })
  ];
  assert.deepEqual(projectMemoryFacts(facts, scope, 3).map((item) => item.text), [
    'The Harts? No, Alex Morgan prefers oak.',
    'Default payment terms are net 60.',
    'Alex Morgan approved the sample.'
  ]);
});
