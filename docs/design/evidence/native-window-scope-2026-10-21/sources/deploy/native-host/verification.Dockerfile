ARG BINARY_IMAGE
FROM ${BINARY_IMAGE} AS binaries
FROM workanything-linux-native-verification:0.1.0
USER root
COPY --from=binaries /src/target/release/wa-server /src/target/release/wa /app/bin/
COPY --from=binaries /src/target/release/wa-server /src/target/release/wa /app/product-desktop/resources/bin/
COPY desktop/ /app/product-desktop/
COPY web/ /app/product-desktop/resources/web/
COPY native-host/ /app/native-host/
COPY scripts/ /app/scripts/native-window/
COPY freeze.json /app/native-window-freeze.json
USER node
CMD ["node", "/app/scripts/native-window/product.mjs"]
