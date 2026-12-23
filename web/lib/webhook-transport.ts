import http from 'node:http';
import https from 'node:https';

/** Minimal response shape the webhook senders need. */
export interface WebhookHttpResult {
  status: number;
  ok: boolean;
}

export interface PinnedRequestOptions {
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

function addressFamily(address: string): 4 | 6 {
  return address.includes(':') ? 6 : 4;
}

/**
 * Build a socket lookup that returns only the checked addresses. The socket
 * connects to one of these addresses, so a second DNS answer cannot change the
 * target between the check and the connection.
 */
export function pinnedLookup(addresses: string[]) {
  const rows = addresses.map((address) => ({ address, family: addressFamily(address) }));
  if (!rows.length) throw new Error('No checked webhook address is available');
  return (
    _hostname: string,
    options: unknown,
    callback?: (
      error: NodeJS.ErrnoException | null,
      address: string | { address: string; family: number }[],
      family?: number
    ) => void
  ) => {
    let done = callback;
    let all = false;
    if (typeof options === 'function') {
      done = options as typeof done;
    } else if (options && typeof options === 'object' && 'all' in options) {
      all = Boolean((options as { all?: unknown }).all);
    }
    if (!done) throw new Error('Lookup callback is missing');
    if (all) done(null, rows);
    else done(null, rows[0].address, rows[0].family);
  };
}

/**
 * SEC-01 follow-up: send one POST to a checked address. The URL hostname is
 * kept for the Host header, TLS SNI and certificate check. The socket lookup
 * is fixed to the addresses that webhookTargetProblem already checked.
 */
export function sendPinnedWebhook(
  url: URL,
  addresses: string[],
  options: PinnedRequestOptions
): Promise<WebhookHttpResult> {
  const transport = url.protocol === 'https:' ? https : http;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isIp = addressFamily(host) === 6 ? /^[0-9a-f:.]+$/i.test(host) : /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const lookup = pinnedLookup(addresses);
  return new Promise((resolve, reject) => {
    const request = transport.request({
      protocol: url.protocol,
      hostname: host,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      headers: {
        ...options.headers,
        host: url.host,
        'content-length': String(Buffer.byteLength(options.body))
      },
      lookup,
      // For a hostname URL, Node checks the certificate against this name.
      ...(url.protocol === 'https:' && !isIp ? { servername: host } : {}),
      signal: AbortSignal.timeout(options.timeoutMs)
    }, (response) => {
      response.resume();
      const status = response.statusCode ?? 0;
      resolve({ status, ok: status >= 200 && status < 300 });
    });
    request.on('error', reject);
    request.end(options.body);
  });
}
