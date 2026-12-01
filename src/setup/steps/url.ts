import { normalizeBaseUrl } from '../../base-url.ts';
import type { BaseUrlService } from '../../base-url.ts';
import type { Prompts } from '../prompts/prompts.ts';

/** A service whose base URL setup asks for. */
export type UrlService = {
  /** Which cleanup the shared base URL rule applies. */
  service: BaseUrlService;
  /** The prompt message. */
  label: string;
  /** A full URL shown as the placeholder and in the error for a partial one. */
  example: string;
  /** What setup asks for after the URL, so credentials are not put in it. */
  credentials: string;
};

export const NAVIDROME_URL: UrlService = {
  service: 'navidrome',
  label: 'Navidrome URL',
  example: 'https://music.example.com',
  credentials: 'them',
};

export const AUDIOMUSE_URL: UrlService = {
  service: 'audiomuse',
  label: 'AudioMuse URL',
  example: 'http://audiomuse.example.com:8000',
  credentials: 'the API token',
};

export type Normalized = { url: string } | { error: string };

/**
 * Cleans a user-entered base URL for `service` through the shared rule in
 * `base-url.ts`, explaining a rejection in setup's words.
 */
export function cleanUrl(service: UrlService, input: string): Normalized {
  const cleaned = normalizeBaseUrl(service.service, input);
  if ('url' in cleaned) return cleaned;
  switch (cleaned.fault) {
    case 'unparsable':
      return { error: `Enter a full URL such as ${service.example}.` };
    case 'scheme':
      return { error: 'Use an http:// or https:// URL.' };
    case 'credentials':
      return {
        error: `Leave credentials out of the URL; setup asks for ${service.credentials} next.`,
      };
    case 'query':
      return { error: 'Remove the query string or fragment.' };
  }
}

/** Asks for the service's base URL until it cleans, and returns it cleaned. */
export async function askUrl(
  prompts: Prompts,
  service: UrlService,
  initial?: string,
): Promise<string> {
  const answer = await prompts.text({
    message: service.label,
    placeholder: service.example,
    ...(initial ? { initial } : {}),
    validate: (value) => {
      const cleaned = cleanUrl(service, value);
      return 'error' in cleaned ? cleaned.error : undefined;
    },
  });
  const cleaned = cleanUrl(service, answer);
  // The prompt's validation already rejected anything that does not clean.
  if ('error' in cleaned) throw new Error(cleaned.error);
  return cleaned.url;
}
