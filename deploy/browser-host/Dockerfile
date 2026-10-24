# Optional browser execution host. The normal collaboration server has no browser runtime.
FROM node:22.16.0-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/desktop/package.json ./apps/desktop/package.json
COPY apps/browser-host/package.json ./apps/browser-host/package.json
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --omit=dev --ignore-scripts --workspace @workanything/browser-host \
    && node node_modules/playwright/cli.js install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm \
    && chmod -R a+rX /ms-playwright
COPY apps/browser-host/ ./apps/browser-host/
COPY deploy/browser-host/notices/ /usr/share/doc/workanything-browser/
ARG WA_BROWSER_SOURCE_SHA=unknown
LABEL org.workanything.browser.source-sha=$WA_BROWSER_SOURCE_SHA
USER node
ENV WA_BROWSER_BIND=0.0.0.0:4788
EXPOSE 4788
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:4788/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/browser-host/main.mjs"]
