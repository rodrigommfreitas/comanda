import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Utilizadores e sessões NÃO são dados de um inquilino: uma pessoa existe por si e pode
 * ter papéis em várias organizações e lojas. Por isso não têm organizationId.
 */
const userSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    email: { type: String, required: true },
    name: { type: String, required: true },
    // Só existe aqui, na fronteira do armazenamento. Nenhum esquema TypeBox o conhece.
    passwordHash: { type: String, required: true },
  },
  { timestamps: true, versionKey: false },
);
userSchema.index({ email: 1 }, { unique: true });

const sessionSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    // SHA-256 do token do cookie. O token em claro nunca é guardado.
    tokenHash: { type: String, required: true },
    userId: { type: String, required: true },
    userAgent: { type: String },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// Cada pedido procura a sessão pelo hash.
sessionSchema.index({ tokenHash: 1 }, { unique: true });
// "Terminar sessão em todos os dispositivos" e cortar as sessões de um membro removido.
sessionSchema.index({ userId: 1 });
// TTL: o MongoDB apaga a sessão quando expiresAt passa (com até ~60 s de atraso,
// por isso a leitura também filtra por expiresAt).
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const UserModel = mongoose.model('User', userSchema);
export const SessionModel = mongoose.model('Session', sessionSchema);
