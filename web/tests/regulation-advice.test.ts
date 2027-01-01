import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isRegulationQuestion, notInLibraryReply, regulationAdviceContext, regulationGuidance
} from '../lib/regulation-advice.ts';
import type { RegulationSource } from '../lib/regulation-library.ts';

const source: RegulationSource = {
  id: '10000000-0000-4000-8000-000000000001',
  nation: 'england',
  buildingScope: 'domestic',
  useScope: 'residential',
  topic: 'stairs',
  part: 'Part K',
  title: 'Protection from falling, collision and impact',
  versionLabel: '2013 edition',
  effectiveDate: '2013-10-01',
  status: 'current',
  officialUrl: 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
  summary: 'Stairs, guarding and headroom.',
  lastChecked: '2027-01-01',
  approvalState: 'approved'
};

test('regulation questions are detected without flagging ordinary design talk', () => {
  assert.equal(isRegulationQuestion('What is the maximum stair rise under the building regs?'), true);
  assert.equal(isRegulationQuestion('Does this escape window meet Approved Document B?'), true);
  assert.equal(isRegulationQuestion('We need planning permission for a loft conversion'), true);
  assert.equal(isRegulationQuestion('Can we fit a green sofa and a large rug?'), false);
  assert.equal(isRegulationQuestion('Please order the oak samples.'), false);
  assert.equal(isRegulationQuestion(''), false);
});

test('regulation advice context asks for nation, building use and work type when missing', () => {
  const complete = regulationAdviceContext({
    question: 'For a kitchen in a house in England, what ventilation does Part F need?',
    nation: null, building: null
  });
  assert.equal(complete.isRegulation, true);
  assert.equal(complete.nation, 'england');
  assert.equal(complete.building, 'domestic');
  assert.equal(complete.workType, 'kitchen');
  assert.deepEqual(complete.missing, []);

  const bare = regulationAdviceContext({ question: 'What are the building regs for this?', nation: null, building: null });
  assert.equal(bare.isRegulation, true);
  assert.equal(bare.nation, null);
  assert.equal(bare.building, null);
  assert.equal(bare.workType, null);
  assert.deepEqual(bare.missing, ['nation', 'building use', 'work type']);

  const project = regulationAdviceContext({ question: 'Is the stair rise allowed?', nation: 'scotland', building: 'commercial' });
  assert.equal(project.nation, 'scotland');
  assert.equal(project.building, 'commercial');
  assert.equal(project.workType, 'stairs or guarding');
  assert.deepEqual(project.missing, []);
});

test('question text overrides a wrong default nation and never treats England as another nation', () => {
  const scottish = regulationAdviceContext({ question: 'Scottish building standards stair rise', nation: 'england', building: 'existing' });
  assert.equal(scottish.nation, 'scotland');
  assert.equal(scottish.building, 'domestic');
  const welsh = regulationAdviceContext({ question: 'Wales fire safety escape window', nation: null, building: null });
  assert.equal(welsh.nation, 'wales');
});

test('regulation guidance cites up to four sources, version labels and cautious wording', () => {
  const sources = Array.from({ length: 5 }, (_, index) => ({ ...source, id: `${index + 1}0000000-0000-4000-8000-000000000001`, title: `Source ${index + 1}` }));
  const guidance = regulationGuidance(sources);
  assert.match(guidance, /Source 1 \(2013 edition\)/);
  assert.match(guidance, /Source 4/);
  assert.doesNotMatch(guidance, /Source 5/);
  assert.match(guidance, /may not comply or needs checking/);
  assert.match(guidance, /Never say it complies/);
  assert.match(guidance, /decision support/);
  assert.match(guidance, /building control or an approved inspector/);
  assert.match(source.officialUrl, /^https:\/\/www\.gov\.uk\//);
  assert.match(guidance, new RegExp(source.officialUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('empty regulation guidance and the not-in-library reply do not invent a rule', () => {
  const empty = regulationGuidance([]);
  assert.match(empty, /No approved source in the library/);
  assert.match(empty, /Do not invent a rule/);
  const reply = notInLibraryReply(['nation', 'building use']);
  assert.match(reply, /do not have an approved source in the library/);
  assert.match(reply, /nation, building use/);
  assert.match(reply, /Nothing is invented/);
  assert.match(reply, /building control or an approved inspector/);
  const plain = notInLibraryReply();
  assert.match(plain, /nation, building use and work type/);
});
