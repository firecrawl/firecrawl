const DESKTOP_PLATFORM_TOKENS: Record<string, string> = {
  darwin: 'Macintosh; Intel Mac OS X 10_15_7',
  win32: 'Windows NT 10.0; Win64; x64',
};

const FALLBACK_CHROME_MAJOR = '131';

const formatDesktopChromeUserAgent = (
  majorVersion: string,
  platform: NodeJS.Platform,
): string => {
  const osToken = DESKTOP_PLATFORM_TOKENS[platform] ?? 'X11; Linux x86_64';
  return `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Safari/537.36`;
};

export const buildDesktopChromeUserAgent = (
  browserVersion: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string | undefined => {
  const normalizedVersion = browserVersion
    ?.trim()
    .replace(/^(?:Headless)?Chrome\//i, '');
  if (!normalizedVersion || !/^\d+(?:\.\d+)*$/.test(normalizedVersion)) {
    return undefined;
  }
  const majorVersion = normalizedVersion.split('.')[0];
  return formatDesktopChromeUserAgent(majorVersion, platform);
};

export const resolveContextUserAgent = (
  userAgentOverride?: string,
  defaultDesktopUserAgent?: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  const trimmedOverride = userAgentOverride?.trim();
  if (trimmedOverride) {
    return userAgentOverride!;
  }
  if (defaultDesktopUserAgent) {
    return defaultDesktopUserAgent;
  }
  return formatDesktopChromeUserAgent(FALLBACK_CHROME_MAJOR, platform);
};
