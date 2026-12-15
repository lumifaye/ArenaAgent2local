import crypto from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';

export const OPENAI_TUNNEL_CLIENT_VERSION = 'v0.0.21';

export const OPENAI_TUNNEL_RUNTIME_ASSETS = Object.freeze({
  'darwin-x64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-darwin-amd64.zip',
    sha256: '8cf1d3f4abe799fac6132c9b627a2ed5a6b258721b309359748307d57ef41fec',
    releaseArch: 'amd64',
  }),
  'darwin-arm64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-darwin-arm64.zip',
    sha256: 'fb8d555232ed2f935647ecfb0a01fd8207f0f5a980aab44007eb917beb7482ed',
    releaseArch: 'arm64',
  }),
  'linux-x64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-linux-amd64.zip',
    sha256: 'fa53182b766aeaceb652d86aee291c48daf7b90b5d73586dba370f4c1801325e',
    releaseArch: 'amd64',
  }),
  'linux-arm64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-linux-arm64.zip',
    sha256: '164b757ee0c0389508e6e17e129b0080f7733d8b3108e0bd1d7fe31e01016f97',
    releaseArch: 'arm64',
  }),
  'win32-x64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-windows-amd64.zip',
    sha256: 'd991623bd171049e2100b402d72af7ebc8edf558051ae8fc924173373d1611a8',
    releaseArch: 'amd64',
  }),
  'win32-arm64': Object.freeze({
    asset: 'tunnel-client-runtime-v0.0.21-windows-arm64.zip',
    sha256: '8a69df74b05d1ef64815b3ed21bb8d1fa49b10795ae4d32c369621d666ca3158',
    releaseArch: 'arm64',
  }),
});

export function resolveOpenAiTunnelRuntimeTarget(platform = process.platform, arch = process.arch) {
  const normalizedPlatform = platform === 'windows' ? 'win32' : platform;
  const normalizedArch = arch === 'amd64' ? 'x64' : arch;
  const target = `${normalizedPlatform}-${normalizedArch}`;
  const release = OPENAI_TUNNEL_RUNTIME_ASSETS[target];
  if (!release) {
    throw new Error(`OpenAI Secure MCP Tunnel runtime does not support ${target}. Supported targets: ${Object.keys(OPENAI_TUNNEL_RUNTIME_ASSETS).join(', ')}.`);
  }
  return { target, platform: normalizedPlatform, arch: normalizedArch, release };
}

export async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function inspectOpenAiTunnelRuntimeBundle({
  runtimeDirectory,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  if (typeof runtimeDirectory !== 'string' || !runtimeDirectory) {
    throw new TypeError('A local OpenAI runtime bundle directory is required.');
  }
  const { target, platform: normalizedPlatform, release } = resolveOpenAiTunnelRuntimeTarget(platform, arch);
  const directoryStat = await fs.lstat(runtimeDirectory).catch(() => null);
  if (!directoryStat) {
    throw new Error('The verified OpenAI tunnel-client runtime bundle was not found. Run the OpenAI runtime preparation step and rebuild Arena Local.');
  }
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error('The OpenAI tunnel-client runtime bundle directory is unsafe. Rebuild or reinstall Arena Local.');
  }

  const executableName = `tunnel-client-runtime${normalizedPlatform === 'win32' ? '.exe' : ''}`;
  const releaseStem = release.asset.replace(/\.zip$/i, '');
  const expectedFiles = new Set([
    executableName,
    'LICENSE',
    'NOTICE',
    `${releaseStem}-licenses.txt`,
    `${releaseStem}.spdx.json`,
    'runtime-bundle.json',
  ]);
  let entries;
  try { entries = await fs.readdir(runtimeDirectory); }
  catch { throw new Error('The verified OpenAI tunnel-client runtime bundle was not found. Run the OpenAI runtime preparation step and rebuild Arena Local.'); }
  if (entries.length !== expectedFiles.size || entries.some((entry) => !expectedFiles.has(entry))) {
    throw new Error('The OpenAI tunnel-client runtime bundle is missing required license files or contains unexpected files. Rebuild or reinstall Arena Local.');
  }
  for (const entry of entries) {
    const stat = await fs.lstat(path.join(runtimeDirectory, entry)).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink()) {
      throw new Error('The OpenAI tunnel-client runtime bundle contains an unsafe file. Rebuild or reinstall Arena Local.');
    }
  }

  const manifestPath = path.join(runtimeDirectory, 'runtime-bundle.json');
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')); }
  catch { throw new Error('The verified OpenAI tunnel-client runtime bundle was not found. Run the OpenAI runtime preparation step and rebuild Arena Local.'); }
  if (manifest?.provider !== 'openai' || manifest?.repository !== 'openai/tunnel-client'
    || manifest?.version !== OPENAI_TUNNEL_CLIENT_VERSION || manifest?.flavor !== 'runtime'
    || manifest?.target !== target || manifest?.asset !== release.asset || manifest?.sha256 !== release.sha256
    || !/^[a-f0-9]{64}$/.test(manifest?.executableSha256 || '')) {
    throw new Error(`The bundled OpenAI tunnel-client runtime is not the verified ${OPENAI_TUNNEL_CLIENT_VERSION} runtime for ${target}.`);
  }

  const executable = path.join(runtimeDirectory, executableName);
  const executableStat = await fs.lstat(executable).catch(() => null);
  if (!executableStat?.isFile() || executableStat.isSymbolicLink()) {
    throw new Error('The OpenAI tunnel-client executable is missing from its verified runtime bundle.');
  }
  if (normalizedPlatform !== 'win32' && (executableStat.mode & 0o111) === 0) {
    throw new Error('The OpenAI tunnel-client executable is not marked as executable.');
  }
  const executableSha256 = await sha256File(executable);
  if (executableSha256 !== manifest.executableSha256) {
    throw new Error('The OpenAI tunnel-client executable failed its SHA-256 integrity check. Rebuild or reinstall Arena Local.');
  }
  return { executable, runtimeDirectory, manifest, target };
}
