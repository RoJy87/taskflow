import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';
import { resolve } from 'path';

export default defineConfig({
  // SWC нужен из-за emitDecoratorMetadata: esbuild его не поддерживает, а NestJS DI
  // без design:paramtypes не может определить зависимости конструктора.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.spec.ts'],
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 120000,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    reporters: ['default'],
  },
  resolve: {
    alias: {
      '@taskflow/shared': resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
