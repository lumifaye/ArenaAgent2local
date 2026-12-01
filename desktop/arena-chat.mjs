export const ARENA_CHAT_URL = 'https://arena.ai/';
export const ARENA_BTW_CHAT_URL = 'https://arena.ai/chat/direct?model_a=claude-sonnet-5-5-high';
export const ARENA_CHAT_PARTITION = 'persist:arena-chat';

function isCredentialFreeHttpsUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl));
    return url.protocol === 'https:'
      && !url.port
      && !url.username
      && !url.password
      && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function isArenaChatUrlAllowed(rawUrl) {
  return isCredentialFreeHttpsUrl(rawUrl);
}

// OAuth providers may create a blank popup before navigating it. Permit only
// that exact initial empty document; every destination must use safe HTTPS.
export function isArenaChatPopupUrlAllowed(rawUrl) {
  return String(rawUrl) === 'about:blank' || isArenaChatUrlAllowed(rawUrl);
}
