import type { DataAdapter } from '../entities/data-adapter.ts';
import type { ThaiIdCard } from '../use-cases/thai-id-card.ts';

const _dict: {
  [uid: string]: ThaiIdCard;
} = {};
const _sequence: Array<string | null> = [];

export type MemoryAdapter = DataAdapter<ThaiIdCard>;

export const memoryAdapter: MemoryAdapter = {
  set: async (card?) => {
    _sequence.filter((c) => !!c);

    if (card) {
      _dict[card.uid] = card;
      _sequence.push(card.uid);
    } else {
      _sequence.push(null);
    }
  },
  get: async (uid: string) => {
    return _dict[uid];
  },
  latest: async () => {
    const latestUid = _sequence[_sequence.length - 1];
    // Explicit null means "card removed" / cleared — do not fall back to older reads.
    if (!latestUid) {
      return null;
    }
    return _dict[latestUid] ?? null;
  },
};
