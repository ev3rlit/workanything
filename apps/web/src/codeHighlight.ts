import { Compartment, type Extension } from "@codemirror/state";
import { ViewPlugin, EditorView } from "@codemirror/view";
import {
  LanguageDescription,
  defaultHighlightStyle,
  syntaxHighlighting,
  languageDataProp,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { markdownLanguage } from "@codemirror/lang-markdown";

// The official catalog supplies aliases, filename rules and lazy parser imports.
export function codeLanguage(nameOrPath: string) {
  if (["", "plain", "text", "plaintext"].includes(nameOrPath.toLowerCase()))
    return null;
  return (
    LanguageDescription.matchLanguageName(languages, nameOrPath, false) ??
    LanguageDescription.matchFilename(
      languages,
      nameOrPath.split(/[\\/]/).pop()!,
    ) ??
    languages.find((language) =>
      language.extensions.includes(nameOrPath.toLowerCase()),
    ) ??
    null
  );
}
export const fencedCodeLanguages = (info: string) =>
  codeLanguage(info.trim().split(/\s+/)[0]);
export const codeHighlightStyle = syntaxHighlighting(defaultHighlightStyle);
// Live Markdown already owns heading/link/emphasis presentation. Only color
// embedded code here; the Raw view uses the full syntax style.
export const embeddedCodeHighlightStyle: Extension = [
  ...(defaultHighlightStyle.module
    ? [EditorView.styleModule.of(defaultHighlightStyle.module)]
    : []),
  syntaxHighlighting({
    style: defaultHighlightStyle.style,
    scope: (type) => type.prop(languageDataProp) !== markdownLanguage.data,
  }),
];

export function codeHighlight(nameOrPath: string): Extension {
  const language = codeLanguage(nameOrPath);
  if (!language) return [];
  const selected = language;
  const compartment = new Compartment();
  return [
    compartment.of(language.support ?? []),
    ViewPlugin.fromClass(
      class {
        alive = true;
        constructor(view: EditorView) {
          if (!selected.support)
            void selected
              .load()
              .then((support) => {
                if (this.alive)
                  view.dispatch({ effects: compartment.reconfigure(support) });
              })
              .catch(() => {
                /* A failed parser chunk must not block editing. */
              });
        }
        destroy() {
          this.alive = false;
        }
      },
    ),
  ];
}
