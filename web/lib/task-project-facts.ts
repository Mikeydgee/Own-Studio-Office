import type { TaskFact } from './studio.ts';
import { projectTypes, type Project } from './project.ts';

export const taskFactLimit = 40;
export const taskFactLabelLimit = 120;
export const taskFactValueLimit = 2000;

const nonAnswerLine = /\b(?:unknown|unclear|unsure|unmeasured|tbc|pending|(?:do not|don't) know|not (?:yet )?(?:known|measured|confirmed|checked|sure|available|decided|provided|supplied|set)|no (?:data|idea|answer|details|drawings?|budget|surveys?|plans?)|to be confirmed|n\/a|none)\b/i;
const confirmationLabel = /^\s*(?:confirmation|clarification|confirm(?: that)?|whether|is\b|please confirm|double[- ]check)\b/i;

/** The stored confirmed facts of a task, checked and trimmed. Bad rows are dropped. */
export function parseTaskFacts(value: unknown): TaskFact[] {
  if (!Array.isArray(value)) return [];
  const facts: TaskFact[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.label !== 'string' || typeof row.value !== 'string') continue;
    const label = row.label.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, taskFactLabelLimit);
    const text = row.value.replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, taskFactValueLimit);
    if (!label || !text) continue;
    facts.push({
      label, value: text,
      question_id: typeof row.question_id === 'string' ? row.question_id : null,
      confirmed_at: typeof row.confirmed_at === 'string' ? row.confirmed_at : null
    });
  }
  return facts.slice(-taskFactLimit);
}

export interface TaskProjectPrefill {
  title: string;
  project_type: Project['project_type'] | '';
  client_name: string;
  client_company: string;
  location: string;
  description: string;
  source_brief: string;
  facts: TaskFact[];
}

function detailAnswers(detail: string) {
  const answers: { label: string; value: string }[] = [];
  for (const line of detail.split(/\r?\n/)) {
    const match = /^([^\n:]{2,120}?):\s+(.+)$/.exec(line.trim());
    if (match) answers.push({ label: match[1].trim(), value: match[2].trim() });
  }
  return answers;
}

function projectTypeFromText(text: string, allowHouseWords: boolean): Project['project_type'] | '' {
  const lower = text.toLowerCase();
  const types: Project['project_type'][] = [];
  if (/\be-?design\b|\bonline design\b/.test(lower)) types.push('eDesign');
  if (/\bresidential\b/.test(lower)) types.push('Residential');
  if (/\bcommercial\b|\bretail\b|\bhospitality\b|\boffice fit[- ]?out\b|\bworkplace\b/.test(lower)) types.push('Commercial');
  if (types.length === 1) return types[0];
  if (!types.length && allowHouseWords
      && /\b(?:house|flat|apartment|cottage|semi-detached|bungalow|maisonette)\b/.test(lower)) return 'Residential';
  return '';
}

/** A fact label that states the fact, not a confirmation question about it. */
function pickFact(facts: readonly TaskFact[], patterns: readonly RegExp[]) {
  for (const pattern of patterns) {
    for (let index = facts.length - 1; index >= 0; index--) {
      const fact = facts[index];
      if (!pattern.test(fact.label) || confirmationLabel.test(fact.label) || nonAnswerLine.test(fact.value)) continue;
      return fact;
    }
  }
  return null;
}

/** Keep the name from an answer such as "Test Client — test.client@example.com". */
function cleanContactName(value: string, limit = 160) {
  let name = value.replace(/\r?\n/g, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:tel|telephone|phone|mobile|whatsapp)\b\.?\s*[:.]?\s*[\d+()\s-]{5,}/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  name = name.replace(/^yes\b[\s.,:;-]*/i, '').replace(/\s+is (?:correct|right)\.?$/i, '');
  name = name.split(/\s+[—–-]\s+/)[0];
  return name.replace(/^[\s,;:.–—-]+|[\s,;:.–—-]+$/g, '').trim().slice(0, limit);
}

