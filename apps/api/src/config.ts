import { hostname } from 'node:os';
import { Type } from 'typebox';
import { Value } from 'typebox/value';

/**
 * Configuration comes only from environment variables (the plan's three environments, §2.3).
 * It is validated at startup: if one is missing or invalid, the process does not start.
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
   * Redis for the cross-process EventBus (the API instances and the worker). Without it,
   * the bus stays in memory: fine for a single instance, but worker notices never reach the screens.
   */
  REDIS_URL: Type.Optional(Type.String({ minLength: 1 })),
  /**
   * S3-compatible object storage (product images). Without `S3_ENDPOINT`, images stay in
   * memory: fine for tests, but they are lost on restart.
   */
  S3_ENDPOINT: Type.Optional(Type.String({ minLength: 1 })),
  S3_BUCKET: Type.String({ minLength: 3, default: 'comanda-images' }),
  S3_REGION: Type.String({ default: 'us-east-1' }),
  S3_ACCESS_KEY: Type.Optional(Type.String({ minLength: 1 })),
  S3_SECRET_KEY: Type.Optional(Type.String({ minLength: 1 })),
  /**
   * SMTP server (e.g. `smtp://localhost:1025`, the Compose Mailpit). Without it, emails
   * stay in memory (tests) and nobody receives them.
   */
  SMTP_URL: Type.Optional(Type.String({ minLength: 1 })),
  MAIL_FROM: Type.String({ minLength: 3, default: 'Comanda <nao-responder@comanda.local>' }),
  /**
   * The site's public address, for the links in emails. NEVER the request `Host` header:
   * an attacker could put their own domain there and receive the reset token.
   */
  PUBLIC_URL: Type.String({ pattern: '^https?://[^/]+$', default: 'http://localhost:8080' }),
  /** Password reset requests per IP and email, per hour. */
  PASSWORD_RESET_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 5 }),
  /**
   * Origins from which the browser may send mutations (CSRF defence, on top of SameSite=Lax).
   * Comma-separated, without a trailing slash.
   */
  ALLOWED_ORIGINS: Type.String({
    default: 'http://localhost:3000,http://localhost:8080,https://localhost:8443',
  }),
  /**
   * Secret shared between the simulated payment provider and the webhook (HMAC).
   * In production, the equivalent is Stripe's "signing secret".
   */
  FAKE_PAYMENT_SECRET: Type.String({
    minLength: 32,
    default: 'dev-only-fake-payment-secret-change-me-in-production',
  }),
  /**
   * Stripe in TEST MODE for online orders (optional: without it, the simulator). Only test
   * keys (`sk_test_`) are accepted: this app never touches real money (plan, §9).
   * The webhook "signing secret" comes from the dashboard or from `stripe listen` (Stripe CLI).
   */
  STRIPE_SECRET_KEY: Type.Optional(Type.String({ pattern: '^sk_test_[A-Za-z0-9]+$' })),
  STRIPE_WEBHOOK_SECRET: Type.Optional(Type.String({ pattern: '^whsec_[A-Za-z0-9]+$' })),
  /**
   * Which addresses `X-Forwarded-For` is accepted from (Caddy). Without this, behind the proxy
   * every client would have the proxy's IP and share the same attempt limit.
   */
  TRUST_PROXY: Type.String({ default: 'loopback,linklocal,uniquelocal' }),
  /** Code requests and screen approvals per minute (against guessing the 6 digits). */
  PAIRING_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 10 }),
  /** Login attempts per IP and email, per minute. */
  LOGIN_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 10 }),
  /** Orders created per minute per client (screen, person or IP of an anonymous customer). */
  ORDER_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 30 }),
  /**
   * Orders created per minute across ALL stores of an organization ("noisy neighbour"):
   * one chain's peak does not slow the others down.
   */
  ORG_ORDER_RATE_LIMIT_MAX: Type.Integer({ minimum: 1, default: 600 }),
  /**
   * This instance's name, in the `X-Comanda-Instance` header of every response: shows
   * which instance behind Caddy answered. Defaults to the host name.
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
 * Default (default values) → Convert ("3001" becomes 3001) → Clean (only the declared
 * variables remain; the rest of the environment never enters the config) → Check.
 * We do not use `Value.Parse`: in TypeBox 1.x it only fixes the value with `correctiveParse` on.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  // An empty variable (`STRIPE_SECRET_KEY=` in .env) counts as absent.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const value = Value.Clean(Env, Value.Convert(Env, Value.Default(Env, present)));
  if (Value.Check(Env, value)) {
    // The two Stripe ones go together: without the secret no webhook could be verified,
    // and orders would stay unpaid with the money charged.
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
