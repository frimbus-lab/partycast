// A watch link is `<origin>/watch#<code>`. The code travels in the fragment, which browsers
// never send to a server; the page sends it only in the body of its token request.

/** 26 characters of unpadded base32 (RFC 4648), as the server writes it in lower case. */
const CODE = /^[A-Za-z2-7]{26}$/;

/** The code in a location's fragment (`location.hash`), in lower case, if it is well formed. */
export function codeFromFragment(fragment: string): string | undefined {
  const code = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  return CODE.test(code) ? code.toLowerCase() : undefined;
}
