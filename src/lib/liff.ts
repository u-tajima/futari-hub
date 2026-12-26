import liff from '@line/liff';

export interface LiffProfile {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  isMock: boolean;
  inLineClient: boolean;
}

const LIFF_ID = import.meta.env.VITE_LIFF_ID as string | undefined;

export const isLiffConfigured = Boolean(LIFF_ID && LIFF_ID.trim().length > 0);

export async function initLiffProfile(): Promise<LiffProfile> {
  if (!isLiffConfigured) {
    return {
      userId: 'U_DEMO_HARUTO',
      displayName: 'ハルト',
      isMock: true,
      inLineClient: false,
    };
  }

  try {
    await liff.init({ liffId: LIFF_ID! });
    if (!liff.isLoggedIn()) {
      liff.login();
      return {
        userId: '',
        displayName: 'ログイン中...',
        isMock: false,
        inLineClient: liff.isInClient(),
      };
    }

    const profile = await liff.getProfile();
    return {
      userId: profile.userId,
      displayName: profile.displayName,
      pictureUrl: profile.pictureUrl,
      isMock: false,
      inLineClient: liff.isInClient(),
    };
  } catch (err) {
    console.warn('LIFF init failed, falling back to demo profile:', err);
    return {
      userId: 'U_DEMO_HARUTO',
      displayName: 'ハルト',
      isMock: true,
      inLineClient: false,
    };
  }
}
