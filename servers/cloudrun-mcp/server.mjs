// Zero-dependency Node 22/24 HTTP server for the full-power Google Cloud Run blood-forge MCP endpoint.
// Runs the bundled zero-import Blood WASM kernels with high-res blueprint PNGs enabled and full optimization budgets.
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basename, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import createHandler from './handler_bundle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = resolve(HERE, 'assets');
const MAX_BODY_BYTES = 524288; // 512 KB
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version',
};

const polyWasm = new WebAssembly.Module(readFileSync(resolve(HERE, 'blood_poly.wasm')));
const stiffWasm = new WebAssembly.Module(readFileSync(resolve(HERE, 'blood_stiff.wasm')));
const renderWasm = new WebAssembly.Module(readFileSync(resolve(HERE, 'blood_render.wasm')));

function loadStaticAsset(filename, contentType) {
  const full = resolve(HERE, filename);
  if (!existsSync(full)) return null;
  const raw = readFileSync(full);
  return { raw, gz: gzipSync(raw, { level: 9 }), contentType };
}

const studioV2 = loadStaticAsset('studio_v2.html', 'text/html; charset=utf-8');
const studioV1 = loadStaticAsset('studio_v1.html', 'text/html; charset=utf-8');
const startPage = loadStaticAsset('start.html', 'text/html; charset=utf-8');
const staticDocs = new Map([
  ['install.md', loadStaticAsset('install.md', 'text/markdown; charset=utf-8')],
  ['llms.txt', loadStaticAsset('llms.txt', 'text/plain; charset=utf-8')],
  ['SKILL.md', loadStaticAsset('SKILL.md', 'text/markdown; charset=utf-8')],
  ['builders.json', loadStaticAsset('builders.json', 'application/json; charset=utf-8')],
  ['types.d.ts', loadStaticAsset('types.d.ts', 'text/plain; charset=utf-8')],
]);

const handler = createHandler({
  polyWasm,
  stiffWasm,
  renderWasm,
  defaultIncludeBlueprintPng: true,
  defaultDetail: 'high',
  workerFreeTier: false,
});

function sendAsset(req, res, asset, cacheControl = 'public, max-age=300') {
  const method = (req.method || 'GET').toUpperCase();
  const wantsGz = asset.gz && String(req.headers['accept-encoding'] || '').includes('gzip');
  const buf = wantsGz ? asset.gz : asset.raw;
  const headers = {
    'Content-Type': asset.contentType,
    'Cache-Control': cacheControl,
    Vary: 'Accept-Encoding',
    'Content-Length': buf.byteLength,
    ...CORS_HEADERS,
  };
  if (wantsGz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  if (method === 'HEAD') res.end();
  else res.end(buf);
}

function tryServeImageAsset(req, res, rawName) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    return false;
  }
  const safeName = basename(decoded);
  if (safeName !== decoded || !/^[a-zA-Z0-9._-]+\.(png|svg)$/i.test(safeName)) {
    return false;
  }
  const full = resolve(ASSETS_DIR, safeName);
  if (!full.startsWith(ASSETS_DIR + sep) || !existsSync(full)) {
    return false;
  }
  const raw = readFileSync(full);
  const isSvg = safeName.toLowerCase().endsWith('.svg');
  sendAsset(
    req,
    res,
    {
      raw,
      gz: isSvg ? gzipSync(raw, { level: 9 }) : null,
      contentType: isSvg ? 'image/svg+xml' : 'image/png',
    },
    'public, max-age=3600',
  );
  return true;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function readBodyLimited(req, limitBytes) {
  return new Promise((resolveBody, rejectBody) => {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > limitBytes) {
      resolveBody({ tooLarge: true });
      return;
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limitBytes) {
        settled = true;
        chunks.length = 0;
        resolveBody({ tooLarge: true });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolveBody({ tooLarge: false, body: Buffer.concat(chunks) });
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      rejectBody(err);
    });
  });
}

function toWebHeaders(rawHeaders) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  return headers;
}

const server = http.createServer(async (req, res) => {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && method !== 'DELETE';
    let bodyBuf = null;
    if (hasBody) {
      const readRes = await readBodyLimited(req, MAX_BODY_BYTES);
      if (readRes.tooLarge) {
        sendJson(
          res,
          413,
          { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Request body exceeds ${MAX_BODY_BYTES} bytes.` } },
          { Connection: 'close' },
        );
        req.resume();
        return;
      }
      bodyBuf = readRes.body;
    }

    const host = req.headers.host || `127.0.0.1:${server.address()?.port || 8080}`;
    let url;
    try {
      url = new URL(req.url || '/', `http://${host}`);
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request URL or Host header.' } });
      return;
    }
    if (method === 'GET' || method === 'HEAD') {
      const p = url.pathname;
      if ((p === '/studio-v2' || p === '/studio-v2/') && studioV2) {
        sendAsset(req, res, studioV2);
        return;
      }
      if ((p === '/studio' || p === '/studio/') && studioV1) {
        sendAsset(req, res, studioV1);
        return;
      }
      if ((p === '/start' || p === '/start/' || p === '/start.html') && startPage) {
        sendAsset(req, res, startPage);
        return;
      }
      const docName = p.startsWith('/studio/') ? p.slice('/studio/'.length) : (p.startsWith('/') ? p.slice(1) : p);
      const docAsset = staticDocs.get(docName);
      if (docAsset) {
        sendAsset(req, res, docAsset);
        return;
      }
      if (p.startsWith('/assets/')) {
        if (tryServeImageAsset(req, res, p.slice('/assets/'.length))) return;
        sendJson(res, 404, { error: 'Asset not found.' });
        return;
      }
    }
    const init = {
      method,
      headers: toWebHeaders(req.headers),
    };
    if (hasBody && bodyBuf && bodyBuf.length > 0) {
      init.body = bodyBuf;
    }
    const webRes = await handler.fetch(new Request(url.href, init));
    const outHeaders = {};
    webRes.headers.forEach((val, key) => {
      outHeaders[key] = val;
    });
    const arrBuf = await webRes.arrayBuffer();
    const outBuf = Buffer.from(arrBuf);
    if (webRes.status === 204 || webRes.status === 202 || method === 'HEAD') {
      res.writeHead(webRes.status, outHeaders);
      res.end();
      return;
    }
    outHeaders['Content-Length'] = outBuf.byteLength;
    res.writeHead(webRes.status, outHeaders);
    res.end(outBuf);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ msg: 'cloudrun_http_error', error: message }));
    if (!res.headersSent) {
      sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal server error' } });
    } else {
      res.end();
    }
  }
});

const rawPort = process.env.PORT;
const port = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : 8080;
const listenPort = Number.isFinite(port) && port >= 0 ? port : 8080;

server.listen(listenPort, '0.0.0.0', () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
  console.log(JSON.stringify({ msg: 'server_listening', host: '0.0.0.0', port: actualPort }));
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ msg: 'server_shutdown', signal }));
  server.close(() => process.exit(0));
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
