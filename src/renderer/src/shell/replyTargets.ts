import type { DockItem, DockQuestion, DockReply } from '@shared/ownerRequests';

/**
 * The replies the owner can answer with Reply: Michael's question back while
 * it waits on them, and his latest reply to an answered question, so an offer
 * he ends with ("Want me to check them?") can be taken up in its thread.
 * Notes and older replies get none.
 */
export function replyTargets(items: readonly DockItem[]): Set<DockReply> {
  const questions = new Map<string, DockQuestion>();
  const latest = new Map<string, DockReply>();
  for (const it of items) {
    if (it.kind === 'owner') questions.set(it.id, it);
    else if (!it.notes) latest.set(it.replyTo, it);
  }
  const out = new Set<DockReply>();
  for (const it of items) {
    if (it.kind !== 'michael' || it.notes) continue;
    const status = questions.get(it.replyTo)?.status;
    if (it.act === 'query' && status === 'waiting-for-you') out.add(it);
    else if (status === 'answered' && latest.get(it.replyTo) === it) out.add(it);
  }
  return out;
}

/** Michael's question back that a Waiting for you question waits on: his
 *  latest question under it. Waiting for you and the count open on it. */
export function waitingQuestion(items: readonly DockItem[], questionId: string): DockReply | undefined {
  const q = items.find((it): it is DockQuestion => it.kind === 'owner' && it.id === questionId);
  if (q?.status !== 'waiting-for-you') return undefined;
  let last: DockReply | undefined;
  for (const it of items) if (it.kind === 'michael' && !it.notes && it.replyTo === questionId && it.act === 'query') last = it;
  return last;
}

/** A reply's first sentence, plain, for the Replying to line. */
export function firstSentence(text: string): string {
  const one = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(one);
  return (m ? m[1] : one).slice(0, 160);
}
