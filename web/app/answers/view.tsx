import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Search, Sparkles } from 'lucide-react';
import {
  groupAnswers, questionCategories, type PublicAnswer, type QuestionCategory
} from '../../lib/questions';

function href(term: string, category: string) {
  const params = new URLSearchParams();
  if (term) params.set('q', term);
  if (category) params.set('category', category);
  const query = params.toString();
  return `/answers${query ? `?${query}` : ''}`;
}

function Answer({ answer }: { answer: PublicAnswer }) {
  return <article className="answers-card" aria-labelledby={`answer-${answer.id}`}>
    <h3 id={`answer-${answer.id}`}>{answer.question}</h3>
    {answer.answer.split(/\n\s*\n/).map((part, index) => <p key={index}>{part}</p>)}
    <p className="answers-date"><time dateTime={answer.answered_on}>Answered {new Intl.DateTimeFormat('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London'
    }).format(new Date(`${answer.answered_on}T12:00:00Z`))}</time></p>
  </article>;
}

export function PublicAnswers({ answers, all, term, category, unavailable }: {
  answers: PublicAnswer[]; all: PublicAnswer[]; term: string; category: string; unavailable?: boolean;
}) {
  const groups = groupAnswers(answers);
  const categories = (Object.keys(questionCategories) as QuestionCategory[])
    .map((id) => ({ id, label: questionCategories[id], count: all.filter((answer) => answer.category === id).length }))
    .filter((item) => item.count > 0);
  const active = category && categories.some((item) => item.id === category) ? category : '';
  const clearHref = href(term, '');

  return <div className="answers-page">
    <header className="answers-top">
      <Link href="/answers" className="answers-brand" aria-label="Own. questions and answers">
        <Image src="/own-light.png" alt="Own. Interior Design" width={1200} height={406} sizes="(max-width: 680px) 100px, 128px" priority />
        <span>Studio help</span>
      </Link>
      <div className="answers-top-links">
        {!unavailable && <span>{answers.length} {answers.length === 1 ? 'answer' : 'answers'}</span>}
        <Link href="/book">Book a visit</Link>
        <a href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">Studio website <ArrowUpRight size={13} aria-hidden /></a>
      </div>
    </header>

    <section className="answers-hero" aria-labelledby="answers-title">
      <div className="answers-hero-inner">
        <p className="eyebrow">Own. Interior Design</p>
        <h1 id="answers-title">Your questions,<br /><em>answered<span className="period" aria-hidden="true" /></em></h1>
        <p className="answers-lede">How the studio works, what things cost, how long a room takes and what happens after handover. Real answers to real questions from our clients.</p>
        <form className="answers-search" action="/answers" method="get" role="search">
          {active && <input type="hidden" name="category" value={active} />}
          <label className="sr-only" htmlFor="answer-search">Search the answers</label>
          <input id="answer-search" name="q" type="search" defaultValue={term} maxLength={80}
            placeholder="Try “consultation”, “timing” or “payment”" />
          <button className="button answers-search-button"><Search size={17} aria-hidden /> Search</button>
        </form>
        <p className="answers-hero-note"><Sparkles size={13} aria-hidden /> Approved by the studio. No email addresses, no private notes.</p>
      </div>
    </section>

    <main className="answers-body" id="main">
      <div className="answers-toolbar">
        <nav className="answers-filters" aria-label="Filter answers by topic">
          <Link href={href(term, '')} aria-current={!active ? 'page' : undefined}>All topics</Link>
          {categories.map((item) => <Link key={item.id} href={href(term, item.id)}
            aria-current={active === item.id ? 'page' : undefined}>{item.label} <span>{item.count}</span></Link>)}
        </nav>
        {(term || active) && <Link className="answers-clear" href={clearHref}><ArrowLeft size={13} aria-hidden /> Clear filters</Link>}
      </div>

      {term && !unavailable && <p className="answers-summary" role="status">
        {answers.length ? `${answers.length} ${answers.length === 1 ? 'answer' : 'answers'} for “${term}”` : `No answers match “${term}”`}
        {active && <> in {questionCategories[active as QuestionCategory].toLowerCase()}</>}.
      </p>}

      {unavailable && <p role="alert" className="notice answers-notice">The answers could not be loaded just now. Please try again.</p>}

      {!unavailable && (groups.length ? <div className="answers-groups">
        {groups.map((group) => <section className="answers-group" key={group.category} aria-labelledby={`group-${group.category}`}>
          <div className="answers-group-head">
            <h2 id={`group-${group.category}`}>{group.label}</h2>
            <span>{group.items.length}</span>
          </div>
          <div className="answers-list">{group.items.map((answer) => <Answer key={answer.id} answer={answer} />)}</div>
        </section>)}
      </div> : <section className="answers-empty">
        <span className="answers-empty-mark">“ ”</span>
        <h2>{term ? 'No answer for that yet.' : 'Nothing here yet.'}</h2>
        <p>{term ? 'Try a shorter word, or look through all the topics.' : 'Approved customer questions will appear here.'}</p>
        <Link className="button" href="/answers">See every answer</Link>
      </section>)}

      <footer className="answers-footer">
        <div>
          <p className="eyebrow">Still wondering something?</p>
          <h2>Ask the studio directly.</h2>
          <p>Every project starts with a conversation. Tell us about your room, your timing and what you want the space to do.</p>
        </div>
        <div className="project-buttons">
          <Link className="button answers-footer-button" href="/book">Book a visit</Link>
          <a className="button secondary" href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">
            Visit the studio website <ArrowUpRight size={16} aria-hidden />
          </a>
        </div>
      </footer>

      <p className="answers-privacy">Own. Interior Design · Nottingham · This page shows approved answers only. Customer names, email addresses and private studio notes are never published. See the <Link href="/privacy">privacy notice</Link>.</p>
    </main>
  </div>;
}
