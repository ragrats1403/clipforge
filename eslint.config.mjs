import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**', '**/src/generated/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error'
    }
  },
  {
    files: ['tests/native/**/*.{cjs,mjs}'],
    languageOptions: {
      globals: Object.fromEntries(['AbortController', 'AbortSignal', 'Buffer', 'clearTimeout',
        'console', 'fetch', 'process', 'setImmediate', 'setTimeout'].map(name => [name, 'readonly']))
    }
  },
  {
    files: ['tests/native/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { __dirname: 'readonly', __filename: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  }
);
