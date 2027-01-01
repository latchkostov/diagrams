// Collecting the browser-test map only (E2E_MAP=1): every app function reports the first time it runs in a page,
// frame or worker. The report is a console message, which Playwright delivers from all of them, offline files and
// pages with a strict Content-Security-Policy included (scripts/e2e-map/collect.mjs listens).
import process from "node:process";
import MagicString from "magic-string";
import ts from "typescript";
import { collecting, MARK } from "./mark.mjs";
import { functionsOf, isAppSource, isLazyImport, parseSource } from "./source.mjs";

const header = (file) =>
  `var __h=/*@__PURE__*/((f,g)=>{var m=g.__e2eMap||(g.__e2eMap={q:{},on:false,log:console.debug.bind(console)}),s=[];` +
  `return i=>{if(s[i])return;s[i]=1;(m.q[f]||(m.q[f]=[])).push(i);` +
  `if(!m.on){m.on=true;Promise.resolve().then(()=>{var q=m.q;m.q={};m.on=false;m.log(${JSON.stringify(MARK)}+JSON.stringify(q))})}}})` +
  `(${JSON.stringify(file)},globalThis);`;

export function instrument(file, code) {
  const tree = parseSource(file, code);
  const fns = functionsOf(tree);
  if (!fns.length) return undefined;
  const out = new MagicString(code);
  fns.forEach((fn, i) => {
    const hit = `__h&&__h(${i})`;
    if (ts.isBlock(fn.body)) {
      // After "use strict"-like directives, which only count as the first statements.
      const directives = fn.body.statements.filter((s, at, all) =>
        all.slice(0, at + 1).every((x) => ts.isExpressionStatement(x) && ts.isStringLiteral(x.expression)),
      );
      const at = directives.length ? directives.at(-1).end : fn.body.getStart(tree) + 1;
      out.appendRight(at, `;${hit};`);
    } else if (!isLazyImport(fn)) {
      out.appendRight(fn.body.getStart(tree), `(${hit},`);
      out.appendLeft(fn.body.end, ")");
    }
  });
  out.prepend(header(file));
  return { code: out.toString(), map: out.generateMap({ hires: true }) };
}

/** @returns {import("vite").Plugin[]} nothing unless the map is being collected. */
export function e2eMapPlugin() {
  if (!collecting()) return [];
  let root = "";
  return [
    {
      name: "e2e-map",
      enforce: "pre",
      configResolved(config) {
        root = process.cwd().replaceAll("\\", "/") + "/";
        void config;
      },
      transform(code, id) {
        const [path, query] = id.replaceAll("\\", "/").split("?");
        if (query && /(?:^|&)(?:raw|url)\b/.test(query)) return undefined;
        const file = path.startsWith(root) ? path.slice(root.length) : "";
        return isAppSource(file) ? instrument(file, code) : undefined;
      },
    },
  ];
}
