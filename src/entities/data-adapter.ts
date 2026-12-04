import type { Readable } from './readable.ts';
import type { Storable } from './storable.ts';

export type DataAdapter<IdentifiableCard> = Readable<IdentifiableCard> &
  Storable<IdentifiableCard>;
