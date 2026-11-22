import Link from 'next/link';
import { ApiStatus } from '@/components/api-status';

const AREAS = [
  { href: '/demo/centro', label: 'Pedido online', who: 'Cliente' },
  { href: '/kiosk', label: 'Quiosque', who: 'Dispositivo emparelhado' },
  { href: '/pos', label: 'Caixa', who: 'Operador de caixa' },
  { href: '/kitchen', label: 'Cozinha (KDS)', who: 'Posição ou montagem' },
  { href: '/board', label: 'Ecrã de estado', who: 'TV da loja' },
  { href: '/admin', label: 'Backoffice', who: 'Organização e loja' },
  { href: '/login', label: 'Entrar', who: 'Caixa, backoffice e clientes' },
  { href: '/pair', label: 'Emparelhar ecrã', who: 'Ecrã por emparelhar' },
] as const;

export default function Home() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-4xl font-bold">Comanda</h1>
        <p className="text-muted-foreground">
          Pedidos e cozinha em tempo real para serviço rápido.
        </p>
      </header>
      <nav aria-label="Áreas">
        <ul className="grid gap-3 sm:grid-cols-2">
          {AREAS.map((area) => (
            <li key={area.href}>
              <Link
                href={area.href}
                className="block rounded-lg border bg-card p-4 hover:bg-accent"
              >
                <span className="block font-medium">{area.label}</span>
                <span className="block text-sm text-muted-foreground">{area.who}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <ApiStatus />
    </main>
  );
}
