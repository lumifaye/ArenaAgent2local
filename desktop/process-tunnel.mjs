import { spawn as spawnChildProcess } from 'node:child_process';

export const DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS = 45_000;

function waitForChildClose(child, timeoutMs) {
  return new Promise((resolve) => {
    let timer;
    const finish = (closed) => {
      if (timer) clearTimeout(timer);
      child.removeListener?.('close', onClose);
      resolve(closed);
    };
    const onClose = () => finish(true);
    child.once('close', onClose);
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

async function terminateChild(child, hasExited) {
  if (hasExited()) return;
  let closed = waitForChildClose(child, 2_000);
  try { child.kill('SIGTERM'); }
  catch { try { child.kill?.(); } catch {} }
  if (await closed || hasExited()) return;
  closed = waitForChildClose(child, 1_000);
  try { child.kill('SIGKILL'); }
  catch { try { child.kill?.(); } catch {} }
  await closed;
}

function normalizeError(error, fallback) {
  return error instanceof Error ? error : new Error(fallback);
}

export async function startProcessTunnel({
  command,
  args,
  displayName,
  extractUrl,
  spawnProcess = spawnChildProcess,
  startupTimeoutMs = DEFAULT_PROCESS_TUNNEL_STARTUP_TIMEOUT_MS,
  signal,
  mapSpawnError,
  mapExitError,
  mapTimeoutError,
}) {
  if (typeof command !== 'string' || !command.trim() || !Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new Error('Tunnel process command is invalid.');
  }
  if (typeof displayName !== 'string' || !displayName.trim() || typeof extractUrl !== 'function') {
    throw new Error('Tunnel process configuration is invalid.');
  }
  if (!Number.isFinite(startupTimeoutMs) || startupTimeoutMs < 1) {
    throw new Error('Tunnel startup timeout must be a positive number.');
  }
  if (signal?.aborted) throw new Error(`${displayName} connection attempt was cancelled.`);
  if (signal !== undefined && (!signal || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new Error('Tunnel cancellation signal is invalid.');
  }

  let child;
  try {
    child = spawnProcess(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    throw normalizeError(mapSpawnError?.(error), `Could not start ${displayName}.`);
  }
  if (!child || typeof child.once !== 'function' || typeof child.stdout?.on !== 'function' || typeof child.stderr?.on !== 'function' || typeof child.kill !== 'function') {
    child?.kill?.();
    throw new Error(`${displayName} could not be started with piped output.`);
  }

  return new Promise((resolve, reject) => {
    let output = '';
    let tunnelUrl = '';
    let exitInfo = null;
    let exitCallback = null;
    let closePromise = null;
    let startupTimer = null;
    let abortListener = null;
    let settled = false;

    const stopStartupTimer = () => {
      if (startupTimer) clearTimeout(startupTimer);
      startupTimer = null;
    };

    const cleanupStartup = () => {
      stopStartupTimer();
      if (abortListener) signal?.removeEventListener('abort', abortListener);
      abortListener = null;
    };

    const finishStartError = (error, { terminate = false } = {}) => {
      if (settled) return;
      settled = true;
      cleanupStartup();
      if (terminate) {
        void terminateChild(child, () => Boolean(exitInfo)).catch(() => {}).then(() => reject(error));
      } else {
        if (!exitInfo) child.kill?.();
        reject(error);
      }
    };

    const handleExit = (code, exitSignal) => {
      if (exitInfo) return;
      exitInfo = { code: Number.isInteger(code) ? code : null, signal: exitSignal || null };
      if (!settled) {
        let error;
        try {
          error = mapExitError?.({ ...exitInfo, output });
        } catch {}
        finishStartError(normalizeError(error, `${displayName} exited before returning an HTTPS URL.`));
        return;
      }
      exitCallback?.(exitInfo);
    };

    const consumeOutput = (chunk) => {
      if (settled) return;
      output = `${output}${chunk?.toString?.() ?? ''}`.slice(-64 * 1024);
      let url = null;
      try { url = extractUrl(output); }
      catch {}
      if (!url) return;
      tunnelUrl = url;
      settled = true;
      cleanupStartup();
      resolve({
        url: () => tunnelUrl,
        onExit(callback) {
          if (typeof callback !== 'function') return;
          exitCallback = callback;
          if (exitInfo) queueMicrotask(() => exitCallback?.(exitInfo));
        },
        close() {
          if (closePromise) return closePromise;
          closePromise = terminateChild(child, () => Boolean(exitInfo));
          return closePromise;
        },
      });
    };

    child.once('error', (error) => {
      if (!settled) {
        let safeError;
        try { safeError = mapSpawnError?.(error); }
        catch {}
        finishStartError(normalizeError(safeError, `Could not start ${displayName}.`));
      } else {
        handleExit(null, 'error');
      }
    });
    child.once('close', handleExit);
    child.stdout.on('data', consumeOutput);
    child.stderr.on('data', consumeOutput);
    if (signal) {
      abortListener = () => finishStartError(new Error(`${displayName} connection attempt was cancelled.`), { terminate: true });
      signal.addEventListener('abort', abortListener, { once: true });
      if (signal.aborted) abortListener();
    }
    if (!settled) {
      startupTimer = setTimeout(() => {
        let error;
        try { error = mapTimeoutError?.(); }
        catch {}
        finishStartError(normalizeError(error, `${displayName} did not return an HTTPS URL before the connection timed out.`), { terminate: true });
      }, startupTimeoutMs);
    }
  });
}
