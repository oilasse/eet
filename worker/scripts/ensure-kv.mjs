// Finds or creates the KV namespace "eet-push-subs" and writes its id into wrangler.toml.
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
import { readFileSync, writeFileSync } from 'node:fs';

const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
const TITLE = 'eet-push-subs';
const api = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces`;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const list = await (await fetch(`${api}?per_page=100`, { headers })).json();
if (!list.success) { console.error('Could not list KV namespaces:', JSON.stringify(list.errors)); process.exit(1); }
let ns = list.result.find(n => n.title === TITLE);
if (!ns) {
  const made = await (await fetch(api, { method: 'POST', headers, body: JSON.stringify({ title: TITLE }) })).json();
  if (!made.success) { console.error('Could not create KV namespace:', JSON.stringify(made.errors)); process.exit(1); }
  ns = made.result;
  console.log(`Created KV namespace ${TITLE}`);
} else {
  console.log(`Using KV namespace ${TITLE}`);
}
const toml = readFileSync('wrangler.toml', 'utf8').replace(/id = "[^"]*"/, `id = "${ns.id}"`);
writeFileSync('wrangler.toml', toml);
