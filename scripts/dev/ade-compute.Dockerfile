# Test-only: official x64 Linux Blender uses an ephemeral display and Mesa.
# Supply local, hash-checked Blender and the workspace sources after launch.
FROM node:22.14.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    xz-utils xvfb xauth libx11-6 libxext6 libxfixes3 libxi6 libxrender1 libxkbcommon0 \
    libxrandr2 libxxf86vm1 libxcursor1 libsm6 libegl1 libgl1 libgl1-mesa-dri \
    libvulkan1 mesa-vulkan-drivers libfontconfig1 libdbus-1-3 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
USER node
WORKDIR /home/node
ENV LIBGL_ALWAYS_SOFTWARE=1 LP_NUM_THREADS=2
CMD ["node","-e","process.stdin.resume()"]
