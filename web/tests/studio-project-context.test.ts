import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Field, type Project, verifiedProposal } from '../lib/project.ts';
import { internalChatBody } from '../lib/internal-message.ts';
import { parseDraft, workerFinalStatus } from '../lib/draft.ts';
import {
  isEstablishedProjectQuote, isProvisionalProjectText, projectEvidencePolicy, projectReferences,
  scopedProjectBrief, studioProjectContextPilot, ukProjectSources
} from '../lib/studio-project-context.ts';

const id = '08d94460-c032-4ab3-99a3-3a5b2df37c4e';
const otherId = '67d54e7d-e893-412f-9aad-d194a48b2fe4';

test('Robin opens only explicit local or canonical Desk project links and identifies ambiguity', () => {
  assert.deepEqual(projectReferences(`Plan the lighting for https://own-studio-desk.vercel.app/projects/${id}?tab=brief.`), [id]);
  assert.deepEqual(projectReferences(`Plan the lighting for https://studio-desk-staging.vercel.app/projects/${id}`), [id]);
  assert.deepEqual(projectReferences(`For (/projects/${id}), see /projects/${id}#brief and /projects/${otherId}`), [id, otherId]);
  assert.deepEqual(projectReferences(`https://external.example/projects/${id} and ${id} and /projects/${id}edit`), []);
  // The suffix of a URL for another tool does not select a Desk project.
  assert.deepEqual(projectReferences(`https://external.example/?redirect=/projects/${id}`), []);
});

test('a project snapshot is compact, versioned and does not include names or source brief', () => {
  const project = {
    id, title: 'Sample Residence', project_type: 'Residential', version: 4, description: 'x'.repeat(900),
    rooms: ['Kitchen'], location: 'Nottingham', signoff_status: 'pending', current_stage: 2,
    budget: null, budget_label: null, target_date: null, client_name: 'Test', source_brief: 'Private source'
  } as const;
  const brief = scopedProjectBrief({ ...project, rooms: [...project.rooms] });
  assert.equal(brief.id, id);
  assert.equal(brief.version, 4);
  assert.equal(brief.recordedDetails.description?.length, 550);
  assert.doesNotMatch(JSON.stringify(brief), /"client_name"|Private source/);
  assert.match(brief.dimensions, /does not verify/);
});

const emptyProject: Pick<Project, Field | 'source_brief'> = {
  source_brief: null, description: null, rooms: [], location: null, budget: null, budget_label: null,
  start_date: null, target_date: null, client_name: null, client_company: null, team: []
};

test('a model cannot crop a supplied estimate or provisional date to promote it to project fact', () => {
  const brief = 'Use £2,500 as a provisional budget for now.\nProvisional target 4 February 2027.\nClient confirmed scope: Kitchen.';
  const raw = {
    budget: { value: '£2,500', evidence: '£2,500' },
    target_date: { value: '2027-02-04', evidence: '4 February 2027' },
    rooms: { value: ['Kitchen'], evidence: 'Client confirmed scope: Kitchen.' }
  };
  assert.deepEqual(verifiedProposal(raw, { ...emptyProject, source_brief: brief }), { rooms: raw.rooms });
  assert.deepEqual(verifiedProposal({ budget: raw.budget }, { ...emptyProject, source_brief: 'Signed budget: £2,500.' }), {
    budget: raw.budget
  });
  assert.equal(isEstablishedProjectQuote('The height is approx. 2.4 m.', '2.4 m'), false);
  assert.equal(isProvisionalProjectText('Indicative cost'), true);
});

