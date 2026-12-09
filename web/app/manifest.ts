import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Own. Studio Desk', short_name: 'Studio Desk', lang: 'en-GB', id: '/', start_url: '/', scope: '/',
    display: 'standalone', background_color: '#f4f1ea', theme_color: '#1c1a16',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
    ]
  };
}
