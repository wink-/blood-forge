// Zero-dependency Node 22/24 HTTP server for the full-power Google Cloud Run blood-forge MCP endpoint.
// Runs the bundled zero-import Blood WASM kernels with high-res blueprint PNGs enabled and full optimization budgets.
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import createHandler from './handler_bundle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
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

function loadStaticHtml(filename) {
  const full = resolve(HERE, filename);
  if (!existsSync(full)) return null;
  const raw = readFileSync(full);
  return { raw, gz: gzipSync(raw, { level: 9 }) };
}

const studioV2 = loadStaticHtml('studio_v2.html');
const studioV1 = loadStaticHtml('studio_v1.html');

const handler = createHandler({
  polyWasm,
  stiffWasm,
  renderWasm,
  defaultIncludeBlueprintPng: true,
  defaultDetail: 'high',
  workerFreeTier: false,
});

function sendHtml(req, res, asset) {
  const method = (req.method || 'GET').toUpperCase();
  const wantsGz = String(req.headers['accept-encoding'] || '').includes('gzip');
  const buf = wantsGz ? asset.gz : asset.raw;
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    Vary: 'Accept-Encoding',
    'Content-Length': buf.byteLength,
    ...CORS_HEADERS,
  };
  if (wantsGz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  if (method === 'HEAD') res.end();
  else res.end(buf);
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
    const url = new URL(req.url || '/', `http://${host}`);
    if (method === 'GET' || method === 'HEAD') {
      if ((url.pathname === '/studio-v2' || url.pathname === '/studio-v2/') && studioV2) {
        sendHtml(req, res, studioV2);
        return;
      }
      if ((url.pathname === '/studio' || url.pathname === '/studio/') && studioV1) {
        sendHtml(req, res, studioV1);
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
