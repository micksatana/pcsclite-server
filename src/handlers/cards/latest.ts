import type { RouteHandlerMethod } from 'fastify';

import '../../types/fastify-adapters.ts';

export const handleLatestCards: RouteHandlerMethod = async (request, reply) => {
  const data = request.server.adapters.data;

  reply.code(200).send(await data.latest());

  return;
};
