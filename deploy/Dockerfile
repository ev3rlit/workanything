# Source build. Dependencies and application artifacts are fixed by Cargo.lock/package-lock.json.
FROM node:22.14.0-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/desktop/package.json ./apps/desktop/package.json
COPY apps/browser-host/package.json ./apps/browser-host/package.json
COPY apps/native-host/package.json ./apps/native-host/package.json
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
COPY apps/web/ ./apps/web/
RUN npm run build

FROM rust:1.88.0-bookworm AS rust
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY apps/rust-desktop/ ./apps/rust-desktop/
# The server image owns collaboration, not the participant's native GUI.
RUN cargo build -p wa-server -p wa-cli --release --locked

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 workanything \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin workanything \
    && mkdir -p /app/web /data \
    && chown 10001:10001 /data
COPY --from=rust /src/target/release/wa-server /usr/local/bin/wa-server
COPY --from=rust /src/target/release/wa /usr/local/bin/wa
COPY --from=web /src/apps/web/dist/ /app/web/
COPY deploy/notices/ /usr/share/doc/workanything/
USER 10001:10001
WORKDIR /app
VOLUME ["/data"]
EXPOSE 4780
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD curl --fail --silent http://127.0.0.1:4780/api/health || exit 1
ENTRYPOINT ["wa-server"]
CMD ["--bind", "0.0.0.0:4780", "--data-dir", "/data", "--web-dir", "/app/web"]
