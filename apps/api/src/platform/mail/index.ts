import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text: reaches any email client, and there is no HTML to escape. */
  text: string;
}

/**
 * Sending emails. An interface, like `ObjectStorage` and `PaymentProvider`: modules never
 * know whether the email goes out over SMTP or stays in memory.
 *
 * In development and in the demo, SMTP is the Compose Mailpit (http://localhost:8025): the
 * email is really sent, but trapped there, and shown on a web page. To send to real
 * mailboxes, just change `SMTP_URL` (e.g. a service with a free plan).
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

/** For tests: keeps what it "sent", and lets you wait for a particular email. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  private readonly waiting: { to: string; resolve: (m: MailMessage) => void }[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    // Whoever was waiting for this recipient gets it, and leaves the list.
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const w = this.waiting[i];
      if (w?.to !== message.to) continue;
      this.waiting.splice(i, 1);
      w.resolve(message);
    }
  }

  /** The next email to `to` (reset requests send it without waiting). */
  next(to: string, timeoutMs = 5000): Promise<MailMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No email for ${to}`)), timeoutMs);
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

/** SMTP if there is `SMTP_URL`; otherwise memory (tests). */
export function createMailer(config: { SMTP_URL?: string | undefined; MAIL_FROM: string }): Mailer {
  return config.SMTP_URL ? new SmtpMailer(config.SMTP_URL, config.MAIL_FROM) : new MemoryMailer();
}
