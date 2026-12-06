import type { Browser } from 'playwright';

export const createBrowserManager = (launch: () => Promise<Browser>) => {
  let browser: Browser | undefined;
  let launching: Promise<Browser> | undefined;

  const getBrowser = async (): Promise<Browser> => {
    if (browser?.isConnected()) return browser;
    browser = undefined;

    if (!launching) {
      // Validate inside the shared promise so every concurrent waiter sees the
      // same outcome, including a browser that disconnected during startup.
      const pending = Promise.resolve()
        .then(launch)
        .then((launched) => {
          launched.on('disconnected', () => {
            if (browser === launched) browser = undefined;
          });
          if (!launched.isConnected()) {
            throw new Error('Browser disconnected during startup');
          }
          browser = launched;
          return launched;
        });
      launching = pending;
      const clear = () => {
        if (launching === pending) launching = undefined;
      };
      pending.then(clear, clear);
    }

    return launching;
  };

  const closeBrowser = async (): Promise<void> => {
    const current = browser;
    browser = undefined;
    if (current) await current.close();
  };

  return { getBrowser, closeBrowser };
};
