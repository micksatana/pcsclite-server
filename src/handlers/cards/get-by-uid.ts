import type { FastifyReply, FastifyRequest } from 'fastify';

import '../../types/fastify-adapters.ts';

export const handleGetByUid = async (
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply
) => {
  const data = request.server.adapters.data;

  reply.code(200).send(await data.get(request.params.uid));

  return;
};
