import { createServer, initializePcsc } from './external/index.ts';

const server = createServer();
const pcsc = initializePcsc(server);

await server.listen({ port: 3000, host: '0.0.0.0' });

let shuttingDown = false;

const shutdown = async (signal: string) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  server.log.info(`shutting down on ${signal}`);

  try {
    pcsc.close();
  } catch (error) {
    server.log.error(error);
  }

  try {
    await server.close();
  } catch (error) {
    server.log.error(error);
  }

  process.exit(0);
};

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});
