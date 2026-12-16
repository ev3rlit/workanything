# Independent test oracle only. No source, volume, credentials or host ports.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ngspice \
    && rm -rf /var/lib/apt/lists/*
USER nobody
WORKDIR /tmp
ENTRYPOINT ["ngspice", "-n", "-b"]
