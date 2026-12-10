import { normalizeNgrokUrlSettings } from './ngrok-settings.mjs';

export const TUNNEL_PROVIDERS = Object.freeze(['ngrok', 'pinggy', 'cloudflare']);

export function normalizeTunnelSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Tunnel settings must be an object.');
  }
  const provider = value.provider ?? 'ngrok';
  if (!TUNNEL_PROVIDERS.includes(provider)) {
    throw new Error('Choose ngrok, Pinggy.io, or Cloudflare Tunnel as the remote tunnel provider.');
  }
  const ngrokUrlSettings = normalizeNgrokUrlSettings(value.ngrokUrlSettings ?? value);
  return { provider, ngrokUrlSettings };
}
