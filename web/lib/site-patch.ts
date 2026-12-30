import type { SiteCheck } from './site-suggestions.ts';

const headers = {
  security_nosniff: ['X-Content-Type-Options', 'nosniff'],
  security_referrer: ['Referrer-Policy', 'strict-origin-when-cross-origin']
} as const;

export type SitePatchCode = keyof typeof headers;

export function canPrepareSitePatch(code: SiteCheck): code is SitePatchCode {
  return Object.hasOwn(headers, code);
}

export function prepareSitePatch(code: keyof typeof headers, source: string) {
  const [key, value] = headers[code];
  if (source.toLowerCase().includes(key.toLowerCase())) return null;
  const blocks = [...source.matchAll(/\basync headers\(\)\s*\{\s*return\s*\[/g)];
  if (blocks.length !== 1) return null;
  return source.replace(blocks[0][0], `$&\n      { source: "/:path*", headers: [{ key: "${key}", value: "${value}" }] },`);
}

export interface SitePatchPlan {
  code: SitePatchCode;
  key: string;
  value: string;
  scope: '/:path*';
  file: 'next.config.mjs';
  snippet: string;
  summary: string;
}

/** The exact line the Desk adds for a supported header edit. Never includes secrets. */
export function sitePatchPlan(code: SiteCheck): SitePatchPlan | null {
  if (!canPrepareSitePatch(code)) return null;
  const [key, value] = headers[code];
  const snippet = `{ source: "/:path*", headers: [{ key: "${key}", value: "${value}" }] },`;
  return {
    code, key, value, scope: '/:path*', file: 'next.config.mjs', snippet,
    summary: `Adds the ${key}: ${value} response header for every path in next.config.mjs.`
  };
}

/** Plain description of the supported edit when the current website file cannot be read. */
export function sitePatchPreviewText(code: SiteCheck) {
  const plan = sitePatchPlan(code);
  if (!plan) return null;
  return [
    `File: ${plan.file}`,
    'Inside the existing async headers() function’s returned array, the Desk adds this entry:',
    '',
    `+      ${plan.snippet}`,
    '',
    `This adds the ${plan.key}: ${plan.value} response header for every path.`
  ].join('\n');
}

export type SitePatchPreview =
  | { ok: true; summary: string; diff: string; before: string; after: string; plan: SitePatchPlan }
  | { ok: false; reason: string; plan?: SitePatchPlan | null };

function previewLines(before: string, after: string) {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) { oldEnd -= 1; newEnd -= 1; }
  const contextStart = Math.max(0, start - 2);
  const contextEndOld = Math.min(oldLines.length, oldEnd + 2);
  const lines: string[] = [`@@ line ${Math.max(1, start)} @@`];
  for (let index = contextStart; index < start; index += 1) lines.push(`  ${oldLines[index]}`);
  for (let index = start; index < oldEnd; index += 1) lines.push(`- ${oldLines[index]}`);
  for (let index = start; index < newEnd; index += 1) lines.push(`+ ${newLines[index]}`);
  for (let index = oldEnd; index < contextEndOld; index += 1) lines.push(`  ${oldLines[index]}`);
  return lines.join('\n');
}

/**
 * Preview the exact next.config.mjs change from the website’s current source.
 * Refuses with a plain reason when the edit is unsupported or already present.
 */
export function sitePatchFromSource(code: SiteCheck, source: string): SitePatchPreview {
  const plan = sitePatchPlan(code);
  if (!plan) return { ok: false, reason: 'The Desk does not make this edit automatically. Prepare it in the website repository and link the pull request.', plan: null };
  if (source.toLowerCase().includes(plan.key.toLowerCase())) {
    return { ok: false, reason: `The website next.config.mjs already mentions ${plan.key}. Check the existing header and prepare a manual pull request if it still needs changing.`, plan };
  }
  const changed = prepareSitePatch(plan.code, source);
  if (!changed) {
    return { ok: false, reason: 'The website next.config.mjs does not match the supported headers() structure, so this change needs a manual pull request.', plan };
  }
  return { ok: true, summary: plan.summary, diff: previewLines(source, changed), before: source, after: changed, plan };
}
