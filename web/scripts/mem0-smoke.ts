import { randomUUID } from 'node:crypto';
import { mem0Settings, recallFacts, saveFact } from '../lib/mem0.ts';

const settings = mem0Settings(process.env);
if (!settings) {
  console.error('Mem0 is not configured. Set MEM0_API_KEY or OWN_DESK_AGENT_STORE_MEM0_API_KEY.');
  process.exit(1);
}

// A separate user id keeps the test out of the owner's recall.
const scope = 'mem0-smoke';
const fact = `Smoke ${randomUUID()}: the oak sample is in the snug.`;

const saved = await saveFact(settings, scope, fact, 'mem0-smoke');
if (!saved.ok || !saved.id) {
  console.error('The test fact was not stored. Check the key and the Mem0 project.');
  process.exit(1);
}

let found = false;
for (let attempt = 1; attempt <= 3; attempt += 1) {
  const result = await recallFacts(settings, scope, fact);
  if (result.ok && result.facts.some((fact) => fact.text.includes('oak sample is in the snug'))) {
    found = true;
    break;
  }
  if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000));
}

if (!found) {
  console.error('The test fact was stored but not found. Check the Mem0 key and search.');
  process.exit(1);
}

console.log('Mem0 smoke check passed: the key can add and search a fact.');
console.log('The test fact uses user_id "mem0-smoke" and never appears in the owner recall.');
