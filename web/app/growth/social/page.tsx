import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Archive, ArrowRight, Sparkles } from 'lucide-react';
import { requireMember } from '../../../lib/access';
import { londonToday, shiftDate } from '../../../lib/growth';
import {
  campaignAngleList, campaignAngles, isCampaignAngle, isSocialStream, longDate,
  socialStreamList, socialStreams
} from '../../../lib/social-studio';
import { Shell } from '../../shell';
import { buildSocialCampaign } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, string> = {
  invalid: 'Check the goal, start date, length and streams. Choose up to three streams.',
  failed: 'The plan could not be saved. Try again.',
  denied: 'Only the owner can build a social campaign.'
};

interface PlanRow {
  id: string;
  title: string;
  goal: string;
  channels: string[];
  starts_on: string;
  ends_on: string;
  weeks: number;
  post_count: number;
  created_at: string;
}

export default async function SocialStudio({ searchParams }: {
  searchParams: Promise<{ notice?: string; angle?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice, angle } = await searchParams;
  const today = londonToday();
  const presetAngle = angle && isCampaignAngle(angle) ? angle : '';
  const { data, error } = await db.from('studio_social_plans')
    .select('id,title,goal,channels,starts_on,ends_on,weeks,post_count,created_at')
    .order('created_at', { ascending: false }).limit(200);
  const plans = (data ?? []) as PlanRow[];

  return <Shell active="growth" owner>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Growth · Social</p>
        <h1>Social studio<span className="period" aria-hidden="true" /></h1>
        <p>Build a campaign from the public studio website. Get the plan, the captions and the prompts for your image and video tools.</p>
      </div>
      <div className="project-buttons">
        <Link className="button secondary" href="/growth">Back to Growth</Link>
      </div>
    </header>
    {notice && Object.hasOwn(notices, notice) && <p role="status" className="notice">{notices[notice]}</p>}

    <div className="social-studio">
      <section className="panel" id="plan" aria-labelledby="plan-title">
        <div className="panel-heading">
          <div><p className="eyebrow">New campaign</p><h2 id="plan-title">Plan the next campaign</h2></div>
          <Sparkles size={19} aria-hidden />
        </div>
        <div className="growth-panel-body">
          <form className="stack" action={buildSocialCampaign}>
            <label>What should this campaign do?
              <textarea name="goal" required maxLength={300} rows={2}
                placeholder="Book three January consultations for whole-home projects." />
            </label>
            <label>Who is it for? (optional)
              <input name="audience" maxLength={200}
                placeholder="Homeowners in Nottingham planning a renovation." />
            </label>
            <fieldset className="social-fieldset">
              <legend>Which streams? (optional)</legend>
              <p className="muted">Leave all clear and the Desk chooses from the goal and the website. Choose up to three.</p>
              <div className="social-channel-options">
                {socialStreamList.map((id) => <label key={id}>
                  <input type="checkbox" name="channels" value={id} />
                  <span><strong>{socialStreams[id].label}</strong><small>{socialStreams[id].role}</small></span>
                </label>)}
              </div>
            </fieldset>
            <div className="form-grid">
              <label>Campaign shape
                <select name="angle" defaultValue={presetAngle}>
                  <option value="">Let the Desk choose</option>
                  {campaignAngleList.map((id) => <option key={id} value={id}>{campaignAngles[id].label}</option>)}
                </select>
              </label>
              <label>Start date
                <input name="start_on" type="date" required defaultValue={today}
                  min={today} max={shiftDate(today, 90)} />
              </label>
              <label>Length
                <select name="weeks" defaultValue="4">
                  <option value="2">2 weeks</option>
                  <option value="3">3 weeks</option>
                  <option value="4">4 weeks</option>
                  <option value="6">6 weeks</option>
                </select>
              </label>
            </div>
            <label>Anything the plan should know? (optional)
              <textarea name="notes" rows={2} maxLength={500}
                placeholder="The Japandi bedroom is finished. The studio is taking bookings for February." />
            </label>
            <p className="growth-note">The Desk reads up to seven public pages on own-id.co.uk when you build the plan. It does not post, spend or invent reach. Every plan is stored in the archive.</p>
            <button className="button">Build the campaign</button>
          </form>
        </div>
      </section>

      <aside className="panel social-aside">
        <div className="project-card-body stack">
          <h2>What you get</h2>
          <ul className="growth-list">
            <li><strong>A campaign shape</strong><span>A reason for each stream, or your own choice kept.</span></li>
            <li><strong>A dated plan</strong><span>One post each week for every stream.</span></li>
            <li><strong>Copy for each post</strong><span>A caption, a first comment and hashtags.</span></li>
            <li><strong>Image and video prompts</strong><span>Ready to paste into your AI tool.</span></li>
            <li><strong>An archive</strong><span>Every past plan and its exact copy stays here.</span></li>
          </ul>
          <p className="growth-note">If you use a real photo, write alt text for that photo. The prompts describe a new image.</p>
        </div>
      </aside>
    </div>

    <section className="panel" id="archive" aria-labelledby="archive-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Stored plans</p><h2 id="archive-title">Campaign archive</h2></div>
        <Archive size={19} aria-hidden />
      </div>
      <div className="project-card-body">
        {error && <p role="alert" className="notice">The archive could not be loaded. Refresh to try again.</p>}
        {plans.length ? <>
          <div className="social-archive-wrap" role="region" aria-label="Campaign archive table" tabIndex={0}>
            <table className="growth-table social-archive">
              <thead><tr><th>Campaign</th><th>Streams</th><th>Posts</th><th>Built</th><th></th></tr></thead>
              <tbody>{plans.map((plan) => <tr key={plan.id}>
                <td>
                  <Link className="text-link" href={`/growth/social/${plan.id}`}>{plan.title}</Link>
                  <small>{plan.goal}</small>
                </td>
                <td>{plan.channels.filter(isSocialStream).map((id) => socialStreams[id].label).join(', ')}</td>
                <td>{plan.post_count}</td>
                <td>{longDate(plan.created_at)}</td>
                <td><Link className="text-link" href={`/growth/social/${plan.id}`}>Open <ArrowRight size={13} aria-hidden /></Link></td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="growth-note">The archive keeps the plan, the captions and the prompts exactly as they were built.</p>
        </> : !error && <p className="growth-empty-state">No campaigns yet. Build one above. Every campaign stays here for the future.</p>}
      </div>
    </section>
  </Shell>;
}
