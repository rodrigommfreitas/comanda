import { Type } from 'typebox';
import { Uuid } from './common.ts';

/**
 * Eventos de tempo real (ADR 0001). A forma de cada evento é declarada aqui, uma vez:
 * o servidor publica-a no EventBus e o cliente SSE recebe-a com o mesmo tipo.
 */
export const MenuPublishedEvent = Type.Object({
  type: Type.Literal('menu.published'),
  payload: Type.Object({ versionId: Uuid }),
});
export type MenuPublishedEvent = Type.Static<typeof MenuPublishedEvent>;
