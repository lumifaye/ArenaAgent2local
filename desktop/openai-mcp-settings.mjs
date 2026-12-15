export const OPENAI_TUNNEL_ID_PATTERN = /^tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}$/;
const MAX_RUNTIME_API_KEY_LENGTH = 512;

export function normalizeOpenAiMcpSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('OpenAI Secure MCP Tunnel settings must be an object.');
  }
  const unexpected = Object.keys(value).find((key) => key !== 'tunnelId');
  if (unexpected) throw new Error(`Unknown OpenAI MCP setting: ${unexpected}`);
  if (value.tunnelId !== undefined && typeof value.tunnelId !== 'string') throw new Error('The OpenAI tunnel ID must be text.');
  const tunnelId = typeof value.tunnelId === 'string' ? value.tunnelId.trim() : '';
  if (tunnelId.length > 80 || (tunnelId && !OPENAI_TUNNEL_ID_PATTERN.test(tunnelId))) {
    throw new Error('Enter a valid OpenAI tunnel ID with 32 lowercase hexadecimal characters, optionally preceded by a four-character segment and underscore.');
  }
  return { tunnelId };
}

export function validateOpenAiRuntimeApiKey(value) {
  if (typeof value !== 'string') throw new Error('Enter an OpenAI runtime API key.');
  const apiKey = value.trim();
  if (apiKey.length < 8 || apiKey.length > MAX_RUNTIME_API_KEY_LENGTH || /[^\x21-\x7e]/.test(apiKey)) {
    throw new Error(`The OpenAI runtime API key must be 8–${MAX_RUNTIME_API_KEY_LENGTH} printable, non-space ASCII characters.`);
  }
  return apiKey;
}

export function openAiMcpConnectorUrl(tunnelId) {
  if (typeof tunnelId !== 'string' || !OPENAI_TUNNEL_ID_PATTERN.test(tunnelId)) return '';
  return `https://api.openai.com/v1/mcp/${tunnelId}`;
}
