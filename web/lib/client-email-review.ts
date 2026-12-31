import { parseRobinClientEmailChangeRequest } from './robin-client-email-change.ts';
import { isEmail, isEnquiryId } from './studio.ts';
import { projectReferences } from './studio-project-context.ts';

// Require the generated command to round-trip through Robin's exact, non-model path.
// Never interpolate names, notes, free-form instructions or a project selection.
export function clientEmailReview(id: string, current: string | null, proposed: unknown) {
  if (!isEnquiryId(id) || typeof proposed !== 'string') return null;
  const next = proposed.trim().toLowerCase();
  if (next === current || !isEmail(next) || (current !== null && !isEmail(current))
    || /[\x00-\x1f\x7f]/.test(next + (current ?? ''))) return null;
  const message = current === null
    ? `Add the email for /customers/client/${id} to ${next}`
    : `Correct the email for /customers/client/${id} from ${current} to ${next}`;
  const parsed = parseRobinClientEmailChangeRequest(message);
  if (parsed?.clientId !== id.toLowerCase() || parsed.oldEmail !== current || parsed.newEmail !== next
    || (current === null && !('requireEmpty' in parsed && parsed.requireEmpty === true))
    || projectReferences(message).length) return null;
  return message;
}
