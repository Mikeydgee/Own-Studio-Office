import { requireMember } from '../../lib/access';
import { buildOfficeDesks, type OfficeTask, type OfficeWork } from '../../lib/office';
import { RefreshWorkspace } from '../refresh-workspace';
import { Shell } from '../shell';
import { OfficeView } from './view';

export const dynamic = 'force-dynamic';

export default async function Office() {
  const { db, owner } = await requireMember();
  // The RPC keeps the role's current task and the draft-time estimate. The
  // open task list fills in the rest of each desk. Both read with the
  // caller's session, so RLS hides finance work from staff.
  const [workResult, tasksResult] = await Promise.all([
    db.rpc('studio_office_work'),
    db.from('studio_tasks')
      .select('id,title,lane,status,agent,due_at,claimed_at,created_at,detail')
      .neq('status', 'done').order('created_at', { ascending: false }).limit(200)
  ]);
  const work = (workResult.data ?? []) as OfficeWork[];
  const openTasks = tasksResult.error ? null : (tasksResult.data ?? []) as OfficeTask[];
  const now = new Date();
  const rpcFailed = Boolean(workResult.error);
  const listFailed = Boolean(tasksResult.error);
  const unavailable = rpcFailed && listFailed;
  const desks = buildOfficeDesks({ work, openTasks, owner, now, unavailable });
  const drafting = desks.some((desk) => desk.state === 'drafting');

  return <Shell active="office" owner={owner}>
    <RefreshWorkspace interval={drafting ? 10_000 : 30_000} />
    <OfficeView work={work} openTasks={openTasks} owner={owner} now={now}
      unavailable={unavailable} partial={rpcFailed !== listFailed} />
  </Shell>;
}
