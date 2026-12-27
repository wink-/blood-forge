import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVAL_SCENARIOS, runLlmColdstartEval } from '../scripts/eval_llm_coldstart.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = resolve(ROOT, 'scripts/eval_llm_coldstart.mjs');

console.log('Testing cross-model LLM cold-start eval harness (--replay)...');
assert.equal(EVAL_SCENARIOS.length, 7, 'Must cover all 7 declarative builders');

const tmp = mkdtempSync(join(tmpdir(), 'bf-eval-harness-test-'));
try {
  const jsonOut = join(tmp, 'report.json');
  const mdOut = join(tmp, 'report.md');
  const summary = await runLlmColdstartEval({
    provider: 'replay',
    out: jsonOut,
    markdown: mdOut,
  });
  assert.equal(summary.provider, 'replay');
  assert.equal(summary.total, 7);
  assert.equal(summary.passed, 7, `Replay eval failed: ${JSON.stringify(summary.results.filter((r) => !r.pass), null, 2)}`);
  assert.equal(summary.passRate, 1.0);
  assert.ok(summary.totalTurns >= 14, `Expected >=14 total replay turns, got ${summary.totalTurns}`);
  assert.ok(summary.totalInTokens > 0 && summary.totalOutTokens > 0, 'Token accounting must be > 0');
  assert.ok(existsSync(jsonOut) && existsSync(mdOut), 'JSON and Markdown reports must be written');
  const parsedJson = JSON.parse(readFileSync(jsonOut, 'utf8'));
  const mdText = readFileSync(mdOut, 'utf8');
  assert.equal(parsedJson.passed, 7);
  assert.ok(mdText.includes('# blood-forge Cold-Start Eval Report') && mdText.includes('07_dual_bracket'));
  console.log(`  PASS  runLlmColdstartEval({ provider: 'replay' }): ${summary.passed}/${summary.total} (${summary.totalTurns} turns, ${summary.totalInTokens}/${summary.totalOutTokens} est tok, ${summary.elapsedMs} ms)`);

  const cliRaw = execFileSync(process.execPath, [SCRIPT, '--replay', '--cases', '01_pi5_enclosure,05_garden_fountain', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const cliSum = JSON.parse(cliRaw);
  assert.equal(cliSum.total, 2);
  assert.equal(cliSum.passed, 2);
  console.log(`  PASS  CLI --replay --cases --json: ${cliSum.passed}/${cliSum.total} (${cliSum.elapsedMs} ms)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log('\nALL EVAL HARNESS TESTS PASSED!');
