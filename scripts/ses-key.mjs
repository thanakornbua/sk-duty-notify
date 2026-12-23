// Creates an access key for the send-only SES user and stores it on the Worker, without showing it or writing it to a file.
// Needs `aws` and `wrangler` signed in. Usage: node scripts/ses-key.mjs <iam-user> <region> "<From name> <address>" [worker]
import { spawnSync } from "node:child_process";

const [user, region, from, worker = "sk-duty-notify"] = process.argv.slice(2);
if (!from || !/^[\w.@+=,-]+$/.test(user) || !/^[\w-]+$/.test(region) || !/^[\w-]+$/.test(worker)) {
  console.error('Usage: node scripts/ses-key.mjs <iam-user> <region> "<From name> <address>" [worker]');
  process.exit(1);
}
const aws = (...args) => {
  const r = spawnSync("aws", ["iam", ...args, "--user-name", user, "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) { console.error((r.stderr || String(r.error)).trim()); process.exit(1); }
  return r.stdout.trim() ? JSON.parse(r.stdout) : {};
};
const old = aws("list-access-keys").AccessKeyMetadata;
if (old.length) { console.error(`${user} already has ${old.length} access key(s). Remove unused ones in the AWS console first.`); process.exit(1); }

const { AccessKeyId, SecretAccessKey } = aws("create-access-key").AccessKey;
const secrets = { SES_REGION: region, SES_ACCESS_KEY_ID: AccessKeyId, SES_SECRET_ACCESS_KEY: SecretAccessKey, SES_FROM: from };
// One command string: Windows can only start npx through the shell. The values go in through stdin, never the command line.
const put = spawnSync(`npx wrangler secret bulk --name ${worker}`, { shell: true, input: JSON.stringify(secrets), encoding: "utf8" });
if (put.status !== 0) {
  aws("delete-access-key", "--access-key-id", AccessKeyId);
  console.error(`Not saved, and the new key was deleted again.\n${`${put.stdout}${put.stderr}`.replaceAll(SecretAccessKey, "***").trim()}`);
  process.exit(1);
}
console.log(`Done. ${worker} can now send email as ${from}.`);
