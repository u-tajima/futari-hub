import liff from '@line/liff';

export interface LiffSession {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  idToken: string | null;
  isMock: boolean;
  inLineClient: boolean;
  inviteCodeFromUrl: string | null;
}

const LIFF_ID = (import.meta.env.VITE_LIFF_ID as string | undefined)?.trim() || '';

export const isLiffConfigured = LIFF_ID.length > 0;

let liffInitialized = false;

export function getInviteCodeFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite');
    if (code && code.trim().length >= 4) {
      return code.trim().toUpperCase();
    }
    // liff.state 経由のディープリンク (?liff.state=?invite=FTR-XXXX) にも対応
    const liffState = params.get('liff.state');
    if (liffState) {
      const inner = new URLSearchParams(liffState.startsWith('?') ? liffState : `?${liffState}`);
      const nested = inner.get('invite');
      if (nested && nested.trim().length >= 4) {
        return nested.trim().toUpperCase();
      }
    }
  } catch {
    // ignore URL parse error
  }
  return null;
}

export function buildMiniAppInviteUrl(inviteCode: string): string {
  if (isLiffConfigured) {
    return `https://liff.line.me/${LIFF_ID}?invite=${encodeURIComponent(inviteCode)}`;
  }
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?invite=${encodeURIComponent(inviteCode)}`;
}

function getCleanRedirectUri(): string {
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete('code');
    u.searchParams.delete('state');
    u.searchParams.delete('liffClientId');
    u.searchParams.delete('liffRedirectUri');
    return u.toString();
  } catch {
    return window.location.href;
  }
}

export function isStandaloneWebApp(): boolean {
  try {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      Boolean(nav.standalone) ||
      window.matchMedia?.('(display-mode: standalone)')?.matches === true
    );
  } catch {
    return false;
  }
}

export async function triggerLineLogin(): Promise<void> {
  if (!isLiffConfigured) return;
  try {
    if (!liffInitialized) {
      await liff.init({
        liffId: LIFF_ID,
        withLoginOnExternalBrowser: false,
      });
      liffInitialized = true;
    }
    liff.login({ redirectUri: getCleanRedirectUri() });
  } catch (err) {
    console.error('triggerLineLogin failed:', err);
  }
}

export async function initLiffSession(options?: {
  autoLoginExternal?: boolean;
}): Promise<LiffSession> {
  const autoLoginExternal = options?.autoLoginExternal ?? true;
  const inviteCodeFromUrl = getInviteCodeFromUrl();

  if (!isLiffConfigured) {
    return {
      userId: 'U_DEMO_HARUTO',
      displayName: '夫',
      idToken: null,
      isMock: true,
      inLineClient: false,
      inviteCodeFromUrl,
    };
  }

  try {
    await liff.init({
      liffId: LIFF_ID,
      withLoginOnExternalBrowser: autoLoginExternal,
    });
    liffInitialized = true;

    if (!liff.isLoggedIn()) {
      if (autoLoginExternal) {
        liff.login({ redirectUri: getCleanRedirectUri() });
      }
      return {
        userId: '',
        displayName: autoLoginExternal ? 'ログイン中...' : '',
        idToken: null,
        isMock: false,
        inLineClient: liff.isInClient(),
        inviteCodeFromUrl,
      };
    }

    const [profile, idToken] = await Promise.all([
      liff.getProfile(),
      Promise.resolve(liff.getIDToken()),
    ]);

    return {
      userId: profile.userId,
      displayName: profile.displayName,
      pictureUrl: profile.pictureUrl,
      idToken: idToken ?? null,
      isMock: false,
      inLineClient: liff.isInClient(),
      inviteCodeFromUrl,
    };
  } catch (err) {
    console.warn('LIFF init failed, falling back to demo session:', err);
    return {
      userId: 'U_DEMO_HARUTO',
      displayName: '夫',
      idToken: null,
      isMock: true,
      inLineClient: false,
      inviteCodeFromUrl,
    };
  }
}

/**
 * 銀行サイト・外部リンクを LINE 内ブラウザに閉じ込めず外部ブラウザで安全に開く
 */
export function openExternalLink(url: string): void {
  const trimmed = url.trim();
  if (!trimmed) return;
  if (liffInitialized && liff.isInClient()) {
    liff.openWindow({ url: trimmed, external: true });
    return;
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
}

/**
 * パートナーへ招待リンクを共有（LINE内なら ShareTargetPicker、非対応時はコピー）
 */
export async function shareInviteViaLine(
  inviteCode: string,
  householdName: string,
): Promise<'shared' | 'copied'> {
  const inviteUrl = buildMiniAppInviteUrl(inviteCode);
  const text = `【Futari Hub】${householdName}への招待です。\n招待コード: ${inviteCode}\n${inviteUrl}`;

  if (liffInitialized && liff.isApiAvailable('shareTargetPicker')) {
    try {
      const result = await liff.shareTargetPicker([{ type: 'text', text }]);
      if (result) return 'shared';
    } catch (err) {
      console.warn('shareTargetPicker cancelled or failed:', err);
    }
  }

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // ignore clipboard restrictions
  }
  return 'copied';
}
