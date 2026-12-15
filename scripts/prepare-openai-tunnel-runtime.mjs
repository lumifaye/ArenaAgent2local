import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  OPENAI_TUNNEL_CLIENT_VERSION,
  OPENAI_TUNNEL_RUNTIME_ASSETS,
  inspectOpenAiTunnelRuntimeBundle,
  resolveOpenAiTunnelRuntimeTarget,
  sha256File,
} from '../src/openai-tunnel-runtime.mjs';

const execFileAsync = promisify(execFile);
export { OPENAI_TUNNEL_CLIENT_VERSION, OPENAI_TUNNEL_RUNTIME_ASSETS };

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(SCRIPT_DIR, '..');
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const EXPECTED_BASE_FILES = ['LICENSE', 'NOTICE'];

function expectedArchiveMembers(releaseArch, platform) {
  const binary = `tunnel-client-runtime${platform === 'win32' ? '.exe' : ''}`;
  const sidecarStem = `tunnel-client-runtime-${OPENAI_TUNNEL_CLIENT_VERSION}-${platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux'}-${releaseArch}`;
  return [
    binary,
    ...EXPECTED_BASE_FILES,
    `${sidecarStem}-licenses.txt`,
    `${sidecarStem}.spdx.json`,
  ];
}

function safeSingleFileMembers(rawNames, expectedNames) {
  const names = rawNames.map((entry) => entry.replace(/\r$/, '')).filter(Boolean);
  if (names.some((name) => name.includes('/') || name.includes('\\') || name === '.' || name === '..')) {
    throw new Error('The OpenAI runtime archive contains an unexpected nested or unsafe path.');
  }
  if (new Set(names).size !== names.length) throw new Error('The OpenAI runtime archive contains duplicate files.');
  if (names.length !== expectedNames.length || expectedNames.some((name) => !names.includes(name))) {
    throw new Error(`The OpenAI runtime archive contents did not match the pinned v${OPENAI_TUNNEL_CLIENT_VERSION.slice(1)} runtime layout.`);
  }
  return names;
}

async function listArchiveMembers(archivePath) {
  if (process.platform === 'win32') {
    const escapedArchive = archivePath.replaceAll("'", "''");
    const command = `Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip = [System.IO.Compression.ZipFile]::OpenRead('${escapedArchive}'); try { [Console]::Out.Write(($zip.Entries | ForEach-Object { $_.FullName }) -join [Environment]::NewLine) } finally { $zip.Dispose() }`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, maxBuffer: 1024 * 1024 });
    return stdout.split(/\r?\n/).filter(Boolean);
  }
  const { stdout } = await execFileAsync('unzip', ['-Z1', archivePath], { maxBuffer: 1024 * 1024 });
  return stdout.split(/\r?\n/).filter(Boolean);
}

async function extractArchive(archivePath, destinationPath) {
  if (process.platform === 'win32') {
    const escapedArchive = archivePath.replaceAll("'", "''");
    const escapedDestination = destinationPath.replaceAll("'", "''");
    const command = `Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedDestination}' -Force`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, maxBuffer: 1024 * 1024 });
    return;
  }
  await execFileAsync('unzip', ['-q', archivePath, '-d', destinationPath], { maxBuffer: 1024 * 1024 });
}

