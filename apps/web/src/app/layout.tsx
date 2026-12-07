import type { Metadata } from 'next';
import './globals.css';
import { AppShell } from '@/components/AppShell';

export const metadata: Metadata = {
  title: 'VALK — Value-Added Learning for Kids',
  description:
    'VALK (Value-Added Learning for Kids): vetted 1-on-1 live online tutoring across laptop web, Android, and iOS with synchronized whiteboards, searchable transcripts, and private study notes.',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.ico?v=12', sizes: 'any' },
      { url: '/icon-192.png?v=12', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: '/favicon.ico?v=12',
    apple: '/icon-192.png?v=12',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
