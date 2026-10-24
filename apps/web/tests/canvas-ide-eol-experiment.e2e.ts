import { expect, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { createServer as tcpServer } from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { TEST_RUN_DIR } from "./artifacts";

test("EOL 읽기 실험: CRLF facet의 Y.Text offset 차이와 LF 원문·Enter wrapper·raw paste·peer undo", async ({
  page,
}) => {
  test.setTimeout(60000);
  const directory = join(TEST_RUN_DIR, "ide-eol-experiment");
  await mkdir(directory, { recursive: true });
  const listener = tcpServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  let web: ViteDevServer | undefined;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    web = await createServer({
      root: resolve("apps/web"),
      cacheDir: join(directory, "vite-cache"),
      server: {
        host: "127.0.0.1",
        port,
        strictPort: true,
        hmr: false,
        watch: null,
      },
    });
    await web.listen();
    await page.route("**/src/main.tsx*", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.goto(`http://127.0.0.1:${port}`);
    const initial = "한글😀\r\nconst 값 = 1;\r\n끝";
    const setup = await page.evaluate(async (initial) => {
      const load = (path: string) => import(path);
      const {
        EditorState,
        EditorSelection,
        EditorView,
        keymap,
        defaultKeymap,
        insertNewlineAndIndent,
        yCollab,
        yUndoManagerKeymap,
        Y,
      } = await load("/tests/ide-eol-test-libs.ts");
      const root = document.getElementById("root")!;
      root.style.cssText =
        "padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:12px";
      // Candidate integration only: retain LF/raw UTF-16 representation and let
      // the official indentation command calculate its edit/selection. Add CR
      // only to the new Enter insertions in one mapped CM transaction.
      const crlfEnter = (view: any) =>
        insertNewlineAndIndent({
          state: view.state,
          dispatch: (transaction: any) => {
            const additions: { from: number; insert: string }[] = [];
            transaction.changes.iterChanges(
              (
                _from: number,
                _to: number,
                fromB: number,
                _toB: number,
                insert: any,
              ) => {
                const text = insert.sliceString(0, insert.length, "\n");
                for (let index = 0; index < text.length; index++)
                  if (text[index] === "\n" && text[index - 1] !== "\r")
                    additions.push({ from: fromB + index, insert: "\r" });
              },
            );
            view.dispatch(
              view.state.update(transaction, {
                changes: additions,
                sequential: true,
              }),
            );
          },
        });
      const make = (
        name: string,
        separator: string,
        candidate: boolean,
        limit?: number,
      ) => {
        const a = new Y.Doc(),
          b = new Y.Doc(),
          ta = a.getText("source"),
          tb = b.getText("source");
        ta.insert(0, initial);
        Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
        const undoA = new Y.UndoManager(ta, { trackedOrigins: new Set() }),
          undoB = new Y.UndoManager(tb, { trackedOrigins: new Set() });
        const remote = Symbol("peer");
        a.on("update", (update: Uint8Array, origin: unknown) => {
          if (origin !== remote) Y.applyUpdate(b, update, remote);
        });
        b.on("update", (update: Uint8Array, origin: unknown) => {
          if (origin !== remote) Y.applyUpdate(a, update, remote);
        });
        const views = [ta, tb].map((text: any, index: number) => {
          const parent = document.createElement("section");
          parent.style.cssText = "border:1px solid #ccc;min-height:120px";
          root.appendChild(parent);
          const view = new EditorView({
            parent,
            state: EditorState.create({
              doc: text.toString(),
              extensions: [
                EditorState.lineSeparator.of(separator),
                ...(limit === undefined
                  ? []
                  : [
                      EditorState.transactionFilter.of((tr: any) =>
                        !tr.docChanged ||
                        new TextEncoder().encode(tr.newDoc.toString()).length <=
                          limit
                          ? tr
                          : [],
                      ),
                    ]),
                ...(candidate
                  ? [
                      keymap.of([
                        { key: "Enter", run: crlfEnter, shift: crlfEnter },
                      ]),
                    ]
                  : []),
                keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
                yCollab(text, null, { undoManager: index ? undoB : undoA }),
              ],
            }),
          });
          view.contentDOM.setAttribute(
            "aria-label",
            `${name} ${index ? "B" : "A"}`,
          );
          return view;
        });
        return { a, b, ta, tb, views, undoA, undoB, EditorSelection };
      };
      const bad = make("facet-CRLF", "\r\n", false),
        baseline = make("baseline-LF", "\n", false),
        candidate = make("candidate-Enter-CRLF", "\n", true),
        limited = make(
          "candidate-byte-limit",
          "\n",
          true,
          new TextEncoder().encode(initial).length + 1,
        );
      const measure = (item: any) => ({
        canonical: item.ta.toString(),
        peer: item.tb.toString(),
        cm: item.views.map((view: any) => view.state.doc.toString()),
        length: item.views.map((view: any) => view.state.doc.length),
        yLength: item.ta.length,
        cursor: item.views[0].state.selection.main.head,
      });
      const beforeBad = measure(bad);
      // A local insert at the CM offset gets applied at that same raw Y.Text
      // offset by the installed binding, exposing the length mismatch.
      bad.views[0].dispatch({
        changes: { from: bad.views[0].state.doc.length, insert: "Z" },
      });
      (window as any).eolExperiment = {
        bad,
        baseline,
        candidate,
        limited,
        measure,
      };
      return { beforeBad, afterBad: measure(bad), baseline: measure(baseline) };
    }, initial);
    expect(setup.beforeBad.length[0]).toBe(initial.length - 2);
    expect(setup.beforeBad.canonical).toBe(initial);
    expect(setup.afterBad.canonical).not.toBe(initial + "Z");
    expect(setup.baseline.cm).toEqual([initial, initial]);
    const evidence: any = {
      setup,
      initial,
      scope:
        "test-only installed CM/Yjs integration; candidate is not product policy and no native OS IME",
    };
    for (const [kind, newline] of [
      ["baseline", "\n"],
      ["candidate", "\r\n"],
    ] as const) {
      const label =
        kind === "baseline" ? "baseline-LF A" : "candidate-Enter-CRLF A";
      const input = page.getByLabel(label, { exact: true });
      await input.click();
      await page.evaluate((kind) => {
        const item = (window as any).eolExperiment[kind];
        item.undoA.stopCapturing();
        item.views[0].dispatch({ selection: { anchor: item.ta.length } });
      }, kind);
      await input.press("Enter");
      await page.keyboard.insertText("새😀");
      const afterEnter = await page.evaluate((kind) => {
        const t = (window as any).eolExperiment;
        return t.measure(t[kind]);
      }, kind);
      expect(afterEnter.canonical).toBe(initial + newline + "새😀");
      expect(afterEnter.cm).toEqual([
        afterEnter.canonical,
        afterEnter.canonical,
      ]);
      expect(afterEnter.length).toEqual([
        afterEnter.yLength,
        afterEnter.yLength,
      ]);
      expect(afterEnter.cursor).toBe(afterEnter.yLength);
      const withPeer = await page.evaluate((kind) => {
        const t = (window as any).eolExperiment,
          item = t[kind];
        item.undoA.stopCapturing();
        item.b.transact(
          () => item.tb.insert(item.tb.toString().indexOf("const"), "[peer😀]"),
          "peer-own-edit",
        );
        return t.measure(item);
      }, kind);
      expect(withPeer.canonical).toBe(
        (initial + newline + "새😀").replace("const", "[peer😀]const"),
      );
      expect(withPeer.cm).toEqual([withPeer.canonical, withPeer.canonical]);
      expect(withPeer.length).toEqual([withPeer.yLength, withPeer.yLength]);
      await input.press("ControlOrMeta+z");
      const afterUndo = await page.evaluate((kind) => {
        const t = (window as any).eolExperiment;
        return t.measure(t[kind]);
      }, kind);
      expect(afterUndo.canonical).toBe(
        initial.replace("const", "[peer😀]const"),
      );
      expect(afterUndo.cm).toEqual([afterUndo.canonical, afterUndo.canonical]);
      const rawPaste = "붙여😀\r\nLF행\nCR행\r";
      const pasted = await page.evaluate(
        ({ kind, rawPaste }) => {
          const t = (window as any).eolExperiment,
            item = t[kind],
            view = item.views[0];
          item.undoA.stopCapturing();
          view.dispatch({ selection: { anchor: item.ta.length } });
          view.focus();
          const data = new DataTransfer();
          data.setData("text/plain", rawPaste);
          const event = new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          });
          view.contentDOM.dispatchEvent(event);
          return {
            snapshot: t.measure(item),
            deliveredClipboardText: data.getData("text/plain"),
            handled: event.defaultPrevented,
          };
        },
        { kind, rawPaste },
      );
      expect(pasted.deliveredClipboardText).toBe(rawPaste);
      expect(pasted.handled).toBe(true);
      expect(pasted.snapshot.canonical).toBe(afterUndo.canonical + rawPaste);
      expect(pasted.snapshot.cm).toEqual([
        pasted.snapshot.canonical,
        pasted.snapshot.canonical,
      ]);
      await input.press("ControlOrMeta+z");
      const final = await page.evaluate((kind) => {
        const t = (window as any).eolExperiment;
        return t.measure(t[kind]);
      }, kind);
      expect(final.canonical).toBe(afterUndo.canonical);
      await page.evaluate((kind) => {
        const item = (window as any).eolExperiment[kind];
        item.undoA.stopCapturing();
        item.views[0].dispatch({
          selection: { anchor: item.views[0].state.doc.line(2).from },
        });
      }, kind);
      await input.press("Backspace");
      const lineJoin = await page.evaluate((kind) => {
        const t = (window as any).eolExperiment;
        return t.measure(t[kind]);
      }, kind);
      expect(lineJoin.canonical).toBe(final.canonical.replace("\r\n", "\r"));
      expect(lineJoin.cm).toEqual([lineJoin.canonical, lineJoin.canonical]);
      await input.press("ControlOrMeta+z");
      evidence[kind] = {
        afterEnter,
        withPeer,
        afterUndo,
        pasted,
        final,
        lineJoin,
        pasteKind:
          "synthetic ClipboardEvent with delivered text/plain; not native clipboard or IME",
      };
    }
    const limited = page.getByLabel("candidate-byte-limit A", { exact: true });
    await limited.click();
    await page.evaluate(() => {
      const item = (window as any).eolExperiment.limited;
      item.views[0].dispatch({ selection: { anchor: item.ta.length } });
    });
    await limited.press("Enter");
    evidence.limit = await page.evaluate(() => {
      const t = (window as any).eolExperiment;
      return t.measure(t.limited);
    });
    expect(evidence.limit.canonical).toBe(initial);
    expect(evidence.limit.cm).toEqual([initial, initial]);
    expect(errors).toEqual([]);
    evidence.browser = page.context().browser()?.version();
    evidence.errors = errors;
    const paths = [
      "apps/web/src/content.tsx",
      "node_modules/y-codemirror.next/src/y-sync.js",
      "apps/web/tests/ide-eol-test-libs.ts",
      "apps/web/tests/canvas-ide-eol-experiment.e2e.ts",
    ];
    evidence.sourceSha256 = Object.fromEntries(
      await Promise.all(
        paths.map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(path))
            .digest("hex"),
        ]),
      ),
    );
    await page.screenshot({ path: join(directory, "test-only-eol-views.png") });
    await writeFile(
      join(directory, "result.json"),
      JSON.stringify(evidence, null, 2) + "\n",
      { flag: "wx" },
    );
  } finally {
    await web?.close();
  }
});
