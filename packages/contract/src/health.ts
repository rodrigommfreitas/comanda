import { Type } from 'typebox';

/** `/health`: the process answers. It does not touch dependencies. */
export const Health = Type.Object({
  status: Type.Literal('ok'),
  uptime: Type.Number({ minimum: 0 }),
});
export type Health = Type.Static<typeof Health>;

const DependencyStatus = Type.Union([Type.Literal('up'), Type.Literal('down')]);

/** `/ready`: the dependencies are reachable. 503 when one of them is down. */
export const Readiness = Type.Object({
  status: Type.Union([Type.Literal('ready'), Type.Literal('unavailable')]),
  checks: Type.Object({
    mongo: DependencyStatus,
  }),
});
export type Readiness = Type.Static<typeof Readiness>;
