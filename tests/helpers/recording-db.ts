import { drizzle } from 'drizzle-orm/pg-proxy';
import * as schema from '@/db/schema';

export type RecordedQuery = { sql: string; params: unknown[] };

// A stand-in for '@/db/client' that never connects anywhere. It records the SQL the code would
// have sent, and answers with whatever rows `respond` returns (each row: values in column order).
export function createRecordingDb(respond: (query: RecordedQuery) => unknown[][]) {
  const queries: RecordedQuery[] = [];
  const db = drizzle(
    async (sql, params) => {
      const query = { sql, params };
      queries.push(query);
      return { rows: respond(query) };
    },
    { schema },
  );
  // The proxy driver has no transactions; run the callback directly, marking where it starts.
  Object.assign(db, {
    transaction: async (callback: (transaction: typeof db) => unknown) => {
      queries.push({ sql: 'begin', params: [] });
      return callback(db);
    },
  });
  return { db, queries };
}
