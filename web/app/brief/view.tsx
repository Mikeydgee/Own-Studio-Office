'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, CircleAlert, Globe2, Inbox,
  Mail, MailCheck, MessageCircleQuestion, PenLine, Send, Sparkles, Target, TrendingUp, Trophy, X
} from 'lucide-react';
import styles from './brief.module.css';
import { emailBrief, queueFollowupMessage, replyQuestion } from './actions';
import type { BriefEmailPreview } from './email-preview';
import type {
  BriefCampaign, BriefCompletedTask, BriefDataKey, BriefEnquiry, BriefFocusStep, BriefLead, BriefMiss,
  BriefOpenLead, BriefQuestion, BriefSentMail, BriefSiteIdea, BriefWin, WeeklyBrief
} from '../../lib/brief';
import {
  followupDraft, followupDueText, followupMessageText, followupReasons, followupReasonWhy, type Followup
} from '../../lib/followups';
import { formatPounds, growthChannels, growthDate, opportunityStages } from '../../lib/growth';
import {
  publicQuestionText, questionCategories, questionDate, questionReplyStatuses, questionReplySubject
} from '../../lib/questions';

const notices: Record<string, { text: string; alert?: boolean }> = {
  'email-queued': {
    text: 'The brief is queued. It will go with the next owner email from the scheduled worker.'
  },
  'email-off': {
    text: 'Owner email is not connected. Add the owner address and a verified sender in Integrations, then try again.',
    alert: true
  },
  'email-failed': {
    text: 'The brief could not be queued. Refresh the page and try again.',
    alert: true
  },
  'email-confirm': {
    text: 'Tick the approval box to confirm you read the exact email before queueing the brief. Nothing was queued.',
    alert: true
  },
  'email-incomplete': {
    text: 'Some records could not be loaded, so the brief was not queued. Refresh the page and try again.',
    alert: true
  },
  denied: { text: 'This action needs the studio owner.', alert: true },
  'question-emailed': {
    text: 'Answer published and the reply is in the approved email queue. The question has left your waiting list.'
  },
  'question-published': { text: 'Answer published. The customer was not emailed.' },
  'question-no-email': { text: 'Answer published. No email address was on record, so no email was queued.' },
  'question-confirm': {
    text: 'Tick the approval box to confirm you checked the exact wording and email. Nothing was published yet.',
    alert: true
  },
  'question-invalid': {
    text: 'Check the public wording, answer and subject. Public wording cannot contain an email address.',
    alert: true
  },
  'followup-queued': {
    text: 'Message added to the approved email queue. The customer has moved to Recently contacted.'
  },
  'followup-confirm': {
    text: 'Tick the approval box to confirm you checked the exact recipient, subject and message.',
    alert: true
  },
  'followup-invalid': {
    text: 'Check the recipient, subject and message before queueing the follow-up.',
    alert: true
  },
  failed: { text: 'That change could not be saved. Refresh the page and try again.', alert: true }
};

const GROUP_IDS = [
  'new-enquiries', 'customers-waiting', 'won', 'possible-work', 'completed', 'sent-emails',
  'answered-questions', 'emailed-questions', 'contacted-followups', 'waiting-questions',
  'due-followups', 'waiting-enquiries', 'lost', 'site-ideas', 'followups-ahead', 'leads-ahead', 'campaigns'
] as const;
type GroupId = typeof GROUP_IDS[number];

interface RecordAction { label: string; href?: string; open?: string; }
interface RecordItem {
  key: string; title: string; meta?: string; why?: string; detail?: string;
  primary?: RecordAction; secondary?: { label: string; href: string };
}
interface GroupView {
  title: string; subtitle?: string; empty: string; warning?: string; records: RecordItem[];
}

function resolveOpen(raw: string | null | undefined, brief: WeeklyBrief): string | null {
  if (!raw) return null;
  if (raw === 'email') return 'email';
  if (raw.startsWith('group:')) {
    const group = raw.slice(6);
    return (GROUP_IDS as readonly string[]).includes(group) ? raw : null;
  }
  if (raw.startsWith('question:')) {
    const id = raw.slice(9);
    return brief.waitingQuestions.some((item) => item.id === id) ? raw : null;
  }
  if (raw.startsWith('followup:')) {
    const id = raw.slice(9);
    return [...brief.dueFollowups, ...brief.followupsAheadList].some((item) => item.id === id) ? raw : null;
  }
  if (raw.startsWith('idea:')) {
    const code = raw.slice(5);
    return brief.siteIdeasList.some((item) => item.code === code) ? raw : null;
  }
  return null;
}

function enquiryRecord(item: BriefEnquiry): RecordItem {
  return {
    key: `enquiry-${item.id}`,
    title: item.name,
    meta: [
      item.reference || null,
      item.received_at ? `Received ${growthDate(item.received_at.slice(0, 10))}` : 'Received this week',
      item.pipeline_status ? `Pipeline: ${item.pipeline_status}` : null
    ].filter(Boolean).join(' · '),
    why: item.waiting ? 'No first reply yet. A fast reply wins work.'
      : item.pipeline_status ? 'A first reply is logged in the pipeline.' : 'Waiting status could not be loaded.',
    primary: { label: 'Open enquiry', href: `/enquiries?enquiry=${encodeURIComponent(item.id)}#enquiry-detail` }
  };
}

function questionRecord(item: BriefQuestion, today: string): RecordItem {
  return {
    key: `question-${item.id}`,
    title: item.question,
    meta: `Asked by ${item.asker_name || 'a customer'} · ${questionDate(item.created_at, today)} · ${questionCategories[item.category]}`,
    why: 'A customer is waiting for an answer. Approve the public wording and the reply here, or open Questions for a suggested reply.',
    detail: item.asker_email
      ? `Reply email: ${item.asker_email}`
      : 'No email address on record. Publishing leaves the answer public only.',
    primary: { label: 'Reply', open: `question:${item.id}` },
    secondary: { label: 'Open Questions', href: `/questions?question=${encodeURIComponent(item.id)}#waiting` }
  };
}

function followupRecord(item: Followup, today: string, upcoming = false): RecordItem {
  return {
    key: `followup-${item.id}`,
    title: item.customer_name,
    meta: [
      followupReasons[item.reason], followupDueText(item.due_on, today),
      item.customer_email ? null : 'No email on record'
    ].filter(Boolean).join(' · '),
    why: followupReasonWhy[item.reason],
    detail: item.detail,
    primary: { label: 'Write message', open: `followup:${item.id}` },
    secondary: {
      label: 'Open Follow-ups',
      href: `/follow-ups?followup=${encodeURIComponent(item.id)}#${upcoming ? 'upcoming' : 'due'}`
    }
  };
}

function openLeadRecord(item: BriefOpenLead): RecordItem {
  return {
    key: `open-lead-${item.id}`,
    title: item.name,
    meta: [
      opportunityStages[item.stage], growthChannels[item.channel],
      item.valuePence !== null ? formatPounds(item.valuePence) : 'Value to confirm'
    ].join(' · '),
    why: item.next_on ? `Next step by ${growthDate(item.next_on)}.` : 'No next date has been set.',
    detail: item.next_step || 'Choose the next step in Growth.',
    primary: { label: 'Open lead', href: '/growth#pipeline' }
  };
}

