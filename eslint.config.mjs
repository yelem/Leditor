import js from '@eslint/js'
import ts from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'

export default ts.config(
  { ignores: ['node_modules', 'out', 'dist', 'dist-*', 'site/dist'] },
  js.configs.recommended,
  ts.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'site/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' }
  },
  {
    rules: {
      // The compiler reports these, with fewer false alarms.
      'no-undef': 'off',
      // Control characters are what those expressions are looking for.
      'no-control-regex': 'off',
      // What is thrown is the text shown to the writer.
      'preserve-caught-error': 'off',
      'no-useless-assignment': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }]
    }
  }
)
