import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { Shell } from '../shell';
import { MichaelChatPanel } from '../michael-chat/panel';

export const dynamic = 'force-dynamic';

/**
 * Robin Banks, the owner's studio coordinator, as its own page. The palette's
 * "Ask Robin" lands here with the question in the draft box; existing chat
 * links from tasks, handoffs and client contacts also open here.
 */
export default async function AskPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; chat?: string | string[] }>;
}) {
  const { uid, owner } = await requireMember();
  if (!owner) redirect('/');
  const params = await searchParams;
  const rawQuestion = typeof params.q === 'string' ? params.q : '';
  const draft = rawQuestion.trim().slice(0, 800) || undefined;
  const chat = typeof params.chat === 'string' && /^[\da-f-]{36}$/i.test(params.chat) ? params.chat : undefined;

  return <Shell active="ask" owner={owner} inlineChat>
    <header className="db-page-head db-page-head--ask">
      <div className="db-page-head-copy">
        <p className="db-eyebrow"><Sparkles size={13} aria-hidden="true" /> Robin Banks <span aria-hidden="true">·</span> Studio coordinator</p>
        <h1>Ask Robin<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">Ask a question in plain English. Robin checks the studio records and answers in the conversation below.</p>
      </div>
      <div className="db-page-head-aside">
        <Link className="db-btn db-btn--ghost" href="/"><ArrowLeft size={15} aria-hidden="true" /> Back to Today</Link>
      </div>
    </header>
    <div className="db-ask-page">
      <MichaelChatPanel presentation="inline" draftScope={uid} messageId={chat} initialDraft={draft} />
    </div>
  </Shell>;
}
