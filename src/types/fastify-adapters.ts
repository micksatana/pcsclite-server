import type { MemoryAdapter } from '../adapters/memory-adapter.ts';

declare module 'fastify' {
  interface FastifyInstance {
    adapters: {
      data: MemoryAdapter;
    };
  }
}

export {};
