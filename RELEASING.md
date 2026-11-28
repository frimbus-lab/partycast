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

## Steps

1. On an up-to-date `main`, set the new version (`MAJOR.MINOR.PATCH`, without
   a `v`) in `apps/desktop/package.json`, and open a pull request with that
   change alone, titled `chore: release X.Y.Z`. Merge it once CI is green.
2. Tag the merge commit and push the tag:

   ```sh
   git switch main && git pull --ff-only
   git tag -a vX.Y.Z -m "PartyCast X.Y.Z"
   git push origin vX.Y.Z
   ```

3. The tag starts the **Release** workflow. It fails at once if the tag does
   not equal `v` plus the version in `apps/desktop/package.json`, if that
   version is not above the latest release, if the tagged commit is not on
   `main`, or if the repository is private. Otherwise it
   creates a draft release with the notes in `.github/release-notes.md` and the
   generated changelog, builds the Windows installer, the macOS dmg and zip and
   the Linux AppImage with their update metadata, writes `SHA256SUMS.txt`, and
   publishes the release once every build succeeded.
4. Read the published release's page and try one download.

If a build fails, the draft stays unpublished and installed apps see nothing.
A flaky failure can be re-run from the Actions page: the run reuses its draft
and replaces what it had uploaded. Otherwise, fix the cause on `main`, delete
the draft release and the tag (`git push --delete origin vX.Y.Z`), and release
a new patch version; never move a published tag.

## Dry run

Start **Release** by hand (Actions → Release → Run workflow) on any branch. It
builds and checksums the version in `apps/desktop/package.json` as workflow
artifacts, kept seven days, and creates and publishes nothing.

## Unsigned builds

Nothing is code-signed. Windows shows SmartScreen's warning on first install
and macOS needs "Open Anyway"; [docs/install.md](docs/install.md) walks users
through both, and the release notes link it. Windows installs updates without
a publisher signature, because `electron-builder.yml` names no
`publisherName`. macOS updates open the release page.

Signing remains a possible later option, needing only configuration and
repository secrets: Authenticode for Windows, and an Apple Developer ID with
notarization for macOS, which would also let macOS install updates itself.
