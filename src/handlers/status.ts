import type { RouteHandlerMethod } from 'fastify';

import packageJson from '../../package.json' with { type: 'json' };

export const handleStatus: RouteHandlerMethod = async (_request, reply) => {
  reply.code(200).send({
    status: 'OK',
    version: packageJson.version,
  });
  return;
};
