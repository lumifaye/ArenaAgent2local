import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  buildPinggySshArgs,
  extractPinggyHttpsUrl,
  PINGGY_SSH_HOST,
  PINGGY_SSH_PORT,
  startPinggyTunnel,
} from '../desktop/pinggy-tunnel.mjs';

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

test('Pinggy SSH forwarding uses the fixed free endpoint and only exposes the local bridge port', () => {
  const args = buildPinggySshArgs(45678);
  assert.deepEqual(args.slice(0, 6), ['-F', 'none', '-T', '-N', '-p', String(PINGGY_SSH_PORT)]);
  assert.ok(args.includes('-R'));
  assert.ok(args.includes('0:127.0.0.1:45678'));
  assert.equal(args.at(-1), PINGGY_SSH_HOST);
  assert.ok(args.includes('StrictHostKeyChecking=accept-new'));
  assert.ok(args.includes('PubkeyAuthentication=no'));
  assert.ok(args.includes('ExitOnForwardFailure=yes'));
  assert.throws(() => buildPinggySshArgs(0), /port is invalid/i);
  assert.throws(() => buildPinggySshArgs(65_536), /port is invalid/i);
});

test('Pinggy HTTPS URL parser accepts Pinggy domains and rejects unrelated or insecure URLs', () => {
  assert.equal(
    extractPinggyHttpsUrl('Forwarding URL: https://sample.a.pinggy.link/ (HTTPS)'),
    'https://sample.a.pinggy.link',
  );
  assert.equal(
    extractPinggyHttpsUrl('\u001b[32mhttps://sample.pinggy.io/path\u001b[0m'),
    'https://sample.pinggy.io',
  );
  assert.equal(extractPinggyHttpsUrl('http://sample.pinggy.link'), null);
  assert.equal(extractPinggyHttpsUrl('https://example.com'), null);
  assert.equal(extractPinggyHttpsUrl('https://free.pinggy.io'), null);
  assert.equal(extractPinggyHttpsUrl('https://user:secret@sample.pinggy.link'), null);
  assert.equal(extractPinggyHttpsUrl('https://sample.pinggy.link:8443'), null);
  assert.equal(extractPinggyHttpsUrl('not a URL'), null);
});

test('Pinggy SSH starts without a shell, reports its HTTPS URL, and closes cleanly', async () => {
  const child = makeFakeChild();
  let invocation;
  const starting = startPinggyTunnel(54321, {
    spawnProcess(...args) {
      invocation = args;
      return child;
    },
    startupTimeoutMs: 500,
  });
  assert.equal(invocation[0], 'ssh');
  assert.equal(invocation[2].shell, undefined);
  assert.deepEqual(invocation[2].stdio, ['ignore', 'pipe', 'pipe']);
  child.stderr.emit('data', Buffer.from('HTTPS: https://arena-local-test.a.pinggy.link\n'));
  const tunnel = await starting;
  assert.equal(tunnel.url(), 'https://arena-local-test.a.pinggy.link');
  let exit = null;
  tunnel.onExit((details) => { exit = details; });
  await tunnel.close();
  assert.deepEqual(child.kills, ['SIGTERM']);
  assert.deepEqual(exit, { code: 0, signal: 'SIGTERM' });
});

test('Pinggy connection exit after startup is observable by the app', async () => {
  const child = makeFakeChild();
  const starting = startPinggyTunnel(4567, { spawnProcess: () => child, startupTimeoutMs: 500 });
  child.stdout.emit('data', Buffer.from('https://app.a.pinggy.link'));
  const tunnel = await starting;
  let exit = null;
  tunnel.onExit((details) => { exit = details; });
  child.emit('close', 255, null);
  assert.deepEqual(exit, { code: 255, signal: null });
});

test('Pinggy errors explain missing OpenSSH and startup timeouts', async () => {
  const missing = makeFakeChild();
  const missingStart = startPinggyTunnel(4321, { spawnProcess: () => missing, startupTimeoutMs: 500 });
  const missingError = Object.assign(new Error('ssh not found'), { code: 'ENOENT' });
  missing.emit('error', missingError);
  await assert.rejects(missingStart, /OpenSSH client.*available on PATH/i);

  const hanging = makeFakeChild();
  await assert.rejects(
    startPinggyTunnel(4321, { spawnProcess: () => hanging, startupTimeoutMs: 10 }),
    /did not return an HTTPS URL.*timed out/i,
  );
  assert.equal(hanging.kills.length, 1);

  const mismatchedHost = makeFakeChild();
  const mismatchedStart = startPinggyTunnel(4321, { spawnProcess: () => mismatchedHost, startupTimeoutMs: 500 });
  mismatchedHost.stderr.emit('data', Buffer.from('REMOTE HOST IDENTIFICATION HAS CHANGED!\n'));
  mismatchedHost.emit('close', 255, null);
  await assert.rejects(mismatchedStart, /differs from the saved known_hosts entry.*Verify the Pinggy host key/i);
});

test('Pinggy startup cancellation stops and closes the SSH child promptly', async () => {
  const child = makeFakeChild();
  const controller = new AbortController();
  const starting = startPinggyTunnel(4321, {
    spawnProcess: () => child,
    startupTimeoutMs: 500,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(starting, /connection attempt was cancelled/i);
  assert.deepEqual(child.kills, ['SIGTERM']);

  const alreadyCancelled = new AbortController();
  alreadyCancelled.abort();
  let spawned = false;
  await assert.rejects(startPinggyTunnel(4321, {
    spawnProcess() { spawned = true; return makeFakeChild(); },
    signal: alreadyCancelled.signal,
  }), /connection attempt was cancelled/i);
  assert.equal(spawned, false);
});
