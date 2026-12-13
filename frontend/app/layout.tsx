import type { Metadata } from 'next';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import { AppFooter } from '@/components/app-footer';
import { AppHeader } from '@/components/app-header';
import { Providers } from './providers';
import 'antd/dist/reset.css';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://adavaults.com'),
  title: 'AdaVaults',
  description:
    'Self-serve claim campaigns on Cardano: claim a reward by proving — in the transaction itself — that you delegate, hold, or are on the list.',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    url: 'https://adavaults.com',
    siteName: 'AdaVaults',
    title: 'AdaVaults',
    description:
      'Reward vaults that pay people who prove they delegate — in the claim transaction itself.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <AntdRegistry>
          <Providers>
            <AppHeader />
            <main style={{ maxWidth: 1120, margin: '0 auto', padding: '32px 24px 64px' }}>
              {children}
            </main>
            <AppFooter />
          </Providers>
        </AntdRegistry>
      </body>
    </html>
  );
}
