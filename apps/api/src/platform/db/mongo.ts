import mongoose from 'mongoose';

// Inside `inTransaction`, every Mongoose operation uses the transaction session on its
// own (AsyncLocalStorage). Repositories do not need to receive the session.
mongoose.set('transactionAsyncLocalStorage', true);

/**
 * The single Mongoose connection. MongoDB always runs as a replica set (even with one node),
 * because transactions need it (confirming a payment, publishing a menu).
 */
export async function connectMongo(url: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
}

/**
 * Waits until every model's indexes exist. Mongoose creates them in the background:
 * without waiting, on a new database, two records with the same email could both get in
 * before the unique index exists.
 */
export async function ensureIndexes(): Promise<void> {
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

/** Used by `/ready`: a real `ping`, not just the in-memory connection state. */
export async function pingMongo(): Promise<boolean> {
  try {
    const db = mongoose.connection.db;
    if (!db) return false;
    await db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `fn` in a transaction: either every write is kept, or none is. Used only where
 * several documents must change together (publishing a menu, confirming a payment).
 * Requires a replica set. Retries on its own on transient errors.
 */
export async function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return mongoose.connection.transaction(() => fn());
}
