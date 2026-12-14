import Link from 'next/link';
import { draftTiming, type OfficeWork } from '../../lib/office';
import { team, type Agent } from '../../lib/studio';

type Status = 'running' | 'review' | 'queued' | 'failed' | 'idle' | 'delayed' | 'unavailable';
type HairStyle = 'short' | 'bob' | 'bun' | 'curly' | 'pony' | 'long';

const statusLabel: Record<Status, string> = {
  running: 'Drafting',
  review: 'Ready for review',
  queued: 'Queued',
  failed: 'Needs attention',
  idle: 'Idle',
  delayed: 'Delayed',
  unavailable: 'Unavailable'
};

const looks: Record<Agent, {
  skin: string; hair: string; top: string;
  style: HairStyle;
  glasses?: boolean;
}> = {
  michael: { skin: '#d9b493', hair: '#2b211c', top: '#382b25', style: 'short' },
  pam: { skin: '#e2bd9c', hair: '#7c4a32', top: '#a9907d', style: 'bob' },
  meredith: { skin: '#cf9f7c', hair: '#3a2a22', top: '#9c5e30', style: 'bun' },
  oscar: { skin: '#c99d78', hair: '#4d4436', top: '#6d7a5a', style: 'short', glasses: true },
  nick: { skin: '#c08f6a', hair: '#1f1b18', top: '#5f6b6d', style: 'curly' },
  iris: { skin: '#e6c3a4', hair: '#8a7461', top: '#8c6f7b', style: 'long' },
  angela: { skin: '#d8ab88', hair: '#5a3626', top: '#7f8b5f', style: 'pony' }
};

const seats: { agent: Agent; x: number; y: number; scale: number }[] = [
  { agent: 'michael', x: 560, y: 300, scale: 1.14 },
  { agent: 'meredith', x: 288, y: 352, scale: .96 },
  { agent: 'nick', x: 832, y: 352, scale: .96 },
  { agent: 'pam', x: 164, y: 492, scale: 1.02 },
  { agent: 'iris', x: 398, y: 506, scale: 1 },
  { agent: 'angela', x: 722, y: 506, scale: 1 },
  { agent: 'oscar', x: 956, y: 492, scale: 1.02 }
];

function statusOf(item: OfficeWork | undefined, now: Date, unavailable?: boolean): Status {
  if (unavailable) return 'unavailable';
  if (!item) return 'idle';
  if (item.task.status === 'running') {
    return draftTiming(item.task.claimed_at, item.typical_draft_seconds, now).active ? 'running' : 'delayed';
  }
  return item.task.status;
}

function HairBack({ style, color }: { style: HairStyle; color: string }) {
  return <>
    <circle cx="0" cy="-88" r="23" fill={color} />
    {style === 'bun' && <circle cx="2" cy="-114" r="8.5" fill={color} />}
    {style === 'curly' && <>
      <circle cx="-14" cy="-104" r="8" fill={color} />
      <circle cx="0" cy="-110" r="9" fill={color} />
      <circle cx="14" cy="-104" r="8" fill={color} />
    </>}
    {style === 'pony' && <path d="M20 -94q17 5 13 24-2 8-9 4 8-11-7-19Z" fill={color} />}
    {style === 'bob' && <>
      <rect x="-24" y="-92" width="8" height="27" rx="4" fill={color} />
      <rect x="16" y="-92" width="8" height="27" rx="4" fill={color} />
    </>}
    {style === 'long' && <>
      <rect x="-25" y="-92" width="7" height="36" rx="3.5" fill={color} />
      <rect x="18" y="-92" width="7" height="36" rx="3.5" fill={color} />
    </>}
  </>;
}

