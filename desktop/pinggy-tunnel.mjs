import { startProcessTunnel, DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS } from './process-tunnel.mjs';

export const PINGGY_SSH_HOST = 'free.pinggy.io';
export const PINGGY_SSH_PORT = 443;
export const DEFAULT_PINGGY_STARTUP_TIMEOUT_MS = DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS;

const ANSI_ESCAPE_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const URL_PATTERN = /https:\/\/[^\s<>"'`]+/gi;

function assertLocalPort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('The local Arena bridge port is invalid.');
  }
}

export function buildPinggySshArgs(localPort) {
  assertLocalPort(localPort);
  return [
    '-F', 'none',
    '-T',
    '-N',
    '-p', String(PINGGY_SSH_PORT),
    '-o', 'BatchMode=yes',
    '-o', 'PubkeyAuthentication=no',
    '-o', 'ConnectTimeout=15',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-R', `0:127.0.0.1:${localPort}`,
    PINGGY_SSH_HOST,
  ];
}

function isPinggyHostname(hostname) {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  return ['pinggy.io', 'pinggy.link'].some((root) => normalized.endsWith(`.${root}`));
}

export function extractPinggyHttpsUrl(output) {
  if (typeof output !== 'string' || !output) return null;
  const cleanOutput = output.replace(ANSI_ESCAPE_PATTERN, '');
  for (const match of cleanOutput.matchAll(URL_PATTERN)) {
    const candidate = match[0].replace(/[),.;!?\]}]+$/g, '');
    try {
      const parsed = new URL(candidate);
      const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) continue;
      if (parsed.port && parsed.port !== '443') continue;
      if (hostname === PINGGY_SSH_HOST || !isPinggyHostname(hostname)) continue;
      const labels = hostname.split('.');
      if (labels.length < 3) continue;
      return `https://${hostname}`;
    } catch {
      // Keep scanning; SSH startup output may contain unrelated URLs.
    }
  }
  return null;
}

function safeStartupError(error) {
  if (error?.code === 'ENOENT') {
    return new Error('Pinggy needs the OpenSSH client (ssh) installed and available on PATH. Install or enable OpenSSH Client, then try again.');
  }
  return new Error('Could not start the Pinggy SSH tunnel. Check that OpenSSH is available and your network can reach free.pinggy.io on port 443.');
}

export function startPinggyTunnel(localPort, {
  spawnProcess,
  startupTimeoutMs = DEFAULT_PINGGY_STARTUP_TIMEOUT_MS,
  signal,
} = {}) {
  const args = buildPinggySshArgs(localPort);
  return startProcessTunnel({
    command: 'ssh',
    args,
    displayName: 'Pinggy SSH tunnel',
    extractUrl: extractPinggyHttpsUrl,
    spawnProcess,
    startupTimeoutMs,
    signal,
    mapSpawnError: safeStartupError,
    mapExitError({ code, output }) {
      const hostKeyMismatch = /remote host identification has changed|host key verification failed/i.test(output);
      const exitCode = code === null ? 'unknown' : String(code);
      return hostKeyMismatch
        ? new Error('OpenSSH refused a Pinggy host key that differs from the saved known_hosts entry. Verify the Pinggy host key before changing that entry.')
        : new Error(`Pinggy SSH exited before returning an HTTPS URL (exit code ${exitCode}). Check OpenSSH and your network connection.`);
    },
    mapTimeoutError() {
      return new Error('Pinggy did not return an HTTPS URL before the connection timed out. Check OpenSSH, network access, and Pinggy availability.');
    },
  });
}
