import { Type } from 'typebox';
import { Value } from 'typebox/value';

/**
 * Configuração vinda só de variáveis de ambiente (os três ambientes do plano, §2.3).
 * É validada no arranque: se faltar alguma ou tiver um valor inválido, o processo não arranca.
 */
const Env = Type.Object({
  NODE_ENV: Type.Union(
    [Type.Literal('development'), Type.Literal('test'), Type.Literal('production')],
    { default: 'development' },
  ),
  HOST: Type.String({ default: '0.0.0.0' }),
  PORT: Type.Integer({ minimum: 1, maximum: 65535, default: 3001 }),
  LOG_LEVEL: Type.Union(
    [
      Type.Literal('fatal'),
      Type.Literal('error'),
      Type.Literal('warn'),
      Type.Literal('info'),
      Type.Literal('debug'),
      Type.Literal('trace'),
      Type.Literal('silent'),
    ],
    { default: 'info' },
  ),
  MONGO_URL: Type.String({ minLength: 1 }),
});

export type AppConfig = Type.Static<typeof Env>;

export class ConfigError extends Error {}

/**
 * Default (valores por omissão) → Convert ("3001" passa a 3001) → Clean (só ficam as
 * variáveis declaradas, o resto do ambiente nunca entra na config) → Check.
 * Não usamos `Value.Parse`: no TypeBox 1.x só corrige o valor com `correctiveParse` ativo.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const value = Value.Clean(Env, Value.Convert(Env, Value.Default(Env, { ...env })));
  if (Value.Check(Env, value)) return value;
  const lines = Value.Errors(Env, value).map((p) => `  ${p.instancePath || '/'}: ${p.message}`);
  throw new ConfigError(`Configuração inválida:\n${lines.join('\n')}`);
}
