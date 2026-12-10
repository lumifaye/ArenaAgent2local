import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  buildCloudflareTunnelArgs,
  CLOUDFLARE_QUICK_TUNNEL_HOST,
  extractCloudflareHttpsUrl,
  startCloudflareTunnel,
} from '../desktop/cloudflare-tunnel.mjs';

function makeFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kills = [];
  child.kill = (signal = 'SIGTERM') => {
    child.kills.push(signal);
    queueMicrotask(() => child.emit('close', 0, signal));
    return true;
  };
  return child;
}

test('Cloudflare Quick Tunnel forwards only the local Arena API port', () => {
  assert.equal(CLOUDFLARE_QUICK_TUNNEL_HOST, 'trycloudflare.com');
  assert.deepEqual(buildCloudflareTunnelArgs(45678), [
    'tunnel', '--url', 'http://127.0.0.1:45678',
  ]);
  assert.throws(() => buildCloudflareTunnelArgs(0), /port is invalid/i);
  assert.throws(() => buildCloudflareTunnelArgs(65_536), /port is invalid/i);
});

test('Cloudflare HTTPS URL parser accepts only temporary trycloudflare.com hostnames', () => {
  assert.equal(
    extractCloudflareHttpsUrl('Your quick Tunnel is ready: https://sample-random.trycloudflare.com/path'),
    'https://sample-random.trycloudflare.com',
  );
  assert.equal(
    extractCloudflareHttpsUrl('\u001b[32mhttps://short.trycloudflare.com:443/\u001b[0m'),
    'https://short.trycloudflare.com',
  );
  assert.equal(extractCloudflareHttpsUrl('http://sample.trycloudflare.com'), null);
  assert.equal(extractCloudflareHttpsUrl('https://trycloudflare.com'), null);
  assert.equal(extractCloudflareHttpsUrl('https://example.com'), null);
  assert.equal(extractCloudflareHttpsUrl('https://sample.trycloudflare.com.attacker.example'), null);
  assert.equal(extractCloudflareHttpsUrl('https://nested.sample.trycloudflare.com'), null);
  assert.equal(extractCloudflareHttpsUrl('https://user:secret@sample.trycloudflare.com'), null);
  assert.equal(extractCloudflareHttpsUrl('https://sample.trycloudflare.com:8443'), null);
  assert.equal(extractCloudflareHttpsUrl('not a URL'), null);
});

test('Cloudflare tunnel starts without a shell, reports its URL, and closes cleanly', async () => {
  const child = makeFakeChild();
  let invocation;
  const starting = startCloudflareTunnel(54321, {
    spawnProcess(...args) {
      invocation = args;
      return child;
    },
    startupTimeoutMs: 500,
  });
  assert.equal(invocation[0], 'cloudflared');
  assert.equal(invocation[2].shell, undefined);
  assert.deepEqual(invocation[2].stdio, ['ignore', 'pipe', 'pipe']);
  child.stderr.emit('data', Buffer.from('Your quick Tunnel is ready: https://arena-local.trycloudflare.com\n'));
  const tunnel = await starting;
  assert.equal(tunnel.url(), 'https://arena-local.trycloudflare.com');
  let exit = null;
  tunnel.onExit((details) => { exit = details; });
  await tunnel.close();
  assert.deepEqual(child.kills, ['SIGTERM']);
  assert.deepEqual(exit, { code: 0, signal: 'SIGTERM' });
});

test('Cloudflare process exit, missing binary, startup timeout, and cancellation are surfaced', async () => {
  const unexpected = makeFakeChild();
  const unexpectedStart = startCloudflareTunnel(4321, { spawnProcess: () => unexpected, startupTimeoutMs: 500 });
  unexpected.emit('close', 1, null);
  await assert.rejects(unexpectedStart, /cloudflared exited before providing.*exit code 1/i);

  const missing = makeFakeChild();
  const missingStart = startCloudflareTunnel(4321, { spawnProcess: () => missing, startupTimeoutMs: 500 });
  missing.emit('error', Object.assign(new Error('cloudflared not found'), { code: 'ENOENT' }));
  await assert.rejects(missingStart, /cloudflared executable installed and available on PATH/i);

  const hanging = makeFakeChild();
  await assert.rejects(
    startCloudflareTunnel(4321, { spawnProcess: () => hanging, startupTimeoutMs: 10 }),
    /did not provide a trycloudflare.com HTTPS URL.*timed out/i,
  );
  assert.deepEqual(hanging.kills, ['SIGTERM']);

  const controller = new AbortController();
  const cancelled = makeFakeChild();
  const cancelledStart = startCloudflareTunnel(4321, {
    spawnProcess: () => cancelled,
    startupTimeoutMs: 500,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(cancelledStart, /connection attempt was cancelled/i);
  assert.deepEqual(cancelled.kills, ['SIGTERM']);
});
