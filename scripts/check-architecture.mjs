// Mechanical architecture gate (the greppable half of the judge-arch gate). Dependency-free,
// fail-closed. Enforces the closed-RAG four-layer invariants that a regex can catch; the
// judgment half is the judge-arch review. Full CI wiring + a mutation test is board ticket H2.
//
// Run: node scripts/check-architecture.mjs   (wired as `npm run check:architecture`)
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const violations = [];
const fail = (file, rule) => violations.push({ file: relative(ROOT, file), rule });

function filesUnder(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}
const read = (f) => readFileSync(f, "utf8");

// 1) Client-safe wire types: src/shared must never import "server-only" (would break the client).
for (const f of filesUnder(join(ROOT, "src", "shared"))) {
  if (/from\s+["']server-only["']|import\s+["']server-only["']/.test(read(f))) {
    fail(f, 'src/shared must not import "server-only" (client-safe boundary)');
  }
}

// 2) The intent router is pure (ADR-0005): no imports except "server-only"; no model/network.
{
  const f = join(ROOT, "src", "server", "service", "intent.ts");
  const src = read(f);
  const imports = [...src.matchAll(/^\s*import\s+[^\n]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  const bareImports = [...src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  const all = [...imports, ...bareImports];
  for (const spec of all) {
    if (spec !== "server-only") fail(f, `intent router must not import "${spec}" (ADR-0005: pure, no model/network)`);
  }
  if (/\bfetch\s*\(|callModel|getRetrieval/.test(src)) {
    fail(f, "intent router must not call fetch/callModel/getRetrieval (ADR-0005)");
  }
}

// 3) Domain/service must not touch HTTP/DOM primitives (dependency direction, ADR-0004).
//    The gateway is deliberately EXCLUDED: it is the one HTTP egress seam, so its outbound
//    fetch Response (`res`) is correct, not a leaked incoming request.
const forbidden = [
  { re: /\breq\.|{\s*req\s*}|\bres\.|{\s*res\s*}/, msg: "uses req/res (HTTP) in domain/service" },
  { re: /\bwindow\.|\bdocument\.|\blocalStorage\b/, msg: "uses browser globals in domain/service" },
  { re: /from\s+["']next\/server["']/, msg: 'imports "next/server" in domain/service' },
];
for (const dir of ["service", "retrieval", "config"]) {
  for (const f of filesUnder(join(ROOT, "src", "server", dir))) {
    const src = read(f);
    for (const { re, msg } of forbidden) if (re.test(src)) fail(f, msg);
  }
}

// 4) fetch() belongs only to the gateway (the one allowed egress seam).
for (const dir of ["service", "retrieval", "config"]) {
  for (const f of filesUnder(join(ROOT, "src", "server", dir))) {
    if (/\bfetch\s*\(/.test(read(f))) fail(f, "fetch() outside the gateway seam (src/server/gateway)");
  }
}

if (violations.length) {
  console.error("architecture gate: FAIL");
  for (const v of violations) console.error(`  ✗ ${v.file}: ${v.rule}`);
  process.exit(1);
}
console.log("architecture gate: PASS");
