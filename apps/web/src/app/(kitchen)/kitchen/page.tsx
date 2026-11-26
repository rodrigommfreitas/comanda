import type { Metadata } from 'next';
import { AssemblyScreen } from '@/components/kitchen/assembly-screen';
import { ModePicker } from '@/components/kitchen/mode-picker';
import { StationScreen } from '@/components/kitchen/station-screen';
import { VolumeScreen } from '@/components/kitchen/volume-screen';
import { StorePicker } from '@/components/screens/store-picker';

export const metadata: Metadata = { title: 'Cozinha' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * O KDS: `?store=…` escolhe a loja; `&station=…` faz dele uma posição (com `&mode=volume`,
 * a vista de volume dessa posição), `&mode=assembly` a montagem. O endereço guarda a
 * escolha: recarregar o ecrã volta ao mesmo modo.
 */
export default async function KitchenPage({ searchParams }: PageProps<'/kitchen'>) {
  const params = await searchParams;
  const store = one(params.store);
  const station = one(params.station);
  const mode = one(params.mode);

  if (store && station && mode === 'volume') {
    return <VolumeScreen storeId={store} stationId={station} />;
  }
  if (store && station) return <StationScreen storeId={store} stationId={station} />;
  if (store && mode === 'assembly') return <AssemblyScreen storeId={store} />;
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Cozinha</h1>
      {store ? <ModePicker storeId={store} /> : <StorePicker basePath="/kitchen" />}
    </main>
  );
}