test('a wrapped reply quote and a two-digit year date still establish project facts', () => {
  const reply = 'Hi John,\n\nThe budget is £35,000 and it covers everything, from planning to\nfurnishing. The project start date is 01/01/27 and the target completion\ndate is 07/01/27. The studio team should comprise John, project manager.';
  const raw = {
    budget: { value: '£35,000', evidence: 'The budget is £35,000 and it covers everything, from planning to furnishing.' },
    budget_label: { value: 'everything, from planning to furnishing', evidence: 'covers everything, from planning to furnishing' },
    start_date: { value: '2027-01-01', evidence: 'The project start date is 01/01/27' },
    target_date: { value: '2027-01-07', evidence: 'the target completion date is 07/01/27' },
    team: { value: ['John'], evidence: 'The studio team should comprise John, project manager.' }
  };
  const proposal = verifiedProposal(raw, { ...emptyProject, source_brief: reply });
  assert.deepEqual(Object.keys(proposal), ['budget', 'budget_label', 'start_date', 'target_date', 'team']);
  assert.equal(proposal.start_date?.value, '2027-01-01');
  assert.equal(proposal.target_date?.value, '2027-01-07');
  // Words, capital letters and punctuation still have to match the reply.
  assert.deepEqual(verifiedProposal({
    budget: { value: '£35,000', evidence: 'the budget is about £35,000' },
    budget_label: { value: 'Everything, from planning to furnishing', evidence: 'covers everything, from planning to furnishing' },
    start_date: { value: '2027-01-01', evidence: 'The project start date is 01/02/27' }
  }, { ...emptyProject, source_brief: reply }), {});
});

test('plain-language provisional send text is withheld and does not auto-close', () => {
  const sections = parseDraft(JSON.stringify({
    summary: 'Sketch agreed internally', nextAction: 'Check room height', missing: [],
    assumptions: [], draft: 'The provisional ceiling height is 2.4 m.'
  }));
  assert.equal(sections?.draft, '');
  assert.equal(sections?.heldForVerification, true);
  assert.equal(workerFinalStatus({ project: false, internal: false, internalDelivered: false,
    handoffRequested: false, handoffQueued: false, handoffFailed: false, sections }), 'review');
});

test('an internal handoff leads with verification and which work to revisit', () => {
  const assumptions = [{ statement: '2.4 m height for concept only', verify: 'Measure under the beam', affects: 'Joinery and lighting' }];
  assert.match(internalChatBody({
    summary: 'Concept layout drafted', nextAction: 'Ask for a measured survey', draft: '2.4 m was measured', assumptions
  }), /^Provisional: 2\.4 m.*Verify: Measure under the beam.*Recheck: Joinery and lighting/);
  assert.doesNotMatch(internalChatBody({
    summary: 'Concept layout drafted', nextAction: 'Ask for a measured survey', draft: '2.4 m was measured', assumptions
  }), /was measured/);
});

test('the project evidence policy is shared by Robin and the worker as prompt policy', () => {
  assert.match(projectEvidencePolicy, /reversible internal work/);
  assert.match(projectEvidencePolicy, /not a site measurement, a UK-wide building rule or a general average/);
  assert.match(projectEvidencePolicy, /affected work, route it back for recheck/);
  assert.equal(new URL(ukProjectSources.englandNewHomeSpaceStandard).hostname, 'www.gov.uk');
  assert.equal(new URL(ukProjectSources.adoptedLondonPlanD6).hostname, 'www.london.gov.uk');
  for (const file of ['../lib/michael-chat.ts', '../lib/worker.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /projectPolicy\s*\?[\s\S]{0,180}projectEvidencePolicy/);
    assert.match(source, /scopedProjectBrief\(/);
  }
  const model = readFileSync(new URL('../lib/michael-chat.ts', import.meta.url), 'utf8');
  assert.match(model, /base\(\)\.eq\('id', ownerMessage\)\.eq\('author', 'owner'\)/);
  assert.match(model, /prior\.is\('studio_project_id', null\)/);
  assert.match(model, /prior\.eq\('context_room_id', roomId\)/);
  assert.match(model, /prior\.eq\('owner_user_id', taggedOwner\)/);
  assert.match(model, /if \(projectId\) return;\s*try \{\s*const saved = await remember/);
});

test('UK project context and assumption prompts require exact server opt-in', () => {
  for (const value of [undefined, '', 'false', '1', 'TRUE']) assert.equal(studioProjectContextPilot(value), false);
  assert.equal(studioProjectContextPilot('true'), true);
});
