import { cleanBaseUrl } from '../../base-url.ts';
import type { BaseUrlService } from '../../base-url.ts';
import type { Prompts } from '../prompts/prompts.ts';

/** How setup asks for a service's base URL. */
export type UrlQuestion = {
  /** Which cleanup the shared base URL rule applies. */
  service: BaseUrlService;
  /** The prompt message. */
  label: string;
  /** A full URL shown as the placeholder and in the error for a partial one. */
  example: string;
  /** What setup asks for after the URL, so credentials are not put in it. */
  credentials: string;
};

export const NAVIDROME_URL: UrlQuestion = {
  service: 'navidrome',
  label: 'Navidrome URL',
  example: 'https://music.example.com',
  credentials: 'them',
};

export const AUDIOMUSE_URL: UrlQuestion = {
  service: 'audiomuse',
  label: 'AudioMuse URL',
  example: 'http://audiomuse.example.com:8000',
  credentials: 'the API token',
};

export type CleanedUrl = { url: string } | { error: string };

/**
 * Cleans a user-entered base URL for the question's service through the shared rule in
 * `base-url.ts`, explaining a rejection in setup's words.
 */
export function cleanUrl(question: UrlQuestion, input: string): CleanedUrl {
  const cleaned = cleanBaseUrl(question.service, input);
  if ('url' in cleaned) return cleaned;
  switch (cleaned.fault) {
    case 'unparsable':
      return { error: `Enter a full URL such as ${question.example}.` };
    case 'scheme':
      return { error: 'Use an http:// or https:// URL.' };
    case 'credentials':
      return {
        error: `Leave credentials out of the URL; setup asks for ${question.credentials} next.`,
      };
    case 'query':
      return { error: 'Remove the query string or fragment.' };
  }
}

/** Asks for the question's base URL until it cleans, and returns it cleaned. */
export async function askUrl(
  prompts: Prompts,
  question: UrlQuestion,
  initial?: string,
): Promise<string> {
  const answer = await prompts.text({
    message: question.label,
    placeholder: question.example,
    ...(initial ? { initial } : {}),
    validate: (value) => {
      const cleaned = cleanUrl(question, value);
      return 'error' in cleaned ? cleaned.error : undefined;
    },
  });
  const cleaned = cleanUrl(question, answer);
  // The prompt's validation already rejected anything that does not clean.
  if ('error' in cleaned) throw new Error(cleaned.error);
  return cleaned.url;
}
