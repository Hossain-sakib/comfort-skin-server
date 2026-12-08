/* global AbortSignal */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { getConfig } from '../src/config.ts';

test('uses the hosting-managed Unix socket for startup and health checks', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cs-socket-'));
  const socketPath = join(directory, 'app.sock');
  const entry = fileURLToPath(new URL('../src/server.ts', import.meta.url));
  const child = spawn(execPath, ['--experimental-strip-types', entry], {
    env: { NODE_ENV: 'production', DATABASE_PATH: ':memory:', PORT: socketPath },
  });
  const stopped = once(child, 'exit');
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (message) => { errors += message; });

  try {
    const [ready] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5_000) })
      .catch((cause) => { throw new Error(`Server did not listen. ${errors}`, { cause }); });
    assert.match(String(ready), /listening on a Unix socket/);
    const health = await new Promise((resolve, reject) => {
      const request = get({ socketPath, path: '/api/health' }, (response) => {
        let body = '';
        response.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body }));
        response.on('error', reject);
      });
      request.setTimeout(3_000, () => request.destroy(new Error('Health check timed out')));
      request.on('error', reject);
    });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), { status: 'ok', currency: 'BDT' });
    assert.equal(getConfig({ PORT: `unix:${socketPath}` }).port, socketPath);
    assert.equal(getConfig({ PORT: '4100' }).port, 4100);
    assert.throws(() => getConfig({ PORT: 'invalid-port' }), /PORT must be a TCP port or an absolute Unix socket path/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await stopped;
    rmSync(directory, { recursive: true, force: true });
  }
});
