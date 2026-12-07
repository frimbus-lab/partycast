# Published image of partycast-server, ghcr.io/frimbus-lab/partycast-server:
# the static binaries of a GitHub Release on distroless, so the image runs
# exactly the attested binaries. .github/workflows/release-server.yml builds
# it for linux/amd64 and linux/arm64 from a context that holds
#
#   linux-amd64/partycast-server
#   linux-arm64/partycast-server
#   doc/LICENSE, doc/NOTICE, doc/THIRD_PARTY_NOTICES.txt
#
# The binaries embed the watch page (release-server.yml checks each serves
# it). Dockerfile builds the same image from source; README.md explains how to
# run either. `PARTYCAST_IMAGE=<tag> mise run test:image` checks a build,
# including that it serves the watch page.

# Creates the data directory, and /backups for an optional backup volume,
# empty and owner-only for the runtime user; a new named volume mounted there
# inherits that. It runs on the build machine, so no emulation is needed.
FROM --platform=$BUILDPLATFORM busybox:1.37.0-musl@sha256:f6a95d611e0a8780fabdb2aec43e31275b2720dfefa3e41b16835bfc42454478 AS directories
RUN mkdir -p /out/data /out/backups \
    && chmod 0700 /out/data /out/backups \
    && chown 65532:65532 /out/data /out/backups

# gcr.io/distroless/static-debian13:nonroot: CA certificates and time zone
# data, with no libc, shell or package manager. User 65532 is `nonroot`.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
ARG TARGETARCH
LABEL org.opencontainers.image.title="partycast-server" \
      org.opencontainers.image.description="Self-hostable PartyCast community server" \
      org.opencontainers.image.source="https://github.com/frimbus-lab/partycast" \
      org.opencontainers.image.licenses="Apache-2.0"
COPY --chmod=0755 linux-${TARGETARCH}/partycast-server /usr/local/bin/partycast-server
# The license, and the licenses of the crates the binaries link.
COPY --chmod=0644 doc/ /usr/share/doc/partycast-server/
# Copying the parent keeps the directories' owner and mode.
COPY --from=directories /out/ /
USER 65532:65532
# As in Dockerfile: PARTYCAST_ORIGIN and PARTYCAST_SERVER_NAME are required,
# and these two win over a mounted file's `listen` and `data_dir`.
ENV PARTYCAST_LISTEN=0.0.0.0:8480 \
    PARTYCAST_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8480
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=2s \
    CMD ["/usr/local/bin/partycast-server", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/partycast-server"]
CMD ["serve"]
