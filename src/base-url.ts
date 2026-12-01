/** Why a URL cannot be a service base URL. */
export type BaseUrlFault = 'scheme' | 'credentials' | 'query';

/**
 * The rule shared by runtime configuration and setup: a service base URL is
 * HTTP(S) without embedded credentials, query, or fragment. Returns why `url`
 * breaks it, or undefined when it does not.
 */
export function baseUrlFault(url: URL): BaseUrlFault | undefined {
  if (!['http:', 'https:'].includes(url.protocol)) return 'scheme';
  if (url.username || url.password) return 'credentials';
  if (url.search || url.hash) return 'query';
  return undefined;
}

/** The service a base URL points at; only Navidrome's drops a trailing `/rest`. */
export type BaseUrlService = 'navidrome' | 'audiomuse';

/** A cleaned base URL, or why the input is not one (`unparsable`: not a full URL). */
export type CleanedBaseUrl = { url: string } | { fault: BaseUrlFault | 'unparsable' };

/**
 * The one cleanup rule for a service base URL, wherever it comes from: trims
 * whitespace and drops trailing slashes and, for Navidrome, a trailing Subsonic
 * `/rest`, which users often paste. Rejects what `baseUrlFault` rejects.
 */
export function normalizeBaseUrl(service: BaseUrlService, input: string): CleanedBaseUrl {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { fault: 'unparsable' };
  }
  const fault = baseUrlFault(url);
  if (fault) return { fault };
  let path = url.pathname.replace(/\/+$/, '');
  if (service === 'navidrome') path = path.replace(/\/rest$/i, '');
  return { url: `${url.origin}${path}` };
}
