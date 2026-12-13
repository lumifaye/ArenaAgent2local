export const DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION = 1;

export const DEFAULT_DANGEROUS_MODE_DEFAULTS = Object.freeze({
  fullComputerAccessDefault: false,
  noAskModeDefault: false,
});

export const DANGEROUS_MODE_DEFAULT_WARNINGS = Object.freeze([
  Object.freeze({
    title: 'Full-computer access removes the workspace boundary',
    detail: 'Remote file requests can address any file or folder this signed-in OS account can access. Full-computer requests require explicit absolute paths, but paths are not confined to the folder selected for local preview or Git.',
  }),
  Object.freeze({
    title: 'Sensitive files and hidden directories may be exposed',
    detail: 'Full-computer mode bypasses the normal file-tool protections for credential filenames, hidden folders, and protected directories. Arena can receive file contents you ask it to inspect.',
  }),
  Object.freeze({
    title: 'File contents leave this computer when requested',
    detail: 'The bridge uses an HTTPS tunnel, but content returned to Arena is no longer local-only. Do not enable this default on a computer containing data you are not willing to expose.',
  }),
  Object.freeze({
    title: 'No-Ask runs changes without an approval card',
    detail: 'Text writes and edits, binary uploads, folder creation, file copies, moves and renames, staged Git commits, shell commands, and mutating Roblox Studio tools can execute without per-action approval when No-Ask is active.',
  }),
  Object.freeze({
    title: 'File changes can cause irreversible data loss',
    detail: 'Writes, edits, and uploads may change existing files. Copy, move, rename, and folder-creation tools refuse to replace an existing destination, but that does not make other No-Ask actions reversible.',
  }),
  Object.freeze({
    title: 'Shell commands are not sandboxed',
    detail: 'Commands run with your normal OS-user permissions and can read, modify, or delete anything that account can access. This does not grant administrator rights, but it is not an OS sandbox.',
  }),
  Object.freeze({
    title: 'No-Ask Git commits still use staged content',
    detail: 'A remote request can create a local commit from the currently staged changes without an approval prompt. Arena Local disables Git hooks and signing for this action; it does not push the commit.',
  }),
  Object.freeze({
    title: 'Roblox Studio tools can change open places',
    detail: 'If Studio MCP is connected, tools can run Luau, change project data, control playtests, and may access local assets or Roblox services. The file workspace does not constrain Studio tools.',
  }),
  Object.freeze({
    title: 'The pairing key is a powerful bearer capability',
    detail: 'Anyone who obtains the current pairing key can request enabled actions until you stop the link or rotate the key. A tunnel URL or HTTPS connection does not identify the person using that key.',
  }),
  Object.freeze({
    title: 'Saved defaults turn back on automatically',
    detail: 'After this one-time setup, selected modes automatically activate when Arena Local opens and when a new remote connection starts. The warning sequence will not repeat. If only No-Ask is saved and Full-computer access is enabled for a session, the local combined-mode slide-to-unlock is still required before connecting; save both defaults to authorize automatic combined activation. Keep these defaults off unless you explicitly accept that persistent behavior.',
  }),
]);

export function needsFullComputerNoAskUnlockForSavedNoAskDefault({
  defaults,
  consentVersion,
  fullComputerAccess,
  fullComputerNoAskAuthorized,
} = {}) {
  return consentVersion === DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION
    && defaults?.noAskModeDefault === true
    && defaults?.fullComputerAccessDefault !== true
    && fullComputerAccess === true
    && fullComputerNoAskAuthorized !== true;
}

export function normalizeDangerousModeDefaults(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Dangerous mode defaults must be an object.');
  }
  const unexpected = Object.keys(value).find((key) => !Object.hasOwn(DEFAULT_DANGEROUS_MODE_DEFAULTS, key));
  if (unexpected) throw new Error(`Unknown dangerous mode default: ${unexpected}`);
  const normalized = {};
  for (const [key, defaultValue] of Object.entries(DEFAULT_DANGEROUS_MODE_DEFAULTS)) {
    const setting = value[key] ?? defaultValue;
    if (typeof setting !== 'boolean') throw new Error(`${key} must be a boolean.`);
    normalized[key] = setting;
  }
  return normalized;
}
