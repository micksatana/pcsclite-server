import type { FastifyInstance } from 'fastify';
import pcsclite, {
  type CardReader,
  type PCSCLite,
  type Status,
} from '@nonth/pcsclite';
import iconvLite from 'iconv-lite';

import { parseApduCommandError } from '../entities/apdu-command-error.ts';
import { StandardCommands } from '../entities/apdu-commands.ts';
import { scanThaiIdCard } from '../use-cases/thai-id-card.ts';
import { delay } from '../utils/delay.ts';
import '../types/fastify-adapters.ts';

// @nonth/pcsclite is CJS; NodeNext types the default import as the module namespace.
const createPcsc = pcsclite as unknown as () => PCSCLite;

const TRANSMIT_TIMEOUT_MS = 10_000;
const CARD_SETTLE_MS = 300;
const SCAN_RETRY_LIMIT = 3;

const scanningReaders = new Set<string>();
/** Bumped on insert/remove so stale scans cannot write after a new session. */
const readerSessions = new Map<string, number>();

const nextSession = (readerName: string) => {
  const session = (readerSessions.get(readerName) ?? 0) + 1;
  readerSessions.set(readerName, session);
  return session;
};

const isCurrentSession = (readerName: string, session: number) =>
  readerSessions.get(readerName) === session;

const disconnectAsync = (reader: CardReader, disposition: number) =>
  new Promise<void>((resolve) => {
    reader.disconnect(disposition, () => resolve());
  });

/** PC/SC errors that mean the card left mid-scan (not a real failure). */
export const isCardGoneError = (message: string) =>
  /invalid handle|0x80100003|SCARD_E_INVALID_HANDLE|SCARD_W_REMOVED_CARD|SCARD_E_NO_SMARTCARD|card was removed/i.test(
    message
  );

export const onDisconnectCallbackWith =
  (server: FastifyInstance) => (reader: CardReader) => () => {
    server.log.info(`${reader.name}: disconnected due to an error`);
  };

export const rejectTimeoutWith =
  (reject: (reason: string) => void) => () => {
    reject('Timeout');
  };

export const onTransmitResponseDataWith =
  (server: FastifyInstance) =>
  (reader: CardReader) =>
  (protocol: number) =>
  (
    resolve: (data: Buffer) => void,
    reject: (reason: string) => void
  ) =>
  (error: Error | null, data: Buffer) => {
    if (error) {
      // Card pulled during scan: disconnect already happened (or will); don't alarm.
      if (isCardGoneError(error.message)) {
        reject(error.message);
        return;
      }
      server.log.error(`${reader.name}: ${error.message}`);
      reader.disconnect(onDisconnectCallbackWith(server)(reader));
      reject(error.message);
      return;
    }

    if (!data || data.length < 2) {
      reject(`Short APDU response (${data?.length ?? 0} bytes)`);
      return;
    }

    const field = data.subarray(0, data.length - 2);
    const sw1 = data[data.length - 2]!;
    const sw2 = data[data.length - 1]!;

    if (sw1 === 0x90 && sw2 === 0x00) {
      resolve(field);
      return;
    }

    if (sw1 === 0x61) {
      // Bytes still available — Thai ID SELECT typically returns 61XX first.
      const expectedLength = sw2;
      reader.transmit(
        Buffer.from([...StandardCommands.GetResponse, expectedLength]),
        expectedLength + 2,
        protocol,
        onTransmitResponseDataWith(server)(reader)(protocol)(resolve, reject)
      );
      return;
    }

    const apduError = parseApduCommandError(sw1, sw2);

    if (apduError) {
      if (apduError.level === 'warning') {
        server.log.warn(`${reader.name}: ${apduError.message}`);
      } else {
        server.log.error(`${reader.name}: ${apduError.message}`);
      }
      reject(apduError.message);
    } else {
      reject(`Unknown error [${sw1.toString()},${sw2.toString()}]`);
    }
  };

export const transmitWith =
  (server: FastifyInstance) =>
  (reader: CardReader) =>
  (protocol: number) =>
  async (data: number[], resultLength?: number) => {
    // Prefer an explicit length. Otherwise treat the last APDU byte as Le, but
    // never go below 256+2 — SELECT (and similar case-3 APDUs) end with AID
    // bytes, not Le, so a tiny inferred size truncates the FCI ("TH") response.
    const inferredLength = (data[data.length - 1] ?? 0) + 2;
    const responseLength = resultLength ?? Math.max(inferredLength, 258);

    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(`Transmit timeout after ${TRANSMIT_TIMEOUT_MS}ms`);
      }, TRANSMIT_TIMEOUT_MS);

      reader.transmit(
        Buffer.from(data),
        responseLength,
        protocol,
        (error, response) => {
          clearTimeout(timer);
          onTransmitResponseDataWith(server)(reader)(protocol)(resolve, reject)(
            error,
            response
          );
        }
      );
    });
  };

