/** A server-only rollout decision. Keep explicit dashboard links on Today. */
export function showRobinHome(owner: boolean, enabled: string | undefined, params: object) {
  return owner && enabled === 'true' && Object.keys(params).every((key) => key === 'chat');
}
