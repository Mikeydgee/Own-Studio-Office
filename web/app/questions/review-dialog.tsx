'use client';

import { useActionState, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, BookOpen, Check, CircleAlert, Mail, MailCheck, Send, ShieldAlert, ShieldCheck, SkipForward, Sparkles
} from 'lucide-react';
import {
  publicQuestionText, questionCategories, questionCheck, questionDate, questionEmailPreview, questionReplySubject,
  questionSources, type AnswerDraft, type QuestionActionState, type QuestionNeed, type StudioQuestion
} from '../../lib/questions';
import { answerQuestion, requestKnowledgeDocument, skipQuestion } from './actions';
import { AskerLink } from './asker-link';
import { DialogShell } from './dialog-shell';
import { QuestionNotice } from './notice';
import styles from './questions.module.css';

function NeedIcon({ need }: { need: QuestionNeed }) {
  if (need.key === 'wording') return <Sparkles size={14} aria-hidden />;
  if (need.key === 'privacy') {
    return need.tone === 'ok' || need.tone === 'check'
      ? <ShieldCheck size={14} aria-hidden /> : <ShieldAlert size={14} aria-hidden />;
  }
  if (need.key === 'email') return <Mail size={14} aria-hidden />;
  if (need.key === 'knowledge') return <BookOpen size={14} aria-hidden />;
  return <Check size={14} aria-hidden />;
}