const scanConnectedCard = async (
  server: FastifyInstance,
  reader: CardReader,
  protocol: number,
  session: number
) => {
  if (!isCurrentSession(reader.name, session)) {
    return;
  }

  if (scanningReaders.has(reader.name)) {
    server.log.warn(`${reader.name}: scan already in progress, skip`);
    return;
  }

  scanningReaders.add(reader.name);
  const transmitter = transmitWith(server)(reader)(protocol);

  try {
    server.log.info(`${reader.name}: scanning Thai ID card`);
    const card = await scanThaiIdCard(
      transmitter,
      iconvLite.decode.bind(iconvLite),
      {
        photo: process.env.PCSCLITE_READ_PHOTO !== '0',
        onPartial: async (partial) => {
          if (!isCurrentSession(reader.name, session)) {
            return;
          }
          // Don't revive a cleared card if it was removed mid-scan.
          if (!(reader.state & reader.SCARD_STATE_PRESENT)) {
            return;
          }
          await server.adapters.data.set(partial);
          server.log.info(
            `${reader.name}: card updated (${partial.uid}, photo=${
              partial.photo ? 'yes' : 'no'
            })`
          );
        },
      }
    );

    if (!isCurrentSession(reader.name, session)) {
      return;
    }

    if (card) {
      // reader.state can lag briefly after connect; session checks already guard removals.
      await server.adapters.data.set(card);
      server.log.info(`${reader.name}: card scan complete (${card.uid})`);
    } else {
      server.log.warn(`${reader.name}: unsupported or unreadable card`);
    }
  } catch (scanError) {
    const message =
      scanError instanceof Error ? scanError.message : String(scanError);

    if (isCardGoneError(message)) {
      server.log.info(`${reader.name}: scan aborted (card removed)`);
    } else {
      server.log.error(`${reader.name}: scan failed: ${message}`);
    }
  } finally {
    scanningReaders.delete(reader.name);
  }
};

export const onReaderConnectedWith =
  (server: FastifyInstance, session?: number) =>
  (reader: CardReader) =>
  async (error: Error | null, protocol: number) => {
    server.log.info(`${reader.name}: connected protocol=${protocol}`);
    if (error) {
      server.log.error(`${reader.name}: ${error.message}`);
      return;
    }

    // pcsclite calls connect(cb) with no protocol when already connected.
    if (typeof protocol !== 'number') {
      server.log.warn(`${reader.name}: missing protocol, skip scan`);
      return;
    }

    const activeSession = session ?? readerSessions.get(reader.name) ?? 0;
    await scanConnectedCard(server, reader, protocol, activeSession);
  };

export const onReaderDisconnectedWith =
  (server: FastifyInstance) => (reader: CardReader) => (error?: Error) => {
    if (error) {
      server.log.error(error);
    } else {
      server.log.info(`${reader.name}: disconnected`);
    }
  };

export const onReaderRemovedWith =
  (server: FastifyInstance) => (reader: CardReader) => () => () => {
    server.log.info(`${reader.name}: removed`);
  };

const startInsertScan = (
  server: FastifyInstance,
  reader: CardReader,
  session: number
) => {
  void (async () => {
    for (let attempt = 1; attempt <= SCAN_RETRY_LIMIT; attempt++) {
      if (!isCurrentSession(reader.name, session)) {
        return;
      }

      await delay(attempt === 1 ? CARD_SETTLE_MS : 250);

      if (!isCurrentSession(reader.name, session)) {
        return;
      }

      // Always reset the card session before scanning — leftover connected
      // state after remove/reinsert often yields missing protocol / null reads.
      await disconnectAsync(reader, reader.SCARD_RESET_CARD);

      if (!isCurrentSession(reader.name, session)) {
        return;
      }

      await new Promise<void>((resolve) => {
        reader.connect(
          { share_mode: reader.SCARD_SHARE_SHARED },
          (error, protocol) => {
            void (async () => {
              await onReaderConnectedWith(
                server,
                session
              )(reader)(error, protocol);
              resolve();
            })();
          }
        );
      });

      if (!isCurrentSession(reader.name, session)) {
        return;
      }

      const latest = await server.adapters.data.latest();
      if (latest) {
        return;
      }

      server.log.warn(
        `${reader.name}: scan attempt ${attempt}/${SCAN_RETRY_LIMIT} produced no card`
      );
    }
  })();
};

export const onStatusChangedWith =
  (server: FastifyInstance) =>
  (reader: CardReader) =>
  (status: Status) => {
    // pcsclite may emit an initial status while reader.state is still unset;
    // treat that as UNAWARE (0) so we do not fake a "card removed".
    const previousState = reader.state ?? 0;
    const changes = previousState ^ status.state;
    server.log.info(`${reader.name}: state[${previousState},${status.state}]`);

    if (!changes) {
      return;
    }

    if (
      changes & reader.SCARD_STATE_EMPTY &&
      status.state & reader.SCARD_STATE_EMPTY &&
      previousState & reader.SCARD_STATE_PRESENT
    ) {
      server.log.info(`${reader.name}: card removed`);
      // Invalidate in-flight scan writes and allow a fresh insert immediately.
      nextSession(reader.name);
      scanningReaders.delete(reader.name);
      void server.adapters.data.set();
      // Defer PC/SC calls — status callback runs while the native mutex is held.
      setImmediate(() => {
        reader.disconnect(
          reader.SCARD_LEAVE_CARD,
          onReaderDisconnectedWith(server)(reader)
        );
      });
      return;
    }

    if (
      changes & reader.SCARD_STATE_PRESENT &&
      status.state & reader.SCARD_STATE_PRESENT
    ) {
      server.log.info(`${reader.name}: card inserted`);
      const session = nextSession(reader.name);
      // Defer out of the native status callback to avoid mutex deadlock.
      setImmediate(() => {
        startInsertScan(server, reader, session);
      });
    }
  };

export const onReaderDetectedWith =
  (server: FastifyInstance) => (reader: CardReader) => {
    server.log.info(`${reader.name}: detected`);

    reader.on('error', onReaderErrorWith(server)(reader));
    reader.on('status', onStatusChangedWith(server)(reader));
    reader.on('end', onReaderRemovedWith(server)(reader));
  };

export const onReaderErrorWith =
  (server: FastifyInstance) => (reader: CardReader) => (error: Error) => {
    server.log.error(`${reader.name}: ${error.message}`);
  };

export const initializePcsc = (server: FastifyInstance) => {
  const pcsc = createPcsc();

  pcsc.on('reader', onReaderDetectedWith(server));

  return pcsc;
};
