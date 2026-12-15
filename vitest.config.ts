import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.{ts,tsx}'], alias: { '@': new URL('./src', import.meta.url).pathname }, testTimeout: 60000, hookTimeout: 60000, fileParallelism: false } });
