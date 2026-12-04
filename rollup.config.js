import { defineConfig } from 'rollup';

import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import resolve from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import terser from '@rollup/plugin-terser';

export default defineConfig({
  input: 'src/index.ts',
  output: {
    file: 'dist/lib.cjs',
    format: 'cjs',
    sourcemap: true,
  },
  plugins: [
    typescript({
      tsconfig: './tsconfig.json',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/dev.ts', 'vitest.config.ts'],
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'bundler',
        noEmit: false,
        allowImportingTsExtensions: false,
        rewriteRelativeImportExtensions: true,
        declaration: false,
        declarationMap: false,
      },
    }),
    json(),
    resolve(),
    commonjs(),
    terser({
      format: {
        comments: false,
      },
      compress: true,
      mangle: false,
    }),
  ],
  external: [
    '@nonth/pcsclite',
    'fastify',
    'iconv-lite',
    'crypto',
    'node:crypto',
    'fs',
    'path',
  ],
});