async function downloadArchive(assetName, destination) {
  const url = `https://github.com/openai/tunnel-client/releases/download/${OPENAI_TUNNEL_CLIENT_VERSION}/${assetName}`;
  const response = await fetch(url, {
    headers: { 'user-agent': 'Arena-Local-build', accept: 'application/octet-stream' },
    redirect: 'follow',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Could not download the pinned OpenAI Secure MCP Tunnel runtime (${response.status} ${response.statusText}).`);
  const declaredBytes = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_ARCHIVE_BYTES) {
    throw new Error('The OpenAI runtime archive is larger than the 16 MB download limit.');
  }
  if (!response.body) throw new Error('The OpenAI runtime download did not include an archive body.');
  const reader = response.body.getReader();
  const chunks = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_ARCHIVE_BYTES) {
        await reader.cancel();
        throw new Error('The OpenAI runtime archive is larger than the 16 MB download limit.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (!byteLength) throw new Error('The OpenAI runtime archive was empty.');
  await fs.writeFile(destination, Buffer.concat(chunks, byteLength), { mode: 0o600 });
  return byteLength;
}

export async function prepareOpenAiTunnelRuntime({
  platform = process.platform,
  arch = process.arch,
  repositoryRoot = REPOSITORY_ROOT,
} = {}) {
  const { target, platform: normalizedPlatform, arch: normalizedArch, release } = resolveOpenAiTunnelRuntimeTarget(platform, arch);
  const buildRoot = path.join(repositoryRoot, 'build');
  const outputDirectory = path.join(buildRoot, 'openai-tunnel-runtime');
  await fs.mkdir(buildRoot, { recursive: true });
  try {
    const existing = await inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: outputDirectory, platform: normalizedPlatform, arch: normalizedArch });
    console.log(`Verified OpenAI Secure MCP Tunnel runtime is already staged for ${target}.`);
    return { outputDirectory, target, asset: existing.manifest.asset, sha256: existing.manifest.sha256, executableSha256: existing.manifest.executableSha256 };
  } catch { /* Missing or stale bundles are downloaded and rebuilt below. */ }
  const temporaryDirectory = await fs.mkdtemp(path.join(buildRoot, '.openai-tunnel-runtime-'));
  const archivePath = path.join(temporaryDirectory, release.asset);
  const extractionDirectory = path.join(temporaryDirectory, 'extracted');

  try {
    await downloadArchive(release.asset, archivePath);
    const actualSha256 = await sha256File(archivePath);
    if (actualSha256 !== release.sha256) {
      throw new Error(`OpenAI Secure MCP Tunnel runtime checksum mismatch for ${release.asset}. Expected ${release.sha256}, received ${actualSha256}.`);
    }

    const expectedFiles = expectedArchiveMembers(release.releaseArch, normalizedPlatform);
    safeSingleFileMembers(await listArchiveMembers(archivePath), expectedFiles);
    await fs.mkdir(extractionDirectory, { recursive: true });
    await extractArchive(archivePath, extractionDirectory);

    const extractedFiles = await fs.readdir(extractionDirectory);
    safeSingleFileMembers(extractedFiles, expectedFiles);
    const newOutputDirectory = path.join(temporaryDirectory, 'bundle');
    await fs.mkdir(newOutputDirectory, { recursive: true, mode: 0o700 });
    for (const fileName of expectedFiles) {
      const sourcePath = path.join(extractionDirectory, fileName);
      const targetPath = path.join(newOutputDirectory, fileName);
      const stat = await fs.lstat(sourcePath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Unexpected non-file in the OpenAI runtime archive: ${fileName}`);
      await fs.copyFile(sourcePath, targetPath);
    }
    const executableName = `tunnel-client-runtime${normalizedPlatform === 'win32' ? '.exe' : ''}`;
    const stagedExecutable = path.join(newOutputDirectory, executableName);
    if (normalizedPlatform !== 'win32') await fs.chmod(stagedExecutable, 0o700);
    const executableSha256 = await sha256File(stagedExecutable);
    await fs.writeFile(path.join(newOutputDirectory, 'runtime-bundle.json'), `${JSON.stringify({
      provider: 'openai',
      repository: 'openai/tunnel-client',
      version: OPENAI_TUNNEL_CLIENT_VERSION,
      flavor: 'runtime',
      target,
      asset: release.asset,
      sha256: actualSha256,
      executableSha256,
    }, null, 2)}\n`, { mode: 0o600 });

    await fs.rm(outputDirectory, { recursive: true, force: true });
    await fs.rename(newOutputDirectory, outputDirectory);
    const staged = await inspectOpenAiTunnelRuntimeBundle({ runtimeDirectory: outputDirectory, platform: normalizedPlatform, arch: normalizedArch });
    console.log(`Prepared verified ${OPENAI_TUNNEL_CLIENT_VERSION} OpenAI Secure MCP Tunnel runtime for ${target}.`);
    return { outputDirectory, target, asset: release.asset, sha256: actualSha256, executableSha256: staged.manifest.executableSha256 };
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

function parseArguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const entry = args[index];
    if (entry === '--help' || entry === '-h') return { help: true };
    const match = /^--(platform|arch)=(.+)$/.exec(entry);
    if (match) {
      options[match[1]] = match[2];
      continue;
    }
    if (entry === '--platform' || entry === '--arch') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${entry} requires a value.`);
      options[entry.slice(2)] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${entry}`);
  }
  return options;
}

const usage = `Usage: node scripts/prepare-openai-tunnel-runtime.mjs [--platform <win32|darwin|linux>] [--arch <x64|arm64>]\n\nDownloads OpenAI tunnel-client ${OPENAI_TUNNEL_CLIENT_VERSION}, verifies the pinned SHA-256, checks the archive file allowlist, and stages the runtime and required license notices in build/openai-tunnel-runtime/.`;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) console.log(usage);
    else await prepareOpenAiTunnelRuntime(options);
  } catch (error) {
    console.error(`[arena-local] ${error.message}`);
    process.exitCode = 1;
  }
}
