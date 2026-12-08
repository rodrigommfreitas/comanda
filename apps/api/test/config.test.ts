import { hostname } from 'node:os';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('applies the defaults and converts PORT', () => {
    const config = loadConfig({ MONGO_URL: 'mongodb://x', PORT: '4000', PATH: '/bin' });
    expect(config).toEqual({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      LOG_LEVEL: 'info',
      MONGO_URL: 'mongodb://x',
      ALLOWED_ORIGINS: 'http://localhost:3000,http://localhost:8080,https://localhost:8443',
      TRUST_PROXY: 'loopback,linklocal,uniquelocal',
      PAIRING_RATE_LIMIT_MAX: 10,
      LOGIN_RATE_LIMIT_MAX: 10,
      MAIL_FROM: 'Comanda <nao-responder@comanda.local>',
      PUBLIC_URL: 'http://localhost:8080',
      PASSWORD_RESET_RATE_LIMIT_MAX: 5,
      ORDER_RATE_LIMIT_MAX: 30,
      ORG_ORDER_RATE_LIMIT_MAX: 600,
      INSTANCE_ID: hostname(),
      FAKE_PAYMENT_SECRET: 'dev-only-fake-payment-secret-change-me-in-production',
      // Without S3_ENDPOINT, images are kept in memory.
      S3_BUCKET: 'comanda-images',
      S3_REGION: 'us-east-1',
    });
  });

  it('fails at startup when MONGO_URL is missing', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('fails with an unknown NODE_ENV', () => {
    expect(() => loadConfig({ MONGO_URL: 'mongodb://x', NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('accepts only Stripe test keys, and only together with the webhook secret', () => {
    const base = { MONGO_URL: 'mongodb://x' };
    const secret = { STRIPE_WEBHOOK_SECRET: 'whsec_abc123' };
    expect(
      loadConfig({ ...base, ...secret, STRIPE_SECRET_KEY: 'sk_test_abc123' }).STRIPE_SECRET_KEY,
    ).toBe('sk_test_abc123');
    // A live key (real money) does not start.
    expect(() => loadConfig({ ...base, ...secret, STRIPE_SECRET_KEY: 'sk_live_abc123' })).toThrow(
      /STRIPE_SECRET_KEY/,
    );
    expect(() => loadConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_abc123' })).toThrow(
      /vão juntas/,
    );
    // Empty values in .env (`STRIPE_SECRET_KEY=`) count as absent.
    const empty = loadConfig({ ...base, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' });
    expect(empty.STRIPE_SECRET_KEY).toBeUndefined();
  });
});
