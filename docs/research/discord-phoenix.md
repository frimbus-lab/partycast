# Discord "Phoenix": what Discord has said about its Rust client rewrite

Research read on 2026-12-15. Every statement is labelled **Stated by
Discord** (a Discord-owned page or an account run by a Discord officer,
with quote and URL), **Reported** (secondary or third-party, with outlet
and URL) or **Not found**.

Summary. Discord's CTO and co-founder Stanislav Vishnevskiy announced on
X on 2026-11-04 that the whole client is moving to Rust: Electron and
React Native go away, desktop uses GPUI (not Tauri), and mobile keeps
native UI over shared Rust code. Discord opened "Discord Phoenix" to
Nitro Early Access on 2026-12-10 (help article, patch notes). Discord
has published no engineering blog post, no benchmark and no description
of Phoenix's voice, video or screen-share stack; the only performance
figures are a Task Manager screenshot (290.2 MB, two accounts), demo
videos filmed on laptops, and an independent Android measurement by
Notebookcheck. The architecture details that exist (private GPUI fork,
system webview for Activities and YouTube) come from a Hacker News
comment by a self-identified Discord engineer and from outlets relaying
X replies, not from a Discord document. Discord's own older posts say
the desktop and mobile voice engine is "a single C++ media engine built
on top of the WebRTC native library" (2018) and that Go Live uses
"custom capture and encoding code" with WebRTC transport (2024); no
Discord source says whether Phoenix keeps them.

## How this was read (limits)

- Pages were read through a web-fetch subagent, not by me directly. Its
  tool capped quotes from most sites at 125 characters, so long quotes
  below are short segments, and some paragraphs are paraphrase (marked).
- x.com returns HTTP 402. X posts were read through the JSON mirror
  `api.fxtwitter.com`. I did not see images or video attached to posts.
- Blocked (HTTP 403 or fetch refused): TechPowerUp, VideoCardz,
  TweakTown, Windows Forum, Ars Technica, The Verge, web.archive.org,
  Tom's Hardware (navigation only). Their claims appear only where a
  readable outlet relays them, and are marked so.
- Several outlets in the search results are SEO or AI-written
  aggregators. They are used only to locate leads, not as evidence.
  Search-result snippets I did not open are marked "snippet only".

## 1. What Discord announced, when, where, by whom

Timeline, all UTC, from X posts read via fxtwitter unless stated.

- 2026-11-03, **Reported** (Automaton, Japanese, 2026-11-05): in a reply
  to a joke about Discord running two Chromium instances, Vishnevskiy
  wrote "Or 0" (post 2117553826962309273, not fetched by me).
