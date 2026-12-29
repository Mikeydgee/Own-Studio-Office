import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  ArrowRight, Check, CircleHelp, Globe2, Inbox, Mail, MailCheck, MessageCircle, Plus, Send, SkipForward, Sparkles
} from 'lucide-react';
import {
  answeredThisMonth, emailedThisMonth, questionCategories, questionDate, questionReplySubject,
  questionReplyText, questionSources, type AnswerDraft, type StudioQuestion
} from '../../lib/questions';
import { customerHref } from '../../lib/customer';
import { addQuestion, answerQuestion, skipQuestion } from './actions';

const notices: Record<string, string> = {
  emailed: 'Answer published and the reply is in the approved email queue. The question has left your waiting list.',
  published: 'Answer published. The customer was not emailed.',
  'no-email': 'Answer published. No email address was given, so no email was queued.',
  answered: 'Answer published. The question has left your waiting list and is on the public answers page.',
  skipped: 'Question closed. It has left your waiting list and was not published.',
  added: 'Question added to the waiting list. A suggested answer is ready below.',
  invalid: 'Check the question, the answer and the email subject. Public wording cannot contain an email address.',
  failed: 'That change could not be saved. Refresh and try again.'
};

const alertNotices = new Set(['invalid', 'failed']);

function Notice({ notice, sample }: { notice?: string; sample?: boolean }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  return <p role={alertNotices.has(notice) ? 'alert' : 'status'} className="notice question-notice">
    {notices[notice]}{sample && notice === 'emailed' ? ' In the sample workspace, no real email leaves the Desk.' : ''}
  </p>;
}

function WaitingCard({ question, draft, today, origin }: {
  question: StudioQuestion; draft: AnswerDraft; today: string; origin: 'questions' | 'preview';
}) {
  const publicText = question.public_question ?? question.question;
  const asker = question.asker_name || 'A customer';
  const email = question.asker_email;
  const subject = questionReplySubject(question);
  return <article className="question-card question-waiting-card">
    <div className="question-question">
      <div className="question-tags">
        <span className="question-category">{questionCategories[question.category]}</span>
        <span className="question-waiting"><span aria-hidden /> Waiting on you</span>
      </div>
      <h3>{question.question}</h3>
      <p className="question-asker">
        <strong><Link className="customer-link" href={customerHref(asker, email, origin === 'preview')}>{asker}</Link></strong> asked by {questionSources[question.source].toLowerCase()} · {questionDate(question.created_at, today)}
      </p>
      {question.asker_email && <p className="question-contact"><Mail size={13} aria-hidden /> <a href={`mailto:${question.asker_email}`}>{question.asker_email}</a></p>}
      <div className="question-draft-note">
        <Sparkles size={15} aria-hidden />
        <p><strong>A suggested reply is ready.</strong> It uses only approved studio words. Read it, change anything that is not right, then approve. {email ? 'The same words can go to the customer by email.' : 'Add an email address if the customer should receive a reply.'}</p>
      </div>
    </div>

    <div className="question-draft">
      <div className="question-draft-head">
        <span className="eyebrow">Draft answer</span>
        <span className="question-draft-badge">Not sent</span>
      </div>
      <p className="question-sources">
        {draft.matched
          ? <>Based on {draft.sources.join(' and ')}.</>
          : 'No approved match yet. Write the answer in your own words before publishing.'}
      </p>
      <form action={answerQuestion} className="stack question-form">
        <input type="hidden" name="origin" value={origin} />
        <input type="hidden" name="question" value={question.id} />
        <label>Question shown in public
          <input name="public_question" defaultValue={publicText} required maxLength={1000} />
          <small>Shorten it or remove a name if you need to. This is the wording visitors see.</small>
        </label>
        {email ? <div className="question-reply">
          <p className="question-reply-to"><Mail size={13} aria-hidden /> To <strong>{email}</strong></p>
          <label>Email subject<input name="subject" defaultValue={subject} maxLength={160} /></label>
          <label className="checkbox"><input name="send" type="checkbox" value="yes" defaultChecked /> Email this answer to {asker}</label>
          <small>The exact answer below is the email body. It joins the approved email queue.</small>
        </div> : <p className="question-reply question-reply-none"><Mail size={13} aria-hidden /> No email address. This answer will only be public.</p>}
        <label>{email ? 'Answer and email body' : 'Answer'}
          <textarea name="answer" defaultValue={draft.text} required maxLength={4000} rows={8} />
        </label>
        <div className="question-publish">
          <button className="button question-approve"><Send size={15} aria-hidden /> {email ? 'Approve, send and publish' : 'Approve and publish'}</button>
          <span>{email ? 'The customer email and the public answer use the same words. Nothing sends until you approve.' : 'Goes on the public answers page straight away.'}</span>
        </div>
      </form>
      <form action={skipQuestion} className="question-skip-form">
        <input type="hidden" name="origin" value={origin} />
        <input type="hidden" name="question" value={question.id} />
        <button className="quiet question-skip"><SkipForward size={14} aria-hidden /> No answer needed</button>
        <span>Closes the question without publishing it.</span>
      </form>
    </div>
  </article>;
}

