// Static WGSL reserved-keyword linter (W3C WGSL §15.2) to prevent Dawn/browser shader failures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const RESERVED = new Set([
  'target', 'ref', 'final', 'in', 'out', 'type', 'self', 'super', 'match', 'mod',
  'trait', 'union', 'macro', 'yield', 'async', 'await', 'from', 'where', 'abstract',
  'active', 'alignas', 'alignof', 'as', 'asm', 'asm_fragment', 'auto', 'catch',
  'class', 'co_await', 'co_return', 'co_yield', 'coherent', 'column_major', 'common',
  'compile', 'compile_fragment', 'concept', 'const_cast', 'constexpr', 'decltype',
  'delete', 'demote', 'demote_to_helper', 'do', 'dynamic_cast', 'enum', 'explicit',
  'export', 'extends', 'extern', 'external', 'filter', 'friend', 'goto', 'half',
  'implements', 'import', 'inline', 'instanceof', 'interface', 'layout', 'mutable',
  'namespace', 'new', 'nil', 'noexcept', 'noinline', 'nointerpolation', 'non_coherent',
  'noncoherent', 'noperspective', 'null', 'nullptr', 'of', 'operator', 'package',
  'packoffset', 'partition', 'patch', 'pixelfragment', 'precise', 'public', 'readonly',
  'register', 'reinterpret_cast', 'require', 'resource', 'restrict', 'row_major',
  'shared', 'sizeof', 'smooth', 'snorm', 'static', 'static_assert', 'static_cast',
  'std', 'subroutine', 'template', 'this', 'thread_local', 'throw', 'try', 'typedef',
  'typeid', 'typename', 'typeof', 'union', 'unless', 'unorm', 'unsafe', 'unsized',
  'use', 'using', 'varying', 'virtual', 'volatile', 'wgsl', 'with', 'writeonly',
]);

const src = readFileSync(new URL('../web/webgpu_studio.js', import.meta.url), 'utf8');
const matches = [...src.matchAll(/const WGSL_[A-Z_]+ = `([\s\S]*?)`;/g)];
assert.ok(matches.length >= 2, `Expected >=2 WGSL shader blocks, found ${matches.length}`);

let bad = [];
for (const [, code] of matches) {
  const clean = code.replace(/\/\/[^\n]*/g, '');
  for (const m of clean.matchAll(/\b(?:let|var|fn|struct)\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const id = m[1];
    if (RESERVED.has(id)) bad.push(`reserved identifier "${id}" in: ${m[0]}`);
  }
  for (const m of clean.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:f32|i32|u32|bool|vec[234]|mat[234]x[234])/g)) {
    const id = m[1];
    if (RESERVED.has(id)) bad.push(`reserved param/field "${id}" in: ${m[0]}`);
  }
}

assert.equal(bad.length, 0, `WGSL reserved-keyword violations:\n${bad.join('\n')}`);
console.log(`WGSL static lint passed (${matches.length} shader modules, 0 reserved-keyword collisions)`);
