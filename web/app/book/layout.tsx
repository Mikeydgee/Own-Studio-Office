import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { publicPageMetadata } from '../../lib/public-metadata';
import { WebMeasure } from '../web-measure';

export const metadata: Metadata = publicPageMetadata('book');

export default function BookLayout({ children }: { children: ReactNode }) {
  return <>{children}<WebMeasure routeClass="book" /></>;
}
