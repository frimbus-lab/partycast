# The watch page

What a watch link, `<origin>/watch#<code>`, opens in a browser: a guest presses
"Watch" and watches a member's screen share with its sound, and how many watch,
without the app, an account or a name ([issue #85](https://github.com/frimbus-lab/partycast/issues/85)).
partycast-server embeds the build and serves it under `/watch`
([RELEASING.md](../../RELEASING.md), "The watch page in the server").

- Plain TypeScript and DOM APIs; `livekit-client` loads as its own chunk before
  the guest presses "Watch". No cookies or storage, no requests to other hosts, and no
  camera, microphone or screen.
- The logic (`src/watch.ts`) reaches the server and LiveKit only through
  `src/token-api.ts` and `src/stream.ts`, so the unit tests give it fakes.
- English and Brazilian Portuguese (`src/i18n`), PartyCast Dark and Light.

```sh
mise run watch:build          # dist/, with dist/third-party-notices.txt
pnpm --filter @partycast/watch test
mise run test:watch           # browser tests and screenshots, in a release server
mise run test:watch-livekit   # a real LiveKit room watched through the page (Docker)
```

`mise run test:watch -- --project visual --update-snapshots` rewrites the
screenshot baselines in `e2e/__screenshots__`.
