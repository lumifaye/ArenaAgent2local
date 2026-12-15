import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPENAI_TUNNEL_ID_PATTERN,
  normalizeOpenAiMcpSettings,
  openAiMcpConnectorUrl,
  validateOpenAiRuntimeApiKey,
} from '../desktop/openai-mcp-settings.mjs';

test('OpenAI MCP settings normalize tunnel IDs and build the ChatGPT connector URL', () => {
  assert.deepEqual(normalizeOpenAiMcpSettings({ tunnelId: '  tunnel_0123456789abcdef0123456789abcdef  ' }), {
    tunnelId: 'tunnel_0123456789abcdef0123456789abcdef',
  });
  assert.equal(OPENAI_TUNNEL_ID_PATTERN.test('tunnel_abcd_0123456789abcdef0123456789abcdef'), true);
  assert.equal(openAiMcpConnectorUrl('tunnel_0123456789abcdef0123456789abcdef'), 'https://api.openai.com/v1/mcp/tunnel_0123456789abcdef0123456789abcdef');
  assert.equal(openAiMcpConnectorUrl(''), '');
  assert.deepEqual(normalizeOpenAiMcpSettings({}), { tunnelId: '' });
});

test('OpenAI MCP settings reject malformed IDs and unexpected fields', () => {
  for (const tunnelId of ['TUNNEL_0123456789abcdef0123456789abcdef', 'tunnel_0123456789abcdef', 'tunnel_0123456789abcdef0123456789abcdef/other']) {
    assert.throws(() => normalizeOpenAiMcpSettings({ tunnelId }), /valid OpenAI tunnel ID/i);
  }
  assert.throws(() => normalizeOpenAiMcpSettings({ tunnelId: '', runtimeApiKey: 'not-a-setting' }), /Unknown OpenAI MCP setting/);
  assert.throws(() => normalizeOpenAiMcpSettings({ tunnelId: 123 }), /must be text/);
  assert.throws(() => normalizeOpenAiMcpSettings([]), /must be an object/);
});

test('OpenAI runtime API keys must be bounded printable non-space ASCII strings', () => {
  assert.equal(validateOpenAiRuntimeApiKey('runtime-key_123456'), 'runtime-key_123456');
  for (const apiKey of ['', 'short', 'has space 123', 'contains\nnewline', 'é'.repeat(8), 'a'.repeat(513)]) {
    assert.throws(() => validateOpenAiRuntimeApiKey(apiKey), /runtime API key/i);
  }
  assert.throws(() => validateOpenAiRuntimeApiKey(null), /runtime API key/i);
});
