import { describe, expect, it } from "vitest";
import { FixedClock } from "../src/clock";
import { emailClientFor } from "../src/email";
import { SesEmailClient, signAws } from "../src/ses";

const CFG = { region: "ap-southeast-1", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret", from: "SK Duty <duty@school.test>" };
const MSG = { to: "a@school.test", subject: "เวร", text: "สวัสดี", html: "<p>สวัสดี</p>", messageId: "<key-1@x.test>" };

function client(reply: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const c = new SesEmailClient(CFG, new FixedClock(Date.UTC(2026, 2, 2)), async (url, init) => { calls.push({ url: String(url), init: init! }); return reply(); });
  return { c, calls };
}
const error = (status: number, type: string) => () => new Response(JSON.stringify({ message: "why" }), { status, headers: { "x-amzn-ErrorType": `${type}:http://x` } });

describe("Amazon SES", () => {
  it("signs like AWS's published SigV4 test suite (get-vanilla, post-vanilla)", async () => {
    const key = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", region: "us-east-1", service: "service" };
    for (const [method, signature] of [
      ["GET", "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"],
      ["POST", "5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b"],
    ]) {
      const h = await signAws(key, { method, host: "example.amazonaws.com", path: "/", headers: {}, body: "" }, Date.UTC(2015, 7, 30, 12, 36, 0));
      expect(h.authorization).toBe(`AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=${signature}`);
    }
  });

  it("sends text and HTML to one address and returns SES's message id", async () => {
    const { c, calls } = client(() => Response.json({ MessageId: "ses-1" }));
    expect(await c.send(MSG)).toEqual({ kind: "accepted", messageId: "ses-1" });
    expect(calls[0].url).toBe("https://email.ap-southeast-1.amazonaws.com/v2/email/outbound-emails");
    const b = JSON.parse(String(calls[0].init.body));
    expect(b.FromEmailAddress).toBe(CFG.from);
    expect(b.Destination).toEqual({ ToAddresses: ["a@school.test"] });
    expect(b.Content.Simple.Subject.Data).toBe("เวร");
    expect([b.Content.Simple.Body.Text.Data, b.Content.Simple.Body.Html.Data]).toEqual([MSG.text, MSG.html]);
    expect(JSON.stringify(calls[0].init)).not.toContain(CFG.secretAccessKey);
  });

  it("throttling, outages, key problems and network errors are retried; a rejected message is not", async () => {
    for (const [reply, kind] of [
      [error(429, "TooManyRequestsException"), "temporary"], [error(400, "LimitExceededException"), "temporary"],
      [error(503, ""), "temporary"], [error(403, "InvalidClientTokenId"), "temporary"],
      [() => Promise.reject(new Error("network")), "temporary"],
      [error(400, "MessageRejected"), "permanent"], [error(400, "BadRequestException"), "permanent"],
    ] as const) expect((await client(reply).c.send(MSG)).kind).toBe(kind);
  });

  it("is used only when all four settings are there", () => {
    const env = { SES_REGION: "r", SES_ACCESS_KEY_ID: "k", SES_SECRET_ACCESS_KEY: "s", SES_FROM: "f@x.test" };
    expect(emailClientFor(env as never)).toBeInstanceOf(SesEmailClient);
    expect(emailClientFor({ ...env, SES_FROM: undefined } as never)).toBeUndefined();
  });
});
