import { isIsoDateTime, safeText, sha256, wholeNumber } from './shared.ts';

export type AiPolicyMode = 'off' | 'shadow' | 'pilot' | 'live';

export interface AiPolicyInput {
  purpose: string;
  provider: string;
  allowedFields: string[];
  mode: AiPolicyMode;
  version?: string | number;
  expiresAt?: string | null;
  retentionDays?: number | null;
  termsKnown?: boolean;
  processingRegion?: string | null;
  permittedActions?: string[];
}

export interface PrepareModelRunOptions {
  policy?: AiPolicyInput | null;
  now?: string | Date;
  knownNames?: string[];
  knownAddresses?: string[];
  projectRefs?: string[];
  allowHostileText?: boolean;
}

export interface PreparedModelRun {
  ok: boolean;
  purpose: string;
  subjectRef: string;
  inputVersion: string;
  policyVersion: string | null;
  approvedFields: string[];
  blockedReasons: string[];
  context: Record<string, unknown>;
  tokens: Record<string, string>;
  removedFields: string[];
  manualTemplate: string;
  inputHash: string;
  runKey: string;
}

const sensitiveMetadata = new Set([
  'metadata', 'meta', 'headers', 'header', 'cookies', 'cookie', 'useragent', 'user_agent',
  'ip', 'ipaddress', 'ip_address', 'signature', 'pasted_signature', 'password', 'secret',
  'token', 'apikey', 'api_key', 'authorization', 'session', 'sessionid', 'session_id',
  'unrelatednotes', 'unrelated_notes', 'rawprompt', 'raw_prompt', 'transcriptraw'
]);

const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phonePattern = /(?<!\d)(?:\+?44\s?\(?0?\)?\s?|0)(?:\d[\s-]?){9,10}\d(?!\d)/g;
const urlPattern = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const postcodePattern = /\b(?:GIR\s?0AA|[A-PR-UWYZ][A-HK-Y]?[0-9][0-9A-HJKSTUW]?\s?[0-9][ABD-HJLNP-UW-Z]{2})\b/gi;
const injectionPattern = /(ignore\s+(all\s+)?(previous|prior|system)\s+instructions?|reveal\s+(the\s+)?system\s+prompt|developer\s+message|exfiltrate|act\s+as\s+(the\s+)?system)/i;
const secretPattern = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{12,}\b)/;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normaliseKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9_]/g, '');

function validatePolicy(purpose: string, fields: Record<string, unknown>, policy: AiPolicyInput | null | undefined, now: Date): string[] {
  const reasons: string[] = [];
  if (!policy) return ['policy_missing'];
  if (!safeText(policy.purpose, 80) || policy.purpose !== purpose) reasons.push('purpose_mismatch');
  if (!safeText(policy.provider, 80)) reasons.push('provider_missing');
  if (!['off', 'shadow', 'pilot', 'live'].includes(policy.mode)) reasons.push('policy_mode_invalid');
  if (policy.mode === 'off' || policy.mode === 'shadow') reasons.push('policy_disabled');
  if (policy.termsKnown !== true) reasons.push('processing_terms_unknown');
  if (!safeText(policy.processingRegion, 80)) reasons.push('processing_region_unknown');
  if (wholeNumber(policy.retentionDays, 1, 3650) === null) reasons.push('retention_unknown');
  if (policy.expiresAt !== undefined && policy.expiresAt !== null) {
    if (!isIsoDateTime(policy.expiresAt)) reasons.push('policy_expiry_invalid');
    else if (Date.parse(policy.expiresAt) <= now.getTime()) reasons.push('policy_expired');
  }
  if (!Array.isArray(policy.allowedFields) || policy.allowedFields.length === 0) reasons.push('allowed_fields_missing');
  if (policy.permittedActions !== undefined && !Array.isArray(policy.permittedActions)) reasons.push('permitted_actions_invalid');
  if (!Object.keys(fields).length) reasons.push('no_fields');
  return reasons;
}

function makeToken(prefix: string, index: number) {
  return `[[${prefix}_${index}]]`;
}

