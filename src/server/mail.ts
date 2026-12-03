export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

const FOOTER = '\n\n--\nData Sharing Solution Providers, gefaciliteerd door CoE-DSC\nDit bericht is automatisch verstuurd. Vragen? Mail naar info@coe-dsc.nl.';

/** Zonder SMTP_URL (lokaal ontwikkelen): berichten verschijnen in de serverlog. */
const consoleMailer: Mailer = {
  async send(msg) {
    console.info(`\n[mail] aan: ${msg.to}\n[mail] onderwerp: ${msg.subject}\n${msg.text}\n[mail] einde\n`);
  },
};

async function smtpMailer(url: string, from: string): Promise<Mailer> {
  const nodemailer = (await import('nodemailer')).default;
  const transport = nodemailer.createTransport(url);
  return {
    async send(msg) {
      await transport.sendMail({ from, to: msg.to, subject: msg.subject, text: msg.text });
    },
  };
}

const key = Symbol.for('dssp.mailer');
type G = typeof globalThis & { [key]?: Promise<Mailer> };

export function getMailer(): Promise<Mailer> {
  const g = globalThis as G;
  g[key] ??= (async () => {
    const url = process.env.SMTP_URL;
    if (!url || url.includes('smtp.example')) {
      if (process.env.NODE_ENV === 'production') console.warn('[mail] SMTP_URL ontbreekt: e-mail wordt alleen gelogd.');
      return consoleMailer;
    }
    return smtpMailer(url, process.env.MAIL_FROM ?? 'noreply@coe-dsc.nl');
  })();
  return g[key];
}

/** Voegt de vaste voettekst toe en verstuurt. Een mislukte verzending breekt de actie niet af. */
export async function sendMail(msg: MailMessage): Promise<boolean> {
  try {
    await (await getMailer()).send({ ...msg, text: msg.text + FOOTER });
    return true;
  } catch (err) {
    console.error('[mail] verzenden mislukt:', (err as Error).message);
    return false;
  }
}

/** Alleen voor tests: vangt berichten op in plaats van ze te versturen. */
export function captureMailForTests(): MailMessage[] {
  const box: MailMessage[] = [];
  (globalThis as G)[key] = Promise.resolve({ send: async (m) => void box.push(m) });
  return box;
}
