import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Comanda', template: '%s · Comanda' },
  description: 'Pedidos e cozinha em tempo real para serviço rápido.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