function leadAheadRecord(item: BriefLead): RecordItem {
  return {
    key: `lead-ahead-${item.id}`,
    title: item.name,
    meta: [
      item.next_on ? `Next step ${growthDate(item.next_on)}` : 'No next date',
      item.value_pence !== null && item.value_pence !== undefined ? formatPounds(item.value_pence) : 'Value to confirm'
    ].join(' · '),
    why: 'A next step is due in the week ahead.',
    detail: item.next_step || 'Choose the next step in Growth.',
    primary: { label: 'Open lead', href: '/growth#pipeline' }
  };
}

function wonRecord(item: BriefWin): RecordItem {
  return {
    key: `won-${item.id}`,
    title: item.name,
    meta: `${growthChannels[item.channel]} · Won this week`,
    why: 'Recorded as won in the last seven days.',
    detail: item.lesson ? `Lesson: ${item.lesson}` : 'No lesson recorded yet. Add one in Growth.',
    primary: { label: 'Open in Growth', href: '/growth#won-title' }
  };
}

function lostRecord(item: BriefMiss): RecordItem {
  return {
    key: `lost-${item.id}`,
    title: item.name,
    meta: `${growthChannels[item.channel]} · Lost this week`,
    why: 'A lost lead needs a lesson so the studio can choose one change.',
    detail: item.lesson ? `Lesson: ${item.lesson}` : 'No lesson recorded yet. Add one in Growth.',
    primary: { label: 'Read the lesson', href: '/growth#missed' }
  };
}

function siteIdeaRecord(idea: BriefSiteIdea): RecordItem {
  return {
    key: `idea-${idea.code}`,
    title: idea.title,
    meta: `${idea.category} · ${idea.state === 'held' ? 'Held for later' : 'New suggestion'}${
      idea.last_seen_at ? ` · Last seen ${growthDate(idea.last_seen_at.slice(0, 10))}` : ''}`,
    why: 'The public website check found this on own-id.co.uk. Only the owner decides what changes.',
    detail: idea.action,
    primary: { label: 'Read idea', open: `idea:${idea.code}` },
    secondary: { label: 'Open own.site', href: '/own.site' }
  };
}

function campaignRecord(item: BriefCampaign): RecordItem {
  return {
    key: `campaign-${item.id}`,
    title: item.name,
    meta: [
      growthChannels[item.channel],
      item.ends_on ? `Ends ${growthDate(item.ends_on)}` : item.starts_on ? `Starts ${growthDate(item.starts_on)}` : null
    ].filter(Boolean).join(' · '),
    why: 'A live campaign. Check the plan and the next post.',
    detail: item.goal,
    primary: { label: 'Open campaign', href: '/growth#campaigns' }
  };
}

function completedRecord(item: BriefCompletedTask): RecordItem {
  return {
    key: `task-${item.id}`,
    title: item.title,
    meta: [
      item.closed_at ? `Closed ${growthDate(item.closed_at.slice(0, 10))}` : 'Closed this week',
      item.agent_name, item.lane
    ].filter(Boolean).join(' · '),
    why: 'Finished in the last seven days.',
    primary: { label: 'Open task', href: `/?task=${encodeURIComponent(item.id)}&filter=done#review` }
  };
}

function sentMailAction(mail: BriefSentMail): { label: string; href: string } {
  if (mail.task_id) return { label: 'Open task', href: `/?task=${encodeURIComponent(mail.task_id)}#review` };
  if (mail.question_id) {
    return { label: 'Open question', href: `/questions?question=${encodeURIComponent(mail.question_id)}#answered` };
  }
  if (mail.followup_id) return { label: 'Open Follow-ups', href: '/follow-ups#contacted' };
  if (mail.quote_document_id) return { label: 'Open Enquiries', href: '/enquiries' };
  return { label: 'Open Integrations', href: '/integrations' };
}

function sentMailSource(mail: BriefSentMail) {
  if (mail.task_id) return 'Task email approved on Today.';
  if (mail.question_id) return 'Question reply sent through the approved queue.';
  if (mail.followup_id) return 'Follow-up message sent through the approved queue.';
  if (mail.quote_document_id) return 'Quote email sent through the approved queue.';
  return 'Studio email.';
}

function sentMailRecord(mail: BriefSentMail): RecordItem {
  return {
    key: `mail-${mail.id}`,
    title: mail.subject,
    meta: `${mail.recipient}${mail.sent_at ? ` · Sent ${growthDate(mail.sent_at.slice(0, 10))}` : ' · Sent this week'}`,
    why: sentMailSource(mail),
    primary: sentMailAction(mail)
  };
}

function answeredQuestionRecord(item: BriefQuestion, today: string): RecordItem {
  return {
    key: `answered-${item.id}`,
    title: item.public_question || item.question,
    meta: `Answered ${item.answered_at ? questionDate(item.answered_at.slice(0, 10), today) : 'this week'} · ${questionReplyStatuses[item.reply_status]}`,
    why: 'Published on the public answers page.',
    primary: { label: 'Open question', href: `/questions?question=${encodeURIComponent(item.id)}#answered` }
  };
}

function emailedQuestionRecord(item: BriefQuestion, today: string): RecordItem {
  return {
    key: `emailed-question-${item.id}`,
    title: item.public_question || item.question,
    meta: `Reply sent ${item.reply_sent_at ? questionDate(item.reply_sent_at.slice(0, 10), today) : 'this week'}${
      item.asker_name ? ` · To ${item.asker_name}` : ''}`,
    why: 'Emailed to the customer through the approved email queue.',
    primary: { label: 'Open question', href: `/questions?question=${encodeURIComponent(item.id)}#answered` }
  };
}

function contactedFollowupRecord(item: Followup, today: string): RecordItem {
  return {
    key: `contacted-${item.id}`,
    title: item.customer_name,
    meta: `${followupReasons[item.reason]} · Contacted ${item.last_contact_on ? growthDate(item.last_contact_on) : 'this week'}`,
    why: `You have been in touch. ${followupMessageText(item) ?? 'The thread stays here for reference.'}`,
    detail: item.detail,
    primary: { label: 'Open Follow-ups', href: `/follow-ups?followup=${encodeURIComponent(item.id)}#contacted` }
  };
}

function Figure({
  label, value, detail, tone, icon, actionLabel, onOpen, warn
}: {
  label: string; value: string; detail: string; tone?: 'won' | 'lost'; icon: ReactNode;
  actionLabel: string; onOpen: () => void; warn?: boolean;
}) {
  return <div className="growth-figure brief-figure" data-tone={tone} data-warn={warn || undefined}>
    <dt>{icon}{label}</dt>
    <dd>{value}</dd>
    <small>{detail}</small>
    <button type="button" className={styles.figureAction} onClick={onOpen} aria-label={`${actionLabel}: ${label}`}>
      {actionLabel} <ArrowRight size={12} aria-hidden />
    </button>
  </div>;
}

function MiniButton({ children, icon, onClick, label }: {
  children: ReactNode; icon: ReactNode; onClick: () => void; label: string;
}) {
  return <button type="button" className={`brief-mini ${styles.miniButton}`} onClick={onClick} aria-label={label}>
    {icon}{children}
  </button>;
}

