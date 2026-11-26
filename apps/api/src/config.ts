import { hostname } from 'node:os';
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
  /**
   * Redis para o EventBus entre processos (as instâncias da API e o worker). Sem ele, o
   * bus fica em memória: serve uma só instância, e os avisos do worker não chegam aos ecrãs.
   */
  REDIS_URL: Type.Optional(Type.String({ minLength: 1 })),
  /**
   * Armazenamento de objetos compatível com S3 (as fotos dos produtos). Sem `S3_ENDPOINT`,
   * as fotos ficam em memória: serve os testes, mas perdem-se ao reiniciar.
   */
  S3_ENDPOINT: Type.Optional(Type.String({ minLength: 1 })),
  S3_BUCKET: Type.String({ minLength: 3, default: 'comanda-images' }),
  S3_REGION: Type.String({ default: 'us-east-1' }),
  S3_ACCESS_KEY: Type.Optional(Type.String({ minLength: 1 })),
  S3_SECRET_KEY: Type.Optional(Type.String({ minLength: 1 })),
  /**
   * Servidor SMTP (ex.: `smtp://localhost:1025`, o Mailpit do Compose). Sem ele, os emails
   * ficam em memória (os testes) e ninguém os recebe.
   */
  SMTP_URL: Type.Optional(Type.String({ minLength: 1 })),
  MAIL_FROM: Type.String({ minLength: 3, default: 'Comanda <nao-responder@comanda.local>' }),
  /**
   * O endereço público do site, para os links nos emails. NUNCA o cabeçalho `Host` do
   * pedido: um atacante podia pôr lá o seu domínio e receber o token de recuperação.
   */
  PUBLIC_URL: Type.String({ pattern: '^https?://[^/]+$', default: 'http://localhost:8080' }),
  /** Pedidos de recuperação da palavra-passe por IP e email, por hora. */
  PASSWORD_RESET_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 5 }),
  /**
   * Origens de onde o browser pode fazer mutações (defesa CSRF, além do SameSite=Lax).
   * Separadas por vírgulas, sem barra final.
   */
  ALLOWED_ORIGINS: Type.String({
    default: 'http://localhost:3000,http://localhost:8080,https://localhost:8443',
  }),
  /**
   * Segredo partilhado entre o fornecedor de pagamentos simulado e o webhook (HMAC).
   * Em produção, o equivalente é o "signing secret" da Stripe.
   */
  FAKE_PAYMENT_SECRET: Type.String({
    minLength: 32,
    default: 'dev-only-fake-payment-secret-change-me-in-production',
  }),
  /**
   * A Stripe em MODO DE TESTE para o pedido online (opcional: sem ela, o simulado). Só se
   * aceitam chaves de teste (`sk_test_`): esta app nunca mexe em dinheiro real (plano, §9).
   * O "signing secret" do webhook vem do painel ou do `stripe listen` (Stripe CLI).
   */
  STRIPE_SECRET_KEY: Type.Optional(Type.String({ pattern: '^sk_test_[A-Za-z0-9]+$' })),
  STRIPE_WEBHOOK_SECRET: Type.Optional(Type.String({ pattern: '^whsec_[A-Za-z0-9]+$' })),
  /**
   * De que endereços se aceita o `X-Forwarded-For` (o Caddy). Sem isto, atrás do proxy
   * todos os clientes teriam o IP do proxy, e partilhariam o mesmo limite de tentativas.
   */
  TRUST_PROXY: Type.String({ default: 'loopback,linklocal,uniquelocal' }),
  /** Pedidos de código e aprovações de ecrãs, por minuto (contra adivinhar os 6 dígitos). */
  PAIRING_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 10 }),
  /** Tentativas de login por IP e email, por minuto. */
  LOGIN_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 10 }),
  /** Pedidos criados por minuto e por cliente (ecrã, pessoa ou IP de um cliente anónimo). */
  ORDER_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 30 }),
  /**
   * Pedidos criados por minuto em TODAS as lojas de uma organização ("vizinho barulhento"):
   * o pico de uma cadeia não abranda as outras.
   */
  ORG_ORDER_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 600 }),
  /**
   * O nome desta instância, no cabeçalho `X-Comanda-Instance` de cada resposta: mostra
   * qual das instâncias atrás do Caddy respondeu. Por omissão, o nome da máquina.
   */
  INSTANCE_ID: Type.String({ minLength: 1, maxLength: 64, default: hostname() }),
});

export type AppConfig = Type.Static<typeof Env>;

export function allowedOrigins(config: AppConfig): ReadonlySet<string> {
  return new Set(
    config.ALLOWED_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0),
  );
}

export class ConfigError extends Error {}

/**
 * Default (valores por omissão) → Convert ("3001" passa a 3001) → Clean (só ficam as
 * variáveis declaradas, o resto do ambiente nunca entra na config) → Check.
 * Não usamos `Value.Parse`: no TypeBox 1.x só corrige o valor com `correctiveParse` ativo.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  // Uma variável vazia (`STRIPE_SECRET_KEY=` no .env) conta como ausente.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const value = Value.Clean(Env, Value.Convert(Env, Value.Default(Env, present)));
  if (Value.Check(Env, value)) {
    // As duas da Stripe andam juntas: sem o segredo, nenhum webhook se podia verificar,
    // e os pedidos ficavam por pagar com o dinheiro cobrado.
    if ((value.STRIPE_SECRET_KEY === undefined) !== (value.STRIPE_WEBHOOK_SECRET === undefined)) {
      throw new ConfigError(
        'Configuração inválida:\n  STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET vão juntas (as duas ou nenhuma)',
      );
    }
    return value;
  }
  const lines = Value.Errors(Env, value).map((p) => `  ${p.instancePath || '/'}: ${p.message}`);
  throw new ConfigError(`Configuração inválida:\n${lines.join('\n')}`);
}
