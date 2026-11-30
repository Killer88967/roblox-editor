import type { Monaco } from "@monaco-editor/react";
import { lookup, positionOf, type Analysis, type Decl } from "./luau-analyze";
import { analysisOf, type Model } from "./luau-model";

/**
 * Semantic colors: what the tokenizer can't tell from the text alone. The analyzer knows
 * which names are your functions, parameters, required modules, services, constants and
 * globals, so `myFunction()` gets the function color wherever it's called.
 */
export const SEMANTIC_TYPES = ["function", "parameter", "namespace", "class", "variable"] as const;
// Theme rules match `type.modifier…` in this order, so `declaration` goes last: it has no
// color of its own and would otherwise hide `readonly`/`global`.
export const SEMANTIC_MODIFIERS = ["readonly", "global", "declaration"] as const;

type Kind = (typeof SEMANTIC_TYPES)[number];
type Modifier = (typeof SEMANTIC_MODIFIERS)[number];

const CONSTANT = /^[A-Z][A-Z0-9_]*$/;

/** How a variable should be colored, or null to leave the tokenizer's color. */
export function classify(d: Decl): { kind: Kind; modifiers: Modifier[] } | null {
  const rhs = d.src?.k === "rhs" ? d.src.text.trim() : "";
  if (d.kind === "function" || d.params || /^function\b/.test(rhs)) {
    return { kind: "function", modifiers: d.isLocal ? [] : ["global"] };
  }
  if (d.kind === "param") return d.name === "self" ? null : { kind: "parameter", modifiers: [] };
  if (/^require\s*\(/.test(rhs)) return { kind: "namespace", modifiers: [] };
  if (/:\s*GetService\s*\(/.test(rhs)) return { kind: "class", modifiers: [] };
  if (d.kind === "global") return { kind: "variable", modifiers: ["global"] };
  if (d.name.length > 1 && CONSTANT.test(d.name))
    return { kind: "variable", modifiers: ["readonly"] };
  return null;
}

/** Every colored name in a script, in order: [offset, length, kind, modifiers]. */
export function semanticTokens(an: Analysis) {
  const out: { s: number; len: number; kind: Kind; modifiers: Modifier[] }[] = [];
  const declAt = new Map(an.decls.map((d) => [d.s, d]));
  // Declarations and uses only: table keys (`{ greet = … }`) aren't variables.
  const candidates = new Set(an.refs);
  an.toks.forEach((t, k) => {
    if (t.k === "name" && declAt.get(t.s)?.name === t.v) candidates.add(k);
  });
  for (const k of [...candidates].sort((a, b) => a - b)) {
    const t = an.toks[k];
    if (t.k !== "name") continue;
    const prev = an.toks[k - 1];
    // `a.b` / `a:b()`: fields are the tokenizer's job.
    if (prev?.k === "op" && (prev.v === "." || prev.v === ":" || prev.v === "::")) continue;
    const own = declAt.get(t.s);
    const d = own && own.name === t.v ? own : lookup(an, t.v, t.s);
    if (!d) continue;
    const c = classify(d);
    if (!c) continue;
    out.push({
      s: t.s,
      len: t.e - t.s,
      kind: c.kind,
      modifiers: own === d ? [...c.modifiers, "declaration"] : c.modifiers,
    });
  }
  return out;
}

let registered = false;

export function registerSemanticTokens(monaco: Monaco) {
  if (registered) return;
  registered = true;
  monaco.languages.registerDocumentSemanticTokensProvider("luau", {
    getLegend: () => ({
      tokenTypes: [...SEMANTIC_TYPES],
      tokenModifiers: [...SEMANTIC_MODIFIERS],
    }),
    provideDocumentSemanticTokens(model: Model) {
      const an = analysisOf(model);
      const data: number[] = [];
      let line = 1;
      let col = 1;
      for (const t of semanticTokens(an)) {
        const pos = positionOf(an, t.s);
        const deltaLine = pos.lineNumber - line;
        const deltaCol = deltaLine === 0 ? pos.column - col : pos.column - 1;
        let bits = 0;
        for (const m of t.modifiers) bits |= 1 << SEMANTIC_MODIFIERS.indexOf(m);
        data.push(deltaLine, deltaCol, t.len, SEMANTIC_TYPES.indexOf(t.kind), bits);
        line = pos.lineNumber;
        col = pos.column;
      }
      return { data: new Uint32Array(data) };
    },
    releaseDocumentSemanticTokens() {},
  });
}
