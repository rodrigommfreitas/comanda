import mongoose from 'mongoose';

/**
 * Ligação única do Mongoose. O MongoDB corre sempre em replica set (mesmo com um nó),
 * porque as transações precisam dele (confirmar um pagamento, publicar um menu).
 */
export async function connectMongo(url: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

/** Usado pelo `/ready`: um `ping` real, e não só o estado da ligação em memória. */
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