- 2026-11-04 20:44, **Stated by Discord** (Vishnevskiy, bio "@discord
  CTO & Co-Founder"): the announcement post,
  <https://x.com/svishnevskiy/status/2118081920194203799>, a quote of
  @DiscordPreviews (an unaffiliated fan account). 2.1 M views. Verbatim
  segments the fetch tool allowed:
  - "We've been early adopters of Rust since 2018"
  - "We hope to get it into testing with users soon™."
  - "(And it's not Tauri, it's GPUI, so good guess everyone.)"
    Paraphrase (the tool would not give these in full): infra and voice
    tech, and even some of the current client, are already Rust; the
    whole client moving there is the goal; Electron and React Native go
    away; mobile keeps native UI but shares app code with desktop via
    Rust. Two relaying outlets quote "That means Electron goes away, and so
    does React Native" (Automaton; BuildMVPFast) and InfoQ quotes "the holy
    grail was getting the whole client there" (excerpt).
- 2026-11-05 17:42, **Stated by Discord** (Vishnevskiy),
  <https://x.com/svishnevskiy/status/2118398632236073156>: "The new
  Discord client using less RAM is just part of the story." and
  "Clicking around feels instant, I can't go back." plus a 15 s video of
  boot time. Self-reply 17:43 thanks @AesopHimself "for finding old
  laptops and filming the demo" (paraphrase).
- 2026-11-06 17:14, **Stated by Discord** (Vishnevskiy),
  <https://x.com/svishnevskiy/status/2118753826815742254>: "We didn't
  forget about mobile, especially Android." and "Inspired by React
  Native, it drives the OS-native view layer through the same Rust
  codebase as the new desktop app." The post adds, in paraphrase, that
  it may be the most responsive app on his phone.
- 2026-11-10 21:21, **Stated by Discord** (Vishnevskiy,
  <https://x.com/svishnevskiy/status/2120265588140343378>): "Fast launch
  times are cool, but actual usage is what matters. Check out the speed
  of the long-requested mobile account switcher on iOS on the new Rust
  client. And yes it is just as fast on Android and Desktop." and
  "We're still in testing for now but hope to get it out to you as soon
  as it's ready." Quoted by @discord at 21:33,
  <https://x.com/discord/status/2120268703799574698>: "The new Rust
  client will feature the long-awaited mobile account switcher".
- 2026-12-10, **Stated by Discord**, patch notes dated 2026-12-14,
  <https://discord.com/blog/discord-patch-notes-december-14-2026>: "On
  Thursday, December 10th, we released Discord Phoenix to Nitro Early
  Access." and "Phoenix is our Rust rewrite of the clients, offering
  significantly improved performance over our existing clients."
- Help Center article "How to Try Discord Phoenix with Nitro Early
  Access", created 2026-12-08, edited 2026-12-10, updated 2026-12-15
  (Help Center API JSON):
  <https://support.discord.com/hc/en-us/articles/45653406599575>. It
  says (short verbatim segment) the app is "rebuilt from the ground up
  in Rust"; the rest is paraphrase (see 6).
- Discord video "We rewrote Discord in Rust... and it's out now to Nitro
  Early Access | Project Phoenix", uploader Discord,
  <https://www.youtube.com/watch?v=MFZjSrTWq9g> (title only, via
  oEmbed; no description or transcript retrieved).

Not found: a discord.com blog post or engineering post about the rewrite
(the blog and `/category/engineering` indexes list none as of
2026-12-15; guessed slugs return the index), a changelog entry before
Dec 14, a talk or podcast, a Reddit post by Discord, and a Vishnevskiy
post on Hacker News or Bluesky. The Nov 4 post is not in the Nov 9 or
Nov 19 patch notes. Vishnevskiy said "We will write one" about a
technical write-up (**Reported**, BuildMVPFast, no post ID, not
verified).

A self-identified Discord engineer ("slashink": "Hey, I work at Discord,
specifically on this effort.") answered questions on Hacker News on
2026-11-05 and 11-06:
<https://news.ycombinator.com/item?id=50378625>. His identity is a
self-claim I could not verify; treat as **Reported**.

Third-party items that are not Discord: `phoenix.endcord.com`,
RustCord, `project-phoenix` (RoxasYTB), `phoenix-unlock`
(mantikafasi), PhoeCord. A Wikipedia snippet says Discord announced a
"Project Phoenix" Rust port around 2020; I did not open it and found no
Discord source for it (**Not found**).

## 2. Architecture as stated

**UI framework (desktop).** Stated by Discord: GPUI. Vishnevskiy,
2026-11-04: "it's not Tauri, it's GPUI". slashink, HN, 2026-11-05:
"We're using GPUI for this."

**Fork or upstream.** Reported (HN, slashink, 2026-11-06): "Based on
Zed's gpui but we have applied a lot of patches so it's basically a
private fork at this point." and "We're hoping to work with Zed to
upstream these patches!" Reported (Windows Latest, 2026-11-06, quoting
Vishnevskiy, post not located): "we will see what we can upstream if
relevant to the community." Version or commit pinned: **Not found**.
Context from Zed: GPUI moved to its own repository on 2026-12-09
(<https://zed.dev/blog/gpui-own-repository>, Nathan Sobo,
<https://github.com/zed-industries/gpui>, Apache-2.0). Its README says
"GPUI is pre-1.0 and evolves actively alongside Zed and Delta, so
releases can include breaking API changes", and lists optional
`[patch]` forks of `calloop` and `khronos-egl`. Neither the post nor
the README mentions Discord.

**Rendering chat, markdown, embeds, media without a webview.** Not
found. No Discord statement. Vishnevskiy (relayed, no post ID, BuildMVPFast
and others): "the app looks and works identically to the current one."
Third-party commentary that GPUI lacks a stock text-input widget and
leaves IME and screen-reader hooks to the app is opinion (LavX relaying
InfoQ; a 2025 boringcactus survey): not Discord's.

**Remaining webviews.** Reported, not Stated: Windows Latest
(2026-11-06) quotes Vishnevskiy on Activities: "We use the native
webview similar to Tauri". BuildMVPFast and Inven Global (2026-11-04)
repeat that YouTube and Activities use the system webview; heise
(2026-11-06) and ShiftDelete state it in their own voice. I could not
locate the originating X reply (none of the three announcement threads
contain it), so the exact wording and scope are unverified.
Discord's own Nov 2 post says its video player (DVP) "now runs Quests
and Clips in Discord's web and desktop apps"
(<https://discord.com/blog/modernizing-the-video-playback-experience-at-discord>);
it does not mention Phoenix.

**State and networking shared between desktop and mobile.** Stated by
Discord, in outline: mobile "drives the OS-native view layer through the
same Rust codebase as the new desktop app" (Nov 6 post). Earlier
Stated by Discord (2025-03-05, mobile post): Discord is "making some big
bets exploring static Hermes and an ambitious initiative to migrate our
core stores and communication logic to Rust." Reported (BuildMVPFast,
unverified, and absent from the Nov 10 thread I read): a Vishnevskiy
post saying "We currently call GPUI directly, but are actually
mid-refactor to take the abstraction we built for iOS and Android" and
"We don't want to maintain 2 codebases for long."

**Mobile UI language and Rust binding.** Not found. Discord says
"native UI" and "OS-native view layer" only. No mention of SwiftUI,
UIKit, Jetpack Compose or UniFFI in any Discord source I read.

**Browser client.** Reported (LavX/BuildMVPFast, no attribution to a
specific post): logic "will be WASM instead of JS". Phoenix is not
available in the browser during early access (help article).

**Other.** Reported (Windows Latest, quoting an audio/video lead named
"Coral"): the login token is kept in the system keyring. Reported
(HN, slashink, 2026-11-05, self-claimed employee): an ARM64 Linux client will ship
with the Rust version ("Only true today for Linux. For both Windows and
Mac we ship an ARM64 client.").

## 3. Voice, video and screen share

**What Phoenix does for media: Not found.** No Discord source says
whether Phoenix keeps the native C++ voice/video engine, calls libwebrtc
from Rust, uses a Rust WebRTC stack or uses a webview for any media.
The Dec 14 patch notes list no voice or video engine change (their
Audio/Video items are UI fixes such as a viewer shown twice in the call
header). Discord's Help article lists no voice-specific caveat (Android
Go Live issue: see 6). Hacker News thread 50378625 has no comment on
WebRTC or libwebrtc.

**What Vishnevskiy said that touches it.** Stated by Discord (Nov 4
post, excerpt via InfoQ): "a lot of our infra, voice tech and even some
of the current client is already Rust." The sentence is about existing
Rust, not about Phoenix's media path.

**What Discord has published about its media stack (all older):**

- 2018-09-10, Jozsef Vass, "How Discord Handles Two and Half Million
  Concurrent Voice Users using WebRTC"
  (<https://discord.com/blog/how-discord-handles-two-and-half-million-concurrent-voice-users-using-webrtc>).
  Stated by Discord: desktop, iOS and Android apps "make use of a single
  C++ media engine built on top of the WebRTC native library"; the
  browser uses the browser's WebRTC API; "All of our signaling servers
  are written in Elixir"; "Our homegrown SFU (written in C++)".
- 2020-02-04, "Why Discord is switching from Go to Rust": Rust is used
  in "Go Live video encoding", the game SDK, Elixir NIFs and "several
  backend services" (paraphrase of one sentence; see 7).
- 2024-03-05, Josh Stratton, "How It All Goes Live"
  (<https://discord.com/blog/how-it-all-goes-live-an-overview-of-discords-streaming-technology>).
  Stated by Discord: capture uses "the optimal method available on your
  operating system", some methods "require Discord to reach into the
  application through dll-injection"; "Discord currently supports VP8
  and H264 video codecs, with HEVC and AV1 encoders available on
  specific platforms"; hardware encode and decode are used where
  available; "Discord uses different WebRTC bandwidth estimators for
  different use cases." Languages, libwebrtc forks and Electron wiring
  are not stated.
- 2024-05-01, Alex Converse, "From Blocky to Brilliant"
  (<https://discord.com/blog/from-blocky-to-brilliant-improving-video-quality-on-discord-go-live-on-amd-gpus>).
  Stated by Discord: "Discord uses its own custom capture and encoding
  code that integrates with operating systems and video drivers, using
  WebRTC to transport the video from streamer to viewer." It names
  WebRTC's frame dropper (60 to 30 fps) and shows sessions under 50 fps
  on AMD GPUs falling from 39% to 18%. Describes the client only.
- 2025-09-02, Clément Brisset, "Bringing DAVE to All Discord Platforms"
  (<https://discord.com/blog/bringing-dave-to-all-discord-platforms>).
  Stated by Discord: end-to-end encryption is shared C++ ("libdave",
  <https://github.com/discord/libdave>); on the web it is "compiling
  this same C++ codebase to WebAssembly", with a Web Worker per
  connection and the Encoded Transform API "inside the WebRTC
  pipeline". "Starting March 1st 2026, clients and apps without DAVE
  support will no longer be able to participate in Discord calls."
- 2026-04-29, "Behind the Scenes of the 3/25/26 Voice Outage"
  (<https://discord.com/blog/behind-the-scenes-of-the-3-25-26-voice-outage>).
  Stated by Discord: the control path (gateway, sessions, guilds,
  calls, voice syncers) is Elixir on the BEAM; voice syncers call a
  fleet of "more than 25,000 external Selective Forwarding Unit (SFU)
  instances" over HTTPS; SFUs proxy end-to-end-encrypted media.
- 2026-06-09, David Chen, "How We Moved Discord Voice to the Edge"
  (<https://discord.com/blog/how-we-moved-discord-voice-to-the-edge>).
  Stated by Discord: "migrated Bucharest and Stockholm onto the new
  Rust-based SFU on Cloudflare"; the SFU runs "eight worker threads,
  each with its own UDP socket, single-threaded Tokio runtime"; Discord
  picks "one SFU instance to host an entire call". Server side only.
- 2026-11-09 patch notes: "We dramatically reduced the number of frames
  copied from the GPU to the CPU when streaming" (streaming pipeline,
  current client).
- 2026-11-12, Josh Stratton, "Discord <3 Linux: A Year of Upgrades"
  (<https://discord.com/blog/discord-linux-a-year-of-upgrades>). Stated
  by Discord: Wayland screen share receives "a PipeWire stream that
  carries video frames"; frames are submitted "for hardware encoding
  through VA-API on supported Intel and AMD GPUs" (NVENC for Nvidia);
  "a new Rust-based updater". No mention of Phoenix.

**`discord_voice`.** Not found in any Discord post I read. The name
appears in third-party tooling (a `vesktop_media` repository describes
itself as an "alternative to the discord_voice library"; snippet only).
Which of the repository's claims about Discord's module are true was not
checked. The 2018 post's "single C++ media engine built on top of the
WebRTC native library" is the only first-party description of the
client engine. No post names a libwebrtc fork or how the engine is
loaded into Electron.

**Rust in Go Live capture/encode.** Stated by Discord only as one
clause in the 2020 post (above). Details: Not found.

## 4. Why, and costs and risks

**Why they did it.**

- Stated by Discord (HN, slashink, 2026-11-05): "Our entire focus here
  has been about improving performance and making the client really
  feel great." and "A lot of us really care about making the most
  performant client and that's why we did this."
- Stated by Discord (Vishnevskiy, Nov 5): the RAM saving "is just part
  of the story" and "Clicking around feels instant".
- Stated by Discord (Help article, paraphrase): the app "opens faster
  and uses" less RAM and CPU.
- Not found: a written rationale, a decision record, or a comparison of
  alternatives.

**Why GPUI rather than Tauri, optimised Electron or another toolkit.**
Not found. Vishnevskiy's only statement is the denial that it is Tauri
("so good guess everyone"). Context, not Discord's reasoning: Tauri
renders through the OS webview; Discord is still said to use a system
webview for Activities (see 2). Earlier, Discord described Electron
tuning in its patch notes (relayed by BuildMVPFast: an Electron 42
upgrade, "about 17% less median CPU, about 4% more p50 memory"; not
verified; no URL given).

**Costs and risks, as far as Discord has addressed them.**

- Accessibility. Reported (Windows Latest 2026-11-06, relaying): Mark
  Smith, VP of Engineering, "accessibility and security are just as
  important to us as performance." Reported (ysk.hk and BigGo,
  both relaying Ars Technica, which I could not read): the client
  exposes UI to the OS using AccessKit, Zed documents its accessible
  mode as "experimental and incomplete", and Discord "may need in-house
  engineering work". No Discord statement on screen-reader status.
  Hacker News commenters (not Discord) raised it repeatedly.
- IME and text input. Not found from Discord. Third-party only (HN
  commenters; a 2025 survey saying "The IME works fine" while
  "Narrator has no idea what's going on inside this window").
- Linux. Mixed; see 6. Stated by Discord: Linux is on the Help Center
  platform list (per the fetch summary of the JSON). Reported: a Linux
  ARM64 build will ship (HN, slashink).
- Plugins and client mods. Not found from Discord. HN commenters (not
  Discord) worry about Vencord and mods. Reported (Notebookcheck,
  2026-11-22): modified clients violate Discord's terms of service.
- Feature parity. Stated by Discord (Help article, paraphrase):
  "expect a few rough edges"; servers, messages and settings carry over;
  the switch is per device and reversible. No list of missing features.
- Team size, timeline, duration of the rewrite. Not found. Vishnevskiy:
  "early adopters of Rust since 2018". Reported (BuildMVPFast, no post
  ID): marketing director Ryan K. Rigney, "Going into private testing
  soon. Gonna take our time to make sure it's stable and secure first."
- Security. Reported (same): login token in the system keyring.

## 5. Measured results

Discord has published no CPU, startup, RAM or binary-size benchmark.
Its wording is qualitative: "significantly improved performance" (patch
notes) and "a fraction of" the current RAM and CPU (Help article, as
relayed by ysk.hk; the quoted words are the outlet's rendering, not
verified against the page). The Dec 14 patch notes carry one general
sentence, "All relative measurements cited were performed internally
with our own instrumentation and tooling."; its context there is the
other items on that page (for example the Wasm figures), not Phoenix.

| Figure                                                                                                                                                                     | Who                                                         | What and how                                                                                                                                                                                                                                                                                                                                   | Label                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 290.2 MB RAM, desktop (Windows 11)                                                                                                                                         | Vishnevskiy                                                 | Task Manager screenshot of "Discord Phoenix"; Vishnevskiy said it ran 2 accounts at once ("this client is actually running 2 accounts concurrently", via Windows Latest). Windows Latest cites post 2117758200124731897 (a 2026-11-03 reply carrying a GIF); InfoQ links post 2118398632236073156 (the Nov 5 video). I could not see the media | Single screenshot; Reported    |
| "near-instant" cold start vs 5.5 s Electron                                                                                                                                | InfoQ (Bruno Couriol, 2026-11-19), linked to the Nov 5 post | Demo video; InfoQ does not say who timed 5.5 s                                                                                                                                                                                                                                                                                                 | Reported                       |
| 33 ms vs 5.55 s (ThinkPad); mobile 4.22 s vs 49 ms                                                                                                                         | Several outlets attribute to Discord's demo video           | I read only search snippets (basic-tutorials.com, archyde.com); not verified                                                                                                                                                                                                                                                                   | Snippet only                   |
| Mobile "under 2 seconds" vs ~5 s                                                                                                                                           | InfoQ, attributing to Vishnevskiy's video                   | Not independently measured; conflicts with the 49 ms snippet                                                                                                                                                                                                                                                                                   | Reported                       |
| "70% less RAM"                                                                                                                                                             | Windows Latest (Abhijith M B, 2026-11-06)                   | The outlet's own arithmetic: 290.2 MB vs a Discord employee's Dec 2025 statement that normal use is "<1GB" (and 1-2 GB idle on its own PCs). Not like-for-like                                                                                                                                                                                 | Reported; outlet's calculation |
| Android, Xiaomi 17: avg 479 MB vs 663 MB total PSS (about 28% less); 436 MB about 23 s after launch; RSS 537-558 vs 806-895 MB; graphics memory 86-103 vs 36-44 MB (worse) | Notebookcheck (Bùi Giang, 2026-12-11)                       | `adb dumpsys meminfo` on one device, early-access Android build, "basic chat testing"                                                                                                                                                                                                                                                          | Independent, single device     |
| Android alpha v356.7, 440-550 MB (briefly about 690 MB)                                                                                                                    | Notebookcheck (2026-11-22)                                  | Patched, unlocked build with Frida and a plugin loader running; the writer says it "may overstate memory use". Frame counter showed twice the panel refresh on two HyperOS 3 phones                                                                                                                                                            | Independent, unreliable build  |
| "up to 10x less resource-intensive"                                                                                                                                        | Tom's Hardware headline                                     | Page could not be read; basis unknown                                                                                                                                                                                                                                                                                                          | Not verified                   |

Not found: CPU numbers, binary or installer size, GPU use, behaviour
during voice or screen share, a like-for-like Electron comparison.
Demo videos were filmed by a third person on "old laptops" (Vishnevskiy
self-reply, paraphrase).

## 6. Rollout

- Early access began 2026-12-10, staggered "over the course of the week"
  (Help article via ysk.hk; BigGo says about a week). Stated by Discord
  (patch notes): "This is rolling out now to Desktop, iOS, and Android;
  just make sure you update your app before checking."
- Who: Nitro subscribers. Nitro Basic and the browser are excluded; a
  small share of non-Nitro users get it through A/B tests; a three-day
  Nitro credit costs 2,800 Orbs (Notebookcheck, BigGo, relaying the
  Help article). Switch via User Settings, search "Phoenix", "Switch to
  Phoenix" (restarts); per device; "Switch Back" reverts; Phoenix
  settings also under System > Phoenix. "Attach logs" is on by default
  in in-app feedback and "may include the recent servers and channels
  you visited".
- Platforms. Sources disagree on Linux. The Help article JSON (read by
  fetch tool, paraphrased) lists Windows, Mac, Linux, iOS and Android;
  heise (2026-12-13) and KitGuru repeat that; Notebookcheck (2026-12-11)
  says "Phoenix is not available in the browser or on Linux during
  early access"; BigGo says Linux was not in the initial announcement.
  The patch notes name "Desktop, iOS, and Android" without listing
  operating systems. Resolve against the Help article text before
  relying on it.
- Known issues. Reported (ysk.hk, attributing to Discord's video
  description, which I could not read): Android Go Live not working in
  this build, to be fixed "a few days" later. Stated by Discord: the
  Help article warns of "a few rough edges". Reported (Notebookcheck):
  higher graphics memory on Android; an app-not-responding on a busy
  channel in the patched alpha. A list of missing features: **Not
  found**. User reports (Reddit, forums): **Not found** (one search, no
  threads surfaced).
- Retiring Electron and React Native. Stated by Discord (Nov 4):
  "Electron goes away, and so does React Native" (as quoted by
  Automaton and BuildMVPFast; the fetch tool showed only a paraphrase of
  the post). Help article, paraphrase: Phoenix is "the next version of
  the Discord app", not a separate app, and will reach everyone as a
  free update once stable; "no date for general release". A date for
  removing the Electron client: **Not found**. Reported (Notebookcheck):
  the Nov 10 post calls it "the new Rust client".

## 7. Discord's earlier Rust history, and what is still not Rust

All **Stated by Discord**, from discord.com/blog.

- 2019-05-17, Matt Nowack, "Using Rust to Scale Elixir for 11 Million
  Concurrent Users" (<https://discord.com/blog/using-rust-to-scale-elixir-for-11-million-concurrent-users>):
  a Rust NIF (Rustler) "SortedSet" for the member list of large guilds;
  worst case on a 250,000-item list fell from about 27,000 microseconds
  (ordsets) to between 0.61 and 3.68 microseconds; it "powers every
  single Discord guild". Quote: "Our core services aren't written in
  Rust, they are Elixir-based."
- 2020-02-04, Jesse Howarth, "Why Discord is switching from Go to Rust"
  (<https://discord.com/blog/why-discord-is-switching-from-go-to-rust>):
  one service, **Read States** (which channels and messages each user
  has read), "in the hot path". Cause: latency spikes every few
  minutes from Go's garbage collector scanning the whole LRU cache; Go
  "will force a garbage collection run every 2 minutes at minimum";
  tuning GC percent did not help and shrinking the cache raised p99
  through more database loads (Go 1.9.2; 1.8 and 1.10 no better, per a
  footnote). The Rust rewrite (2019, Tokio, nightly until async was
  stable) "beat Go on every single performance metric" and had no
  latency spikes; the cache grew to 8 million Read States. The exact
  before/after numbers are in charts I could not read. The post says
  Rust is used "in many places" (game SDK, Go Live video encoding,
  Elixir NIFs, "several backend services"). It does not say what else
  runs in Go.
- 2023-03-06, Bo Ingram, "How Discord Stores Trillions of Messages":
  Cassandra (177 nodes) replaced by ScyllaDB (72 nodes; "a C++ Cassandra
  compatible" database), p99 historical reads from 40-125 ms to about
  15 ms; "data services" in Rust sit between the API monolith and the
  databases (one gRPC endpoint per query, request coalescing,
  consistent-hash routing by channel); a Rust migrator ran at up to 3.2
  million messages per second.
- 2025-04-24, "How Discord Indexes Trillions of Messages": Elasticsearch
  on Kubernetes; the message router is Rust-style code (language not
  stated in prose).
- 2025-03-05, Ruby Feinstein, mobile post: "Discord's desktop and
  mobile clients are built with React & React Native respectively";
  plan to "migrate our core stores and communication logic to Rust".
- 2026-05-08, "How Discord Automates ScyllaDB Clusters at Scale":
  Scylla Control Plane tasks are Rust ("In Rust, tasks are defined using
  a trait..."), workflows in YAML, state in SQLite.
- 2026-06-09: Rust-based SFU on Cloudflare (see 3).
- 2026-11-12: Rust-based Linux updater (bsdiff delta patches; "about 23%
  faster" delta updates).

**Where Discord moved away from Go.** Only one case is documented: the
Read States service in 2020, for GC-induced latency spikes. No Discord
post I read says any other service was in Go, and none says any
service remains in Go (15 posts checked for language statements). "Not
found" is the answer for "what still runs in Go".

**What Discord says it runs, by post.**

- Elixir (BEAM): gateway sessions, guilds, presence, calls, voice
  syncers ("The stateful Elixir systems at Discord power much of our
  backend", 2026-04-29; "We developed the original prototype of Discord
  in Elixir", 2017; "Every guild runs as an Elixir process", 2026-03-04).
- Python: "Discord's API is powered by a unified Python codebase
  containing over 1700 API endpoints and around 700 background tasks"
  (2026-06-30, Jim Benton); the rules engine Osprey (SML on Python,
  Python UDFs, 2026-02-19); older ScyllaDB tooling was Python and bash.
- C++: the native client media engine and the original SFU (2018); the
  shared DAVE library (2025); ScyllaDB (third-party database).
- Rust: as listed above.
- JavaScript: React on desktop, React Native on mobile (2025-03-05);
  Electron is not named in that post.

## Sources

All read on 2026-12-15 unless marked. "Snippet" = search-result text
only, page not opened. "Blocked" = fetch refused; claims relayed only.

Primary (Discord or its officers)

1. X, @svishnevskiy, 2026-11-04 20:44 UTC,
   <https://x.com/svishnevskiy/status/2118081920194203799>, via
   api.fxtwitter.com.
2. X, @svishnevskiy, 2026-11-05 17:42 UTC,
   <https://x.com/svishnevskiy/status/2118398632236073156>, via
   fxtwitter.
3. X, @svishnevskiy, 2026-11-06 17:14 UTC,
   <https://x.com/svishnevskiy/status/2118753826815742254>, via
   fxtwitter.
4. X, @svishnevskiy, 2026-11-10 21:21 UTC,
   <https://x.com/svishnevskiy/status/2120265588140343378>, and @discord
   2026-11-10 21:33 UTC,
   <https://x.com/discord/status/2120268703799574698>, via fxtwitter.
5. X, @svishnevskiy, 2026-11-03 reply, status 2117758200124731897 (GIF
   only), via fxtwitter; the post it answered is by @Sovex666.
6. Discord blog, "Discord Patch Notes: December 14, 2026",
   <https://discord.com/blog/discord-patch-notes-december-14-2026>
   (read to about 40,000 of 66,636 characters).
7. Discord Help Center, "How to Try Discord Phoenix with Nitro Early
   Access", created 2026-12-08, updated 2026-12-15, read through
   <https://support.discord.com/api/v2/help_center/en-us/articles/45653406599575.json>
   (the HTML page returns 403). Paraphrased by the fetch tool.
8. YouTube, Discord, "We rewrote Discord in Rust... and it's out now to
   Nitro Early Access | Project Phoenix",
   <https://www.youtube.com/watch?v=MFZjSrTWq9g> (title via oEmbed only).
9. Hacker News, "Discord is ditching Electron and its new app uses less
   RAM", 2026-11-05, <https://news.ycombinator.com/item?id=50378625>,
   via hn.algolia.com. Discord comments are from user slashink (a
   self-claimed Discord engineer, unverified).
10. Discord blog, patch notes 2026-11-09, update 2026-11-19, "Nitro's
    Biggest Year Yet" 2026-11-05 (no Phoenix mention),
    <https://discord.com/blog/discord-patch-notes-november-9-2026>,
    <https://discord.com/blog/discord-update-november-19-2026>,
    <https://discord.com/blog/nitros-biggest-year-yet-a-look-back-at-2026>.
11. Discord blog, "Discord <3 Linux: A Year of Upgrades", 2026-11-12,
    <https://discord.com/blog/discord-linux-a-year-of-upgrades>.
12. Discord blog, voice and streaming posts: 2018-09-10 (WebRTC voice),
    2024-03-05 (How It All Goes Live), 2024-05-01 (From Blocky to
    Brilliant), 2025-09-02 (DAVE), 2026-04-29 (voice outage),
    2026-06-09 (voice to the edge), 2026-11-02 (video playback), under
    <https://discord.com/blog/> with the slugs given in section 3 and
    <https://discord.com/blog/modernizing-the-video-playback-experience-at-discord>.
13. Discord blog, history: 2017-01-13 "How Discord Stores Billions of
    Messages"; 2017-07-06 "How Discord Scaled Elixir to 5,000,000
    Concurrent Users"; 2019-05-17 Rust NIF; 2020-02-04 Go to Rust;
    2023-03-06 trillions of messages; 2025-03-05 mobile; 2025-04-24
    indexing; 2026-02-19 Osprey; 2026-03-04 tracing Elixir; 2026-05-08
    ScyllaDB automation; 2026-06-30 cost attribution. Slugs under
    <https://discord.com/blog/> as in section 7 and 3; e.g.
    <https://discord.com/blog/why-discord-is-switching-from-go-to-rust>.
14. Discord blog and category indexes,
    <https://discord.com/blog>, <https://discord.com/category/engineering>
    (checked for Phoenix posts; none).

Zed (context for GPUI)

15. Zed blog, Nathan Sobo, "GPUI Has Its Own Repository", 2026-12-09,
    <https://zed.dev/blog/gpui-own-repository>; README of
    <https://github.com/zed-industries/gpui> (Apache-2.0).

Secondary and independent

16. InfoQ, Bruno Couriol, 2026-11-19,
    <https://www.infoq.com/news/2026/11/discord-rust-rewrite-gpui-zed/>.
17. Windows Latest, Mayank Parmar, 2026-11-05,
    <https://www.windowslatest.com/2026/11/05/discord-is-killing-its-electron-app-that-can-eat-4gb-of-ram-on-windows-11-and-the-rust-rebuild-uses-just-290mb/>;
    Abhijith M B, 2026-11-06,
    <https://www.windowslatest.com/2026/11/06/every-windows-11-app-should-kill-electron-and-discord-just-showed-why-no-starting-screen-and-70-less-ram-even-with-two-accounts-signed-in/>.
18. Inven Global, John Popko, 2026-11-04,
    <https://www.invenglobal.com/articles/28182/discord-cto-confirms-the-desktop-and-mobile-apps-are-being-rebuilt-in-rust>.
19. heise (iX), Kornelius Kindermann, 2026-11-06,
    <https://www.heise.de/en/news/Discord-is-rebuilding-in-Rust-leaving-React-and-Electron-behind-11516113.html>;
    Niklas Engelking, 2026-12-13,
    <https://www.heise.de/en/news/Discord-starts-early-access-to-new-Rust-based-client-11558758.html>.
20. Notebookcheck, Bùi Giang, 2026-11-22 (updated 11-24),
    <https://www.notebookcheck.net/Discord-s-Rust-rewrite-Phoenix-is-already-in-its-Android-alpha-and-we-got-it-running-on-retail-phones.1456836.0.html>;
    2026-12-11,
    <https://www.notebookcheck.net/Discord-opens-early-access-to-its-Rust-based-Phoenix-client-to-Nitro-subscribers-including-on-Android.1474745.0.html>.
21. BigGo Finance, 2026-12-12,
    <https://finance.biggo.com/news/f59aeeb0-5a95-4ae3-81f9-f62d647f7134>
    (relays Help article and Notebookcheck).
22. ysk.hk (YSK Limited, 2026-12-13), relays the Help article, the
    Discord video description and Ars Technica,
    <https://ysk.hk/en/news/2345/discord-official-discord-phoenix-a-new-client-rebuilt-from-the-ground-up-in-rust-opens-nitro-early-access-nitro-members-can-switch-to-phoenix-in-settings-on-windows-mac-linux-ios-a>.
23. KitGuru, João Silva (date shown only as "1 day ago"),
    <https://www.kitguru.net/gaming/joao-silva/discord-begins-rolling-out-new-rust-based-phoenix-client/>.
24. BuildMVPFast, 2026-11-12 (unnamed author; relays unlinked X and
    Reddit quotes; use with care),
    <https://www.buildmvpfast.com/blog/discord-electron-replacement-rust-gpui-desktop-frameworks-2026>.
25. LavX News (Marta Kowalska, relays InfoQ), ShiftDelete.Net (Hakkı
    Alkan, 2026-11-05), MOREREAD (relays Automaton, 2026-11-06):
    <https://news.lavx.hu/article/discord-rewrites-desktop-and-mobile-clients-in-rust-with-zed-s-gpui>,
    <https://shiftdelete.net/en/discord-rust>,
    <https://www.moreread.net/articles/2026/11/p20261106-011/en.html>.
26. Automaton (Japanese, Shion Kaneko, 2026-11-05),
    <https://automaton-media.com/articles/newsjp/20261105-477644/>.
27. Hacker News, "Every Windows 11 app should kill Electron..." (no
    Discord employee comments),
    <https://news.ycombinator.com/item?id=50403507>.

Blocked or snippet only (not evidence)

28. Ars Technica, Dec 2026,
    <https://arstechnica.com/gadgets/2026/12/discord-is-ditching-electron-for-a-new-rust-based-client/>
    (blocked; accessibility, AccessKit and platform claims are relayed
    by ysk.hk, BigGo and a search summary only).
29. The Verge, 2026-11-05 (blocked);
    <https://www.theverge.com/news/1027379/discord-ditching-electron-web-app>.
30. TechPowerUp, <https://www.techpowerup.com/354550/>; VideoCardz;
    TweakTown; Windows Forum; Tom's Hardware (blocked or unreadable).
    basic-tutorials.com, archyde.com (33 ms and 49 ms figures): snippet
    only.
31. Third-party, not Discord: `phoenix.endcord.com`, RustCord,
    RoxasYTB/project-phoenix, mantikafasi/phoenix-unlock, a 2025
    boringcactus Rust GUI survey.

## What I could not verify

- Phoenix's voice, video and screen-share implementation (any Discord
  statement).
- The original post for "We use the native webview similar to Tauri",
  "we will see what we can upstream", "mid-refactor" and "Linux next".
- Whether Linux is in the early-access build (sources conflict).
- Ars Technica's accessibility reporting; the Android Go Live bug (only
  via ysk.hk citing a video description).
- GPUI version or commit Discord pins; mobile UI toolkit and Rust
  binding (UniFFI or other).
- Identity of "slashink" as a Discord employee.
- The 33 ms, 49 ms and "10x" figures; the Nov 3 screenshot and videos
  (not viewed).
