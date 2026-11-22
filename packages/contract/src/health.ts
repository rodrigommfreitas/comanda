import { Type } from 'typebox';

/** `/health`: o processo responde. Não toca em dependências. */
export const Health = Type.Object({
  status: Type.Literal('ok'),
  uptime: Type.Number({ minimum: 0 }),
});
export type Health = Type.Static<typeof Health>;

const DependencyStatus = Type.Union([Type.Literal('up'), Type.Literal('down')]);

/** `/ready`: as dependências estão acessíveis. 503 quando alguma está em baixo. */
export const Readiness = Type.Object({
  status: Type.Union([Type.Literal('ready'), Type.Literal('unavailable')]),
  checks: Type.Object({
    mongo: DependencyStatus,
  }),
});
export type Readiness = Type.Static<typeof Readiness>;
