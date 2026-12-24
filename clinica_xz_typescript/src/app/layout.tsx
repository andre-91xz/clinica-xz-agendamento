import type { Metadata } from 'next';
import { Inter, Playfair_Display } from 'next/font/google';
import type { ReactNode } from 'react';
import { DemoSessionProvider } from '@/hooks/use-demo-session';
import { DemoShell } from '@/components/layout/DemoShell';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-playfair',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Clínica Lumière Estética — Demonstração de Agendamento',
  description:
    'Demonstração interativa de agendamento, gestão administrativa, CRM enxuto e confirmação simulada de WhatsApp.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${playfair.variable}`}>
      <body>
        <DemoSessionProvider>
          <DemoShell>{children}</DemoShell>
        </DemoSessionProvider>
      </body>
    </html>
  );
}