function WeekCard({ icon, count, label, onClick, actionLabel }: {
  icon: ReactNode; count: string; label: string; onClick: () => void; actionLabel: string;
}) {
  return <button type="button" className={`brief-week-card ${styles.weekButton}`} onClick={onClick}
    aria-label={`${actionLabel}: ${count} ${label}`}>
    <span className="brief-week-icon">{icon}</span>
    <strong>{count}</strong>
    <span className={styles.weekLabel}>{label}</span>
    <small className={styles.weekMore}>{actionLabel} <ArrowRight size={11} aria-hidden /></small>
  </button>;
}

function WatchCard({ icon, title, meta, why, detail, action, secondary }: {
  icon: ReactNode; title: string; meta: string; why: string; detail?: string;
  action: ReactNode; secondary?: { href: string; label: string };
}) {
  return <li className={styles.watchCard}>
    <span className={styles.watchMark} aria-hidden>{icon}</span>
    <div className={styles.watchCopy}>
      <strong>{title}</strong>
      <span className={styles.watchMeta}>{meta} · <span className={styles.ownerTag}>Owner only</span></span>
      <span className={styles.watchWhy}>{why}</span>
      {detail && <p className={styles.watchDetail}>{detail}</p>}
    </div>
    <div className={styles.watchActions}>
      {action}
      {secondary && <Link className={styles.textAction} href={secondary.href}>{secondary.label} <ArrowRight size={12} aria-hidden /></Link>}
    </div>
  </li>;
}

