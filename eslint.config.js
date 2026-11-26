// @ts-check
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const WEB = ['apps/web/**/*.{ts,tsx}', 'packages/ui/**/*.{ts,tsx}'];

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/.next/**', '**/dist/**', 'docs/**', '**/next-env.d.ts'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },

  // ---------------------------------------------------------------- API
  {
    files: ['apps/api/src/**/*.ts'],
    rules: {
      // Regra 3: nenhum `as` em dados vindos do pedido. Proibimos todos (o `as const` continua
      // permitido); uma exceção justifica-se com um comentário eslint-disable.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    // ADR 0003: um módulo só importa o `index.ts` de outro módulo, nunca o seu interior.
    files: ['apps/api/src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`^\.\./(?!\.\.)[^/]+/(?!index\.ts$).+`,
              message: 'Importa só modules/<outro>/index.ts (a API pública do módulo).',
            },
          ],
        },
      ],
    },
  },
  {
    // A plataforma não depende dos módulos; são os módulos que dependem dela.
    files: ['apps/api/src/platform/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: String.raw`/modules/`, message: 'A plataforma não importa módulos.' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------- Web
  {
    // Os Web Workers e o Service Worker servidos tal como estão (sem build).
    files: ['apps/web/public/**/*.js'],
    languageOptions: { globals: { ...globals.worker, ...globals.serviceworker } },
  },
  ...nextVitals.map((config) => ({ ...config, files: WEB })),
  {
    files: WEB,
    languageOptions: { globals: { ...globals.browser } },
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      // Regra 13: nunca uma <div> clicável nem interações em elementos não interativos.
      'jsx-a11y/no-static-element-interactions': 'error',
      'jsx-a11y/click-events-have-key-events': 'error',
      'jsx-a11y/no-noninteractive-element-interactions': 'error',
      'jsx-a11y/interactive-supports-focus': 'error',
    },
  },
);
