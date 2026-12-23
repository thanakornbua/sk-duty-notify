import { systemClock } from "./clock";
import type { Env } from "./index";
import { SesEmailClient } from "./ses";

/**
 * The only seam to email. Business code never sees SMTP or SES. The self-hosted server provides an SMTP client
 * (server/smtp.ts); without one, Amazon SES (src/ses.ts) is used when the SES_* settings are there. With neither, email rows
 * are not sent.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** HTML alternative (sent as multipart/alternative with the text). */
  html?: string;
  /** Pinned per outbox row (from its retry key) and reused on every retry, so receivers can drop duplicates. */
  messageId: string;
}

export type EmailResult =
  | { kind: "accepted"; messageId: string }
  /** 4xx reply, connection failure or timeout. The message may or may not have been accepted. */
  | { kind: "temporary"; message: string }
  /** 5xx reply (bad address, policy rejection). Not retried. */
  | { kind: "permanent"; message: string };

export interface EmailClient {
  send(m: EmailMessage): Promise<EmailResult>;
}

/** Dev/test client: records messages, optional scripted results. */
export class FakeEmailClient implements EmailClient {
  sent: EmailMessage[] = [];
  next: EmailResult[] = [];
  async send(m: EmailMessage): Promise<EmailResult> {
    const r = this.next.shift() ?? { kind: "accepted", messageId: m.messageId };
    if (r.kind === "accepted") this.sent.push(m);
    return r;
  }
}

// Dev-only in-memory client, kept for the isolate's lifetime.
export const fakeEmail = new FakeEmailClient();

/** env.EMAIL (bound by the self-hosted server), the fake (EMAIL_CLIENT=fake, dev only), Amazon SES if all four settings are there, or none. */
export function emailClientFor(env: Env): EmailClient | undefined {
  if (env.EMAIL) return env.EMAIL;
  if (env.EMAIL_CLIENT === "fake") return fakeEmail;
  const { SES_REGION: region, SES_ACCESS_KEY_ID: accessKeyId, SES_SECRET_ACCESS_KEY: secretAccessKey, SES_FROM: from } = env;
  // The real clock, not the request's: AWS refuses signatures more than a few minutes off.
  return region && accessKeyId && secretAccessKey && from ? new SesEmailClient({ region, accessKeyId, secretAccessKey, from }, systemClock) : undefined;
}
