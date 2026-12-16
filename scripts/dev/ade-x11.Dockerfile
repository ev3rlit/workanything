# Test-only virtual display. No host X11 socket, capture permission or desktop is mounted.
ARG RUNTIME=workanything:local
FROM node:22.16-bookworm-slim AS node
FROM ${RUNTIME}
COPY --from=node /usr/local/bin/node /usr/local/bin/node
USER root
RUN apt-get update && apt-get install -y --no-install-recommends xvfb xauth xdotool xterm xfonts-base openbox x11-utils chromium fonts-nanum \
    && rm -rf /var/lib/apt/lists/*
COPY node_modules/playwright-core/ /app/node_modules/playwright-core/
COPY apps/desktop/gateway.cjs scripts/dev/ade-x11-browser.mjs /app/
USER 10001:10001
ENV HOME=/data DISPLAY=:84
HEALTHCHECK NONE
ENTRYPOINT ["xvfb-run", "--server-num=84", "--server-args=-screen 0 1280x800x24 -nolisten tcp"]