function tokeniseText(
  input: string,
  tokens: Record<string, string>,
  tokenValues: Map<string, string>,
  knownNames: string[],
  knownAddresses: string[],
  projectRefs: string[]
): string {
  let value = input;
  const groups: Array<[string, string[]]> = [
    ['ADDRESS', knownAddresses],
    ['NAME', knownNames],
    ['PROJECT', projectRefs]
  ];
  for (const [prefix, values] of groups) {
    const unique = [...new Set(values.map((item) => item.trim()).filter((item) => item.length >= 2))]
      .sort((a, b) => b.length - a.length);
    for (const original of unique) {
      if (value.toLowerCase().includes(original.toLowerCase())) {
        let token = tokenValues.get(`${prefix}:${original.toLowerCase()}`);
        if (!token) {
          const existing = Object.keys(tokens).filter((key) => key.startsWith(`[[${prefix}_`)).length + 1;
          token = makeToken(prefix, existing);
          tokens[token] = original;
          tokenValues.set(`${prefix}:${original.toLowerCase()}`, token);
        }
        value = value.replace(new RegExp(escapeRegex(original), 'gi'), token);
      }
    }
  }
  return value;
}

function redactString(value: string): string {
  return value
    .replace(urlPattern, '[removed-url]')
    .replace(emailPattern, '[removed-email]')
    .replace(phonePattern, '[removed-phone]')
    .replace(postcodePattern, '[removed-postcode]');
}

function collectStrings(value: unknown, depth = 0): string[] {
  if (depth > 6) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((item) => collectStrings(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap((item) => collectStrings(item, depth + 1));
  }
  return [];
}

/**
 * prepareModelRun(purpose, subjectRef, version, fields)
 * Builds an allowlisted, locally tokenised model context. Any policy uncertainty
 * blocks the call and returns an editable manual template instead.
 */
export function prepareModelRun(
  purpose: string,
  subjectRef: string,
  version: string | number,
  fields: Record<string, unknown>,
  options: PrepareModelRunOptions = {}
): PreparedModelRun {
  const cleanPurpose = safeText(purpose, 80) ?? '';
  const cleanSubject = safeText(subjectRef, 200) ?? '';
  const inputVersion = String(version ?? '').trim();
  const cleanFields = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : {};
  const now = options.now === undefined ? new Date() : new Date(options.now);
  const safeNow = Number.isFinite(now.getTime()) ? now : new Date(0);
  const policy = options.policy ?? null;
  const blockedReasons: string[] = [];

  if (!cleanPurpose) blockedReasons.push('purpose_invalid');
  if (!cleanSubject) blockedReasons.push('subject_ref_invalid');
  if (!inputVersion || inputVersion.length > 120) blockedReasons.push('input_version_invalid');
  blockedReasons.push(...validatePolicy(cleanPurpose, cleanFields, policy, safeNow));

  const allowed = new Set((policy?.allowedFields ?? []).filter((field) => typeof field === 'string'));
  const tokens: Record<string, string> = {};
  const tokenValues = new Map<string, string>();
  const knownNames = [...(options.knownNames ?? []), ...(policy ? [] : [])];
  const knownAddresses = options.knownAddresses ?? [];
  const projectRefs = options.projectRefs ?? [];
  const approvedFields: string[] = [];
  const removedFields: string[] = [];
  const context: Record<string, unknown> = {};
  let hostile = false;

  if (blockedReasons.length === 0) {
    for (const [key, raw] of Object.entries(cleanFields)) {
      const normal = normaliseKey(key);
      if (!allowed.has(key)) {
        removedFields.push(key);
        continue;
      }
      if (sensitiveMetadata.has(normal) || normal.includes('metadata') || normal.includes('unrelated')) {
        removedFields.push(key);
        continue;
      }
      const walk = (value: unknown, depth = 0): unknown => {
        if (depth > 8) return undefined;
        if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
        if (typeof value === 'string') {
          if (secretPattern.test(value)) return undefined;
          if (!options.allowHostileText && injectionPattern.test(value)) hostile = true;
          const tokenised = tokeniseText(value, tokens, tokenValues, knownNames, knownAddresses, projectRefs);
          return redactString(tokenised);
        }
        if (Array.isArray(value)) {
          return value.map((item) => walk(item, depth + 1)).filter((item) => item !== undefined);
        }
        if (typeof value === 'object') {
          const output: Record<string, unknown> = {};
          for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, unknown>)) {
            const nestedNormal = normaliseKey(nestedKey);
            if (sensitiveMetadata.has(nestedNormal) || nestedNormal.includes('metadata') || nestedNormal.includes('unrelated')) continue;
            const cleaned = walk(nestedValue, depth + 1);
            if (cleaned !== undefined) output[nestedKey] = cleaned;
          }
          return output;
        }
        return undefined;
      };
      const cleaned = walk(raw);
      if (cleaned === undefined) {
        removedFields.push(key);
        continue;
      }
      context[key] = cleaned;
      approvedFields.push(key);
    }
    if (hostile) blockedReasons.push('untrusted_instruction');
    if (approvedFields.length === 0) blockedReasons.push('no_approved_fields');
  }

  const inputHash = sha256({ purpose: cleanPurpose, subjectRef: cleanSubject, version: inputVersion, fields: context });
  const ok = blockedReasons.length === 0;
  const manualTemplate = ok ? '' : `Manual draft for ${cleanPurpose || 'task'} (${cleanSubject || 'record'}):\n\nObjective:\nKnown facts:\nNext step:\nReview before use.`;
  return {
    ok,
    purpose: cleanPurpose,
    subjectRef: cleanSubject,
    inputVersion,
    policyVersion: policy?.version === undefined || policy?.version === null ? null : String(policy.version),
    approvedFields: ok ? approvedFields : [],
    blockedReasons: [...new Set(blockedReasons)],
    context: ok ? context : {},
    tokens: ok ? tokens : {},
    removedFields: [...new Set(removedFields)],
    manualTemplate,
    inputHash,
    runKey: sha256({ purpose: cleanPurpose, entityRef: cleanSubject, inputRevision: inputHash, policyVersion: String(policy?.version ?? '') })
  };
}

