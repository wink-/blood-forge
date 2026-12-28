#!/usr/bin/env node
// Zero-dependency deployer for blood-forge-mcp Cloudflare Worker via REST API multipart upload.
// Requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (or --account-id). Zero hardcoded creds or IDs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = resolve(ROOT, 'workers/mcp/dist');
const WORKER_NAME = process.env.CLOUDFLARE_WORKER_NAME || 'blood-forge-mcp';
const token = process.env.CLOUDFLARE_API_TOKEN || '';
const acctArgIdx = process.argv.indexOf('--account-id');
const accountId = (acctArgIdx >= 0 ? process.argv[acctArgIdx + 1] : '') || process.env.CLOUDFLARE_ACCOUNT_ID || '';

if (!token || !accountId) {
  console.error('Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID environment variable.');
  process.exit(2);
}

if (!existsSync(resolve(DIST, 'worker.mjs'))) {
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/bundle_worker_mcp.mjs')], { stdio: 'inherit' });
}

const metadata = {
  main_module: 'worker.mjs',
  compatibility_date: '2026-12-28',
  compatibility_flags: ['nodejs_compat'],
  observability: {
    enabled: true,
    logs: { enabled: true, head_sampling_rate: 1 },
    traces: { enabled: true, head_sampling_rate: 0.1 },
  },
};

const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
form.append('worker.mjs', new Blob([readFileSync(resolve(DIST, 'worker.mjs'))], { type: 'application/javascript+module' }), 'worker.mjs');
for (const wasmName of ['blood_poly.wasm', 'blood_stiff.wasm', 'blood_render.wasm']) {
  form.append(wasmName, new Blob([readFileSync(resolve(DIST, wasmName))], { type: 'application/wasm' }), wasmName);
}

const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(WORKER_NAME)}`;
const uploadRes = await fetch(base, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${token}` },
  body: form,
});
const uploadJson = await uploadRes.json();
if (!uploadRes.ok || !uploadJson.success) {
  console.error('Worker upload failed:', JSON.stringify(uploadJson, null, 2));
  process.exit(1);
}

const subRes = await fetch(`${base}/subdomain`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: true }),
});
const subJson = await subRes.json();
if (!subRes.ok || !subJson.success) {
  console.error('Subdomain enable failed:', JSON.stringify(subJson, null, 2));
  process.exit(1);
}
console.log(`Deployed ${WORKER_NAME} successfully (version=${uploadJson.result?.id || 'ok'}).`);
