import { Integrations } from './view';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { Shell } from '../shell';

export const dynamic = 'force-dynamic';

export default async function IntegrationPage() {
  const { owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  return <Shell active="integrations" owner><Integrations /></Shell>;
}
