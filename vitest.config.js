import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{core,server,client,eval}/test/**/*.test.js'],
    environment: 'node',
  },
});
