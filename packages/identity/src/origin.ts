const PORT = /^[1-9][0-9]{0,4}$/;
const OCTET = /^(0|[1-9][0-9]{0,2})$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * True for a canonical server origin, `scheme://host[:port]` (identity spec §2):
 * `[::1]`, a dotted-quad IPv4 address or a lowercase DNS name, no default port, and
 * `http` only for loopback hosts.
 */
export function isOrigin(text: string): boolean {
  const match = /^(https?):\/\/(\[::1\]|[^:]+)(?::(.*))?$/s.exec(text);
  if (!match) {
    return false;
  }
  // Stryker disable next-line StringLiteral: unreachable, the pattern always captures a host
  const [, scheme, host = '', port] = match;
  const loopback = hostKind(host);
  if (loopback === undefined || (scheme === 'http' && !loopback)) {
    return false;
  }
  if (port === undefined) {
    return true;
  }
  const defaultPort = scheme === 'https' ? '443' : '80';
  return PORT.test(port) && Number(port) <= 65535 && port !== defaultPort;
}

/** Whether `host` is a loopback host, or `undefined` if it is not an accepted host. */
function hostKind(host: string): boolean | undefined {
  if (host === '[::1]') {
    return true;
  }
  const octets = host.split('.');
  if (octets.length === 4 && octets.every((o) => OCTET.test(o) && Number(o) <= 255)) {
    return octets[0] === '127';
  }
  // Stryker disable next-line StringLiteral: unreachable, split() returns at least one element
  const last = octets.at(-1) ?? '';
  const numeric = /^[0-9]*$/.test(last) || last.startsWith('0x');
  if (host.length > 253 || numeric || !octets.every((label) => LABEL.test(label))) {
    return undefined;
  }
  return host === 'localhost';
}

/**
 * The origin an app link's `host[:port]` denotes (joining §1): `http` for a loopback host,
 * `https` otherwise. `undefined` unless that origin is canonical.
 */
export function appLinkOrigin(authority: string): string | undefined {
  const colon = authority.startsWith('[::1]') ? '[::1]'.length : authority.indexOf(':');
  // Stryker disable next-line EqualityOperator: an authority starting with `:` has no host either way
  const host = colon < 0 ? authority : authority.slice(0, colon);
  const scheme = hostKind(host) === true ? 'http' : 'https';
  const origin = `${scheme}://${authority}`;
  return isOrigin(origin) ? origin : undefined;
}
