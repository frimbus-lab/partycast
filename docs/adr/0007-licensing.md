# 7. Licensing: Apache-2.0, DCO contributions, trademark policy

- **Status:** Accepted
- **Date:** 2026-11-25

## Context

PartyCast follows the self-hosting model of projects such as Coolify: anyone
may use, modify, self-host and contribute to it, and the maintainer may later
offer a paid hosted service as a shortcut for people who do not want to run
their own server. Third parties should be free to build clients, bots and
compatible servers against the protocol under any license. A future mobile
client must be distributable through app stores.

Options considered:

- **AGPL-3.0 for the product, Apache-2.0 for the protocol** (the earlier
  proposal). It blocks closed hosted forks, but many companies refuse AGPL
  contributions, app stores conflict with GPL-family terms, and without a CLA
  the license could never be relaxed later.
- **Source-available licenses** (BSL, FSL, Elastic License). They block
  competing hosts but are not open source, which contradicts the goal.
- **Apache-2.0 for everything.** The most permissive option, with an explicit
  patent grant, and the license Coolify uses.

## Decision

- The whole repository is licensed under **Apache-2.0**
  ([`LICENSE`](../../LICENSE)), with attribution in [`NOTICE`](../../NOTICE).
  The Cargo workspace and every `package.json` declare `Apache-2.0`.
- Contributions are accepted under the same license (inbound = outbound) with a
  **Developer Certificate of Origin** sign-off (`git commit -s`). There is no
  CLA.
- The name and logo are governed by [`TRADEMARKS.md`](../../TRADEMARKS.md):
  forks and community servers are welcome, but confusingly branded
  distributions and hosted services are not.
- An official hosted service, if built, keeps its control plane (billing,
  provisioning, multi-tenant orchestration) in a separate repository. Hosted
  communities run the same public server as everyone else.

## Consequences

- Anyone, including competitors, may sell hosted PartyCast, even with private
  modifications. The project relies on its name, being the official
  distribution and convenience rather than on the license.
- Companies and app stores can adopt and ship PartyCast without license
  friction.
- Relicensing future versions stays possible without collecting permission
  from every contributor.
- Third-party dependencies must be compatible with Apache-2.0 distribution;
  the license check planned for CI enforces this.