function Station({ agent, item, now, x, y, scale, preview, unavailable }: {
  agent: Agent; item?: OfficeWork; now: Date; x: number; y: number; scale: number;
  preview?: boolean; unavailable?: boolean;
}) {
  const { name } = team[agent];
  const look = looks[agent];
  const status = statusOf(item, now, unavailable);
  const task = item?.task;
  const timing = task?.status === 'running' ? draftTiming(task.claimed_at, item?.typical_draft_seconds ?? null, now) : null;
  const open = item?.open_tasks ?? 0;
  const href = task ? `${preview ? '/preview' : '/'}?task=${task.id}#review` : null;

  return <g className="floor-station" data-agent={agent} data-status={status}
    transform={`translate(${x} ${y}) scale(${scale})`}>
    <title>{task ? `${name}: ${task.title}` : `${name}: no open work`}</title>
    <ellipse className="floor-shadow" cx="0" cy="64" rx="106" ry="15" />

    <rect className="floor-chair" x="-37" y="-66" width="74" height="78" rx="23" />
    <g className="floor-person">
      <path className="floor-body" d="M-31 -48Q-31 -67 0 -67t31 19l7 51h-76Z" fill={look.top} />
      <path d="M-7 -65 0 -56 7 -65" fill="none" stroke="#f4f1ea" strokeWidth="1.4" opacity=".8" />
      <HairBack style={look.style} color={look.hair} />
      <circle cx="0" cy="-84" r="19" fill={look.skin} />
      <path d="M-19 -92q6-12 19-12t19 12q-9-5-19-5t-19 5Z" fill={look.hair} />
      <circle cx="-6.5" cy="-84" r="1.5" fill="#27241f" />
      <circle cx="6.5" cy="-84" r="1.5" fill="#27241f" />
      <path d="M-4 -77q4 3 8 0" fill="none" stroke="#8d4f2c" strokeWidth="1.2" strokeLinecap="round" />
      {look.glasses && <g className="floor-glasses">
        <circle cx="-6.5" cy="-84" r="5" />
        <circle cx="6.5" cy="-84" r="5" />
        <path d="M-1.5 -84h3" />
      </g>}
    </g>

    <g className="floor-desk">
      <path d="M-104 -2 0 -22l104 20L0 18Z" className="floor-desk-top" />
      <path d="M-104 -2 0 18v24l-104-20Z" className="floor-desk-left" />
      <path d="M104 -2 0 18v24l104-20Z" className="floor-desk-right" />
      <path d="M-92 20v44M92 20v44" className="floor-desk-leg" />
      <rect x="-52" y="23" width="104" height="18" className="floor-plate" />
      <circle cx="-38" cy="32" r="3.4" className="floor-status-dot" />
      <text x="-28" y="32.5" className="floor-plate-name">{name}</text>

      <g className="floor-monitor">
        <rect x="-64" y="-60" width="45" height="31" rx="1.5" />
        <rect x="-61" y="-57" width="39" height="25" className="floor-screen" />
        <path d="M-63 -56v23M-60 -55h36M-60 -49h26M-60 -43h20" className="floor-screen-lines" />
        <rect x="-45" y="-29" width="7" height="6" className="floor-stand" />
      </g>
      <g className="floor-laptop">
        <path d="M18 -8 58 -13 64 -4 24 1Z" className="floor-laptop-base" />
        <path d="M24 -9 58 -13 58 -29 24 -25Z" className="floor-laptop-lid" />
      </g>
      <ellipse cx="84" cy="-7" rx="7" ry="3" className="floor-mug" />
      <path className="floor-steam" d="M84 -12c4-7-4-9 0-16" />

      <rect className="floor-paper" x="63" y="-56" width="20" height="26" rx="1" />
      <g className="floor-flag">
        <circle cx="75" cy="-88" r="7" />
        <path d="M75 -91v4M75 -84.5v.6" />
      </g>
      {open > 1 && <g className="floor-count" transform="translate(91 -74)">
        <circle r="10" />
        <text y="3.4">{open > 9 ? '9+' : open}</text>
      </g>}
    </g>

    {href && <a href={href} className="floor-link" aria-label={`Open ${task?.title ?? 'the task'}`}>
      <rect x="-104" y="-70" width="208" height="128" />
    </a>}
  </g>;
}

function StationIndex({ work, ownerOnly, now, preview, unavailable }: {
  work: OfficeWork[]; ownerOnly: boolean; now: Date; preview?: boolean; unavailable?: boolean;
}) {
  const byAgent = new Map(work.map((item) => [item.agent, item]));
  return <>
    {seats.filter((seat) => ownerOnly || seat.agent !== 'oscar').map((seat) =>
      <Station key={seat.agent} agent={seat.agent} item={byAgent.get(seat.agent)} now={now}
        x={seat.x} y={seat.y} scale={seat.scale} preview={preview} unavailable={unavailable} />)}
  </>;
}

