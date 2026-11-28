# Production image of partycast-server, without LiveKit (media needs an
# external one; see README.md). Build it from
# the repository root, the context that .dockerignore filters:
#
#   docker build -f deploy/docker/Dockerfile -t partycast-server .
#
# deploy/docker/README.md explains how to run it. `mise run test:image`
# builds and checks it.

# rust:1.100.0-slim-trixie, the toolchain pinned in mise.toml (`lint:docker`
# checks that they match). Debian 13, like the runtime image.
FROM rust:1.100.0-slim-trixie@sha256:6f14b2b4b278ec0d50aa1d69541c304ce0f95e0f6268487aa9924af1c2e9aebe AS build
WORKDIR /src
COPY . .
# The cache mounts keep crates and build output between builds on one host,
# so the binary is copied out of the target directory in the same step. The
# data directory, and /backups for an optional backup volume, are created
# empty and owner-only for the runtime user; a new named volume mounted
# there inherits that.
RUN --mount=type=cache,id=partycast-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=partycast-target,target=/src/target,sharing=locked \
    cargo build --locked --release -p partycast-server --bin partycast-server \
    && install -D -m 0755 target/release/partycast-server /out/bin/partycast-server \
    && install -d -m 0700 -o 65532 -g 65532 /out/root/data /out/root/backups

# gcr.io/distroless/cc-debian13:nonroot: glibc, libgcc and CA certificates,
# with no shell or package manager. User 65532 is `nonroot`.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:532c7a94f9e96ba9db75eb9388f4227751131c7cb0a411d1a8521af4096135de
LABEL org.opencontainers.image.title="partycast-server" \
      org.opencontainers.image.description="Self-hostable PartyCast community server" \
      org.opencontainers.image.source="https://github.com/frimbus-lab/partycast" \
      org.opencontainers.image.licenses="Apache-2.0"
COPY --from=build /out/bin/partycast-server /usr/local/bin/partycast-server
# The license. The release image also carries THIRD_PARTY_NOTICES.txt, the
# licenses of the crates the binary links; `mise run notices:server` writes it.
COPY --chmod=0644 LICENSE NOTICE /usr/share/doc/partycast-server/
# Copying the parent keeps the directory's owner and mode.
COPY --from=build /out/root/ /
USER 65532:65532
# Everything else comes from PARTYCAST_* variables or a file named by
# PARTYCAST_CONFIG; PARTYCAST_ORIGIN and PARTYCAST_SERVER_NAME are required.
# Variables override the file, so these two win over its `listen` and
# `data_dir`.
ENV PARTYCAST_LISTEN=0.0.0.0:8480 \
    PARTYCAST_DATA_DIR=/data
# The server key, database and attachments. Keys are created on first start.
VOLUME ["/data"]
EXPOSE 8480
# The image has no shell, curl or wget: the server probes its own /healthz.
# Checks run every 2 s during the start period, then every 30 s.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=2s \
    CMD ["/usr/local/bin/partycast-server", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/partycast-server"]
CMD ["serve"]
