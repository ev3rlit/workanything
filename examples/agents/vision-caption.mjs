// Explicitly trusted optional vision adapter. Model text is preserved verbatim;
// only its transport envelope is translated to the public reviewed-edit contract.
let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input) > 12 * 1024 * 1024) throw Error("CONTEXT_LIMIT");
}
const envelope = JSON.parse(input),
  request = envelope.request;
if (envelope.protocolVersion !== 1 || !request?.context)
  throw Error("PROTOCOL_INVALID");
const ids = request.context.editableIds;
if (!Array.isArray(ids) || ids.length !== 1)
  throw Error("SELECT_ONE_TEXT_TARGET");
const images = request.context.images;
if (!Array.isArray(images) || !images.length || images.length > 4)
  throw Error("SELECT_IMAGE_CONTEXT");
const endpoint = new URL(
  process.env.WORKANYTHING_AGENT_ENDPOINT ??
    "http://127.0.0.1:8091/v1/chat/completions",
);
if (
  !["http:", "https:"].includes(endpoint.protocol) ||
  endpoint.username ||
  endpoint.password ||
  endpoint.search ||
  endpoint.hash ||
  (endpoint.protocol === "http:" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname))
)
  throw Error("ENDPOINT_INVALID");
const content = images.map((image) => ({
  type: "image_url",
  image_url: { url: `data:${image.mime};base64,${image.base64}` },
}));
content.push({ type: "text", text: request.task });
const response = await fetch(endpoint, {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(120000),
  headers: {
    "Content-Type": "application/json",
    ...(process.env.WORKANYTHING_AGENT_KEY
      ? { Authorization: `Bearer ${process.env.WORKANYTHING_AGENT_KEY}` }
      : {}),
  },
  body: JSON.stringify({
    model:
      process.env.WORKANYTHING_AGENT_MODEL ?? "SmolVLM-256M-Instruct-Q8_0.gguf",
    messages: [{ role: "user", content }],
    temperature: 0,
    max_tokens: 512,
    stream: false,
  }),
});
if (!response.ok) throw Error("MODEL_REJECTED");
let size = 0,
  chunks = [];
for await (const chunk of response.body) {
  size += chunk.length;
  if (size > 2 * 1024 * 1024) throw Error("MODEL_RESPONSE_LIMIT");
  chunks.push(chunk);
}
const result = JSON.parse(Buffer.concat(chunks).toString("utf8")),
  choice = result.choices?.[0];
if (choice?.finish_reason === "length") throw Error("MODEL_OUTPUT_LIMIT");
const text = choice?.message?.content;
if (typeof text !== "string" || !text.trim() || Buffer.byteLength(text) > 65536)
  throw Error("MODEL_TEXT_INVALID");
process.stdout.write(
  JSON.stringify({
    summary: "이미지 모델이 생성한 원문 본문 제안",
    edits: [{ id: ids[0], field: "text", value: text }],
  }),
);
