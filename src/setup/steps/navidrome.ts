import { ConnectionFailed, Navidrome, SubsonicError } from '../../navidrome/client.ts';
import type { Failure } from '../../navidrome/client.ts';
import type { Prompts } from '../prompts/prompts.ts';
import { answer, ask } from '../settings.ts';
import type { Settings } from '../settings.ts';

export type NavidromeAccount = { url: string; username: string; password: string };

type Verdict = { ok: true; server: string } | { ok: false; retry: 'url' | 'credentials' };

async function verify(
  account: NavidromeAccount,
  timeoutMs: number,
  prompts: Prompts,
): Promise<Verdict> {
  const navidrome = new Navidrome({ ...account, timeoutMs, searchPageSize: 1, searchMaxPages: 1 });
  try {
    const { type, serverVersion } = await navidrome.verifyConnection();
    const name = type === 'navidrome' ? 'Navidrome' : type || 'a Subsonic server';
    return { ok: true, server: serverVersion ? `${name} ${serverVersion}` : name };
  } catch (error) {
    if (!(error instanceof ConnectionFailed)) throw error;
    const { failure } = error;
    if (failure.reason === 'unreachable') {
      prompts.log.error(
        `Could not reach a Navidrome server at ${account.url}. Check the address and that the server is running.`,
      );
      return { ok: false, retry: 'url' };
    }
    prompts.log.error(rejection(failure));
    return { ok: false, retry: 'credentials' };
  }
}

function rejection({ subsonicCode }: Extract<Failure, { reason: 'rejected' }>): string {
  switch (subsonicCode) {
    case SubsonicError.wrongCredentials:
      return 'Navidrome rejected the username or password.';
    case SubsonicError.tokenAuthUnsupported:
      return 'Navidrome does not accept token authentication for this account (for example, LDAP users). Use a local Navidrome account.';
    case undefined:
      return 'Navidrome refused the request. Check the account.';
    default:
      return `Navidrome refused the request (Subsonic error ${subsonicCode}). Check the account.`;
  }
}

/**
 * Settles the Navidrome account as `settings` decide, and returns it only once
 * it verifies. A failure is explained and the value at fault is asked again;
 * setup never continues with a failing account.
 */
export async function navidromeStep(
  prompts: Prompts,
  timeoutMs: number,
  settings: Settings['navidrome'],
): Promise<NavidromeAccount> {
  const account = {
    url: await answer(prompts, settings.url),
    username: await answer(prompts, settings.username),
    password: await answer(prompts, settings.password),
  };
  for (;;) {
    const verdict = await verify(account, timeoutMs, prompts);
    if (verdict.ok) {
      prompts.log.success(`Connected to ${verdict.server} as ${account.username}.`);
      return account;
    }
    if (verdict.retry === 'url') account.url = await ask(prompts, 'navidromeUrl', account.url);
    else {
      account.username = await ask(prompts, 'username', account.username);
      account.password = await ask(prompts, 'password');
    }
  }
}