export function ReviewDialog({ question, draft, today, origin, notice, knowledgeUnavailable, onClose }: {
  question: StudioQuestion; draft: AnswerDraft; today: string; origin: 'questions' | 'preview';
  notice?: string; knowledgeUnavailable?: boolean; onClose: () => void;
}) {
  const preview = origin === 'preview';
  const [answerState, answerAction, answerPending] = useActionState(answerQuestion, {} as QuestionActionState);
  const [knowledgeState, knowledgeAction, knowledgePending] = useActionState(
    requestKnowledgeDocument, {} as QuestionActionState);
  const [publicQuestion, setPublicQuestion] = useState(() => question.public_question ?? publicQuestionText(question.question));
  const [answer, setAnswer] = useState(draft.text);
  const [subject, setSubject] = useState(() => questionReplySubject(question));
  const [send, setSend] = useState(Boolean(question.asker_email));

  const email = question.asker_email ? question.asker_email.trim().toLowerCase() : null;
  const emailOn = Boolean(email) && send;
  const check = questionCheck(question, draft, { publicText: publicQuestion, knowledgeUnavailable });
  const emailPreview = questionEmailPreview({ question, publicQuestion, answer, subject, send: emailOn });
  const blocked = check.privacyBlocked || (emailOn && !emailPreview.ready);
  const primaryLabel = emailOn ? 'Approve, send and publish' : 'Approve and publish';
  const gap = check.knowledgeGap;
  const knowledgeDown = Boolean(knowledgeUnavailable);

  const sourceLine = draft.knowledgeCovered
    ? <>Built from approved Knowledge: <strong>{draft.knowledgeSources.join(', ')}</strong>{draft.pastSource ? ' and an earlier approved answer' : ''}.</>
    : draft.pastSource
      ? 'Built from an earlier approved answer. No approved Knowledge document covers this yet.'
      : 'No approved Knowledge or earlier approved answer matched. The text below is only a holding draft.';

  return <DialogShell id="question-review" titleId="question-review-title" eyebrow="Waiting on you"
    title="Review question" wide onClose={onClose}
    meta={<><AskerLink name={question.asker_name} email={question.asker_email} preview={preview} /> · {questionCategories[question.category]}</>}>
    <QuestionNotice notice={notice} sample={preview} />

    <section className={styles.customerQuestion} aria-labelledby="review-customer-title">
      <p className="eyebrow" id="review-customer-title">Customer question</p>
      <p className={styles.originalQuestion}>{question.question}</p>
      <div className={styles.questionMeta}>
        <span><strong><AskerLink name={question.asker_name} email={question.asker_email} preview={preview} /></strong></span>
        <span>{questionSources[question.source]}</span>
        <span>{questionDate(question.created_at, today)}</span>
        {email && <span><Mail size={12} aria-hidden /> {email}</span>}
      </div>
    </section>

    <section className={styles.needs} aria-labelledby="review-needs-title">
      <h3 id="review-needs-title">What this needs</h3>
      <p className={styles.nextStep}><ArrowRight size={14} aria-hidden /><span><strong>Next step:</strong> {check.nextStep}</span></p>
      <ul className={styles.needList}>
        {check.needs.map((need) => <li key={need.key} data-tone={need.tone}>
          <span className={styles.needIcon}><NeedIcon need={need} /></span>
          <span><strong>{need.label}.</strong> {need.detail}</span>
        </li>)}
      </ul>
    </section>

    <form action={answerAction} className={styles.reviewForm}>
      <input type="hidden" name="origin" value={origin} />
      <input type="hidden" name="question" value={question.id} />

      <section className={styles.draftBlock} aria-labelledby="review-draft-label">
        <div className={styles.draftHead}>
          <div className={styles.draftTitle}>
            <p className="eyebrow" id="review-draft-label">Suggested draft</p>
            <span className="question-draft-badge">Not sent</span>
          </div>
          {answer !== draft.text && <button type="button" className={styles.linkButton} onClick={() => setAnswer(draft.text)}>
            <Sparkles size={13} aria-hidden /> Use suggested wording
          </button>}
        </div>
        <p className={styles.sourceLine}>{sourceLine}</p>
        {draft.evidence.length > 0
          ? <ul className={styles.evidenceList} aria-label="Sources for the suggested wording">
            {draft.evidence.map((source, index) => <li key={`${source.kind}-${index}`}>
              <div className={styles.evidenceHead}>
                <span className={styles.evidenceKind} data-kind={source.kind}>
                  {source.kind === 'knowledge' ? 'Approved Knowledge' : 'Earlier approved answer'}
                </span>
                {source.kind === 'knowledge' && <strong>{source.label}</strong>}
                {source.kind === 'knowledge' && source.meta && <span className={styles.evidenceMeta}>{source.meta}</span>}
              </div>
              {source.kind === 'past_answer' && source.question
                && <p className={styles.evidenceQuestion}>From the earlier question: “{source.question}”</p>}
              <blockquote className={styles.evidenceQuote}>{source.detail}</blockquote>
            </li>)}
          </ul>
          : <p className={styles.noEvidence}>Nothing matched. Write the answer in your own words before publishing; nothing has been sent.</p>}
      </section>

      <section className={styles.fieldGroup}>
        <label htmlFor="review-public-question">Public question (shown on /answers)</label>
        <input id="review-public-question" name="public_question" value={publicQuestion} required maxLength={1000}
          onChange={(event) => setPublicQuestion(event.target.value)}
          aria-invalid={check.privacyBlocked || answerState.field === 'public_question' || undefined}
          aria-describedby="review-question-help review-privacy-state" />
        <p id="review-question-help" className={styles.helper}>Edit the wording visitors see. Remove names or private details.</p>
        <p id="review-privacy-state" className={styles.privacyLine}
          data-tone={check.privacyBlocked ? 'warn' : check.emailStripped ? 'check' : 'ok'}
          role={check.privacyBlocked ? 'alert' : undefined}>
          {check.privacyBlocked
            ? <><ShieldAlert size={14} aria-hidden /> Privacy check failed. Remove the email address from the public question.</>
            : check.emailStripped
              ? <><ShieldCheck size={14} aria-hidden /> Privacy check: the email address in the original question was removed from the public wording. Check it reads well.</>
              : <><ShieldCheck size={14} aria-hidden /> Privacy check passed. No email address appears in the public question.</>}
        </p>
      </section>

      <section className={styles.fieldGroup}>
        <label htmlFor="review-answer">{emailOn ? 'Public answer and email body' : 'Public answer'}</label>
        <textarea id="review-answer" name="answer" value={answer} required maxLength={4000} rows={9}
          onChange={(event) => setAnswer(event.target.value)}
          aria-invalid={answerState.field === 'answer' || undefined}
          aria-describedby="review-answer-help" />
        <p id="review-answer-help" className={styles.helper}>
          {emailOn ? 'This exact text is published on /answers and queued as the email body.'
            : 'This text is published on /answers. No email will be sent.'}
        </p>
      </section>

      {email ? <section className={styles.emailBlock} aria-labelledby="review-email-label">
        <div className={styles.emailHead}>
          <h3 id="review-email-label">Customer email</h3>
          <label className={`checkbox ${styles.sendCheck}`}>
            <input type="checkbox" name="send" value="yes" checked={send}
              onChange={(event) => setSend(event.target.checked)} />
            <span>Email this answer to <strong>{email}</strong></span>
          </label>
        </div>
        <label htmlFor="review-subject">Email subject</label>
        <input id="review-subject" name="subject" value={subject} maxLength={160}
          onChange={(event) => setSubject(event.target.value)}
          aria-invalid={answerState.field === 'subject' || undefined} />
        <div className={styles.emailPreview} data-ready={emailOn && emailPreview.ready ? 'yes' : 'no'}>
          <div className={styles.emailPreviewHead}>
            <p className="eyebrow">{emailOn ? 'Exact email that will be queued' : 'Email preview (not queued)'}</p>
            {emailOn && emailPreview.ready
              && <span className={styles.pill} data-tone="check"><MailCheck size={12} aria-hidden /> Ready to queue</span>}
          </div>
          <dl className={styles.emailMeta}>
            <div><dt>To</dt><dd>{email}</dd></div>
            <div><dt>Subject</dt><dd>{emailPreview.subject || '(add a subject)'}</dd></div>
          </dl>
          <pre className={styles.emailBody} tabIndex={0} aria-label="Exact email message">
            {emailPreview.body || '(write the answer to preview the email)'}
          </pre>
          {emailOn && emailPreview.reason && <p className={styles.warn} role="status">{emailPreview.reason}</p>}
          {!emailOn && <p className={styles.helper}>Email is turned off. The answer is published on /answers only.</p>}
        </div>
      </section> : <p className={styles.emailNone}>
        <Mail size={14} aria-hidden /> No email address is on record. This answer is only published on /answers.
      </p>}

      {answerState.error && <p role="alert" className={`notice ${styles.notice}`}>{answerState.error}</p>}

      <div className={styles.publishBar}>
        <button className={`button question-approve ${styles.primaryButton}`} disabled={answerPending || blocked}>
          <Send size={15} aria-hidden /> {answerPending ? 'Saving…' : primaryLabel}
        </button>
        <span>{emailOn
          ? 'Publishes immediately and queues the exact email above. Nothing sends until you approve.'
          : 'Publishes immediately on the public answers page.'}</span>
      </div>
    </form>

    {knowledgeDown ? <section className={`${styles.gapBox} ${styles.gapInfo}`} aria-labelledby="review-gap-title">
      <h3 id="review-gap-title"><CircleAlert size={15} aria-hidden /> Approved Knowledge could not be loaded</h3>
      <p>Source details and the Knowledge gap check may be incomplete. Refresh the page to try again.</p>
      <Link className="text-link" href="/knowledge?panel=ask#knowledge-writer">Open Knowledge <ArrowRight size={12} aria-hidden /></Link>
    </section> : gap ? <section className={styles.gapBox} aria-labelledby="review-gap-title">
      <h3 id="review-gap-title"><BookOpen size={15} aria-hidden /> Approved Knowledge does not cover this question</h3>
      <p>{draft.pastSource
        ? 'Only an earlier approved answer matched. Add a Knowledge document so the team can reuse the answer with confidence.'
        : 'No approved Knowledge document matches. Write the answer yourself, or ask Iris to draft a document for your review.'}</p>
      <div className={styles.gapActions}>
        <Link className="text-link" href="/knowledge?panel=ask#knowledge-writer">Open Knowledge <ArrowRight size={12} aria-hidden /></Link>
        {preview
          ? <span className={styles.sampleNote}>Iris requests are turned off in the sample workspace.</span>
          : <form action={knowledgeAction} className={styles.inlineForm}>
            <input type="hidden" name="origin" value={origin} />
            <input type="hidden" name="question" value={question.id} />
            <button className="button secondary" disabled={knowledgePending}>
              <Sparkles size={14} aria-hidden /> {knowledgePending ? 'Asking Iris…' : 'Ask Iris to draft a document'}
            </button>
          </form>}
      </div>
      {knowledgeState.error && <p role="alert" className={`notice ${styles.notice}`}>{knowledgeState.error}</p>}
      <p className={styles.smallNote}>Iris drafts a document for your approval. Nobody uses it until you approve it in Knowledge.</p>
    </section> : null}

    <details className={styles.skipBox}>
      <summary>No answer needed</summary>
      <p>Close this question without publishing it. It leaves the waiting list and is not shown on /answers.</p>
      <form action={skipQuestion} className={styles.inlineForm}>
        <input type="hidden" name="origin" value={origin} />
        <input type="hidden" name="question" value={question.id} />
        <button className="button secondary"><SkipForward size={14} aria-hidden /> Close question without publishing</button>
      </form>
    </details>
  </DialogShell>;
}

