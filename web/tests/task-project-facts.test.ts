import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isProjectRecordTask, parseTaskFacts, projectRecordPlan, taskProjectPrefill, type TaskProjectPrefill } from '../lib/task-project-facts.ts';

const task = {
  id: 'a48de305-f0f2-4838-b7b7-bfd369f326cc',
  title: 'Set up the project 30 Clumber Court, The Park Estate',
  detail: 'Create a new project for “30 Clumber court, the park estate”\n\nWho is the client for this project?: Test client\nWhat type of project is it?: Residential\nWhat is the scope of the work?: Test request: full kitchen and dining room redesign for a 1930s semi-detached house.'
};

const facts = [
  { label: "Client's full name and contact details", value: 'Test Client — test.client@example.com' },
  { label: 'Full project address including postcode', value: '30 Clumber Court, The Park Estate, Nottingham NG1 5AA' },
  { label: 'Listed building or conservation area status', value: 'Not listed and not in a conservation area' },
  { label: 'Finished floor-to-ceiling height and any ceiling obstructions', value: 'Not measured yet — arrange a measured survey' },
  { label: 'Confirmation of budget range and funding arrangements for the redesign work', value: 'Not confirmed yet. Budget is not needed to set up the project record.' },
  { label: "Confirmation that 'Test client' is the correct client name for this project, or the actual client details", value: 'Yes. Test Client (test.client@example.com) is correct.' }
];

test('the project form takes the address, the client and the scope from the task facts', () => {
  const prefill = taskProjectPrefill(task, facts);
  assert.equal(prefill.title, '30 Clumber court, the park estate');
  assert.equal(prefill.project_type, 'Residential');
  assert.equal(prefill.client_name, 'Test Client');
  assert.equal(prefill.client_company, '');
  assert.equal(prefill.location, '30 Clumber Court, The Park Estate, Nottingham NG1 5AA');
  assert.equal(prefill.description, 'Test request: full kitchen and dining room redesign for a 1930s semi-detached house.');
  assert.match(prefill.source_brief, /Who is the client for this project\?: Test client/);
  assert.match(prefill.source_brief, /Confirmed facts from John:\nClient's full name and contact details: Test Client/);
  assert.match(prefill.source_brief, /\nFull project address including postcode: 30 Clumber Court, The Park Estate, Nottingham NG1 5AA/);
  assert.equal(prefill.facts.length, facts.length);
});

test('a confirmation answer is not taken over a fact and is read only as a fallback', () => {
  const onlyConfirm = [{ label: "Confirmation that 'Test client' is the correct client name for this project, or the actual client details", value: 'Yes. Test Client (test.client@example.com) is correct.' }];
  assert.equal(taskProjectPrefill(task, onlyConfirm).client_name, 'Test Client');
  // A newer confirmation of the client name does not replace the named client fact.
  const withConfirm = [...facts.slice(0, 1), { label: "Confirmation that the client name 'Test Client' is correct", value: 'Yes. Test Client is correct.' }];
  assert.equal(taskProjectPrefill(task, withConfirm).client_name, 'Test Client');
});

test('a blank or non-answer never fills the project form, and a later answer replaces the earlier one', () => {
  const open = taskProjectPrefill(task, [
    { label: 'Full project address including postcode', value: 'Not confirmed yet' },
    { label: 'Client company', value: 'None' }
  ]);
  assert.equal(open.location, '');
  assert.equal(open.client_company, '');
  assert.equal(open.client_name, '');
  const replaced = taskProjectPrefill(task, [
    { label: 'Full project address including postcode', value: '1 Old Road, Nottingham NG1 1AA' },
    { label: 'Full project address including postcode', value: '30 Clumber Court, The Park Estate, Nottingham NG1 5AA' }
  ]);
  assert.equal(replaced.source_brief.split('Full project address including postcode:').length - 1, 2);
  assert.match(replaced.location, /^30 Clumber Court/);
  // A task without the quoted project name falls back to the task title.
  const plain = taskProjectPrefill({ id: 't', title: 'Plan the kitchen', detail: 'Create a new project for 12 Oak Street' }, []);
  assert.equal(plain.title, 'Plan the kitchen');
  assert.equal(plain.project_type, '');
  assert.equal(plain.source_brief, 'Create a new project for 12 Oak Street');
});

test('only a project setup task gets a project record plan, and only when facts give its title and type', () => {
  assert.equal(isProjectRecordTask(task), true);
  assert.equal(isProjectRecordTask({ title: 'Plan a social media campaign for our new kitchen offer',
    detail: 'Plan a Facebook campaign.' }), false);
  assert.equal(isProjectRecordTask({ title: 'Draft a reply', detail: 'Reply to Sam about the project.' }), false);
  const ready = projectRecordPlan({ ...task, confirmed_facts: facts });
  assert.equal(ready?.project_type, 'Residential');
  assert.equal(ready?.client_name, 'Test Client');
  assert.equal(projectRecordPlan({ id: task.id, title: task.title, detail: task.detail, confirmed_facts: [] }), null);
  assert.equal(projectRecordPlan({ id: 'campaign', title: 'Plan a campaign', detail: 'Plan a campaign.',
    confirmed_facts: facts }), null);
  assert.equal(projectRecordPlan({ id: 'plain', title: 'Set up the project Oakfield',
    detail: 'Create a new project for Oakfield', confirmed_facts: [{ label: 'Client', value: 'Sam' }] }), null);
});

test('stored facts are checked, trimmed and capped', () => {
  const parsed = parseTaskFacts([
    { label: '  Address  ', value: '  30 Clumber Court  ' },
    { label: '', value: 'dropped' },
    { label: 'No value', value: '   ' },
    { label: 42, value: 'dropped' },
    'dropped'
  ]);
  assert.deepEqual(parsed, [{ label: 'Address', value: '30 Clumber Court', question_id: null, confirmed_at: null }]);
  const many = Array.from({ length: 45 }, (_, index) => ({ label: `Fact ${index + 1}`, value: 'Value' }));
  const capped = parseTaskFacts(many);
  assert.equal(capped.length, 40);
  assert.equal(capped[0].label, 'Fact 6');
  assert.equal(capped[39].label, 'Fact 45');
  const shape: TaskProjectPrefill = taskProjectPrefill(task, []);
  assert.equal(shape.location, '');
});
