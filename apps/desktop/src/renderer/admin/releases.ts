// Where a server's releases and update guide live: only GitHub Releases (architecture.md,
// "Distribution and trust"). Links are built here from a version the server reports, never
// taken from it, so a server cannot point admins somewhere else.

const REPOSITORY = 'https://github.com/frimbus-lab/partycast';

/** How a host updates a server. */
export const UPDATE_GUIDE_URL = `${REPOSITORY}/blob/main/deploy/docker/README.md#updating`;

const STABLE = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

/** The release notes of stable version `version`, or `undefined` for anything else. */
export function releaseNotesUrl(version: string): string | undefined {
  return STABLE.test(version) ? `${REPOSITORY}/releases/tag/v${version}` : undefined;
}
