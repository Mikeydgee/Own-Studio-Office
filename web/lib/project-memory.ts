/**
 * Shared memory facts a project-scoped task may read. A fact is safe only when
 * it belongs to this project, is a studio-wide general fact, or is a customer
 * fact for this project's customer. Facts for other projects and customers stay
 * out. A general fact that names another known customer is also left out.
 */
export interface ProjectMemoryScope {
  projectId: string;
  customerName: string | null;
  projectTitle?: string | null;
  otherCustomerNames?: readonly string[];
}

export interface ProjectMemoryFact {
  text: string;
  area: string;
  subject: string | null;
  subjectId: string | null;
}

export const projectMemoryRecallLimit = 32;
export const projectMemoryReadLimit = 100;

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mentionsCustomer(text: string, name: string): boolean {
  if (name.length < 3) return false;
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(name)}(?:$|[^a-z0-9])`);
  return pattern.test(text);
}

export function factAppliesToProject(fact: ProjectMemoryFact, scope: ProjectMemoryScope): boolean {
  const projectId = scope.projectId.toLowerCase();
  const customer = normalize(scope.customerName ?? '');
  const otherCustomers = (scope.otherCustomerNames ?? [])
    .map(normalize)
    .filter((name) => name.length >= 3 && name !== customer);
  const text = normalize(fact.text);
  if (otherCustomers.some((name) => mentionsCustomer(text, name))) return false;
  const subjectId = fact.subjectId?.toLowerCase() ?? null;
  if (subjectId) return subjectId === projectId;
  if (fact.area === 'general') return !fact.subject;
  if (fact.area === 'customer') {
    return Boolean(customer && fact.subject && normalize(fact.subject) === customer);
  }
  return false;
}

/** Keeps only safe facts for one project, without repeats, in source order. */
export function projectMemoryFacts<T extends ProjectMemoryFact>(
  facts: T[], scope: ProjectMemoryScope, limit = 8
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const fact of facts) {
    if (!factAppliesToProject(fact, scope)) continue;
    const key = fact.text.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(fact);
    if (out.length >= limit) break;
  }
  return out;
}
