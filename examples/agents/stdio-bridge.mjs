// Optional explicitly trusted adapter. No WorkAnything credential, fallback, or tool execution.
let input = "";
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input) > 600000) throw Error("INPUT_LIMIT");
}
const endpoint = new URL(
  process.env.WORKANYTHING_AGENT_ENDPOINT ??
    "http://127.0.0.1:8089/v1/chat/completions",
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
const envelope = JSON.parse(input);
if (
  envelope.protocolVersion !== 1 ||
  typeof envelope.instructions !== "string" ||
  !envelope.request?.context
)
  throw Error("PROTOCOL_INVALID");
const ids =
  envelope.request.context.editableIds ??
  envelope.request.context.objects.map((object) => object.id);
const idSchema = { type: "string", ...(ids.length ? { enum: ids } : {}) };
const schema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: idSchema,
          field: {
            type: "string",
            enum: ["title", "text", "color", "x", "y", "width", "height"],
          },
          value: { type: "string" },
        },
        required: ["id", "field", "value"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "edits"],
  additionalProperties: false,
};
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
      process.env.WORKANYTHING_AGENT_MODEL ??
      "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
    messages: [
      { role: "system", content: envelope.instructions },
      { role: "user", content: JSON.stringify(envelope.request) },
    ],
    temperature: 0,
    max_tokens: 2048,
    stream: false,
    response_format: {
      type: "json_schema",
      json_schema: { name: "canvas_edits", strict: true, schema },
    },
  }),
});
if (!response.ok) throw Error("MODEL_REJECTED");
const data = await response.json();
process.stdout.write(data.choices[0].message.content);
