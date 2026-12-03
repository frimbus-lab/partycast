// The landing page's script, for invitation and recovery links (docs/spec/joining.md §1,
// §5). The server inlines it
// and allows it by its hash. The server fingerprint is in the link's fragment, which
// browsers never send, so only this script sees it: it builds the app link from the
// address bar, and does nothing with a fragment that is not a fingerprint.

const CODE_PATH = /^\/(i\/[A-Za-z0-9]{1,64}|r\/[A-Za-z2-7]{26})$/;
const FINGERPRINT = /^#pc1-[a-z2-7]{32}$/;

/**
 * @typedef {Pick<Location, 'host' | 'pathname' | 'hash'>} Address
 * @typedef {'windows' | 'macos' | 'linux'} Platform
 * @typedef {{ userAgent: string, userAgentData?: { platform: string },
 *   clipboard?: Pick<Clipboard, 'writeText'> | undefined }} Agent
 * @typedef {{ location: Address, navigator: Agent,
 *   addEventListener(type: 'hashchange', listener: () => void): void }} Environment
 */

/**
 * The web link of the invitation or recovery link in `address`, without any query, or
 * `undefined` unless it has the form `/i/<code>#<fingerprint>` or `/r/<code>#<fingerprint>`.
 * @param {Address} address
 * @returns {string | undefined}
 */
export function webLink({ host, pathname, hash }) {
  return isInvitation(pathname, hash) ? `${originOf(host)}${pathname}${hash}` : undefined;
}

/**
 * The app link `partycast://<host>/i/<code>#<fingerprint>`, or `/r/` for a recovery link,
 * for `address`, or `undefined` unless it is one of those.
 * @param {Address} address
 * @returns {string | undefined}
 */
export function appLink({ host, pathname, hash }) {
  return isInvitation(pathname, hash) ? `partycast://${host}${pathname}${hash}` : undefined;
}

/**
 * The desktop platform the visitor seems to use, or `undefined` for phones and others.
 * @param {Agent} agent
 * @returns {Platform | undefined}
 */
export function detectPlatform({ userAgent, userAgentData }) {
  const text = `${userAgentData?.platform ?? ''} ${userAgent}`;
  if (/Android|iPhone|iPad|iPod|CrOS/i.test(text)) {
    return undefined;
  }
  if (/Windows|Win32|Win64/.test(text)) {
    return 'windows';
  }
  if (/Mac/i.test(text)) {
    return 'macos';
  }
  return /Linux|X11/.test(text) ? 'linux' : undefined;
}

/**
 * Wires up the page in `document`.
 * @param {Document} document
 * @param {Environment} environment
 */
export function start(document, environment) {
  const show = () => showInvitation(document, environment.location);
  show();
  environment.addEventListener('hashchange', show);
  highlight(document, detectPlatform(environment.navigator));
  const copy = element(document, 'copy', HTMLButtonElement);
  copy.addEventListener('click', () => {
    void copyLink(document, environment.navigator.clipboard);
  });
}

/**
 * @param {string} pathname
 * @param {string} hash
 */
function isInvitation(pathname, hash) {
  return CODE_PATH.test(pathname) && FINGERPRINT.test(hash);
}

/**
 * The origin for `host`, as the app derives it from an app link (identity spec §2).
 * @param {string} host
 */
function originOf(host) {
  const loopback = /^(localhost|\[::1\]|127(\.\d{1,3}){3})(:\d+)?$/.test(host);
  return `${loopback ? 'http' : 'https'}://${host}`;
}

/**
 * Enables the open button and the link to copy, or explains why the link is broken.
 * @param {Document} document
 * @param {Address} location
 */
function showInvitation(document, location) {
  const open = element(document, 'open', HTMLAnchorElement);
  const link = appLink(location);
  if (link) {
    open.href = link;
  } else {
    open.removeAttribute('href');
  }
  element(document, 'broken', HTMLElement).hidden = link !== undefined;
  element(document, 'link', HTMLInputElement).value = webLink(location) ?? '';
  element(document, 'copy', HTMLButtonElement).disabled = link === undefined;
}

/**
 * @param {Document} document
 * @param {Platform | undefined} platform
 */
function highlight(document, platform) {
  const button = platform && document.querySelector(`[data-platform="${platform}"]`);
  if (!(button instanceof HTMLElement)) {
    return;
  }
  button.dataset.detected = '';
  button.querySelector('.detected')?.removeAttribute('hidden');
}

/**
 * Copies the link, or leaves it selected for the keyboard when the browser refuses.
 * @param {Document} document
 * @param {Pick<Clipboard, 'writeText'> | undefined} clipboard
 */
async function copyLink(document, clipboard) {
  const link = element(document, 'link', HTMLInputElement);
  const button = element(document, 'copy', HTMLButtonElement);
  const status = element(document, 'copy-status', HTMLElement);
  link.select();
  try {
    if (!clipboard) {
      throw new Error('no clipboard');
    }
    await clipboard.writeText(link.value);
    status.textContent = button.getAttribute('data-copied');
  } catch {
    status.textContent = button.getAttribute('data-failed');
  }
}

/**
 * The element with `id`, which the page template always has.
 * @template {HTMLElement} T
 * @param {Document} document
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function element(document, id, type) {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`#${id} is missing from the page`);
  }
  return found;
}

if (typeof document !== 'undefined' && document.getElementById('open')) {
  start(document, window);
}
