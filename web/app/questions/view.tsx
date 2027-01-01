'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  ArrowRight, BookOpen, Check, CircleHelp, ExternalLink, Globe2, Inbox, Mail, MailCheck,
  MessageCircle, Plus, Send, ShieldAlert, ShieldCheck, Sparkles
} from 'lucide-react';
import {
  answeredThisMonth, emailedThisMonth, questionCategories, questionCheck, questionDate, questionSources,
  replyStateView, publicAnswerHref, type AnswerDraft, type QuestionNeed, type StudioQuestion
} from '../../lib/questions';
import { AddQuestionDialog } from './add-dialog';
import { AnsweredDialog } from './answered-dialog';
import { AskerLink } from './asker-link';
import { DialogShell } from './dialog-shell';
import { QuestionNotice } from './notice';
import { ReviewDialog } from './review-dialog';
import styles from './questions.module.css';

const emptyDraft: AnswerDraft = {
  text: '', sources: [], matched: false, evidence: [], knowledgeCovered: false, knowledgeSources: [], pastSource: null
};

const uuidPattern = /^[\da-f-]{36}$/i;

function NeedIcon({ need }: { need: QuestionNeed }) {
  if (need.key === 'wording') return <Sparkles size={11} aria-hidden />;
  if (need.key === 'privacy') {
    return need.tone === 'warn' ? <ShieldAlert size={11} aria-hidden /> : <ShieldCheck size={11} aria-hidden />;
  }
  if (need.key === 'email') return <Mail size={11} aria-hidden />;
  return <BookOpen size={11} aria-hidden />;
}

function shortNeedLabel(need: QuestionNeed) {
  if (need.key === 'privacy') {
    return need.tone === 'warn' ? 'Privacy check failed' : need.tone === 'check' ? 'Privacy check' : 'Privacy passed';
  }
  if (need.key === 'email') return need.tone === 'info' && need.label === 'Public answer only' ? 'Public answer only' : 'Email reply ready';
  if (need.key === 'knowledge') return 'Knowledge gap';
  return need.label;
}

function replyTone(status: string) {
  if (status === 'sent') return 'ok';
  if (status === 'queued') return 'check';
  if (status === 'attention') return 'warn';
  return 'muted';
}

