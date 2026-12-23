import type { Clock } from "./clock";
import { config } from "./config";
import type { EmailClient, EmailMessage, EmailResult } from "./email";

/**
 * EmailClient over the Amazon SES v2 HTTP API, for Workers (no SMTP there). Web APIs only: requests are signed with
 * AWS Signature Version 4 using Web Crypto. The key should be allowed to do ses:SendEmail from SES_FROM and nothing else.
 */
export interface SesConfig { region: string; accessKeyId: string; secretAccessKey: string; from: string }

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hmac(key: Uint8Array | ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

/** Headers for a request without a query string, signed (SigV4). `headers` must hold everything to sign except host and x-amz-date. */
export async function signAws(
  key: { accessKeyId: string; secretAccessKey: string; region: string; service: string },
  req: { method: string; host: string; path: string; headers: Record<string, string>; body: string }, now: number,
): Promise<Record<string, string>> {
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = stamp.slice(0, 8);
  const all: Record<string, string> = { ...req.headers, host: req.host, "x-amz-date": stamp };
  const names = Object.keys(all).sort();
  const canonical = [req.method, req.path, "", ...names.map((n) => `${n}:${all[n]}`), "", names.join(";"), await sha256(req.body)].join("\n");
  const scope = `${day}/${key.region}/${key.service}/aws4_request`;
  let k = await hmac(enc.encode(`AWS4${key.secretAccessKey}`), day);
  for (const part of [key.region, key.service, "aws4_request"]) k = await hmac(k, part);
  const signature = hex(await hmac(k, ["AWS4-HMAC-SHA256", stamp, scope, await sha256(canonical)].join("\n")));
  const { host: _host, ...sent } = all; // fetch sets Host itself
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${key.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

/** Worth another try later: throttling, outages, and a wrong or replaced key (which an admin can fix meanwhile). */
const TEMPORARY = /TooManyRequests|LimitExceeded|Throttl/i;

export class SesEmailClient implements EmailClient {
  constructor(private cfg: SesConfig, private clock: Clock, private fetchFn: typeof fetch = (i, init) => fetch(i, init)) {}

  async send(m: EmailMessage): Promise<EmailResult> {
    const host = `email.${this.cfg.region}.amazonaws.com`, path = "/v2/email/outbound-emails";
    const part = (Data: string) => ({ Data, Charset: "UTF-8" });
    // SES sets its own Message-ID, so ours goes in X-Entity-Ref-ID: it is the same on every retry.
    const body = JSON.stringify({
      FromEmailAddress: this.cfg.from, Destination: { ToAddresses: [m.to] },
      Content: { Simple: {
        Subject: part(m.subject), Body: { Text: part(m.text), ...(m.html ? { Html: part(m.html) } : {}) },
        Headers: [{ Name: "Auto-Submitted", Value: "auto-generated" }, { Name: "X-Entity-Ref-ID", Value: m.messageId.replace(/[<>]/g, "") }],
      } },
    });
    const headers = await signAws({ ...this.cfg, service: "ses" },
      { method: "POST", host, path, headers: { "content-type": "application/json" }, body }, this.clock.now());
    let res: Response;
    try {
      res = await this.fetchFn(`https://${host}${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(config.emailTimeoutMs) });
    } catch (e) {
      return { kind: "temporary", message: String(e) };
    }
    const data = (await res.json().catch(() => ({}))) as { MessageId?: string; message?: string; Message?: string };
    if (res.ok) return { kind: "accepted", messageId: data.MessageId ?? m.messageId };
    const type = res.headers.get("x-amzn-errortype")?.split(":")[0] ?? "";
    const message = `${res.status} ${type} ${data.message ?? data.Message ?? ""}`.trim();
    const temporary = res.status >= 500 || res.status === 429 || res.status === 403 || TEMPORARY.test(type);
    return { kind: temporary ? "temporary" : "permanent", message };
  }
}
