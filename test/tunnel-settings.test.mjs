import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTunnelSettings } from '../desktop/tunnel-settings.mjs';

test('tunnel settings default to ngrok and preserve ngrok URL preferences', () => {
  assert.deepEqual(normalizeTunnelSettings(), {
    provider: 'ngrok',
    ngrokUrlSettings: { mode: 'rotating', domain: '' },
  });
  const legacyNgrokPreferences = { mode: 'static', domain: 'my-dev.ngrok-free.app' };
  assert.deepEqual(normalizeTunnelSettings({
    provider: 'ngrok',
    ngrokUrlSettings: legacyNgrokPreferences,
  }), {
    provider: 'ngrok',
    ngrokUrlSettings: legacyNgrokPreferences,
  });
  assert.deepEqual(normalizeTunnelSettings({ ngrokUrlSettings: legacyNgrokPreferences }), {
    provider: 'ngrok',
    ngrokUrlSettings: legacyNgrokPreferences,
  });
});

test('Pinggy can be selected without changing saved ngrok URL preferences', () => {
  assert.deepEqual(normalizeTunnelSettings({
    provider: 'pinggy',
    ngrokUrlSettings: { mode: 'static', domain: 'my-dev.ngrok-free.app' },
  }), {
    provider: 'pinggy',
    ngrokUrlSettings: { mode: 'static', domain: 'my-dev.ngrok-free.app' },
  });
});

test('Cloudflare Tunnel can be selected without changing ngrok URL settings', () => {
  assert.deepEqual(normalizeTunnelSettings({
    provider: 'cloudflare',
    ngrokUrlSettings: { mode: 'static', domain: 'my-dev.ngrok-free.app' },
  }), {
    provider: 'cloudflare',
    ngrokUrlSettings: { mode: 'static', domain: 'my-dev.ngrok-free.app' },
  });
});

test('tunnel settings reject invalid providers and invalid ngrok URL settings', () => {
  assert.throws(() => normalizeTunnelSettings(null), /must be an object/i);
  assert.throws(() => normalizeTunnelSettings({ provider: 'other' }), /choose ngrok, Pinggy.io, or Cloudflare Tunnel/i);
  assert.throws(() => normalizeTunnelSettings({
    provider: 'ngrok',
    ngrokUrlSettings: { mode: 'static', domain: 'https://example.com' },
  }), /hostname only/i);
});
