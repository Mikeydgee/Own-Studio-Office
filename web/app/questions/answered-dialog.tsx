'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Copy, ExternalLink, Globe2, MailCheck } from 'lucide-react';
import {
  publicAnswerHref, questionCategories, questionDate, questionSources, replyStateView, type StudioQuestion
} from '../../lib/questions';
import { AskerLink } from './asker-link';
import { DialogShell } from './dialog-shell';
import { QuestionNotice } from './notice';
import styles from './questions.module.css';

const replyTone = (status: string) => {
  if (status === 'sent') return 'ok';
  if (status === 'queued') return 'check';
  if (status === 'attention') return 'warn';
  return 'muted';
};

export function AnsweredDialog({ question, today, origin, notice, onClose }: {
  question: StudioQuestion; today: string; origin: 'questions' | 'preview'; notice?: string; onClose: () => void;
}) {
  const preview = origin === 'preview';
  const skipped = question.status === 'skipped';
  const previewText = question.public_question ?? question.question;
  const reply = replyStateView(question, today, preview);
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');

  async function copyLink() {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopied('failed');
      return;
    }
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicAnswerHref(question.id)}`);
      setCopied('done');
      window.setTimeout(() => setCopied('idle'), 2200);
    } catch {
      setCopied('failed');
    }
  }

  return <DialogShell id="question-detail" titleId="question-detail-title"
    eyebrow={skipped ? 'Closed without an answer' : 'Published answer'}
    title={skipped ? 'No answer needed' : 'Public answer'} onClose={onClose}
    meta={<><AskerLink name={question.asker_name} email={question.asker_email} preview={preview} /> · {questionCategories[question.category]}</>}>
    <QuestionNotice notice={notice} sample={preview} />

    {skipped ? <>
      <p className={styles.lead}>This question was closed without a public answer. It is not on the public answers page.</p>
      <section className={styles.readBlock}>
        <p className="eyebrow">Customer question</p>
        <p className={styles.readQuestion}>{question.question}</p>
        <dl className={styles.factList}>
          <div><dt>Topic</dt><dd>{questionCategories[question.category]}</dd></div>
          <div><dt>Source</dt><dd>{questionSources[question.source]}</dd></div>
          <div><dt>Received</dt><dd>{questionDate(question.created_at, today)}</dd></div>
          <div><dt>Closed</dt><dd>{questionDate(question.updated_at, today)}</dd></div>
          <div><dt>Public</dt><dd>No. Nothing was published.</dd></div>
        </dl>
      </section>
      <p className={styles.smallNote}>If the same question comes up again, add it from the waiting list. The owner can also add a Knowledge document so the next answer is ready.</p>
    </> : <>
      <dl className={styles.factList}>
        <div><dt>Topic</dt><dd>{questionCategories[question.category]}</dd></div>
        <div><dt>Answered</dt><dd>{questionDate(question.answered_at ?? question.updated_at, today)}</dd></div>
        <div><dt>Asked by</dt><dd><AskerLink name={question.asker_name} email={question.asker_email} preview={preview} /></dd></div>
        <div><dt>Source</dt><dd>{questionSources[question.source]}</dd></div>
      </dl>
      <section className={styles.readBlock}>
        <p className="eyebrow">Public question on /answers</p>
        <p className={styles.readQuestion}>{previewText}</p>
      </section>
      <section className={styles.readBlock}>
        <p className="eyebrow">Public answer</p>
        <p className={styles.readAnswer}>{question.answer}</p>
      </section>

      <section className={styles.replyBox} data-state={reply.status} aria-labelledby="question-reply-title">
        <div className={styles.replyHead}>
          <h3 id="question-reply-title" className={styles.replyTitle}>
            <span className={styles.pill} data-tone={replyTone(reply.status)}>
              <MailCheck size={12} aria-hidden /> {reply.label}
            </span>
          </h3>
          {question.asker_email && <span className={styles.replyTo}>To {question.asker_email}</span>}
        </div>
        <p>{reply.detail}</p>
        <p className={styles.nextStep}><ArrowRight size={14} aria-hidden />
          <span><strong>Next:</strong> {reply.nextStep}</span>
        </p>
        {reply.href && <Link className="text-link" href={reply.href}>Open the email queue on Today <ArrowRight size={12} aria-hidden /></Link>}
      </section>

      <div className={styles.publicLinks}>
        <Link className="button secondary" href={publicAnswerHref(question.id)} target="_blank" rel="noreferrer">
          <Globe2 size={15} aria-hidden /> See it on the public page <ExternalLink size={12} aria-hidden />
        </Link>
        <button type="button" className="button secondary" onClick={copyLink}>
          <Copy size={15} aria-hidden /> {copied === 'done' ? 'Public link copied' : 'Copy public link'}
        </button>
        <span className="sr-only" role="status">
          {copied === 'done' ? 'Public link copied to clipboard.' : ''}
        </span>
      </div>
      {copied === 'failed' && <p className={styles.smallNote} role="status">
        Copy is not available in this browser. Open the public page and copy the address from your browser.
      </p>}
      <p className={styles.smallNote}>Only the public question, answer, topic and answer date appear on /answers. Customer names, email addresses and private notes stay off that page.</p>
    </>}
  </DialogShell>;
}
