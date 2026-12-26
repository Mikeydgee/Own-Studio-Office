'use client';

import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import {
  DAYBOOK_BOOKINGS, DAYBOOK_CLIENTS, DAYBOOK_ENQUIRIES, DAYBOOK_FOLLOWUPS, DAYBOOK_QUESTIONS,
  type CustomerQuestion, type NeedLink, type NeedOutcome, type Resolution
} from './data';
import type { DaybookRoute } from './routes';
import { PageHead, SectionTabs } from './ui';

function clientTone(status: string) {
  if (status === 'Active client') return 'done';
  if (status === 'Proposal out') return 'progress';
  return 'attention';
}

export function ClientsView({ tab, item, resolved, drafts, onTab, onSelect, onDraft, onResolve, onUndo, onNavigate }: {
  tab: string;
  item: string | null;
  resolved: Record<string, Resolution>;
  drafts: Record<string, string>;
  onTab: (tab: string) => void;
  onSelect: (id: string) => void;
  onDraft: (id: string, value: string) => void;
  onResolve: (id: string, outcome: NeedOutcome, note?: string) => void;
  onUndo: (id: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const [localAnswers, setLocalAnswers] = useState<Record<string, string>>(() => Object.fromEntries(
    DAYBOOK_QUESTIONS.filter((question) => !question.needId).map((question) => [question.id, question.draft])
  ));
  const [localPublished, setLocalPublished] = useState<Record<string, boolean>>({});
  const [doneFollowups, setDoneFollowups] = useState<Record<string, boolean>>({});

  const selectedClient = DAYBOOK_CLIENTS.find((client) => client.id === item) ?? DAYBOOK_CLIENTS[0];
  const selectedQuestion = DAYBOOK_QUESTIONS.find((question) => question.id === item) ?? DAYBOOK_QUESTIONS[0];

  const selectClient = (id: string) => {
    onSelect(id);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 980px)').matches) {
      window.setTimeout(() => {
        document.getElementById('client-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const questionStatus = (question: CustomerQuestion) => {
    if (question.needId) {
      const outcome = resolved[question.needId]?.outcome;
      return outcome === 'approved' ? 'published' : outcome === 'changes' ? 'changes' : 'waiting';
    }
    return localPublished[question.id] ? 'published' : 'waiting';
  };
  const questionDraft = (question: CustomerQuestion) => question.needId
    ? (drafts[question.needId] ?? question.draft)
    : (localAnswers[question.id] ?? question.draft);
  const setQuestionDraft = (question: CustomerQuestion, value: string) => {
    if (question.needId) onDraft(question.needId, value);
    else setLocalAnswers((current) => ({ ...current, [question.id]: value }));
  };
  const publishQuestion = (question: CustomerQuestion) => {
    if (question.needId) onResolve(question.needId, 'approved');
    else setLocalPublished((current) => ({ ...current, [question.id]: true }));
  };
  const undoQuestion = (question: CustomerQuestion) => {
    if (question.needId) onUndo(question.needId);
    else setLocalPublished((current) => { const next = { ...current }; delete next[question.id]; return next; });
  };
  const nextQuestion = DAYBOOK_QUESTIONS.find((question) => question.id !== selectedQuestion.id && questionStatus(question) === 'waiting');
  const selectedQuestionStatus = questionStatus(selectedQuestion);
  const selectedNeedQuestion = selectedQuestion.needId
    ? { approval: selectedQuestion.needId === 'need-question' ? resolved['need-question'] : undefined }
    : undefined;

  return <div className="db-clients">
    <PageHead eyebrow="Studio relationships" title="Clients" lede="One clear story for every client, from the first hello to the final thank-you." />
    <SectionTabs view="clients" active={tab} onChange={onTab} />

    {tab === 'clients' && <div className="db-split-grid db-clients-grid">
      <section className="db-client-list" aria-label="Clients">
        {DAYBOOK_CLIENTS.map((client) => <button
          key={client.id}
          type="button"
          className="db-client-pick"
          data-selected={selectedClient.id === client.id || undefined}
          aria-current={selectedClient.id === client.id ? 'true' : undefined}
          onClick={() => selectClient(client.id)}
        >
          <span className="db-client-pick-top">
            <strong>{client.name}</strong>
            <span className="db-pill" data-tone={clientTone(client.status)}>{client.status}</span>
          </span>
          <small>{client.type} · {client.location}</small>
          <small>Last touch {client.lastTouch}</small>
        </button>)}
      </section>

      <article className="db-panel db-client-detail" id="client-detail" aria-label={`${selectedClient.name} timeline`}>
        <header className="db-client-head">
          <div>
            <p className="db-eyebrow">{selectedClient.type} · {selectedClient.location}</p>
            <h3>{selectedClient.name}<span className="db-period" aria-hidden="true" /></h3>
          </div>
          <span className="db-pill" data-tone={clientTone(selectedClient.status)}>{selectedClient.status}</span>
        </header>
        <div className="db-client-contact">
          <span>{selectedClient.email}</span>
          <span>{selectedClient.phone}</span>
        </div>
        {selectedClient.projectId && <p className="db-review-more db-client-project-link">
          <button type="button" className="db-link" onClick={() => onNavigate({ view: 'projects', tab: 'all', item: selectedClient.projectId })}>
            Open project <ArrowRight size={14} aria-hidden="true" />
          </button>
        </p>}
        <ol className="db-timeline">
          {selectedClient.timeline.map((entry) => <li key={`${entry.date}-${entry.title}`}>
            <time>{entry.date}</time>
            <span className="db-timeline-dot" aria-hidden="true" />
            <div className="db-timeline-body">
              <span className="db-timeline-tag">{entry.tag}</span>
              <h4>{entry.title}</h4>
              <p>{entry.body}</p>
              {entry.link && <button type="button" className="db-link" onClick={() => onNavigate(entry.link as NeedLink)}>
                {entry.link.label} <ArrowRight size={14} aria-hidden="true" />
              </button>}
            </div>
          </li>)}
        </ol>
      </article>
    </div>}

    {tab === 'enquiries' && <section className="db-list-section" aria-labelledby="enquiries-title">
      <div className="db-section-head">
        <h2 id="enquiries-title">Enquiries<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">New and open</span>
      </div>
      <p className="db-section-lede">Everything that came in through the website, a referral or a direct message.</p>
      <ul className="db-enquiry-list">
        {DAYBOOK_ENQUIRIES.map((enquiry) => <li key={enquiry.id} className="db-enquiry-row">
          <div className="db-enquiry-main">
            <span className="db-need-kind">{enquiry.type} · {enquiry.received}</span>
            <strong>{enquiry.name}</strong>
            <p>{enquiry.summary}</p>
          </div>
          <span className="db-pill" data-tone={enquiry.status === 'New' || enquiry.status === 'Question waiting' ? 'attention' : 'progress'}>{enquiry.status}</span>
          {enquiry.clientId
            ? <button type="button" className="db-btn db-btn--ghost" onClick={() => onNavigate({ view: 'clients', tab: 'clients', item: enquiry.clientId })}>
              Open timeline <ArrowRight size={15} aria-hidden="true" />
            </button>
            : enquiry.questionId
              ? <button type="button" className="db-btn db-btn--ghost" onClick={() => onNavigate({ view: 'clients', tab: 'questions', item: enquiry.questionId })}>
                Open question <ArrowRight size={15} aria-hidden="true" />
              </button>
              : null}
        </li>)}
      </ul>
    </section>}

    {tab === 'questions' && <div className="db-split-grid db-questions-grid">
      <section className="db-question-list" aria-label="Customer questions">
        {DAYBOOK_QUESTIONS.map((question) => {
          const status = questionStatus(question);
          return <button
            key={question.id}
            type="button"
            className="db-question-pick"
            data-selected={selectedQuestion.id === question.id || undefined}
            aria-current={selectedQuestion.id === question.id ? 'true' : undefined}
            onClick={() => onSelect(question.id)}
          >
            <span className="db-need-kind">{question.category}<span aria-hidden="true"> · </span>{question.name}</span>
            <strong>{question.question}</strong>
            <small>{question.asked}</small>
            <span className="db-pill" data-tone={status === 'published' ? 'done' : status === 'changes' ? 'attention' : 'attention'}>
              {status === 'published' ? 'Published' : status === 'changes' ? 'Sent back' : 'Waiting'}
            </span>
          </button>;
        })}
      </section>

      <article className="db-panel db-review-card db-question-panel" aria-label="Answer a customer question">
        <header className="db-review-head">
          <div className="db-review-top">
            <span className="db-tag">Customer question</span>
            <span className="db-review-context">{selectedQuestion.context}</span>
            <span className="db-pill" data-tone={selectedQuestionStatus === 'published' ? 'done' : 'attention'}>
              {selectedQuestionStatus === 'published' ? 'Published' : selectedQuestionStatus === 'changes' ? 'Sent back' : 'Waiting'}
            </span>
          </div>
          <h3>{selectedQuestion.question}<span className="db-period" aria-hidden="true" /></h3>
          <p className="db-review-byline">{selectedQuestion.name} <span aria-hidden="true">·</span> {selectedQuestion.asked}</p>
        </header>

        {selectedQuestionStatus === 'waiting' ? <>
          <div className="db-review-body">
            <p className="db-why">Answer in plain English. Your answer appears on the public questions page and goes to {selectedQuestion.name} by email.</p>
            <div className="db-draft">
              <div className="db-draft-head">
                <label htmlFor={`question-draft-${selectedQuestion.id}`}>Suggested answer</label>
                <span className="db-draft-to">Public</span>
              </div>
              <textarea
                id={`question-draft-${selectedQuestion.id}`}
                value={questionDraft(selectedQuestion)}
                onChange={(event) => setQuestionDraft(selectedQuestion, event.target.value)}
                rows={6}
                spellCheck
              />
              <p className="db-draft-hint">Check the words before you publish. You can edit any part of the answer.</p>
            </div>
          </div>
          <footer className="db-actionbar">
            <button
              type="button"
              className="db-btn db-btn--primary"
              disabled={!questionDraft(selectedQuestion).trim()}
              onClick={() => publishQuestion(selectedQuestion)}
            >Publish answer</button>
          </footer>
        </> : <>
          <div className="db-review-body db-resolved">
            <span className="db-resolved-mark" aria-hidden="true"><Check size={24} strokeWidth={1.8} /></span>
            <p className="db-resolved-kicker">{selectedQuestionStatus === 'published' ? 'Done and moving' : 'Back to the team'}</p>
            <h4>{selectedQuestionStatus === 'published' ? 'Answer approved' : 'Answer sent back'}<span className="db-period" aria-hidden="true" /></h4>
            <p className="db-resolved-text">
              {selectedQuestionStatus === 'published'
                ? selectedNeedQuestion?.approval?.outcome === 'approved'
                  ? 'Your answer is approved and queued for Priya Shah.'
                  : `Your answer is published for ${selectedQuestion.name} and on its way by email.`
                : 'The answer is back with Robin and your note is attached.'}
            </p>
            <p className="db-resolved-next">
              {selectedQuestionStatus === 'published'
                ? 'It is now on the public questions page and on its way to the customer.'
                : 'Robin will bring a new answer back to Needs you when it is ready.'}
            </p>
          </div>
          <footer className="db-actionbar">
            <button type="button" className="db-btn db-btn--ghost" onClick={() => undoQuestion(selectedQuestion)}>Undo</button>
            {nextQuestion && <button type="button" className="db-btn db-btn--primary" onClick={() => onSelect(nextQuestion.id)}>Next question <ArrowRight size={15} aria-hidden="true" /></button>}
          </footer>
        </>}
      </article>
    </div>}

    {tab === 'follow-ups' && <section className="db-list-section" aria-labelledby="followups-title">
      <div className="db-section-head">
        <h2 id="followups-title">Follow-ups<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">Next seven days</span>
      </div>
      <p className="db-section-lede">A gentle nudge keeps a good conversation moving. Nothing is sent without your approval.</p>
      <ul className="db-followup-list">
        {DAYBOOK_FOLLOWUPS.map((followup) => {
          const resolution = followup.needId ? resolved[followup.needId] : undefined;
          const outcome = resolution?.outcome;
          const done = followup.needId ? Boolean(outcome) : Boolean(doneFollowups[followup.id]);
          const status = followup.needId
            ? outcome === 'approved' ? 'Sent' : outcome === 'changes' ? 'Snoozed' : 'Due today'
            : done ? 'Done' : followup.due;
          return <li key={followup.id} className="db-followup-row" data-done={done || undefined}>
            <span className="db-followup-who">
              <strong>{followup.name}</strong>
              <small>{followup.project}</small>
            </span>
            <span className="db-followup-note">
              <p>{followup.note}</p>
              {resolution?.note && <blockquote>“{resolution.note}”</blockquote>}
            </span>
            <span className="db-pill" data-tone={outcome === 'approved' || done ? 'done' : outcome === 'changes' ? 'quiet' : 'attention'}>{status}</span>
            {followup.needId
              ? <button type="button" className="db-btn db-btn--ghost" onClick={() => onNavigate({ view: 'work', tab: 'queue', item: followup.needId })}>
                {outcome ? 'Open in Work' : 'Open follow-up'} <ArrowRight size={15} aria-hidden="true" />
              </button>
              : <button
                type="button"
                className={done ? 'db-link' : 'db-btn db-btn--ghost'}
                onClick={() => setDoneFollowups((current) => ({ ...current, [followup.id]: !current[followup.id] }))}
              >{done ? 'Undo' : 'Mark done'}</button>}
          </li>;
        })}
      </ul>
    </section>}

    {tab === 'bookings' && <section className="db-list-section" aria-labelledby="bookings-title">
      <div className="db-section-head">
        <h2 id="bookings-title">Bookings<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">Week of 14 December</span>
      </div>
      <p className="db-section-lede">Consultations, site visits and calls coming up in the diary.</p>
      <ul className="db-booking-list">
        {DAYBOOK_BOOKINGS.map((booking) => <li key={booking.id} className="db-booking-row">
          <span className="db-booking-date"><strong>{booking.day}</strong><span>{booking.date}</span></span>
          <span className="db-booking-time">{booking.time}</span>
          <span className="db-booking-who">
            <strong>{booking.name}</strong>
            <small>{booking.type} · {booking.location}</small>
          </span>
          <span className="db-pill" data-tone="quiet">Booked</span>
          {booking.clientId
            ? <button type="button" className="db-link" onClick={() => onNavigate({ view: 'clients', tab: 'clients', item: booking.clientId })}>
              Open client <ArrowRight size={14} aria-hidden="true" />
            </button>
            : <span className="db-booking-none">Enquiry only</span>}
        </li>)}
      </ul>
    </section>}
  </div>;
}
