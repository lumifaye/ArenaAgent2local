import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import {
  OPENAI_TUNNEL_CLIENT_VERSION,
  OPENAI_TUNNEL_RUNTIME_ASSETS,
  inspectOpenAiTunnelRuntimeBundle,
  resolveOpenAiTunnelRuntimeTarget,
} from '../src/openai-tunnel-runtime.mjs';

const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test('OpenAI tunnel-client release aliases map to exact runtime artifact targets', () => {
  assert.equal(OPENAI_TUNNEL_CLIENT_VERSION, 'v0.0.21');
  assert.equal(resolveOpenAiTunnelRuntimeTarget('windows', 'amd64').target, 'win32-x64');
  assert.equal(resolveOpenAiTunnelRuntimeTarget('win32', 'x64').release.asset, 'tunnel-client-runtime-v0.0.21-windows-amd64.zip');
  assert.equal(resolveOpenAiTunnelRuntimeTarget('darwin', 'arm64').release.asset, 'tunnel-client-runtime-v0.0.21-darwin-arm64.zip');
  assert.equal(resolveOpenAiTunnelRuntimeTarget('linux', 'amd64').target, 'linux-x64');
  assert.equal(Object.keys(OPENAI_TUNNEL_RUNTIME_ASSETS).length, 6);
  assert.throws(() => resolveOpenAiTunnelRuntimeTarget('freebsd', 'x64'), /does not support/);
});

test('runtime bundle inspection pins the release identity and checks executable integrity', async (t) => {
  const { target, platform, arch, release } = resolveOpenAiTunnelRuntimeTarget();
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-openai-runtime-test-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const executableName = `tunnel-client-runtime${platform === 'win32' ? '.exe' : ''}`;
  const executable = path.join(temporary, executableName);
  const bytes = Buffer.from('pinned test runtime executable');
  await fs.writeFile(executable, bytes, { mode: 0o700 });
  if (platform !== 'win32') await fs.chmod(executable, 0o700);
  const releaseStem = release.asset.replace(/\.zip$/i, '');
  for (const fileName of ['LICENSE', 'NOTICE', `${releaseStem}-licenses.txt`, `${releaseStem}.spdx.json`]) {
    await fs.writeFile(path.join(temporary, fileName), `test fixture: ${fileName}`);
  }
  const manifest = {
    provider: 'openai',
    repository: 'openai/tunnel-client',
    version: OPENAI_TUNNEL_CLIENT_VERSION,
    flavor: 'runtime',
    target,
    asset: release.asset,
    sha256: release.sha256,
    executableSha256: digest(bytes),
  };
  const manifestPath = path.join(temporary, 'runtime-bundle.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest));

  const inspected = await inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: temporary, platform, arch });
  assert.equal(inspected.executable, executable);
  assert.equal(inspected.manifest.asset, release.asset);

  await fs.rm(path.join(temporary, 'LICENSE'));
  await assert.rejects(
    inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: temporary, platform, arch }),
    /missing required license files/,
  );
  await fs.writeFile(path.join(temporary, 'LICENSE'), 'restored test fixture');
  await fs.writeFile(path.join(temporary, 'unexpected.txt'), 'unexpected');
  await assert.rejects(
    inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: temporary, platform, arch }),
    /missing required license files/,
  );
  await fs.rm(path.join(temporary, 'unexpected.txt'));

  await fs.writeFile(executable, 'modified runtime');
  await assert.rejects(
    inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: temporary, platform, arch }),
    /SHA-256 integrity check/,
  );
  await fs.writeFile(executable, bytes, { mode: 0o700 });
  manifest.sha256 = '0'.repeat(64);
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(
    inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: temporary, platform, arch }),
    /verified .* runtime/,
  );
});
