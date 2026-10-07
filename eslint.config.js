import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // core/ must run unchanged in Node, the browser and the evaluation harness,
    // so it may only use globals that exist in all three.
    files: ['core/**/*.js'],
    languageOptions: { globals: { ...globals['shared-node-browser'] } },
  },
  {
    files: ['client/src/**/*.js', 'client/test/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
  },
  {
    // Placeholders replaced at build time by client/vite.config.js.
    files: ['client/src/sw-template.js'],
    languageOptions: { globals: { __PRECACHE__: 'readonly' } },
  },
];
