// The website proxy must survive a visitor leaving before the Edge API answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a visitor who leaves early does not crash the proxy when the upstream timeout fires', async (t) => {
  // A copy of the real server with a short timeout and a stub page, so the test needs no web build.
  const dir = mkdtempSync(join(tmpdir(), 'honey-proxy-'));
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'index.html'), 'ok');
  const source = readFileSync(new URL('../web/scripts/serve.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('AbortSignal.timeout(30_000)'), 'update this test with the new timeout');
  writeFileSync(join(dir, 'scripts', 'serve.mjs'), source.replace('AbortSignal.timeout(30_000)', 'AbortSignal.timeout(800)'));

  const upstream = createServer((req, res) => {
    req.resume();
    setTimeout(() => { res.writeHead(200); res.end('{}'); }, 300);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));

  const port = 4600 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [join(dir, 'scripts', 'serve.mjs')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', HONEY_EDGE_BASE_URL: `http://127.0.0.1:${upstream.address().port}/api` },
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  t.after(() => {
    child.kill();
    upstream.closeAllConnections();
    upstream.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => child.stdout.once('data', resolve));

  const visitor = request({ host: '127.0.0.1', port, path: '/api/v1/x', method: 'POST', headers: { 'content-length': 2 } });
  visitor.on('error', () => {});
  visitor.end('{}');
  await delay(100);
  visitor.destroy();
  await delay(1500);

  assert.equal(child.exitCode, null, `proxy exited:\n${errors}`);
});
