/** A server-only rollout decision. Keep explicit task and workspace links out of Desk. */
export function showRobinHome(owner: boolean, enabled: string | undefined, params: object) {
  return owner && enabled === 'true' && Object.keys(params).every((key) => key === 'chat');
}

/** Old filter, record and task-form URLs still select the same Work queue view. */
export function showWorkQueue(owner: boolean, enabled: string | undefined, params: {
  view?: string; task?: string; filter?: string; agent?: string; page?: string; new?: string; notice?: string; mail?: string;
}) {
  if (!owner || enabled !== 'true') return false;
  if (params.view !== undefined) return params.view === 'queue';
  return [params.task, params.filter, params.agent, params.page, params.new, params.notice, params.mail]
    .some((value) => typeof value === 'string');
}