function clientName(facts: readonly TaskFact[]) {
  const fact = pickFact(facts, [/client(?:'s)?\s+(?:full\s+)?name/i, /client\s+(?:contact|details)/i, /\bclient\b/i]);
  if (fact) {
    const name = cleanContactName(fact.value);
    if (name && !nonAnswerLine.test(name)) return name;
  }
  // A later confirmation answer such as "Yes. Test Client is correct."
  for (let index = facts.length - 1; index >= 0; index--) {
    const row = facts[index];
    if (!/\bclient\b/i.test(row.label) || !/^yes\b/i.test(row.value.trim())) continue;
    const name = cleanContactName(row.value);
    if (name && !nonAnswerLine.test(name)) return name;
  }
  return '';
}

/**
 * The values the new-project form starts with when John creates a project
 * record from a task. The task detail and every confirmed answer are kept in
 * the brief, so nothing John already gave is asked for or copied by hand.
 */
export function taskProjectPrefill(
  task: { id: string; title: string; detail: string },
  facts: readonly TaskFact[]
): TaskProjectPrefill {
  const answers = detailAnswers(task.detail);
  const firstLine = task.detail.split(/\r?\n/, 1)[0];
  const quoted = /[“"']([^”"'\n]{2,160})[”"']/.exec(firstLine);
  const title = (quoted?.[1] ?? task.title).replace(/\s+/g, ' ').trim().slice(0, 160);

  let projectType: Project['project_type'] | '' = '';
  for (const answer of answers) {
    if (!/project type|type of (?:the )?project/i.test(answer.label)) continue;
    projectType = projectTypeFromText(answer.value, true);
    if (projectType) break;
  }
  if (!projectType) projectType = projectTypeFromText(task.detail, true);
  if (!projectType) {
    for (const fact of facts) {
      projectType = projectTypeFromText(`${fact.label} ${fact.value}`, false);
      if (projectType) break;
    }
  }

  const client_name = clientName(facts);
  const company = pickFact(facts, [/\b(?:client\s+)?company\b|\bbusiness name\b|\bbrand name\b|\borganisation\b/i]);
  const client_company = company ? cleanContactName(company.value) : '';
  const address = pickFact(facts, [/address|postcode|post code/i, /\blocation\b|where the (?:property|home|project|site) is/i]);
  const location = address ? address.value.replace(/\s*\n+\s*/g, ', ').trim().slice(0, 200) : '';

  let description = '';
  for (const answer of answers) {
    if (!/scope|what (?:the client|do you) wants|brief|work to (?:be )?do/i.test(answer.label)) continue;
    description = answer.value.trim().slice(0, 2000);
    break;
  }
  if (!description) {
    const scope = pickFact(facts, [/\bscope\b/i]);
    description = scope ? scope.value.trim().slice(0, 2000) : '';
  }

  const factLines = facts.map((fact) => `${fact.label}: ${fact.value}`).join('\n');
  const source_brief = [task.detail.trim(), facts.length ? `Confirmed facts from John:\n${factLines}` : '']
    .filter(Boolean).join('\n\n').slice(0, 8000);

  return {
    title, project_type: projectType, client_name, client_company,
    location, description, source_brief, facts: [...facts]
  };
}

/** True only for a task whose job is to set up a project record. */
export function isProjectRecordTask(task: { title: string; detail?: string | null }) {
  const title = task.title.replace(/\s+/g, ' ').trim();
  const detail = (task.detail ?? '').replace(/\r\n?/g, '\n').trim();
  const firstLine = detail.split('\n', 1)[0] ?? '';
  return /^set up(?: the)? project\b/i.test(title)
    || /\b(?:create|set up) (?:a )?(?:new )?project record\b/i.test(title)
    || /\b(?:create|set up) (?:a )?(?:new )?project\b/i.test(firstLine);
}

/** The ready project record values for a project setup task, or null when it is not one or not ready. */
export function projectRecordPlan(task: {
  id: string; title: string; detail?: string | null; confirmed_facts?: unknown;
}): TaskProjectPrefill | null {
  if (!isProjectRecordTask(task)) return null;
  const facts = parseTaskFacts(task.confirmed_facts);
  if (!facts.length) return null;
  const prefill = taskProjectPrefill({ id: task.id, title: task.title, detail: task.detail ?? '' }, facts);
  if (!prefill.title || prefill.title.length > 160 || !(projectTypes as readonly string[]).includes(prefill.project_type)) {
    return null;
  }
  return prefill;
}
