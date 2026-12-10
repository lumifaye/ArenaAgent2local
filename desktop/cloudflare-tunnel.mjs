import { startProcessTunnel, DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS } from './process-tunnel.mjs';

export const CLOUDFLARE_QUICK_TUNNEL_HOST = 'trycloudflare.com';
export const DEFAULT_CLOUDFLARE_STARTUP_TIMEOUT_MS = DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS;

const ANSI_ESCAPE_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const URL_PATTERN = /https:\/\/[^\s<>"'`]+/gi;

function assertLocalPort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('The local Arena bridge port is invalid.');
  }
}

export function buildCloudflareTunnelArgs(localPort) {
  assertLocalPort(localPort);
  return ['tunnel', '--url', `http://127.0.0.1:${localPort}`];
}

export function extractCloudflareHttpsUrl(output) {
  if (typeof output !== 'string' || !output) return null;
  const cleanOutput = output.replace(ANSI_ESCAPE_PATTERN, '');
  for (const match of cleanOutput.matchAll(URL_PATTERN)) {
    const candidate = match[0].replace(/[),.;!?\]}]+$/g, '');
    try {
      const parsed = new URL(candidate);
      const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) continue;
      if (parsed.port && parsed.port !== '443') continue;
      if (!hostname.endsWith(`.${CLOUDFLARE_QUICK_TUNNEL_HOST}`)) continue;
      if (hostname.split('.').length !== 3) continue;
      return `https://${hostname}`;
    } catch {
      // Keep scanning; cloudflared output may contain unrelated URLs.
    }
  }
  return null;
}

function safeStartupError(error) {
  if (error?.code === 'ENOENT') {
    return new Error('Cloudflare Tunnel needs the cloudflared executable installed and available on PATH. Install cloudflared, then try again.');
  }
  return new Error('Could not start cloudflared. Check that the Cloudflare Tunnel binary is runnable and your network can reach Cloudflare.');
}

export function startCloudflareTunnel(localPort, {
  spawnProcess,
  startupTimeoutMs = DEFAULT_CLOUDFLARE_STARTUP_TIMEOUT_MS,
  signal,
} = {}) {
  const args = buildCloudflareTunnelArgs(localPort);
  return startProcessTunnel({
    command: 'cloudflared',
    args,
    displayName: 'Cloudflare Quick Tunnel',
    extractUrl: extractCloudflareHttpsUrl,
    spawnProcess,
    startupTimeoutMs,
    signal,
    mapSpawnError: safeStartupError,
    mapExitError({ code }) {
      const exitCode = code === null ? 'unknown' : String(code);
      return new Error(`cloudflared exited before providing a Cloudflare Quick Tunnel HTTPS URL (exit code ${exitCode}). Check cloudflared, network access, and Quick Tunnel availability.`);
    },
    mapTimeoutError() {
      return new Error('cloudflared did not provide a trycloudflare.com HTTPS URL before the connection timed out. Check network access and Cloudflare Quick Tunnel availability.');
    },
  });
}
