import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DANGEROUS_MODE_DEFAULTS,
  DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION,
  DANGEROUS_MODE_DEFAULT_WARNINGS,
  needsFullComputerNoAskUnlockForSavedNoAskDefault,
  normalizeDangerousModeDefaults,
} from '../desktop/safety-defaults.mjs';

test('dangerous-mode defaults are disabled unless explicitly enabled and validate strict booleans', () => {
  assert.equal(DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION, 1);
  assert.deepEqual(DEFAULT_DANGEROUS_MODE_DEFAULTS, {
    fullComputerAccessDefault: false,
    noAskModeDefault: false,
  });
  assert.deepEqual(normalizeDangerousModeDefaults(), DEFAULT_DANGEROUS_MODE_DEFAULTS);
  assert.deepEqual(normalizeDangerousModeDefaults({ fullComputerAccessDefault: true }), {
    fullComputerAccessDefault: true,
    noAskModeDefault: false,
  });
  assert.deepEqual(normalizeDangerousModeDefaults({ fullComputerAccessDefault: true, noAskModeDefault: true }), {
    fullComputerAccessDefault: true,
    noAskModeDefault: true,
  });
  assert.throws(() => normalizeDangerousModeDefaults(null), /must be an object/i);
  assert.throws(() => normalizeDangerousModeDefaults({ noAskModeDefault: 'yes' }), /must be a boolean/i);
  assert.throws(() => normalizeDangerousModeDefaults({ permissionMode: 'no-ask' }), /unknown dangerous mode default/i);
});

test('a saved No-Ask default cannot silently combine with session-only full-computer scope', () => {
  const base = {
    consentVersion: DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION,
    fullComputerAccess: true,
    fullComputerNoAskAuthorized: false,
  };
  assert.equal(needsFullComputerNoAskUnlockForSavedNoAskDefault({
    ...base,
    defaults: { fullComputerAccessDefault: false, noAskModeDefault: true },
  }), true);
  assert.equal(needsFullComputerNoAskUnlockForSavedNoAskDefault({
    ...base,
    defaults: { fullComputerAccessDefault: true, noAskModeDefault: true },
  }), false);
  assert.equal(needsFullComputerNoAskUnlockForSavedNoAskDefault({
    ...base,
    fullComputerNoAskAuthorized: true,
    defaults: { fullComputerAccessDefault: false, noAskModeDefault: true },
  }), false);
  assert.equal(needsFullComputerNoAskUnlockForSavedNoAskDefault({
    ...base,
    fullComputerAccess: false,
    defaults: { fullComputerAccessDefault: false, noAskModeDefault: true },
  }), false);
  assert.equal(needsFullComputerNoAskUnlockForSavedNoAskDefault({
    ...base,
    consentVersion: 0,
    defaults: { fullComputerAccessDefault: false, noAskModeDefault: true },
  }), false);
});

test('the persistent dangerous-default setup presents exactly ten specific warnings', () => {
  assert.equal(DANGEROUS_MODE_DEFAULT_WARNINGS.length, 10);
  assert.ok(DANGEROUS_MODE_DEFAULT_WARNINGS.every((warning) => warning.title && warning.detail));
  const sequence = DANGEROUS_MODE_DEFAULT_WARNINGS.map((warning) => `${warning.title}\n${warning.detail}`).join('\n');
  assert.match(sequence, /workspace boundary/i);
  assert.match(sequence, /credential filename/i);
  assert.match(sequence, /HTTPS tunnel/i);
  assert.match(sequence, /without per-action approval/i);
  assert.match(sequence, /irreversible data loss/i);
  assert.match(sequence, /not an OS sandbox/i);
  assert.match(sequence, /staged changes/i);
  assert.match(sequence, /Roblox Studio/i);
  assert.match(sequence, /pairing key/i);
  assert.match(sequence, /automatically activate when Arena Local opens/i);
});
