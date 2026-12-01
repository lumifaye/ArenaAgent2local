export const ARENA_CHAT_URL = 'https://arena.ai/';
export const ARENA_BTW_CHAT_URL = 'https://arena.ai/chat/direct?model_a=claude-sonnet-5-5-high';
export const ARENA_CHAT_PARTITION = 'persist:arena-chat';

const ARENA_CHAT_ALLOWED_HOSTS = [
  'arena.ai',
  'lmarena.ai',
  'google.com',
  'challenges.cloudflare.com',
];
const ARENA_CHAT_PAGE_HOSTS = ['arena.ai', 'lmarena.ai'];

function getSecureArenaChatHost(rawUrl) {
  try {
    const url = new URL(String(rawUrl));
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return url.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

function isHostOrSubdomain(host, allowedHosts) {
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export function isArenaChatUrlAllowed(rawUrl) {
  const host = getSecureArenaChatHost(rawUrl);
  return Boolean(host && isHostOrSubdomain(host, ARENA_CHAT_ALLOWED_HOSTS));
}

// OAuth providers often create an about:blank window before navigating it to the
// provider. Permit only that initial empty document; all subsequent navigation
// remains restricted to the HTTPS allowlist.
export function isArenaChatPageUrlAllowed(rawUrl) {
  const host = getSecureArenaChatHost(rawUrl);
  return Boolean(host && isHostOrSubdomain(host, ARENA_CHAT_PAGE_HOSTS));
}

export function isArenaChatPopupUrlAllowed(rawUrl) {
  return String(rawUrl) === 'about:blank' || isArenaChatUrlAllowed(rawUrl);
}
