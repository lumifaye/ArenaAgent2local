import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NGROK_URL_SETTINGS,
  normalizeNgrokUrlSettings,
} from '../desktop/ngrok-settings.mjs';

test('ngrok URL settings default to a rotating URL and normalize static hostnames', () => {
  assert.deepEqual(normalizeNgrokUrlSettings(), DEFAULT_NGROK_URL_SETTINGS);
  assert.deepEqual(normalizeNgrokUrlSettings({ mode: 'rotating', domain: '' }), { mode: 'rotating', domain: '' });
  assert.deepEqual(normalizeNgrokUrlSettings({ mode: 'static', domain: '  My-Dev.ngrok-free.app  ' }), {
    mode: 'static',
    domain: 'my-dev.ngrok-free.app',
  });
});

test('ngrok URL settings reject invalid modes and URLs instead of bare hostnames', () => {
  assert.throws(() => normalizeNgrokUrlSettings(null), /must be an object/);
  assert.throws(() => normalizeNgrokUrlSettings({ mode: 'other' }), /rotating URL or a static/i);
  assert.throws(() => normalizeNgrokUrlSettings({ mode: 'static' }), /Enter your static ngrok/i);
  for (const domain of [
    'https://my-dev.ngrok-free.app',
    'my-dev.ngrok-free.app/path',
    'my dev.ngrok-free.app',
    '-bad.ngrok-free.app',
    'bad_.ngrok-free.app',
    'localhost',
  ]) {
    assert.throws(() => normalizeNgrokUrlSettings({ mode: 'static', domain }), /hostname only/i, domain);
  }
});
