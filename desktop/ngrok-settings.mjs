export const DEFAULT_NGROK_URL_SETTINGS = Object.freeze({
  mode: 'rotating',
  domain: '',
});

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/i;

export function normalizeNgrokUrlSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('ngrok URL settings must be an object.');
  }
  const mode = value.mode ?? DEFAULT_NGROK_URL_SETTINGS.mode;
  if (mode !== 'rotating' && mode !== 'static') {
    throw new Error('Choose a rotating URL or a static ngrok development domain.');
  }
  if (value.domain !== undefined && typeof value.domain !== 'string') {
    throw new Error('ngrok domain must be text.');
  }
  const domain = (value.domain ?? '').trim().toLowerCase();
  if (domain && !DOMAIN_PATTERN.test(domain)) {
    throw new Error('Enter a hostname only, such as your-name.ngrok-free.app; do not include https:// or a path.');
  }
  if (mode === 'static' && !domain) {
    throw new Error('Enter your static ngrok development domain first.');
  }
  return { mode, domain };
}
