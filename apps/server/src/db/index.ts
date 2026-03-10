import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import * as schema from './schema';

const createDrizzle = (conn: Sql) => drizzle(conn, { schema });

export const createDb = (url: string) => {
  const conn = postgres(url);
  const db = createDrizzle(conn);
  return { db, conn };
};

export type DB = ReturnType<typeof createDrizzle>;

// Singleton database instance for VPS/server environments
let singletonDb: ReturnType<typeof createDrizzle> | null = null;

export function getDb(): ReturnType<typeof createDrizzle> {
  if (!singletonDb) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL environment variable is not set');
    }
    const conn = postgres(databaseUrl);
    singletonDb = createDrizzle(conn);
  }
  return singletonDb;
}

// Note: Use getDb() to get the initialized database instance