export function StudioFloor({ work, owner, now, preview, unavailable }: {
  work: OfficeWork[]; owner: boolean; now: Date; preview?: boolean; unavailable?: boolean;
}) {
  const byAgent = new Map(work.map((item) => [item.agent, item]));
  const people = (Object.keys(team) as Agent[]).filter((agent) => owner || agent !== 'oscar');
  const open = work.reduce((total, item) => total + item.open_tasks, 0);

  return <>
    <figure className="office-stage" aria-label="Live view of the studio floor">
      <svg className="floor-svg" viewBox="0 0 1120 640" role="img"
        aria-label={`Studio floor. ${people.map((agent) => {
          const item = byAgent.get(agent);
          return `${team[agent].name} ${statusLabel[statusOf(item, now, unavailable)].toLowerCase()}`;
        }).join(', ')}.`}>
        <defs>
          <linearGradient id="floor-wall" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f5f1e9" /><stop offset="1" stopColor="#e6dfd3" />
          </linearGradient>
          <linearGradient id="floor-wood" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#dccbb3" /><stop offset="1" stopColor="#c6af90" />
          </linearGradient>
          <linearGradient id="floor-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#dfe6e4" /><stop offset="1" stopColor="#f1ece0" />
          </linearGradient>
          <linearGradient id="floor-glass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f7f3ea" stopOpacity=".86" /><stop offset="1" stopColor="#ded4c5" stopOpacity=".64" />
          </linearGradient>
          <linearGradient id="floor-screen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f7ead9" /><stop offset="1" stopColor="#e8cba8" />
          </linearGradient>
          <pattern id="floor-planks" width="140" height="38" patternUnits="userSpaceOnUse">
            <rect width="140" height="38" fill="url(#floor-wood)" />
            <path d="M0 37.5H140M70 0v38" stroke="#b49c7b" strokeWidth="1" opacity=".55" />
          </pattern>
          <radialGradient id="floor-lamp-glow" cx=".5" cy=".5" r=".5">
            <stop offset="0" stopColor="#f6d9a9" stopOpacity=".55" /><stop offset="1" stopColor="#f6d9a9" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="1120" height="300" fill="url(#floor-wall)" />
        <path d="M0 0v300M140 0v300M280 0v300M420 0v300M560 0v300M700 0v300M840 0v300M980 0v300M1120 0v300"
          stroke="#d8d0c2" strokeWidth="1" opacity=".55" />
        <rect y="292" width="1120" height="8" fill="#cbbca8" />
        <rect y="300" width="1120" height="340" fill="url(#floor-planks)" />
        <rect y="300" width="1120" height="340" fill="#7a6146" opacity=".07" />

        <g className="floor-window">
          <rect x="58" y="52" width="208" height="172" fill="#f7f3ea" stroke="#5d4b3e" strokeWidth="7" />
          <rect x="66" y="60" width="192" height="156" fill="url(#floor-sky)" />
          <circle cx="219" cy="94" r="20" fill="#f3dcb6" opacity=".8" />
          <path d="M66 216v-34l28-18 22 16 26-24 34 22 30-14 52 34v18Z" fill="#8b9577" opacity=".46" />
          <path d="M66 216v-18l36-12 28 14 34-8 30 12 34-16 30 10v18Z" fill="#6f7c63" opacity=".5" />
          <path d="M162 60v156M66 138h192" stroke="#5d4b3e" strokeWidth="4" />
          <rect x="50" y="224" width="224" height="7" fill="#5d4b3e" opacity=".8" />
        </g>

        <text x="298" y="142" className="floor-wordmark">Own.</text>
        <text x="301" y="162" className="floor-wordmark-sub">STUDIO DESK · NOTTINGHAM</text>

        <g className="floor-clock">
          <circle cx="560" cy="76" r="22" fill="#f7f3ea" stroke="#5d4b3e" strokeWidth="2.5" />
          <circle cx="560" cy="76" r="17" fill="none" stroke="#cfc6b8" strokeWidth="1" />
          <path d="M560 76V64M560 76l8 5" stroke="#382b25" strokeWidth="2" strokeLinecap="round" />
          <circle cx="560" cy="76" r="2" fill="#9c5e30" />
        </g>

        <g className="floor-lamp">
          <path d="M560 0v57" stroke="#5d4b3e" strokeWidth="2" />
          <path d="M538 57h44l-10 17h-24Z" fill="#382b25" />
          <ellipse cx="560" cy="85" rx="86" ry="94" fill="url(#floor-lamp-glow)" />
        </g>

        <rect x="686" y="38" width="386" height="254" fill="#f7f3ea" stroke="#5d4b3e" strokeWidth="3" />
        <rect x="696" y="48" width="366" height="234" fill="#faf8f3" stroke="#cfc6b8" strokeWidth="1" />

        <g className="floor-plant" transform="translate(38 298)">
          <path d="M-16 0h32l-4 34h-24Z" fill="#9c5e30" />
          <path d="M0 2C-22 -18-26 -38-12 -52c10-10 18 4 14 22-2 12-4 20-2 32ZM2 2C20-10 30-34 20-50c-8-13-18-2-18 18 0 14 4 22 0 34ZM0 4C-8-10-2-26 8-34c9-7 14 2 8 14-5 10-14 16-16 24Z"
            fill="#6d7a5a" opacity=".9" />
        </g>
        <g className="floor-plant" transform="translate(1084 298)">
          <path d="M-14 0h28l-4 30h-20Z" fill="#9c5e30" />
          <path d="M0 2C-18-16-22-34-10-46c9-9 16 3 12 19-2 10-3 18-2 29ZM2 2C17-8 25-29 16-44c-7-11-16-2-16 16 0 12 4 19 2 30Z"
            fill="#6d7a5a" opacity=".9" />
        </g>

        <path d="M252 408h612l64 214H188Z" fill="#e7ded0" opacity=".64" />
        <path d="M268 420h580l54 188H214Z" fill="none" stroke="#cbbca8" strokeWidth="2" opacity=".8" />

        <rect x="462" y="116" width="196" height="188" rx="4" fill="url(#floor-glass)" stroke="#8d7b68" strokeWidth="3" />
        <path d="M462 154h196M560 116v188" stroke="#b7a794" strokeWidth="1.4" opacity=".8" />

        <StationIndex work={work} ownerOnly={owner} now={now} preview={preview} unavailable={unavailable} />
      </svg>

      <aside className="office-live" aria-label="Who is working on what">
        <header>
          <span>Live board</span>
          <small>{unavailable ? 'Offline' : `${open} open ${open === 1 ? 'task' : 'tasks'}`}</small>
        </header>
        <ul>
          {people.map((agent) => {
            const item = byAgent.get(agent);
            const status = statusOf(item, now, unavailable);
            const task = item?.task;
            const timing = task?.status === 'running'
              ? draftTiming(task.claimed_at, item?.typical_draft_seconds ?? null, now) : null;
            const note = status === 'running' ? timing?.label ?? 'Drafting'
              : status === 'review' ? 'Ready for you'
                : status === 'failed' ? 'Needs a check'
                  : status === 'delayed' ? 'Waiting to retry'
                    : statusLabel[status];
            const href = task ? `${preview ? '/preview' : '/'}?task=${task.id}#review` : null;
            const body = <>
              <span className="office-live-dot" aria-hidden="true" />
              <div>
                <strong>{team[agent].name}</strong>
                <span>{task ? task.title : status === 'unavailable' ? 'Status unavailable' : 'No open work'}</span>
              </div>
              <small>{note}</small>
            </>;
            return <li key={agent} data-status={status}>
              {href ? <Link href={href} prefetch={false} className="office-live-row">{body}</Link>
                : <span className="office-live-row">{body}</span>}
            </li>;
          })}
        </ul>
      </aside>
    </figure>
    <p className="office-floor-note">
      The floor is live. Screens glow and paper moves while an agent drafts. A coral mark means work is waiting for you. On a small screen, swipe the floor to look around.
    </p>
  </>;
}
