import { optionalEnv } from '../utils/env';

// Send one email through Brevo (transactional API). The sender address must be
// on a domain authenticated in Brevo (gts-fleet.app).
export async function sendViaBrevo(params: {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
}): Promise<void> {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': params.apiKey,
      'Content-Type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: params.fromEmail, name: params.fromName },
      to: [{ email: params.to }],
      subject: params.subject,
      htmlContent: params.html,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Brevo ${res.status}: ${body}`);
  }
}

export function brevoApiKey(): string {
  return optionalEnv('BREVO_API_KEY', '').trim();
}