function AnsweredCard({ question, today, preview }: { question: StudioQuestion; today: string; preview?: boolean }) {
  const text = question.public_question ?? question.question;
  const reply = questionReplyText(question);
  return <article className="question-card question-answered">
    <div className="question-answered-top">
      <span className="question-category">{questionCategories[question.category]}</span>
      <span className="question-public-tag"><Globe2 size={12} aria-hidden /> Public</span>
    </div>
    <h3>{text}</h3>
    <p className="question-answer">{question.answer}</p>
    <div className="question-answered-foot">
      <span>Answered {questionDate(question.answered_at ?? question.updated_at, today)}</span>
      {question.asker_name && <Link className="customer-link" href={customerHref(question.asker_name, question.asker_email, preview)}>{question.asker_name}</Link>}
      <span className="question-reply-state" data-reply={question.reply_status ?? 'not_sent'}>
        <MailCheck size={13} aria-hidden /> {reply}
      </span>
      <Link className="text-link" href={`/answers?q=${encodeURIComponent(text.slice(0, 80))}`}>See it on the public page <ArrowRight size={13} aria-hidden /></Link>
    </div>
  </article>;
}

export function QuestionsView({ questions, drafts, today, notice, origin, unavailable, owner = false }: {
  questions: StudioQuestion[]; drafts: Record<string, AnswerDraft>; today: string; notice?: string;
  origin: 'questions' | 'preview'; unavailable?: boolean; owner?: boolean;
}) {
  const waiting = questions.filter((question) => question.status === 'waiting')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const answered = questions.filter((question) => question.status === 'answered')
    .sort((a, b) => (b.answered_at ?? b.updated_at).localeCompare(a.answered_at ?? a.updated_at));

  return <>
    <header className="page-heading questions-heading">
      <div>
        <p className="eyebrow">Customer care</p>
        <h1>Questions<span className="period" aria-hidden="true" /></h1>
        <p>Every question a customer has asked, in one place. The studio writes a suggested reply from what you already say about the work. You check it, then publish. When the customer left an email address, the same answer goes into the approved email queue.</p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href="/answers" target="_blank" rel="noreferrer">
          <Globe2 size={16} aria-hidden /> View public answers
        </Link>
                  <a className="button" href="#add-question"><Plus size={16} aria-hidden /> Add a question</a>
      </div>
    </header>
    {origin !== 'preview' && <SectionTabs section="clients" active="questions" owner={owner} />}

    <Notice notice={notice} sample={origin === 'preview'} />
    {unavailable && <p role="alert" className="notice">Questions could not be loaded. Refresh to try again.</p>}

    <dl className="growth-figures questions-figures">
      <div className="growth-figure" data-tone={waiting.length ? 'lost' : undefined}>
        <dt>Waiting on you</dt>
        <dd>{waiting.length}</dd>
        <small>{waiting.length ? 'Answer these when you have a moment' : 'Every customer has an answer'}</small>
      </div>
      <div className="growth-figure" data-tone="won">
        <dt>Answered this month</dt>
        <dd>{answeredThisMonth(questions, today)}</dd>
        <small>{answered.length} public {answered.length === 1 ? 'answer' : 'answers'} in total</small>
      </div>
      <div className="growth-figure">
        <dt>Emailed this month</dt>
        <dd>{emailedThisMonth(questions, today)}</dd>
        <small>Replies sent through the approved queue</small>
      </div>
    </dl>

    <section className="panel questions-panel" aria-labelledby="waiting-title" id="waiting">
      <div className="panel-heading">
        <div><p className="eyebrow">Needs you</p><h2 id="waiting-title">Waiting for an answer</h2></div>
        <span className="question-count-pill">{waiting.length}</span>
      </div>
      <div className="questions-panel-body">
        {waiting.length
          ? <div className="questions-waiting-list">{waiting.map((question) => <WaitingCard key={question.id}
            question={question} draft={drafts[question.id] ?? { text: '', sources: [], matched: false }}
            today={today} origin={origin} />)}</div>
          : <div className="questions-empty">
            <span className="questions-empty-icon"><Check size={22} aria-hidden /></span>
            <div><h3>Nothing is waiting.</h3><p>Every customer has an answer. New questions will appear here with a suggested reply.</p></div>
          </div>}
      </div>
    </section>

    <details className="question-add" id="add-question">
      <summary><Plus size={17} aria-hidden /> Add a question someone asked you</summary>
      <p className="question-add-note">Use this for a question that came by email, phone or in person. It joins the waiting list and gets a suggested reply. The customer’s email stays private.</p>
      <form action={addQuestion} className="stack">
        <input type="hidden" name="origin" value={origin} />
        <label>What did they ask?<textarea name="question" required maxLength={1000} rows={3}
          placeholder="Do you charge for the first consultation?" /></label>
        <div className="form-grid">
          <label>Who asked<input name="asker_name" maxLength={120} placeholder="Alex Sample" /></label>
          <label>Email (kept private)<input name="asker_email" type="email" maxLength={254} placeholder="alex@example.com" /></label>
          <label>How it came in<select name="source" defaultValue="email">
            {Object.entries(questionSources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <p className="question-privacy-note"><CircleHelp size={14} aria-hidden /> The topic is chosen for you. You can edit the public wording before it is published. Never put a customer’s email in the public question.</p>
        <button className="button secondary">Add to waiting list</button>
      </form>
    </details>

    <section className="panel questions-panel" aria-labelledby="answered-title" id="answered">
      <div className="panel-heading">
        <div><p className="eyebrow">Public answers</p><h2 id="answered-title">Already answered</h2></div>
        <Link className="text-link" href="/answers" target="_blank" rel="noreferrer">Open the public page <ArrowRight size={13} aria-hidden /></Link>
      </div>
      <div className="questions-panel-body">
        {answered.length
          ? <div className="question-answered-list">{answered.map((question) => <AnsweredCard key={question.id}
            question={question} today={today} preview={origin === 'preview'} />)}</div>
          : <div className="questions-empty">
            <span className="questions-empty-icon"><MessageCircle size={22} aria-hidden /></span>
            <div><h3>No public answers yet.</h3><p>Approve your first answer and it will appear here, and on the public answers page.</p></div>
          </div>}
      </div>
    </section>

    <p className="question-footnote"><Inbox size={14} aria-hidden /> Only approved answers are public. Emails, names and your private notes never appear on the answers page.</p>
  </>;
}
