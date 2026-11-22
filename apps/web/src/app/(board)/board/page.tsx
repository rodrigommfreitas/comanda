import type { Metadata } from 'next';
import { BoardScreen } from '@/components/board/board-screen';
import { StorePicker } from '@/components/screens/store-picker';

export const metadata: Metadata = { title: 'Ecrã de estado' };

export default async function BoardPage({ searchParams }: PageProps<'/board'>) {
  const params = await searchParams;
  const store = Array.isArray(params.store) ? params.store[0] : params.store;
  if (store) return <BoardScreen storeId={store} />;
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Ecrã de estado</h1>
      <StorePicker basePath="/board" />
    </main>
  );
}
