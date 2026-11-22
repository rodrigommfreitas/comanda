import mongoose from 'mongoose';

// Dentro de `inTransaction`, todas as operações do Mongoose usam a sessão da transação
// sozinhas (AsyncLocalStorage). Os repositórios não precisam de receber a sessão.
mongoose.set('transactionAsyncLocalStorage', true);

/**
 * Ligação única do Mongoose. O MongoDB corre sempre em replica set (mesmo com um nó),
 * porque as transações precisam dele (confirmar um pagamento, publicar um menu).
 */
export async function connectMongo(url: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
}

/**
 * Espera que os índices de todos os modelos existam. O Mongoose cria-os em segundo
 * plano: sem esperar, numa base de dados nova, dois registos com o mesmo email podiam
 * entrar ambos antes de o índice único existir.
 */
export async function ensureIndexes(): Promise<void> {
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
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

/**
 * Corre `fn` numa transação: ou todas as escritas ficam, ou nenhuma. Só se usa onde
 * vários documentos têm de mudar juntos (publicar um menu, confirmar um pagamento).
 * Exige replica set. Repete sozinho em erros transitórios.
 */
export async function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return mongoose.connection.transaction(() => fn());
}