export function QuestionsView({ questions, drafts, today, notice, origin, unavailable, knowledgeUnavailable, openQuestion, addOpen, owner = false }: {
  questions: StudioQuestion[]; drafts: Record<string, AnswerDraft>; today: string; notice?: string;
  origin: 'questions' | 'preview'; unavailable?: boolean; knowledgeUnavailable?: boolean;
  openQuestion?: string; addOpen?: boolean; owner?: boolean;
}) {
  const preview = origin === 'preview';
  const [openId, setOpenId] = useState<string | null>(openQuestion ?? null);
  const [adding, setAdding] = useState(Boolean(addOpen));

  useEffect(() => { setOpenId(openQuestion ?? null); }, [openQuestion]);
  useEffect(() => { setAdding(Boolean(addOpen)); }, [addOpen]);

  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const question = params.get('question');
      setOpenId(question && uuidPattern.test(question) ? question : null);
      setAdding(params.get('add') === '1');
    };
    if (openQuestion === undefined && addOpen === undefined) syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [openQuestion, addOpen]);

  function changeUrl(changes: { question?: string | null; add?: boolean }, mode: 'push' | 'replace') {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if ('question' in changes) {
      if (changes.question) params.set('question', changes.question); else params.delete('question');
    }
    if ('add' in changes) {
      if (changes.add) params.set('add', '1'); else params.delete('add');
    }
    const query = params.toString();
    const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    if (mode === 'push') window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
  }

  const openQuestionDialog = (id: string) => {
    changeUrl({ question: id, add: false }, 'push');
    setAdding(false);
    setOpenId(id);
  };
  const openAddDialog = () => {
    changeUrl({ add: true, question: null }, 'push');
    setOpenId(null);
    setAdding(true);
  };
  const closeDialog = () => {
    changeUrl({ question: null, add: false }, 'replace');
    setOpenId(null);
    setAdding(false);
  };

  const waiting = questions.filter((question) => question.status === 'waiting')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const answered = questions.filter((question) => question.status === 'answered')
    .sort((a, b) => (b.answered_at ?? b.updated_at).localeCompare(a.answered_at ?? a.updated_at));
  const skipped = questions.filter((question) => question.status === 'skipped')
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const activeQuestion = openId ? questions.find((question) => question.id === openId) : undefined;
  const missingQuestion = Boolean(openId) && !activeQuestion;
  const showCount = (count: number) => (unavailable ? '—' : String(count));
  const emptyWaiting = unavailable ? 'Waiting questions could not be loaded. Refresh to try again.' : 'Every customer has an answer. New questions will appear here with a suggested reply.';
  const emptyAnswered = unavailable ? 'Public answers could not be loaded from the Desk.' : 'Approve your first answer and it will appear here, and on the public answers page.';

  return <>
    <header className="page-heading questions-heading">
      <div>
        <p className="eyebrow">Owner only · Customer care</p>
        <h1>Questions<span className="period" aria-hidden="true" /></h1>
        <p>Every question a customer has asked, in one place. Suggested replies use only approved Knowledge and earlier approved answers. You check the wording and privacy, then publish. When the customer left an email address, the exact same answer goes into the approved email queue.</p>
      </div>
      <div className={`project-buttons ${styles.headActions}`}>
        <Link className="button secondary" href="/answers" target="_blank" rel="noreferrer">
          <Globe2 size={16} aria-hidden /> View public answers
        </Link>
        <button type="button" className="button" onClick={openAddDialog} aria-haspopup="dialog">
          <Plus size={16} aria-hidden /> Add a question
        </button>
      </div>
    </header>
    {origin !== 'preview' && <SectionTabs section="clients" active="questions" owner={owner} />}

    <QuestionNotice notice={notice} sample={preview} />
    {unavailable && <p role="alert" className={`notice ${styles.notice}`}>
      {questions.length
        ? 'Some question records could not be loaded. The lists below may be incomplete. Refresh to try again.'
        : 'Questions could not be loaded. Refresh to try again.'}
    </p>}
    {knowledgeUnavailable && <p role="status" className={`notice ${styles.notice}`}>
      Approved Knowledge could not be loaded, so source details and Knowledge gap checks may be incomplete.
    </p>}

    <dl className="growth-figures questions-figures">
      <div className="growth-figure" data-tone={!unavailable && waiting.length ? 'lost' : undefined}>
        <dt>Waiting on you</dt>
        <dd>{showCount(waiting.length)}</dd>
        <small>{unavailable ? 'Not loaded' : waiting.length ? 'Needs a wording check before publishing' : 'Every customer has an answer'}</small>
      </div>
      <div className="growth-figure" data-tone={!unavailable ? 'won' : undefined}>
        <dt>Answered this month</dt>
        <dd>{showCount(answeredThisMonth(questions, today))}</dd>
        <small>{showCount(answered.length)} public {answered.length === 1 ? 'answer' : 'answers'} in total</small>
      </div>
      <div className="growth-figure">
        <dt>Emailed this month</dt>
        <dd>{showCount(emailedThisMonth(questions, today))}</dd>
        <small>Replies followed through the approved email queue</small>
      </div>
    </dl>

    <section className="panel questions-panel" aria-labelledby="waiting-title" id="waiting">
      <div className="panel-heading">
        <div><p className="eyebrow">Needs you</p><h2 id="waiting-title">Waiting for an answer</h2></div>
        <span className="question-count-pill">{unavailable ? '—' : waiting.length}</span>
      </div>
      <div className="questions-panel-body">
        {waiting.length
          ? <div className="questions-waiting-list">{waiting.map((question) => {
            const draft = drafts[question.id] ?? emptyDraft;
            const check = questionCheck(question, draft, { knowledgeUnavailable });
            const pills = check.needs.filter((need) => need.key !== 'wording' || !draft.matched);
            return <article key={question.id} id={`question-${question.id}`} className={`question-card ${styles.waitingCard}`}>
              <div className={styles.waitHead}>
                <div className={styles.waitTitle}>
                  <div className="question-tags">
                    <span className="question-category">{questionCategories[question.category]}</span>
                    <span className="question-waiting"><span aria-hidden /> Waiting on you</span>
                  </div>
                  <h3>{question.question}</h3>
                  <p className={styles.waitMeta}>
                    <span><strong><AskerLink name={question.asker_name} email={question.asker_email} preview={preview} /></strong></span>
                    <span>asked by {questionSources[question.source].toLowerCase()}</span>
                    <span>{questionDate(question.created_at, today)}</span>
                    {question.asker_email && <span><Mail size={11} aria-hidden /> {question.asker_email}</span>}
                  </p>
                </div>
                <div className={styles.waitSide}>
                  <p className={styles.nextStep}><ArrowRight size={14} aria-hidden />
                    <span><strong>Next step:</strong> {check.nextStep}</span>
                  </p>
                  <div className={styles.chips} aria-label="What this question needs">
                    {pills.map((need) => <span key={need.key} className={styles.chip} data-tone={need.tone} title={need.detail}>
                      <NeedIcon need={need} /> {shortNeedLabel(need)}
                    </span>)}
                  </div>
                  <div className={styles.sideDraft}>
                    <div className={styles.sideDraftHead}>
                      <span className="eyebrow">Suggested reply</span>
                      <span className="question-draft-badge">Not sent</span>
                    </div>
                    <p className={styles.sideSource}>
                      {draft.matched ? <>Based on {draft.sources.join(' and ')}.</> : 'No approved match yet. Write the wording yourself before publishing.'}
                    </p>
                    <p className={styles.sideDraftText}>{draft.text || 'Open the question to write an answer.'}</p>
                  </div>
                  <div className={styles.sideActions}>
                    <button type="button" className={`button question-approve ${styles.primaryButton}`}
                      onClick={() => openQuestionDialog(question.id)} aria-haspopup="dialog">
                      <Send size={15} aria-hidden /> Review and approve
                    </button>
                  </div>
                </div>
              </div>
            </article>;
          })}</div>
          : <div className="questions-empty">
            <span className="questions-empty-icon"><Check size={22} aria-hidden /></span>
            <div><h3>{unavailable ? 'Waiting list not loaded.' : 'Nothing is waiting.'}</h3><p>{emptyWaiting}</p></div>
          </div>}
      </div>
    </section>

    <section className="panel questions-panel" aria-labelledby="answered-title" id="answered">
      <div className="panel-heading">
        <div><p className="eyebrow">Public answers</p><h2 id="answered-title">Already answered</h2></div>
        <Link className="text-link" href="/answers" target="_blank" rel="noreferrer">Open the public page <ArrowRight size={13} aria-hidden /></Link>
      </div>
      <div className="questions-panel-body">
        {answered.length
          ? <div className="question-answered-list">{answered.map((question) => {
            const text = question.public_question ?? question.question;
            const reply = replyStateView(question, today, preview);
            return <article key={question.id} id={`question-${question.id}`} className={`question-card ${styles.answeredCard}`}>
              <div className={styles.answeredHead}>
                <div className="question-tags">
                  <span className="question-category">{questionCategories[question.category]}</span>
                  <span className="question-public-tag"><Globe2 size={12} aria-hidden /> Public</span>
                  <span className={styles.replyPill} data-tone={replyTone(reply.status)}>
                    <MailCheck size={11} aria-hidden /> {reply.label}
                  </span>
                </div>
                <h3>{text}</h3>
              </div>
              <p className={`question-answer ${styles.answeredExcerpt}`}>{question.answer}</p>
              <div className={`question-answered-foot ${styles.answeredFoot}`}>
                <span>Answered {questionDate(question.answered_at ?? question.updated_at, today)}</span>
                {(question.asker_name || question.asker_email) && <AskerLink name={question.asker_name} email={question.asker_email} preview={preview} />}
              </div>
              <div className={styles.answeredActions}>
                <button type="button" className="button secondary" onClick={() => openQuestionDialog(question.id)} aria-haspopup="dialog">
                  Open answer
                </button>
                <Link className="text-link" href={publicAnswerHref(question.id)} target="_blank" rel="noreferrer">
                  See it on /answers <ExternalLink size={12} aria-hidden />
                </Link>
              </div>
            </article>;
          })}</div>
          : <div className="questions-empty">
            <span className="questions-empty-icon"><MessageCircle size={22} aria-hidden /></span>
            <div><h3>{unavailable ? 'Answers not loaded.' : 'No public answers yet.'}</h3><p>{emptyAnswered}</p></div>
          </div>}
      </div>
    </section>

    {skipped.length > 0 && <section className="panel questions-panel" aria-labelledby="skipped-title" id="closed">
      <div className="panel-heading">
        <div><p className="eyebrow">No answer needed</p><h2 id="skipped-title">Closed without an answer</h2></div>
        <span className="question-count-pill">{skipped.length}</span>
      </div>
      <div className="questions-panel-body">
        <div className={styles.skippedList}>{skipped.map((question) => <div key={question.id} id={`question-${question.id}`} className={styles.skippedRow}>
          <div className={styles.skippedText}>
            <strong>{question.question}</strong>
            <small>Closed {questionDate(question.updated_at, today)} · not published on /answers</small>
          </div>
          <button type="button" className="button secondary" onClick={() => openQuestionDialog(question.id)} aria-haspopup="dialog">
            View question
          </button>
        </div>)}</div>
      </div>
    </section>}

    <p className="question-footnote"><Inbox size={14} aria-hidden /> Only approved answers are public. Emails, names and private notes never appear on the answers page.</p>

    {activeQuestion?.status === 'waiting' && <ReviewDialog key={`review-${activeQuestion.id}`}
      question={activeQuestion} draft={drafts[activeQuestion.id] ?? emptyDraft} today={today} origin={origin}
      notice={notice} knowledgeUnavailable={knowledgeUnavailable} onClose={closeDialog} />}
    {activeQuestion && activeQuestion.status !== 'waiting' && <AnsweredDialog key={`answered-${activeQuestion.id}`}
      question={activeQuestion} today={today} origin={origin} notice={notice} onClose={closeDialog} />}
    {missingQuestion && <DialogShell id="question-missing" titleId="question-missing-title" eyebrow="Not found"
      title="Question not found" onClose={closeDialog}>
      <p className={styles.lead}><CircleHelp size={14} aria-hidden /> This question is no longer on the list. It may have been removed or the link is out of date.</p>
      <div className={styles.formActions}>
        <button type="button" className="button" onClick={closeDialog}>Back to questions</button>
      </div>
    </DialogShell>}
    {adding && <AddQuestionDialog origin={origin} onClose={closeDialog} />}
  </>;
}
