import Link from 'next/link';
import { ArrowRight, CalendarDays, Megaphone, Sparkles } from 'lucide-react';
import type { SocialPlan, SocialPlanPost } from '../../../../lib/social-studio';
import { longDate, planDate } from '../../../../lib/social-studio';
import { CopyField } from '../copy-field';

export interface StoredSocialPlan {
  id: string;
  title: string;
  goal: string;
  audience: string | null;
  angle: string;
  channels: string[];
  starts_on: string;
  ends_on: string;
  weeks: number;
  post_count: number;
  plan: SocialPlan;
  created_at: string;
}

function PostCard({ post, first }: { post: SocialPlanPost; first: boolean }) {
  return <article className="social-plan-post">
    <div className="social-plan-post-top">
      <span className="growth-channel">{post.formatLabel}</span>
      <span className="social-date"><CalendarDays size={13} aria-hidden /> {planDate(post.date)}</span>
    </div>
    <h4>{post.idea}</h4>
    <details className="social-post-detail" open={first}>
      <summary>Caption, comment and prompts</summary>
      <div className="stack">
        <CopyField label="Caption" value={post.caption} />
        <CopyField label="First comment" value={post.firstComment} />
        {post.hashtags && <CopyField label="Hashtags" value={post.hashtags} />}
        <div className="social-post-grid">
          <CopyField label="Image prompt" value={post.imagePrompt} />
          <CopyField label="Video prompt" value={post.videoPrompt} />
        </div>
        <CopyField label="Alt text" value={post.altText} />
        <p className="growth-note">{post.assetNote}</p>
      </div>
    </details>
  </article>;
}

export function SocialPlanView({ record }: { record: StoredSocialPlan }) {
  const plan = record.plan;
  const grouped = plan.streams.map((stream) => ({
    ...stream,
    posts: plan.posts.filter((post) => post.channel === stream.id)
      .sort((a, b) => a.date.localeCompare(b.date))
  }));

  return <>
    <Link className="text-link" href="/growth/social">Back to the social studio</Link>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Social studio · {planDate(plan.startsOn)} – {planDate(plan.endsOn)}</p>
        <h1>{plan.title}<span className="period" aria-hidden="true" /></h1>
        <p>{plan.summary}</p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href="/growth/social#plan">Plan another</Link>
      </div>
    </header>

    {!plan.siteRead && <p role="alert" className="notice">
      The own website could not be read when this plan was built. The copy uses the studio profile.
      Check every fact before you post.
    </p>}

    <section className="panel" aria-labelledby="brief-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Brief</p><h2 id="brief-title">What this campaign is for</h2></div>
        <Megaphone size={19} aria-hidden />
      </div>
      <div className="project-card-body stack">
        <dl className="social-brief-grid">
          <div><dt>Goal</dt><dd>{plan.goal}</dd></div>
          <div><dt>Audience</dt><dd>{plan.audience}</dd></div>
          <div><dt>Dates</dt><dd>{planDate(plan.startsOn)} – {planDate(plan.endsOn)}</dd></div>
          <div><dt>Posts</dt><dd>{plan.posts.length} across {plan.streams.length} {plan.streams.length === 1 ? 'stream' : 'streams'}</dd></div>
        </dl>
        <p className="muted">
          {plan.autoChannels ? 'The Desk chose the streams from the goal and the website.' : 'You chose the streams.'}{' '}
          {plan.autoAngle ? 'The Desk chose the campaign shape.' : 'You chose the campaign shape.'}
        </p>

        <div className="social-streams">
          {grouped.map((stream) => <section className="social-stream" key={stream.id} aria-label={stream.label}>
            <h3>{stream.label}</h3>
            <p className="growth-meta">{stream.cadence} · {stream.posts.length} {stream.posts.length === 1 ? 'post' : 'posts'}</p>
            <p className="social-stream-reason">{stream.reason}</p>
            <p className="muted">{stream.role}</p>
          </section>)}
        </div>

        {plan.ideas.length > 0 && <details className="growth-edit">
          <summary>Other campaign shapes to try</summary>
          <ul className="growth-list">
            {plan.ideas.map((idea) => <li key={idea.id}>
              <strong>{idea.label}</strong>
              <span>{idea.why}</span>
              <Link className="text-link" href={`/growth/social?angle=${idea.id}#plan`}>
                Plan this shape <ArrowRight size={13} aria-hidden />
              </Link>
            </li>)}
          </ul>
        </details>}
      </div>
    </section>

    <details className="panel social-facts">
      <summary>What the plan used</summary>
      <div className="project-card-body">
        <ul className="growth-list">
          {plan.facts.map((fact, index) => <li key={index}><span>{fact}</span></li>)}
        </ul>
        <p className="growth-note">Check these facts before you post. The website can change, and a real photo needs its own alt text.</p>
      </div>
    </details>

    <section className="panel" id="posts" aria-labelledby="posts-title">
      <div className="panel-heading">
        <div><p className="eyebrow">The plan</p><h2 id="posts-title">{plan.posts.length} posts, ready to make</h2></div>
        <CalendarDays size={19} aria-hidden />
      </div>
      <div className="project-card-body">
        {grouped.map((stream) => <div className="social-stream-posts" key={stream.id}>
          <h3>{stream.label} <small>{stream.posts.length} posts</small></h3>
          {stream.posts.map((post, index) => <PostCard key={post.id} post={post} first={index === 0} />)}
        </div>)}
      </div>
    </section>

    <section className="panel" aria-labelledby="use-title">
      <div className="panel-heading">
        <div><p className="eyebrow">How to use it</p><h2 id="use-title">Make the work, then measure it</h2></div>
        <Sparkles size={19} aria-hidden />
      </div>
      <div className="project-card-body">
        <ol className="social-steps">
          {plan.measures.map((measure, index) => <li key={index}>{measure}</li>)}
        </ol>
        <p className="growth-note">Built {longDate(record.created_at)} and stored in the archive. Nothing was posted or sent by the Desk.</p>
      </div>
    </section>
  </>;
}
