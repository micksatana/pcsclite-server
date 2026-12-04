import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import req from 'supertest';

import packageJson from '../package.json' with { type: 'json' };
import { createServer } from '../src/external/server.ts';

describe('GET /status', () => {
  const server = createServer();

  beforeAll(async () => {
    await server.listen();
  });

  it('OK', async () => {
    const res = await req(server.server).get('/status');

    expect(res.status).toEqual(200);
    expect(res.body.status).toEqual('OK');
    expect(res.body.version).toEqual(packageJson.version);
  });

  afterAll(async () => {
    server.close();
  });
});
