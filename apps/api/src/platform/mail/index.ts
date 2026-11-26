import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  /** Texto simples: chega a qualquer cliente de email, e não há HTML para escapar. */
  text: string;
}

/**
 * Enviar emails. Uma interface, como o `ObjectStorage` e o `PaymentProvider`: os módulos
 * nunca sabem se o email sai por SMTP ou fica em memória.
 *
 * Em desenvolvimento e na demo, o SMTP é o Mailpit do Compose (http://localhost:8025): o
 * email é enviado a sério, mas fica preso lá, e vê-se numa página web. Para enviar para
 * caixas de correio reais basta mudar `SMTP_URL` (ex.: um serviço com plano gratuito).
 */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(url: string, from: string) {
    this.transport = nodemailer.createTransport(url);
    this.from = from;
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

/** Para os testes: guarda o que "enviou", e deixa esperar por um email em particular. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  private readonly waiting: { to: string; resolve: (m: MailMessage) => void }[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    // Quem esperava por este destinatário recebe-o, e sai da lista.
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const w = this.waiting[i];
      if (w?.to !== message.to) continue;
      this.waiting.splice(i, 1);
      w.resolve(message);
    }
  }

  /** O próximo email para `to` (os pedidos de recuperação enviam-no sem esperar). */
  next(to: string, timeoutMs = 5000): Promise<MailMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Nenhum email para ${to}`)), timeoutMs);
      this.waiting.push({
        to,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  }
}

/** SMTP se houver `SMTP_URL`; senão memória (os testes). */
export function createMailer(config: { SMTP_URL?: string | undefined; MAIL_FROM: string }): Mailer {
  return config.SMTP_URL ? new SmtpMailer(config.SMTP_URL, config.MAIL_FROM) : new MemoryMailer();
}
