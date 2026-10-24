const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");

test("Task registration preserves an exact quoted title as data", async () => {
  // This tests Task/argv/HTTP transport only; this fixture captures no OS window.
  const title = 'WA own "quoted" 창 ; $HOME $(literal) C:\\Work\\Board',
    label = "C:\\Work\\Board",
    token = "private-task-argument-fixture-token-32";
  let received;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received = {
      path: request.url,
      authorization: request.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ registration: { id: "fixture", label } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const environment = { ...process.env };
    // The outer test Task exports its own empty CLI_ARGS; this child is a new command.
    delete environment.WA_TASK_ARGS;
    const { stdout } = await promisify(execFile)(
      "task",
      [
        "native:register",
        "--",
        "--window",
        "123",
        "--pid",
        "456",
        "--title",
        title,
        "--label",
        label,
      ],
      {
        cwd: path.resolve(__dirname, "../../.."),
        env: {
          ...environment,
          WA_NATIVE_WINDOW_OPERATOR_TOKEN: token,
          WA_NATIVE_WINDOW_LOCAL_URL: `http://127.0.0.1:${server.address().port}`,
        },
        timeout: 8000,
        maxBuffer: 65536,
      },
    );
    assert.deepEqual(received, {
      path: "/operator/register",
      authorization: `Bearer ${token}`,
      body: {
        windowId: "123",
        pid: 456,
        title,
        label,
        confirmation: "register-exact-window",
      },
    });
    assert(!stdout.includes(token));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