export function BriefView({ brief, focusStep, notice, emailReady, emailPreview = null, openItem, preview }: {
  brief: WeeklyBrief; focusStep: BriefFocusStep; notice?: string; emailReady: boolean;
  emailPreview?: BriefEmailPreview | null; openItem?: string; preview?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(() => resolveOpen(openItem, brief));
  const searchParams = useSearchParams();
  const urlOpen = searchParams.get('open');
  const triggerRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openedFromPageRef = useRef(false);
  const wasOpenRef = useRef(false);
  const today = brief.window.to;

  // Keep the open modal in step with the URL. Server action redirects change
  // ?open= (closing a finished modal, or reopening one to show a validation
  // message), and browser Back/Forward must reopen or close the same way.
  useEffect(() => {
    const next = resolveOpen(urlOpen, brief);
    if (!next && urlOpen === null) openedFromPageRef.current = false;
    setOpen((current) => (current === next ? current : next));
  }, [urlOpen, brief]);

  useEffect(() => {
    const sync = () => {
      const raw = new URL(window.location.href).searchParams.get('open');
      const next = resolveOpen(raw, brief);
      if (!next) openedFromPageRef.current = false;
      setOpen((current) => (current === next ? current : next));
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [brief]);

  const closeModal = useCallback(() => {
    const state = window.history.state as { briefOpen?: string } | null;
    if (openedFromPageRef.current && state?.briefOpen) {
      openedFromPageRef.current = false;
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('open');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    setOpen(null);
  }, []);

  const openModal = useCallback((key: string, replace = false, trigger?: HTMLElement | null) => {
    const url = new URL(window.location.href);
    url.searchParams.set('open', key);
    if (replace) {
      if (openedFromPageRef.current) {
        window.history.replaceState({ briefOpen: key }, '', url.pathname + url.search + url.hash);
      } else {
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } else {
      triggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      window.history.pushState({ briefOpen: key }, '', url.pathname + url.search + url.hash);
      openedFromPageRef.current = true;
    }
    setOpen(key);
  }, []);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const dialog = dialogRef.current;
      if (dialog) {
        const target = dialog.querySelector<HTMLElement>('#brief-modal-title') ?? dialog.querySelector<HTMLElement>('[data-modal-close]') ?? dialog;
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const nodes = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter((node) => node.getClientRects().length > 0);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, closeModal]);

  const unavailableKey = (key: BriefDataKey) => brief.unavailableKeys.includes(key);
  const anyUnavailable = (...keys: BriefDataKey[]) => keys.some((key) => brief.unavailableKeys.includes(key));
  const feedProblem = !brief.feedConfigured
    ? 'The website enquiry feed is not connected, so new enquiries and waiting enquiries could not be loaded.'
    : !brief.feedAvailable
      ? 'The website enquiry feed is unavailable right now, so new enquiries and waiting enquiries could not be loaded.'
      : null;
  const feedKnown = brief.feedConfigured && brief.feedAvailable;

  const customersWaiting = brief.questionsWaiting + brief.followupsDue;
  const step = focusStep;
  const focusPoints: string[] = [];
  if (brief.questionsWaiting > 0) {
    focusPoints.push(`${brief.questionsWaiting} customer ${brief.questionsWaiting === 1 ? 'question is' : 'questions are'} waiting for an answer.`);
  }
  if (brief.followupsDue > 0) {
    focusPoints.push(`${brief.followupsDue} ${brief.followupsDue === 1 ? 'customer is' : 'customers are'} due a word today.`);
  }
  if (feedProblem && focusPoints.length < 3) focusPoints.push(feedProblem);
  else if (brief.enquiriesWaiting > 0 && focusPoints.length < 3) {
    focusPoints.push(`${brief.enquiriesWaiting} new ${brief.enquiriesWaiting === 1 ? 'enquiry has' : 'enquiries have'} no first reply yet.`);
  }
  if (focusPoints.length < 3 && brief.lost.length > 0) {
    focusPoints.push(`${brief.lost.length} lost ${brief.lost.length === 1 ? 'lead needs' : 'leads need'} a lesson.`);
  }
  if (focusPoints.length < 3 && brief.siteIdeas > 0) {
    focusPoints.push(`${brief.siteIdeas} website ${brief.siteIdeas === 1 ? 'idea is' : 'ideas are'} waiting for your call.`);
  }
  if (focusPoints.length === 0) {
    focusPoints.push('Nothing is waiting on you today. No question, follow-up or new enquiry needs a reply.');
  }

  const watchMissing = anyUnavailable('questionsWaiting', 'followupsDue', 'opportunities', 'siteIdeas')
    || (feedKnown && unavailableKey('pipeline')) || Boolean(feedProblem);
  const hasWatchItems = brief.waitingQuestions.length > 0 || brief.dueFollowups.length > 0
    || brief.waitingEnquiries.length > 0 || brief.lost.length > 0 || brief.siteIdeasList.length > 0;
  const questionsShown = brief.waitingQuestions.slice(0, 3);
  const followupsShown = brief.dueFollowups.slice(0, 3);
  const enquiriesShown = brief.waitingEnquiries.slice(0, 4);
  const lostShown = brief.lost.slice(0, 3);
  const ideasShown = brief.siteIdeasList.slice(0, 3);

  const groupView = (id: GroupId): GroupView => {
    switch (id) {
      case 'new-enquiries':
        return {
          title: 'New enquiries',
          subtitle: `Website enquiries received ${brief.window.label}.`,
          empty: 'No website enquiries arrived in this window.',
          warning: feedProblem ?? (unavailableKey('pipeline')
            ? 'Waiting status could not be loaded, so replies may be missing here.' : undefined),
          records: brief.newEnquiries.map(enquiryRecord)
        };
      case 'waiting-enquiries':
        return {
          title: 'Waiting enquiries',
          subtitle: 'New enquiries with no pipeline row yet. Each one still needs a first reply.',
          empty: 'No new enquiry is waiting for a first reply.',
          warning: feedProblem ?? (unavailableKey('pipeline')
            ? 'Waiting status could not be loaded, so this list may be incomplete.' : undefined),
          records: brief.waitingEnquiries.map(enquiryRecord)
        };
      case 'customers-waiting':
        return {
          title: 'Customers waiting',
          subtitle: 'Every waiting question and every follow-up due today, in one list.',
          empty: 'Nobody is waiting on a reply today.',
          warning: anyUnavailable('questionsWaiting', 'followupsDue')
            ? 'Some records could not be loaded. An empty list may mean missing data, not that everyone is up to date.' : undefined,
          records: [
            ...brief.waitingQuestions.map((item) => questionRecord(item, today)),
            ...brief.dueFollowups.map((item) => followupRecord(item, today))
          ]
        };
      case 'waiting-questions':
        return {
          title: 'Questions waiting',
          subtitle: 'Customers waiting for an answer. Only the owner approves the wording and the reply.',
          empty: 'No customer question is waiting.',
          warning: unavailableKey('questionsWaiting') ? 'Questions could not be loaded. Refresh to try again.' : undefined,
          records: brief.waitingQuestions.map((item) => questionRecord(item, today))
        };
      case 'due-followups':
        return {
          title: 'Follow-ups due today',
          subtitle: 'Customers who need a word from you today.',
          empty: 'No follow-up is due today.',
          warning: unavailableKey('followupsDue') ? 'Follow-ups could not be loaded. Refresh to try again.' : undefined,
          records: brief.dueFollowups.map((item) => followupRecord(item, today))
        };
      case 'won':
        return {
          title: 'Work won',
          subtitle: 'Jobs marked won in the last seven days.',
          empty: 'No work was marked won in the last seven days.',
          warning: unavailableKey('opportunities') ? 'Won leads could not be loaded from Growth. Refresh to try again.' : undefined,
          records: brief.won.map(wonRecord)
        };
      case 'possible-work':
        return {
          title: 'Possible work',
          subtitle: 'Open leads in the studio, with the next step and its date.',
          empty: 'No open lead is in Growth right now.',
          warning: unavailableKey('opportunities') ? 'Open leads could not be loaded from Growth. Refresh to try again.' : undefined,
          records: brief.openLeadsList.map(openLeadRecord)
        };
      case 'completed':
        return {
          title: 'Finished work',
          subtitle: 'Work marked complete in the last seven days.',
          empty: 'No work was marked done in the last seven days.',
          warning: unavailableKey('completed') ? 'Finished work could not be loaded. Refresh to try again.' : undefined,
          records: brief.completedTasks.map(completedRecord)
        };
      case 'sent-emails':
        return {
          title: 'Emails sent',
          subtitle: 'Approved emails sent in the last seven days.',
          empty: 'No approved email was sent in the last seven days.',
          warning: unavailableKey('emailsSent') ? 'Sent email records could not be loaded. Refresh to try again.' : undefined,
          records: brief.sentEmails.map(sentMailRecord)
        };
      case 'answered-questions':
        return {
          title: 'Questions answered',
          subtitle: 'Answers published in the last seven days.',
          empty: 'No question was answered in the last seven days.',
          warning: unavailableKey('questionsAnswered') ? 'Answered questions could not be loaded. Refresh to try again.' : undefined,
          records: brief.answeredQuestions.map((item) => answeredQuestionRecord(item, today))
        };
      case 'emailed-questions':
        return {
          title: 'Question replies emailed',
          subtitle: 'Question replies sent to customers in the last seven days.',
          empty: 'No question reply was emailed in the last seven days.',
          warning: unavailableKey('questionsEmailed') ? 'Emailed replies could not be loaded. Refresh to try again.' : undefined,
          records: brief.emailedQuestions.map((item) => emailedQuestionRecord(item, today))
        };
      case 'contacted-followups':
        return {
          title: 'Follow-ups contacted',
          subtitle: 'Customers you contacted in the last seven days.',
          empty: 'No customer was marked as contacted in the last seven days.',
          warning: unavailableKey('followupsContacted') ? 'Contacted follow-ups could not be loaded. Refresh to try again.' : undefined,
          records: brief.contactedFollowups.map((item) => contactedFollowupRecord(item, today))
        };
      case 'lost':
        return {
          title: 'Lost leads',
          subtitle: 'Work lost in the last seven days, with the lesson recorded so far.',
          empty: 'No work was marked lost in the last seven days.',
          warning: unavailableKey('opportunities') ? 'Lost leads could not be loaded from Growth. Refresh to try again.' : undefined,
          records: brief.lost.map(lostRecord)
        };
      case 'site-ideas':
        return {
          title: 'Website ideas',
          subtitle: 'Checks on own-id.co.uk waiting for your call. Nothing changes on the live site without you.',
          empty: 'No website idea is waiting.',
          warning: unavailableKey('siteIdeas') ? 'Website ideas could not be loaded. Refresh to try again.' : undefined,
          records: brief.siteIdeasList.map(siteIdeaRecord)
        };
      case 'followups-ahead':
        return {
          title: 'Follow-ups in the week ahead',
          subtitle: `Follow-ups due after today, up to ${growthDate(brief.window.aheadTo)}.`,
          empty: 'No follow-up is due in the next seven days.',
          warning: unavailableKey('followupsAhead') ? 'Follow-ups ahead could not be loaded. Refresh to try again.' : undefined,
          records: brief.followupsAheadList.map((item) => followupRecord(item, today, true))
        };
      case 'leads-ahead':
        return {
          title: 'Leads in the week ahead',
          subtitle: `Open leads with a next date up to ${growthDate(brief.window.aheadTo)}.`,
          empty: 'No lead has a next step in the week ahead.',
          warning: unavailableKey('opportunities') ? 'Leads could not be loaded from Growth. Refresh to try again.' : undefined,
          records: brief.leadsAhead.map(leadAheadRecord)
        };
      case 'campaigns':
        return {
          title: 'Live campaigns',
          subtitle: 'Campaigns running now. Check the plan and the next post.',
          empty: 'No campaign is live.',
          warning: unavailableKey('campaigns') ? 'Campaigns could not be loaded from Growth. Refresh to try again.' : undefined,
          records: brief.liveCampaignsList.map(campaignRecord)
        };
    }
  };

  const buildModal = (): { eyebrow: string; title: string; body: ReactNode } | null => {
    if (!open) return null;
    if (open === 'email') {
      if (!emailPreview) return null;
      return {
        eyebrow: 'Owner email preview',
        title: 'Email this brief',
        body: <>
          {!emailReady && <p className="notice" role="alert">
            Owner email is not connected. Add the owner address and a verified sender in Integrations. You can read the email here, but the brief cannot be queued.
          </p>}
          {preview && <p className={styles.modalHint}>Sample workspace: this preview uses sample records. No real email is sent.</p>}
          <dl className={styles.emailMeta}>
            <div><dt>To</dt><dd>{emailPreview.recipient ?? (emailReady ? 'Owner email not set' : 'Owner email not connected')}</dd></div>
            <div><dt>Subject</dt><dd>{emailPreview.subject}</dd></div>
          </dl>
          <div className={styles.previewBlock}>
            <p className="eyebrow">Exact message</p>
            <p className={styles.previewBody}>{emailPreview.body}</p>
          </div>
          {preview
            ? <p className={styles.modalHint}>This is the same copy the worker sends for the weekly brief.</p>
            : emailReady && emailPreview.recipient
              ? <form action={emailBrief} className="stack">
                {brief.unavailable && <p className="notice" role="alert">
                  Some records could not be loaded, so this email may be incomplete. Refresh and try again before queueing.
                </p>}
                <label className="checkbox"><input type="checkbox" name="confirmed" value="yes" required /> I checked the recipient, subject and message. Queue this brief for the approved owner email.</label>
                <div className={styles.modalFoot}>
                  <button className="button" disabled={brief.unavailable}><Mail size={15} aria-hidden /> Queue this brief</button>
                  <Link className={styles.textAction} href="/integrations">Owner email settings <ArrowRight size={12} aria-hidden /></Link>
                </div>
                <p className={styles.modalHint}>The worker sends it with the next owner email. Nothing is sent directly from this page.</p>
              </form>
              : <div className={styles.modalFoot}>
                <Link className="button secondary" href="/integrations">Connect owner email</Link>
              </div>}
        </>
      };
    }
    if (open.startsWith('group:')) {
      const view = groupView(open.slice(6) as GroupId);
      return {
        eyebrow: 'Records behind this brief',
        title: view.title,
        body: <>
          {view.subtitle && <p className={styles.groupSubtitle}>{view.subtitle}</p>}
          {view.warning && <p className="notice" role="alert">{view.warning}</p>}
          {view.records.length > 0
            ? <ul className={styles.recordList}>
              {view.records.map((item) => {
                const primary = item.primary;
                return <li className={styles.record} key={item.key}>
                  <div className={styles.recordMain}>
                    <div className={styles.recordTop}>
                      <strong>{item.title}</strong>
                      <span className={styles.ownerTag}>Owner only</span>
                    </div>
                    {item.meta && <span className={styles.recordMeta}>{item.meta}</span>}
                    {item.why && <p className={styles.recordWhy}>{item.why}</p>}
                    {item.detail && <p className={styles.recordDetail}>{item.detail}</p>}
                  </div>
                  <div className={styles.recordActions}>
                    {primary && (primary.href
                      ? <Link className={styles.primarySmall} href={primary.href}>{primary.label} <ArrowRight size={12} aria-hidden /></Link>
                      : <button type="button" className={styles.primarySmall}
                        onClick={() => primary.open && openModal(primary.open, true)}>{primary.label} <ArrowRight size={12} aria-hidden /></button>)}
                    {item.secondary && <Link className={styles.textAction} href={item.secondary.href}>{item.secondary.label} <ArrowRight size={12} aria-hidden /></Link>}
                  </div>
                </li>;
              })}
            </ul>
            : !view.warning && <p className={styles.empty}>{view.empty}</p>}
          <div className={styles.modalFoot}>
            <button type="button" className={styles.secondarySmall} onClick={closeModal}>Close</button>
          </div>
        </>
      };
    }
    if (open.startsWith('question:')) {
      const id = open.slice(9);
      const question = brief.waitingQuestions.find((item) => item.id === id);
      if (!question) return null;
      return {
        eyebrow: 'Reply to a customer',
        title: question.asker_name ? `Reply to ${question.asker_name}` : 'Reply to a customer',
        body: <>
          <div className={styles.itemTop}>
            <span className={styles.ownerTag}>Owner only</span>
            <span>{questionCategories[question.category]} · Asked {questionDate(question.created_at, today)}</span>
          </div>
          <p className={styles.questionText}>{question.question}</p>
          <p className={styles.modalHint}>Why this is here: a customer is waiting for an answer. Publishing removes the question from your waiting list and adds the answer to the public answers page.</p>
          {preview
            ? <p className={styles.modalNote}>Sample workspace: nothing is published or queued.</p>
            : <form action={replyQuestion} className="stack">
              <input type="hidden" name="question" value={question.id} />
              <label>Question shown in public
                <input name="public_question" defaultValue={publicQuestionText(question.question)} required maxLength={1000} />
                <small>Shorten it or remove a name. Never include an email address. Visitors see this wording.</small>
              </label>
              {question.asker_email
                ? <div className={styles.emailBox}>
                  <p className={styles.emailMetaLine}><Mail size={13} aria-hidden /> To <strong>{question.asker_email}</strong></p>
                  <label>Email subject<input name="subject" defaultValue={questionReplySubject(question)} maxLength={160} /></label>
                  <p className={styles.modalHint}>The exact answer below is the email body. It joins the approved email queue only when you keep the email box ticked.</p>
                </div>
                : <p className={styles.modalHint}><Mail size={13} aria-hidden /> No email address is on record. The answer will only be published.</p>}
              <label>{question.asker_email ? 'Answer and email body' : 'Answer'}
                <textarea name="answer" required maxLength={4000} rows={7} placeholder="Write the answer in your own words." />
              </label>
              {question.asker_email && <label className="checkbox">
                <input type="checkbox" name="send" value="yes" defaultChecked /> Email this exact answer to {question.asker_email}
              </label>}
              <label className="checkbox">
                <input type="checkbox" name="confirmed" value="yes" required /> I approve this exact wording{question.asker_email ? ' and the exact email' : ''}.
              </label>
              <div className={styles.modalFoot}>
                <button className="button"><Send size={15} aria-hidden /> {question.asker_email ? 'Approve, send and publish' : 'Approve and publish'}</button>
                <Link className={styles.textAction} href={`/questions?question=${encodeURIComponent(question.id)}#waiting`}>
                  Open in Questions for a suggested reply <ArrowRight size={12} aria-hidden />
                </Link>
              </div>
              <p className={styles.modalHint}>The approved email is queued for the worker. This page does not send it directly.</p>
            </form>}
        </>
      };
    }
    if (open.startsWith('followup:')) {
      const id = open.slice(9);
      const item = [...brief.dueFollowups, ...brief.followupsAheadList].find((row) => row.id === id);
      if (!item) return null;
      const draft = followupDraft(item);
      const anchor = brief.dueFollowups.some((row) => row.id === item.id) ? 'due' : 'upcoming';
      return {
        eyebrow: 'Follow-up message',
        title: `Write to ${item.customer_name}`,
        body: <>
          <div className={styles.itemTop}>
            <span className={styles.ownerTag}>Owner only</span>
            <span>{followupReasons[item.reason]} · {followupDueText(item.due_on, today)}</span>
          </div>
          <p className={styles.modalHint}>{followupReasonWhy[item.reason]} {item.detail}</p>
          {item.message_status && item.message_status !== 'none' && <p className={styles.modalNote}>{followupMessageText(item)}</p>}
          {preview
            ? <div className={styles.previewBlock}>
              <p className="eyebrow">Suggested message (sample)</p>
              <p className={styles.previewBody}>{`To: ${item.customer_email ?? 'No email on record'}\nSubject: ${draft.subject}\n\n${draft.body}`}</p>
            </div>
            : <form action={queueFollowupMessage} className="stack">
              <input type="hidden" name="followup" value={item.id} />
              <p className={styles.modalHint}>A suggested draft is ready. Change any words you need. The customer gets exactly what you approve.</p>
              <div className="form-grid">
                <label>To<input name="recipient" type="email" required maxLength={254}
                  defaultValue={item.customer_email ?? ''} placeholder="name@example.com" /></label>
                <label>Subject<input name="subject" required maxLength={160} defaultValue={draft.subject} /></label>
              </div>
              {!item.customer_email && <p className={styles.modalHint}>
                No email address is on record. Add one to queue the message; it is saved on the follow-up.
              </p>}
              <label>Message<textarea name="body" required maxLength={10000} rows={8} defaultValue={draft.body} /></label>
              <label className="checkbox">
                <input type="checkbox" name="confirmed" value="yes" required /> I approve this exact recipient, subject and message.
              </label>
              <div className={styles.modalFoot}>
                <button className="button"><MailCheck size={15} aria-hidden /> Add to approved email queue</button>
                <Link className={styles.textAction} href={`/follow-ups?followup=${encodeURIComponent(item.id)}#${anchor}`}>
                  Open in Follow-ups <ArrowRight size={12} aria-hidden />
                </Link>
              </div>
              <p className={styles.modalHint}>The message joins the approved email queue and moves {item.customer_name} to Recently contacted. The worker sends it; nothing sends directly from this page.</p>
            </form>}
        </>
      };
    }
    if (open.startsWith('idea:')) {
      const code = open.slice(5);
      const idea = brief.siteIdeasList.find((item) => item.code === code);
      if (!idea) return null;
      return {
        eyebrow: 'Website idea',
        title: idea.title,
        body: <>
          <div className={styles.itemTop}>
            <span className={styles.ownerTag}>Owner only</span>
            <span>{idea.category} · {idea.state === 'held' ? 'Held for later' : 'New suggestion'}</span>
          </div>
          <div className={styles.previewBlock}>
            <p className="eyebrow">What the check found</p>
            <p className={styles.plainBody}>{idea.evidence}</p>
          </div>
          <div className={styles.previewBlock}>
            <p className="eyebrow">What to change</p>
            <p className={styles.plainBody}>{idea.action}</p>
          </div>
          <p className={styles.modalHint}>
            Why this is here: the public website check found this on own-id.co.uk{idea.last_seen_at
              ? ` · Last seen ${growthDate(idea.last_seen_at.slice(0, 10))}` : ''}. Nothing changes on the live site until you approve a reviewed preview.
          </p>
          <div className={styles.modalFoot}>
            <Link className={styles.primarySmall} href="/own.site">Open in own.site <ArrowRight size={12} aria-hidden /></Link>
            <button type="button" className={styles.secondarySmall} onClick={closeModal}>Close</button>
          </div>
        </>
      };
    }
    return null;
  };

  const modal = buildModal();
  const noticeItem = notice && Object.hasOwn(notices, notice) ? notices[notice] : null;

  return <>
    <header className="page-heading brief-heading">
      <div>
        <p className="eyebrow">Owner brief · {brief.window.label}</p>
        <h1>Your studio,<br />this week<span className="period" aria-hidden="true" /></h1>
        <p>The last seven days, the week ahead, and the one thing to do next.</p>
      </div>
      <div className="brief-actions">
        <div className={styles.headActions}>
          <button type="button" className="button" onClick={() => openModal('email')}>
            <Mail size={16} aria-hidden /> Preview &amp; email brief
          </button>
          {emailReady
            ? <p className={styles.headHint}>Read the exact email before you queue it. It goes only through the approved owner email path.</p>
            : <p className="brief-email-note">
              <Mail size={15} aria-hidden />
              <span>Owner email is not connected, so the brief cannot be queued. <Link className="text-link" href="/integrations">Connect owner email</Link>.</span>
            </p>}
        </div>
      </div>
    </header>
    <SectionTabs section="today" active="brief" owner />

    {noticeItem && <p className="notice brief-notice" role={noticeItem.alert ? 'alert' : 'status'}>{noticeItem.text}</p>}
    {brief.unavailable && <p className="notice" role="alert">
      Some Studio Desk records could not be loaded. Any empty list below may be missing data, not clear.{' '}
      <Link className="text-link" href="/brief">Refresh</Link>
    </p>}
    {!brief.feedConfigured && <p className="notice" role="status">
      The website enquiry feed is not connected, so new enquiries and waiting enquiries are unknown.{' '}
      <Link className="text-link" href="/integrations">Connect the enquiry feed</Link>.
    </p>}
    {brief.feedConfigured && !brief.feedAvailable && <p className="notice" role="alert">
      The website enquiry feed is unavailable, so new enquiries and waiting enquiries may be missing. The other numbers still stand.
    </p>}

    <section className="panel brief-hero" aria-labelledby="brief-focus-title">
      <div className="brief-hero-copy">
        <p className="eyebrow"><Sparkles size={13} aria-hidden /> This week’s focus</p>
        <h2 id="brief-focus-title">{brief.focus}</h2>
        <p className={styles.focusWhy}>{step.why}</p>
        <ul className={styles.focusList}>
          {focusPoints.slice(0, 3).map((point) => <li key={point}>{point}</li>)}
        </ul>
        <div className="brief-hero-actions">
          {step.kind === 'question' || step.kind === 'followup'
            ? <button type="button" className="button secondary"
              onClick={() => openModal(step.kind === 'question' ? `question:${step.id}` : `followup:${step.id}`)}>
              {step.label} <ArrowRight size={14} aria-hidden />
            </button>
            : <Link className="button secondary" href={step.href}>{step.label} <ArrowRight size={14} aria-hidden /></Link>}
          <Link className="text-link" href="/follow-ups">See follow-ups <ArrowRight size={14} aria-hidden /></Link>
        </div>
      </div>
      <div className="brief-range" aria-label="Brief dates">
        <CalendarDays size={22} aria-hidden />
        <strong>{brief.window.label}</strong>
        <span>Last seven days</span>
        <small>Week ahead to {growthDate(brief.window.aheadTo)}</small>
      </div>
    </section>

    <dl className="growth-figures brief-figures">
      <Figure label="New enquiries" icon={<Inbox size={13} aria-hidden />}
        value={feedKnown ? String(brief.enquiries) : '—'}
        detail={feedProblem ? 'Website enquiry feed not available'
          : unavailableKey('pipeline') ? 'Waiting status could not be loaded'
            : brief.enquiriesWaiting > 0
              ? `${brief.enquiriesWaiting} ${brief.enquiriesWaiting === 1 ? 'is' : 'are'} still waiting for a first reply`
              : brief.enquiries > 0 ? 'Every new enquiry has a first reply' : 'No new enquiries in this window'}
        actionLabel={feedKnown ? 'View enquiries' : 'Check enquiry feed'}
        onOpen={() => openModal('group:new-enquiries')}
        warn={Boolean(feedProblem) || unavailableKey('pipeline')} />
      <Figure label="Customers waiting" icon={<MessageCircleQuestion size={13} aria-hidden />}
        value={String(customersWaiting)}
        detail={`${brief.questionsWaiting} ${brief.questionsWaiting === 1 ? 'question' : 'questions'} · ${brief.followupsDue} ${brief.followupsDue === 1 ? 'follow-up' : 'follow-ups'}`}
        tone={customersWaiting > 0 ? 'lost' : undefined}
        actionLabel="View waiting customers"
        onOpen={() => openModal('group:customers-waiting')}
        warn={anyUnavailable('questionsWaiting', 'followupsDue')} />
      <Figure label="Work won" icon={<Trophy size={13} aria-hidden />}
        value={unavailableKey('opportunities') ? '—' : formatPounds(brief.wonPence)}
        detail={unavailableKey('opportunities') ? 'Won leads could not be loaded'
          : brief.won.length > 0
            ? `${brief.won.length} ${brief.won.length === 1 ? 'job' : 'jobs'} recorded in the last seven days`
            : 'No work marked won this week'}
        tone={brief.won.length > 0 ? 'won' : undefined}
        actionLabel="View wins"
        onOpen={() => openModal('group:won')}
        warn={unavailableKey('opportunities')} />
      <Figure label="Possible work" icon={<TrendingUp size={13} aria-hidden />}
        value={unavailableKey('opportunities') ? '—' : formatPounds(brief.openPence)}
        detail={unavailableKey('opportunities') ? 'Open leads could not be loaded'
          : `${brief.openLeads} open ${brief.openLeads === 1 ? 'lead' : 'leads'} in the studio`}
        actionLabel="View open leads"
        onOpen={() => openModal('group:possible-work')}
        warn={unavailableKey('opportunities')} />
    </dl>

    <div className="brief-split">
      <section className="panel brief-panel" aria-labelledby="brief-wins-title">
        <div className="panel-heading">
          <div><p className="eyebrow">What went well</p><h2 id="brief-wins-title">Wins and finished work</h2></div>
          <Trophy size={19} aria-hidden />
        </div>
        <div className="brief-panel-body">
          {unavailableKey('opportunities')
            ? <p className={styles.warnText} role="alert">Work won could not be loaded from Growth. Refresh to try again.</p>
            : brief.won.length > 0
              ? <ul className="brief-list">{brief.won.map((win) => <li className="brief-list-item" key={win.id}>
                <div className="brief-list-main">
                  <strong>{win.name}</strong>
                  <small>{growthChannels[win.channel]} · {win.lesson ? win.lesson : 'No lesson recorded yet. Add one in Growth.'}</small>
                </div>
                <div className={styles.listActions}>
                  <span className="brief-value">{formatPounds(win.valuePence)}</span>
                  <Link className={styles.rowLink} href="/growth#won-title" aria-label={`Open ${win.name} in Growth`}>
                    Open <ArrowRight size={12} aria-hidden />
                  </Link>
                </div>
              </li>)}</ul>
              : <p className="brief-quiet">No work was marked won in the last seven days. The pipeline still has {brief.openLeads} open {brief.openLeads === 1 ? 'lead' : 'leads'}.</p>}
          <div className="brief-mini-row">
            <MiniButton onClick={() => openModal('group:completed')}
              icon={<Check size={14} aria-hidden />} label="View finished work records">
              <strong>{unavailableKey('completed') ? '—' : brief.completed}</strong> {brief.completed === 1 ? 'piece' : 'pieces'} of work finished
            </MiniButton>
            <MiniButton onClick={() => openModal('group:sent-emails')}
              icon={<Send size={14} aria-hidden />} label="View emails sent records">
              <strong>{unavailableKey('emailsSent') ? '—' : brief.emailsSent}</strong> {brief.emailsSent === 1 ? 'email' : 'emails'} sent
            </MiniButton>
            <MiniButton onClick={() => openModal('group:answered-questions')}
              icon={<MessageCircleQuestion size={14} aria-hidden />} label="View answered questions records">
              <strong>{unavailableKey('questionsAnswered') ? '—' : brief.questionsAnswered}</strong> {brief.questionsAnswered === 1 ? 'question' : 'questions'} answered
            </MiniButton>
            {(brief.questionsEmailed > 0 || unavailableKey('questionsEmailed')) && <MiniButton
              onClick={() => openModal('group:emailed-questions')}
              icon={<MailCheck size={14} aria-hidden />} label="View emailed question replies records">
              <strong>{unavailableKey('questionsEmailed') ? '—' : brief.questionsEmailed}</strong> {brief.questionsEmailed === 1 ? 'reply' : 'replies'} emailed
            </MiniButton>}
            <MiniButton onClick={() => openModal('group:contacted-followups')}
              icon={<MailCheck size={14} aria-hidden />} label="View contacted follow-ups records">
              <strong>{unavailableKey('followupsContacted') ? '—' : brief.followupsContacted}</strong> {brief.followupsContacted === 1 ? 'follow-up' : 'follow-ups'} contacted
            </MiniButton>
          </div>
        </div>
      </section>

      <section className="panel brief-panel" aria-labelledby="brief-watch-title">
        <div className="panel-heading">
          <div><p className="eyebrow">What to watch</p><h2 id="brief-watch-title">Where to step in</h2></div>
          <CircleAlert size={19} aria-hidden />
        </div>
        <div className="brief-panel-body">
          {hasWatchItems
            ? <>
              {watchMissing && <p className={styles.warnText} role="alert">Some records could not be loaded, so this list may be incomplete.</p>}
              <ul className={styles.watchList}>
                {questionsShown.map((question) => <WatchCard key={`q-${question.id}`}
                  icon={<MessageCircleQuestion size={16} aria-hidden />}
                  title={question.question}
                  meta={`Asked by ${question.asker_name || 'a customer'} · ${questionDate(question.created_at, today)}`}
                  why="Waiting on an answer. A suggested reply is on the Questions page."
                  action={<button type="button" className={styles.primarySmall}
                    onClick={() => openModal(`question:${question.id}`)}>
                    <PenLine size={13} aria-hidden /> Reply
                  </button>}
                  secondary={{ href: `/questions?question=${encodeURIComponent(question.id)}#waiting`, label: 'Questions' }} />)}
                {brief.waitingQuestions.length > questionsShown.length && <li className={styles.moreRow}>
                  <button type="button" className={styles.textAction} onClick={() => openModal('group:waiting-questions')}>
                    View all {brief.waitingQuestions.length} waiting questions <ArrowRight size={12} aria-hidden />
                  </button>
                </li>}

                {followupsShown.map((item) => <WatchCard key={`f-${item.id}`}
                  icon={<Send size={16} aria-hidden />}
                  title={item.customer_name}
                  meta={`${followupReasons[item.reason]} · ${followupDueText(item.due_on, today)}${item.customer_email ? '' : ' · No email on record'}`}
                  why={followupReasonWhy[item.reason]}
                  detail={item.detail}
                  action={<button type="button" className={styles.primarySmall}
                    onClick={() => openModal(`followup:${item.id}`)}>
                    <Mail size={13} aria-hidden /> Write message
                  </button>}
                  secondary={{ href: `/follow-ups?followup=${encodeURIComponent(item.id)}#due`, label: 'Follow-ups' }} />)}
                {brief.dueFollowups.length > followupsShown.length && <li className={styles.moreRow}>
                  <button type="button" className={styles.textAction} onClick={() => openModal('group:due-followups')}>
                    View all {brief.dueFollowups.length} follow-ups due today <ArrowRight size={12} aria-hidden />
                  </button>
                </li>}

                {enquiriesShown.map((enquiry) => <WatchCard key={`e-${enquiry.id}`}
                  icon={<Inbox size={16} aria-hidden />}
                  title={`${enquiry.name} has no reply yet`}
                  meta={[enquiry.reference || null, enquiry.received_at
                    ? `Received ${growthDate(enquiry.received_at.slice(0, 10))}` : 'Received this week'].filter(Boolean).join(' · ')}
                  why="A new enquiry has no first reply. A fast reply wins work."
                  action={<Link className={styles.primarySmall}
                    href={`/enquiries?enquiry=${encodeURIComponent(enquiry.id)}#enquiry-detail`}>
                    Open enquiry <ArrowRight size={12} aria-hidden />
                  </Link>} />)}
                {brief.waitingEnquiries.length > enquiriesShown.length && <li className={styles.moreRow}>
                  <button type="button" className={styles.textAction} onClick={() => openModal('group:waiting-enquiries')}>
                    View all {brief.waitingEnquiries.length} waiting enquiries <ArrowRight size={12} aria-hidden />
                  </button>
                </li>}

                {lostShown.map((lead) => <WatchCard key={`l-${lead.id}`}
                  icon={<TrendingUp size={16} aria-hidden />}
                  title={`${lead.name} was lost · ${formatPounds(lead.valuePence)}`}
                  meta={`${growthChannels[lead.channel]} · Lost this week`}
                  why="A lost lead needs a lesson so the studio can choose one change."
                  detail={lead.lesson || 'No lesson recorded yet. Open Growth and add one.'}
                  action={<Link className={styles.primarySmall} href="/growth#missed">Read the lesson <ArrowRight size={12} aria-hidden /></Link>} />)}
                {brief.lost.length > lostShown.length && <li className={styles.moreRow}>
                  <button type="button" className={styles.textAction} onClick={() => openModal('group:lost')}>
                    View all {brief.lost.length} lost leads <ArrowRight size={12} aria-hidden />
                  </button>
                </li>}

                {ideasShown.map((idea) => <WatchCard key={`i-${idea.code}`}
                  icon={<Globe2 size={16} aria-hidden />}
                  title={idea.title}
                  meta={`${idea.category} · ${idea.state === 'held' ? 'Held for later' : 'New suggestion'}`}
                  why={idea.action}
                  action={<button type="button" className={styles.primarySmall}
                    onClick={() => openModal(`idea:${idea.code}`)}>
                    Read idea <ArrowRight size={12} aria-hidden />
                  </button>}
                  secondary={{ href: '/own.site', label: 'own.site' }} />)}
                {brief.siteIdeasList.length > ideasShown.length && <li className={styles.moreRow}>
                  <button type="button" className={styles.textAction} onClick={() => openModal('group:site-ideas')}>
                    View all {brief.siteIdeasList.length} website ideas <ArrowRight size={12} aria-hidden />
                  </button>
                </li>}
              </ul>
            </>
            : watchMissing
              ? <div className={`brief-clear ${styles.watchWarn}`} role="alert">
                <span className={styles.watchWarnMark}><CircleAlert size={18} aria-hidden /></span>
                <div>
                  <strong>Some records could not be loaded.</strong>
                  <p>Questions, follow-ups, enquiries or website ideas may be missing, so this is not a clear week. <Link className="text-link" href="/brief">Refresh</Link> to try again.</p>
                </div>
              </div>
              : <div className="brief-clear">
                <span className="brief-clear-mark"><Check size={18} aria-hidden /></span>
                <div><strong>Nothing is slipping.</strong><p>No customer is waiting and no lost work needs a lesson. Keep the week calm.</p></div>
              </div>}
        </div>
      </section>
    </div>

    <section className="panel brief-week" aria-labelledby="brief-week-title">
      <div className="panel-heading">
        <div><p className="eyebrow">The week ahead</p><h2 id="brief-week-title">Keep these moving</h2></div>
        <CalendarDays size={19} aria-hidden />
      </div>
      <div className="brief-panel-body">
        <div className="brief-week-grid">
          <WeekCard icon={<Send size={16} aria-hidden />}
            count={unavailableKey('followupsAhead') ? '—' : String(brief.followupsAhead)}
            label={`follow-ups due in the next seven days`}
            actionLabel="View follow-ups ahead"
            onClick={() => openModal('group:followups-ahead')} />
          <WeekCard icon={<Target size={16} aria-hidden />}
            count={unavailableKey('opportunities') ? '—' : String(brief.leadsAhead.length)}
            label="leads with a next step this week"
            actionLabel="View leads ahead"
            onClick={() => openModal('group:leads-ahead')} />
          <WeekCard icon={<Globe2 size={16} aria-hidden />}
            count={unavailableKey('campaigns') ? '—' : String(brief.liveCampaigns)}
            label={`live ${brief.liveCampaigns === 1 ? 'campaign' : 'campaigns'}`}
            actionLabel="View live campaigns"
            onClick={() => openModal('group:campaigns')} />
        </div>
        {unavailableKey('opportunities')
          ? <p className={styles.warnText} role="alert">Leads and their next dates could not be loaded. Refresh to try again.</p>
          : brief.leadsAhead.length > 0
            ? <>
              <ul className="brief-lead-list">{brief.leadsAhead.slice(0, 6).map((lead) => <li key={lead.id}>
                <div>
                  <strong>{lead.name}</strong>
                  <small>{lead.next_step || 'Choose the next step.'}</small>
                </div>
                <div className="brief-lead-date">
                  <span>{lead.next_on ? growthDate(lead.next_on) : 'No date'}</span>
                  <small>{lead.value_pence !== null && lead.value_pence !== undefined ? formatPounds(lead.value_pence) : 'Value to confirm'}</small>
                </div>
                <Link className="text-link" href="/growth#pipeline" aria-label={`Open ${lead.name} in Growth`}>
                  <ArrowUpRight size={14} aria-hidden />
                </Link>
              </li>)}</ul>
              {brief.leadsAhead.length > 6 && <button type="button" className={styles.textAction}
                onClick={() => openModal('group:leads-ahead')}>
                View all {brief.leadsAhead.length} leads with a next step <ArrowRight size={12} aria-hidden />
              </button>}
            </>
            : <p className="brief-quiet">No lead has a next date in the week ahead. Open Growth to set one.</p>}
        <p className={styles.panelFoot}>
          Every person and item on this page needs the studio owner. Open <Link className="text-link" href="/projects">Projects</Link> for the wider studio record.
        </p>
      </div>
    </section>

    <p className="brief-footnote">
      {brief.feedConfigured
        ? brief.feedAvailable
          ? 'The brief reads Studio Desk records and the website enquiry feed. It does not invent results.'
          : 'The website enquiry feed is unavailable. The other numbers still stand.'
        : <>The brief reads Studio Desk records. <Link className="text-link" href="/integrations">Connect the enquiry feed</Link> to include website enquiries.</>}
    </p>

    {open && modal && <>
      <div className={styles.backdrop} onClick={closeModal} aria-hidden />
      <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="brief-modal-title" tabIndex={-1} ref={dialogRef}>
        <header className={styles.modalHead}>
          <div><p className="eyebrow">{modal.eyebrow}</p><h2 id="brief-modal-title" tabIndex={-1}>{modal.title}</h2></div>
          <button type="button" className={`quiet ${styles.modalClose}`} onClick={closeModal} aria-label="Close dialog" data-modal-close>
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className={styles.modalBody}>{modal.body}</div>
      </div>
    </>}
  </>;
}
