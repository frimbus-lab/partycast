# 2. One monorepo: Rust server, TypeScript Electron client

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

The server and client share a protocol that must never drift. Self-hosters
need a server that is small and trivial to install. The client needs
Chromium-grade WebRTC and screen capture.

## Decision

- One repository with a Cargo workspace (`apps/server`, `crates/*`) and a pnpm
  workspace (`apps/desktop`, `packages/*`). `mise` pins Rust, Node and pnpm,
  and runs every task.
- **Server:** Rust (latest stable, edition 2024) with tokio and axum. This
  gives one static binary with a small footprint and no runtime to install.
- **Client:** Electron, React and TypeScript. Tauri was rejected because the
  system webviews it uses (WebKitGTK and WKWebView) are weak at WebRTC and
  display capture.
- **Shared types:** Rust structs in `crates/protocol` generate TypeScript with
  `ts-rs`. CI fails when the generated files are stale.
- Native capture code, when needed, is a Rust sidecar process rather than an
  in-process Node addon, so a capture crash cannot take down the app.

## Consequences

- Contributors need `mise install`, and nothing else is global.
- Two languages raise the contribution bar slightly. Generated types and
  shared test vectors keep the boundary honest.
