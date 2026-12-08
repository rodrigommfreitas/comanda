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
      // Rule 3: no `as` on request data. We forbid them all (`as const` is still
      // allowed); an exception is justified with an eslint-disable comment.
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    // ADR 0003: a module only imports another module's `index.ts`, never its internals.
    files: ['apps/api/src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`^\.\./(?!\.\.)[^/]+/(?!index\.ts$).+`,
              message: 'Import only modules/<other>/index.ts (the module public API).',
            },
          ],
        },
      ],
    },
  },
  {
    // The platform does not depend on the modules; the modules depend on it.
    files: ['apps/api/src/platform/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: String.raw`/modules/`, message: 'The platform does not import modules.' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------- Web
  {
    // Web Workers and the Service Worker are served as they are (no build).
    files: ['apps/web/public/**/*.js'],
    languageOptions: { globals: { ...globals.worker, ...globals.serviceworker } },
  },
  ...nextVitals.map((config) => ({ ...config, files: WEB })),
  {
    files: WEB,
    languageOptions: { globals: { ...globals.browser } },
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      // Rule 13: never a clickable <div> or interactions on non-interactive elements.
      'jsx-a11y/no-static-element-interactions': 'error',
      'jsx-a11y/click-events-have-key-events': 'error',
      'jsx-a11y/no-noninteractive-element-interactions': 'error',
      'jsx-a11y/interactive-supports-focus': 'error',
    },
  },
);
