# Optional native-host distribution. Operators deliberately provide a selected X11 display;
# never mount a physical user's X socket into an untrusted/general app container.
FROM node:22.16-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends xdotool libnss3 libatk1.0-0 libatk-bridge2.0-0 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libgtk-3-0 libx11-xcb1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/wa-native
COPY deploy/native-host/package.json package.json
COPY deploy/native-host/package-lock.json package-lock.json
RUN npm ci --ignore-scripts && node node_modules/electron/install.js && rm -rf /root/.npm /root/.cache/electron
WORKDIR /app/native-host
COPY apps/native-host/ ./
USER node
CMD ["/opt/wa-native/node_modules/electron/dist/electron", "/app/native-host/main.cjs"]
