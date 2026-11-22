import type { Metadata } from 'next';
import { AdminHome } from '@/components/admin/admin-home';

export const metadata: Metadata = { title: 'Backoffice' };

export default function AdminPage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Backoffice</h1>
      <AdminHome />
    </main>
  );
}
