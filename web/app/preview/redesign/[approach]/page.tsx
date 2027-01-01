import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { notFound } from 'next/navigation';
import { sampleEnabled } from '../../../../lib/web-security';
import { studioAuthConfigured } from '../../../../lib/config';
import { approachBySlug, APPROACHES, type ApproachSlug } from '../briefs';
import { PreviewFrame } from '../PreviewFrame';
import { EditorialLedger } from '../EditorialLedger';
import { StudioBoard } from '../StudioBoard';
import { QuietDesk } from '../QuietDesk';
import { DraftingRoom } from '../DraftingRoom';

export const dynamic = 'force-dynamic';

const MOCKUPS: Record<ApproachSlug, () => ReactElement> = {
  'editorial-ledger': EditorialLedger,
  'studio-board': StudioBoard,
  'quiet-desk': QuietDesk,
  'drafting-room': DraftingRoom
};

export async function generateMetadata({ params }: { params: Promise<{ approach: string }> }): Promise<Metadata> {
  const { approach } = await params;
  const brief = approachBySlug(approach);
  return { title: brief ? `${brief.number} ${brief.name} — Studio Desk redesign preview` : 'Studio Desk redesign preview' };
}

export default async function ApproachPreviewPage({ params }: { params: Promise<{ approach: string }> }) {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();
  const { approach } = await params;
  const brief = APPROACHES.find((item) => item.slug === approach);
  if (!brief) notFound();
  const Mockup = MOCKUPS[brief.slug];
  return <PreviewFrame slug={brief.slug}><Mockup /></PreviewFrame>;
}
