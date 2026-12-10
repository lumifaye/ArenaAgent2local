import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [main, preload, html, renderer] = await Promise.all([
  readFile(path.join(root, 'desktop/main.mjs'), 'utf8'),
  readFile(path.join(root, 'desktop/preload.cjs'), 'utf8'),
  readFile(path.join(root, 'public/index.html'), 'utf8'),
  readFile(path.join(root, 'public/app.js'), 'utf8'),
]);

test('provider selection, saved settings IPC, and provider-specific setup are wired end to end', () => {
  assert.match(html, /id="tunnelProvider"[\s\S]*value="ngrok"[\s\S]*value="pinggy"[\s\S]*value="cloudflare"/);
  assert.match(html, /id="pinggyProviderSettings"[\s\S]*OpenSSH Client/);
  assert.match(html, /id="cloudflareProviderSettings"[\s\S]*cloudflared/);
  assert.match(preload, /saveTunnelSettings: invoke\('arena:save-tunnel-settings'\)/);
  assert.match(main, /ipcMain\.handle\('arena:save-tunnel-settings'/);
  assert.match(main, /tunnelSettings: \{ provider: tunnelProvider, ngrokUrlSettings \}/);
  assert.match(main, /provider: stored\.tunnelProvider \?\? 'ngrok'/);
  assert.match(main, /tunnelProvider === 'pinggy' \|\| tunnelProvider === 'cloudflare'[\s\S]*startPinggyTunnel\(apiPort, \{ signal: attemptAbortController\.signal \}\)/);
  assert.match(main, /startCloudflareTunnel\(apiPort, \{ signal: attemptAbortController\.signal \}\)/);
  assert.match(main, /startAbortController\.abort\(\)/);
  assert.match(renderer, /window\.arenaLocal\.saveTunnelSettings\(/);
  assert.match(renderer, /Pinggy\.io needs OpenSSH/);
  assert.doesNotMatch(preload, /arena:save-ngrok-url-settings/);
});
