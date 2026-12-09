import { createHash } from 'node:crypto';
import { notFound } from 'next/navigation';
import { workerConfigured } from '../../../lib/config';
import { stages } from '../../../lib/project';
import { systemClient } from '../../../lib/supabase';
import { AuthShell } from '../../shell';

export const dynamic = 'force-dynamic';

export default async function ClientStatus({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!workerConfigured() || !/^[A-Za-z0-9_-]{43}$/.test(token)) notFound();
  const { data, error } = await systemClient().rpc('studio_client_progress', {
    link_hash: createHash('sha256').update(token).digest('hex')
  }).maybeSingle<{ current_stage: number; next_step: string }>();
  if (error || !data || !stages[data.current_stage]) notFound();
  return <AuthShell>
    <p className="eyebrow">Project update</p>
    <h1>{stages[data.current_stage][0]}</h1>
    <h2>What happens next</h2><p className="prose">{data.next_step}</p>
  </AuthShell>;
}
