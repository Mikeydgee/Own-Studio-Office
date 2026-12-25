import { notFound } from 'next/navigation';
import { DaybookPrototype } from '../daybook/DaybookPrototype';
import { parseDaybookRoute } from '../daybook/routes';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import '../daybook/daybook.css';

export const dynamic = 'force-dynamic';

export default async function Preview({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();
  const params = await searchParams;
  const plain: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') plain[key] = value;
  }
  return <DaybookPrototype initialRoute={parseDaybookRoute(plain)} />;
}
