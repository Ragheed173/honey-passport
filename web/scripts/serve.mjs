import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const appShell = resolve(dist, 'index.html');
const upstream = new URL(process.env.HONEY_EDGE_BASE_URL ||
  'http://127.0.0.1:54321/functions/v1/api/v1');
const authOrigin = new URL(process.env.VITE_SUPABASE_URL || upstream.origin).origin;
const gatewayPath = upstream.pathname.replace(/\/$/, '');
// Lets the Edge API throttle each network client. The signature proves the address came from this
// proxy; calls that reach the gateway directly cannot claim an address. Behind a load balancer or CDN,
// name the header it always overwrites, such as cf-connecting-ip, fly-client-ip or x-real-ip.
const proxySecret = process.env.HONEY_PROXY_SECRET;
const clientIpHeader = process.env.HONEY_CLIENT_IP_HEADER?.toLowerCase();
if (proxySecret && !/^[0-9a-f]{64}$/i.test(proxySecret)) {
  throw new Error('HONEY_PROXY_SECRET must be 32 bytes encoded as 64 hex characters.');
}
const requestHeaders = ['authorization', 'content-type', 'cookie', 'origin'];
const responseHeaders = ['cache-control', 'content-type', 'retry-after', 'www-authenticate', 'x-request-id'];
const media = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

async function proxy(req, res, path) {
  const target = new URL(upstream);
  target.pathname = gatewayPath + path.pathname.slice('/api/v1'.length);
  target.search = path.search;
  const headers = new Headers();
  for (const name of requestHeaders) {
    const value = req.headers[name];
    if (value) headers.set(name, value);
  }
  if (proxySecret) {
    const named = clientIpHeader ? [req.headers[clientIpHeader]].flat()[0]?.trim() : undefined;
    const address = isIP(named ?? '') ? named : req.socket.remoteAddress;
    if (address && isIP(address)) {
      headers.set('x-honey-client-ip', address);
      headers.set('x-honey-client-sig', createHmac('sha256', Buffer.from(proxySecret, 'hex'))
        .update('client-ip:v1:' + address).digest('hex'));
    }
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : req;
  const response = await fetch(target, {
    method: req.method, headers, body, duplex: body ? 'half' : undefined,
    redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  for (const name of responseHeaders) {
    const value = response.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = response.status;
  if (response.body && req.method !== 'HEAD') {
    const source = Readable.fromWeb(response.body);
    // If the visitor already left, pipeline rejects without listening to the source, and the
    // upstream timeout would later raise an unhandled error that stops the whole process.
    source.on('error', () => {});
    await pipeline(source, res);
  } else {
    res.end();
  }
}

async function page(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const appRoute = ['/', '/login', '/dashboard', '/producer', '/radar'].includes(pathname) ||
    /^\/p\/[^/]+\/?$/.test(pathname) ||
    (req.headers.accept?.includes('text/html') && !pathname.startsWith('/assets/') &&
      !pathname.startsWith('/brand/') && !pathname.startsWith('/api/'));
  const file = appRoute ? appShell : resolve(dist, '.' + decodeURIComponent(pathname));
  const info = file.startsWith(resolve(dist) + sep) && media[extname(file)]
    ? await stat(file).catch(() => null)
    : null;
  if (!info?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', media[extname(file)]);
  const compressible = ['.html', '.js', '.css'].includes(extname(file));
  const gzip = compressible && (req.headers['accept-encoding'] ?? '').split(',').some((entry) => {
    const [coding, quality] = entry.trim().split(';');
    return coding === 'gzip' && (quality === undefined || Number(quality.trim().replace(/^q=/, '')) > 0);
  });
  if (compressible) res.setHeader('Vary', 'Accept-Encoding');
  if (gzip) res.setHeader('Content-Encoding', 'gzip');
  else res.setHeader('Content-Length', info.size);
  res.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable'
    : appRoute ? 'no-cache' : 'public, max-age=3600');
  if (appRoute) {
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
      `connect-src 'self' ${authOrigin}`, "img-src 'self' data: https: http://127.0.0.1:* http://localhost:*",
      "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'",
    ].join('; '));
  }
  if (req.method === 'HEAD') res.end();
  else if (gzip) await pipeline(createReadStream(file), createGzip(), res);
  else await pipeline(createReadStream(file), res);
}

await stat(appShell);
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';
createServer(async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/api/v1/')) await proxy(req, res, url);
    else await page(req, res, url.pathname);
  } catch {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const request_id = randomUUID();
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': request_id });
    res.end(JSON.stringify({ error: { code: 'upstream_unavailable', message: 'The request is temporarily unavailable.' }, request_id }));
  }
}).listen(port, host, () => console.log(`Honey Passport web on http://${host}:${port}`));