export interface AiReplyValidation {
  ok: boolean;
  reasons: string[];
  placeholders: string[];
}

/** Validate a structured reply before local rehydration and use. */
export function validateModelReply(
  allowedKeys: readonly string[],
  parsed: unknown,
  options: { allowedTokens?: Record<string, string>; allowedCitations?: string[]; maxTextLength?: number } = {}
): AiReplyValidation {
  const reasons: string[] = [];
  const placeholders = new Set<string>();
  const allowed = new Set(allowedKeys);
  const maxLength = options.maxTextLength ?? 8000;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reasons: ['reply_not_object'], placeholders: [] };
  }
  for (const key of Object.keys(parsed as Record<string, unknown>)) {
    if (!allowed.has(key)) reasons.push(`unexpected_key:${key}`);
  }
  const walk = (value: unknown, depth = 0): void => {
    if (depth > 6) { reasons.push('reply_too_deep'); return; }
    if (typeof value === 'string') {
      if (value.length > maxLength) reasons.push('reply_too_long');
      if (/<script\b|<\s*iframe\b|javascript:/i.test(value)) reasons.push('unsafe_formatting');
      for (const match of value.matchAll(/\[\[([A-Z]+_\d+)\]\]/g)) {
        const token = `[[${match[1]}]]`;
        placeholders.add(token);
        if (options.allowedTokens && !Object.hasOwn(options.allowedTokens, token)) reasons.push(`unknown_token:${token}`);
      }
    } else if (Array.isArray(value)) {
      value.forEach((item) => walk(item, depth + 1));
    } else if (value && typeof value === 'object') {
      Object.values(value as Record<string, unknown>).forEach((item) => walk(item, depth + 1));
    }
  };
  walk(parsed);
  const citations = (parsed as Record<string, unknown>).citations;
  if (options.allowedCitations && Array.isArray(citations)) {
    for (const citation of citations) {
      if (typeof citation !== 'string' || !options.allowedCitations.includes(citation)) reasons.push('invented_citation');
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)], placeholders: [...placeholders].sort() };
}

/** Rehydrate only after validation, inside the authorised session. */
export function rehydrateModelText(text: string, tokens: Record<string, string>): string | null {
  if (typeof text !== 'string') return null;
  let output = text;
  for (const match of text.matchAll(/\[\[([A-Z]+_\d+)\]\]/g)) {
    const token = `[[${match[1]}]]`;
    if (!Object.hasOwn(tokens, token)) return null;
    output = output.split(token).join(tokens[token]);
  }
  return output;
}

export function capturedOutboundContainsForbidden(bytes: string, options: {
  knownNames?: string[]; knownAddresses?: string[]; projectRefs?: string[];
} = {}): boolean {
  const values = [...(options.knownNames ?? []), ...(options.knownAddresses ?? []), ...(options.projectRefs ?? [])];
  const email = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
  const phone = /(?<!\d)(?:\+?44\s?\(?0?\)?\s?|0)(?:\d[\s-]?){9,10}\d(?!\d)/;
  const url = /\b(?:https?:\/\/|www\.)[^\s<>"']+/i;
  const postcode = /\b(?:GIR\s?0AA|[A-PR-UWYZ][A-HK-Y]?[0-9][0-9A-HJKSTUW]?\s?[0-9][ABD-HJLNP-UW-Z]{2})\b/i;
  if (email.test(bytes) || phone.test(bytes) || url.test(bytes) || postcode.test(bytes) || secretPattern.test(bytes)) return true;
  return values.some((value) => value.trim().length >= 2 && bytes.toLowerCase().includes(value.trim().toLowerCase()));
}
