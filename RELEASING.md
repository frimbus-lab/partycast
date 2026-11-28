# Releasing PartyCast

A release is one version of the whole repository, published as a GitHub
Release by `.github/workflows/release.yml` ([ADR 0014](docs/adr/0014-updates-and-the-tray.md)).
Installed apps update from it, so publish only what is ready for everyone.

## Before the first release

The app checks and downloads releases without signing in to GitHub, so the
repository that holds the releases must be **public before the first `v*`
tag**: `frimbus-lab/partycast` itself, or a public repository that only holds
releases, with `publish.repo` in `apps/desktop/electron-builder.yml` and the
workflow's `gh release` commands pointed at it. While the releases are private,
installed apps cannot reach the feed, and the Release workflow refuses a tag.
Servers read releases the same way, for their update checks and for
`self-update`.

The server image, `ghcr.io/frimbus-lab/partycast-server`, is a separate
package, and GHCR creates it **private** on the first push, whatever the
repository's visibility. The first release pushes it by digest before
publishing, so during that first run, once the **Server** job's image is
pushed: open the package (the organization's **Packages** tab →
`partycast-server` → **Package settings**), choose **Change visibility** →
**Public**, and check that `docker pull ghcr.io/frimbus-lab/partycast-server:X.Y.Z`
works without signing in once the release is out. Until then nobody can pull
the image. Later releases keep the visibility.

## Steps

1. On an up-to-date `main`, set the new version (`MAJOR.MINOR.PATCH`, without
   a `v`) in `apps/desktop/package.json` and `apps/server/Cargo.toml` (then
   `cargo update -p partycast-server` for `Cargo.lock`), and open a pull
   request with that change alone, titled `chore: release X.Y.Z`. Merge it once CI is green.
2. Tag the merge commit and push the tag:

   ```sh
   git switch main && git pull --ff-only
   git tag -a vX.Y.Z -m "PartyCast X.Y.Z"
   git push origin vX.Y.Z
   ```

3. The tag starts the **Release** workflow. It fails at once if the tag does
   not equal `v` plus the version in `apps/desktop/package.json` and
   `apps/server/Cargo.toml`, if that
   version is not above the latest release, if the tagged commit is not on
   `main`, or if the repository is private. Otherwise it
   creates a draft release with the notes in `.github/release-notes.md` and the
   generated changelog, builds the Windows installer, the macOS dmg and zip and
   the Linux AppImage with their update metadata, and the server's static
   binaries, SBOM and container image, writes `SHA256SUMS.txt`, and
   publishes the release once every build succeeded. Only then does the
   server image get its tags: `X.Y.Z`, `X.Y` and `latest`, the last two only
   when no newer release is published
   ([ADR 0015](docs/adr/0015-server-updates.md)).
4. Read the published release's page and try one download.

If a build fails, the draft stays unpublished, the server image stays
untagged, and installed apps and servers see nothing.
A flaky failure can be re-run from the Actions page: the run reuses its draft
and replaces what it had uploaded. Otherwise, fix the cause on `main`, delete
the draft release and the tag (`git push --delete origin vX.Y.Z`), and release
a new patch version; never move a published tag.

The server image gets its tags a few minutes after the release is published,
in the **Server image** job; until then the release's page and binaries are
out, but `docker pull ghcr.io/frimbus-lab/partycast-server:X.Y.Z` still
fails. If that job fails, the release is already public: open the run and
choose **Re-run failed jobs**, which tags the digest the run pushed. Do not
choose **Re-run all jobs**: the version is no longer above the latest
release and the draft is already published, so the run stops at once.

## Dry run

Start **Release** by hand (Actions → Release → Run workflow) on any branch. It
builds and checksums the version in `apps/desktop/package.json` as workflow
artifacts, kept seven days, builds and tests the server image, and creates,
pushes and publishes nothing.

## Unsigned builds

Nothing is code-signed. Windows shows SmartScreen's warning on first install
and macOS needs "Open Anyway"; [docs/install.md](docs/install.md) walks users
through both, and the release notes link it. Windows installs updates without
a publisher signature, because `electron-builder.yml` names no
`publisherName`. macOS updates open the release page.

Signing remains a possible later option, needing only configuration and
repository secrets: Authenticode for Windows, and an Apple Developer ID with
notarization for macOS, which would also let macOS install updates itself.
