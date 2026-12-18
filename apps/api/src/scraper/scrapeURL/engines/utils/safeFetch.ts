import { Socket } from "node:net";
import { config } from "../../../../config";
import { Agent, interceptors, ProxyAgent } from "undici";
import type { Dispatcher } from "undici";
import { CookieJar } from "tough-cookie";
import { cookie } from "http-cookie-agent/undici";
import {
  isIPPrivate,
  isPrivateTargetHostname,
} from "../../../../lib/privateTarget";

export { isIPPrivate };

// Node's certificate verification errors, which rejectUnauthorized: false
// suppresses. CRL and OpenSSL hostname codes are omitted: Node never checks those.
export const TLS_CERT_ERROR_CODES = new Set([
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
  "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
  "CERT_SIGNATURE_FAILURE",
  "CERT_NOT_YET_VALID",
  "CERT_HAS_EXPIRED",
  "ERROR_IN_CERT_NOT_BEFORE_FIELD",
  "ERROR_IN_CERT_NOT_AFTER_FIELD",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "CERT_CHAIN_TOO_LONG",
  "INVALID_CA",
  "PATH_LENGTH_EXCEEDED",
  "INVALID_PURPOSE",
  "CERT_UNTRUSTED",
  "CERT_REJECTED",
  "UNSPECIFIED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);
export class InsecureConnectionError extends Error {
  constructor() {
    super("Connection violated security rules.");
  }
}

export class PlainHttpThroughProxyError extends InsecureConnectionError {
  constructor() {
    super();
    this.message =
      "Zero data retention requests can only fetch https:// URLs when an outbound proxy is configured.";
  }
}

export interface SecureDispatcherOptions {
  /** Refuses plain http:// targets and redirect hops while PROXY_SERVER is set. */
  zeroDataRetention?: boolean;
}

function failDispatch(
  handler: Dispatcher.DispatchHandler,
  error: Error,
): boolean {
  const compatibleHandler = handler as typeof handler & {
    onResponseError?: (controller: unknown, error: Error) => void;
  };

  if (typeof compatibleHandler.onError === "function") {
    compatibleHandler.onError(error);
  } else if (typeof compatibleHandler.onResponseError === "function") {
    compatibleHandler.onResponseError(null, error);
  } else {
    throw error;
  }

  return true;
}

/**
 * Reject private IP literals, localhost, and cloud metadata hostnames before
 * dispatch, on the initial request and every redirect hop. With PROXY_SERVER
 * set, the socket check below never sees the destination, so this is the only
 * local guard. Other hostnames are resolved proxy-side and must be filtered by
 * the proxy.
 */
export const rejectPrivateIPLiteralTargets: Dispatcher.DispatcherComposeInterceptor =
  dispatch => (options, handler) => {
    if (config.ALLOW_LOCAL_WEBHOOKS === true || options.origin === undefined) {
      return dispatch(options, handler);
    }

    let privateTarget = false;

    try {
      const origin =
        options.origin instanceof URL
          ? options.origin
          : new URL(options.origin.toString());
      privateTarget = isPrivateTargetHostname(origin.hostname);
    } catch {
      // Let Undici report malformed origins through its normal path.
    }

    if (privateTarget) {
      return failDispatch(handler, new InsecureConnectionError());
    }

    return dispatch(options, handler);
  };

function isHttpsOrigin(origin: Dispatcher.DispatchOptions["origin"]) {
  try {
    const parsed = origin instanceof URL ? origin : new URL(String(origin));
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Reject plain http:// targets before dispatch, on the initial request and
 * every redirect hop, so they never reach the proxy unencrypted. Malformed
 * origins fail closed.
 */
export const rejectPlainHttpTargets: Dispatcher.DispatcherComposeInterceptor =
  dispatch => (options, handler) => {
    if (!isHttpsOrigin(options.origin)) {
      return failDispatch(handler, new PlainHttpThroughProxyError());
    }

    return dispatch(options, handler);
  };

function createBaseAgent(
  skipTlsVerification: boolean,
  zeroDataRetention: boolean,
) {
  const baseAgent = config.PROXY_SERVER
    ? new ProxyAgent({
        uri: config.PROXY_SERVER.includes("://")
          ? config.PROXY_SERVER
          : "http://" + config.PROXY_SERVER,
        token: config.PROXY_USERNAME
          ? `Basic ${Buffer.from(config.PROXY_USERNAME + ":" + (config.PROXY_PASSWORD ?? "")).toString("base64")}`
          : undefined,
        requestTls: {
          rejectUnauthorized: !skipTlsVerification, // Only bypass SSL verification if explicitly requested
        },
      })
    : new Agent({
        connect: {
          rejectUnauthorized: !skipTlsVerification, // Only bypass SSL verification if explicitly requested
        },
      });

  // The redirect interceptor is outermost so every hop re-enters the guards.
  return baseAgent.compose(
    rejectPrivateIPLiteralTargets,
    ...(zeroDataRetention && config.PROXY_SERVER
      ? [rejectPlainHttpTargets]
      : []),
    interceptors.redirect({ maxRedirections: 5000 }),
  );
}

function attachSecurityCheck(agent: Dispatcher) {
  agent.on("connect", (_, targets) => {
    const client = targets.at(-1);
    if (!client) {
      return;
    }
    const socketSymbol = Object.getOwnPropertySymbols(client).find(
      x => x.description === "socket",
    );
    const socket: unknown = socketSymbol
      ? Object.getOwnPropertyDescriptor(client, socketSymbol)?.value
      : undefined;
    if (!(socket instanceof Socket)) {
      void client.destroy(new InsecureConnectionError()).catch(() => {});
      return;
    }

    if (
      socket.remoteAddress &&
      isIPPrivate(socket.remoteAddress) &&
      config.ALLOW_LOCAL_WEBHOOKS !== true
    ) {
      socket.destroy(new InsecureConnectionError());
    }
  });
}

function makeSecureDispatcher(
  skipTlsVerification: boolean,
  zeroDataRetention: boolean,
) {
  const agent = createBaseAgent(skipTlsVerification, zeroDataRetention);
  attachSecurityCheck(agent);
  return agent;
}

const secureDispatchers = {
  standard: makeSecureDispatcher(false, false),
  standardSkipTlsVerification: makeSecureDispatcher(true, false),
  zeroDataRetention: makeSecureDispatcher(false, true),
  zeroDataRetentionSkipTlsVerification: makeSecureDispatcher(true, true),
};

function baseSecureDispatcher(
  skipTlsVerification: boolean,
  options: SecureDispatcherOptions,
) {
  if (options.zeroDataRetention === true) {
    return skipTlsVerification
      ? secureDispatchers.zeroDataRetentionSkipTlsVerification
      : secureDispatchers.zeroDataRetention;
  }
  return skipTlsVerification
    ? secureDispatchers.standardSkipTlsVerification
    : secureDispatchers.standard;
}

export const getSecureDispatcher = (
  skipTlsVerification: boolean = false,
  options: SecureDispatcherOptions = {},
) =>
  baseSecureDispatcher(skipTlsVerification, options).compose(
    cookie({ jar: new CookieJar() }),
  );

// Use this for webhook delivery to avoid sending empty cookie headers
export const getSecureDispatcherNoCookies = (
  skipTlsVerification: boolean = false,
  options: SecureDispatcherOptions = {},
) => baseSecureDispatcher(skipTlsVerification, options);
