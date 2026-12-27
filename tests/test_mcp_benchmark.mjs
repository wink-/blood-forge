import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMcpBenchmark } from '../scripts/benchmark_mcp.mjs';
import { VERSION } from '../sdk/version.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BENCH_SCRIPT = resolve(ROOT, 'scripts/benchmark_mcp.mjs');

function assertBenchmarkInvariants(report, label) {
  assert.equal(report.serverVersion, VERSION, `${label}: serverVersion`);
  assert.equal(report.buildersCovered, 7, `${label}: buildersCovered`);
  assert.equal(report.schemaCoverageOk, true, `${label}: schemaCoverageOk (undocumented=${JSON.stringify(report.undocumentedKeys)})`);
  assert.equal(report.firstTryPassRate, 1.0, `${label}: firstTryPassRate (builders=${JSON.stringify(report.builders.filter((b) => !b.firstTryPass))})`);
  assert.equal(report.repairPassRate, 1.0, `${label}: repairPassRate (repairs=${JSON.stringify(report.repairs.filter((r) => !r.pass))})`);
  assert.ok(report.coldStartCoreTokens < 16000, `${label}: coldStartCoreTokens=${report.coldStartCoreTokens} >= 16000`);
  assert.ok(report.maxTurnJsonTokens < 3500, `${label}: maxTurnJsonTokens=${report.maxTurnJsonTokens} >= 3500`);
  assert.ok(report.totalElapsedMs < 20000, `${label}: totalElapsedMs=${report.totalElapsedMs} >= 20000`);
  for (const b of report.builders) {
    assert.ok(b.pngBytes > 0, `${label}: ${b.builder} missing blueprint PNG`);
    assert.equal(b.interferences, 0, `${label}: ${b.builder} has interferences`);
    assert.equal(b.detachedParts, 0, `${label}: ${b.builder} has detachedParts`);
  }
  const asmRepair = report.repairs.find((r) => r.scenario === 'assembly_floating_cap');
  assert.equal(asmRepair?.artifactsOk, true, `${label}: assembly repair artifacts (.3mf + README_SHOP.md)`);
}

console.log('Testing blind-agent MCP benchmark...');
const report = await runMcpBenchmark();
assertBenchmarkInvariants(report, 'runMcpBenchmark()');
console.log(
  `  PASS  runMcpBenchmark() (v${report.serverVersion}, core=${report.coldStartCoreTokens} tok, `
  + `full=${report.coldStartFullTokens} tok, maxJson=${report.maxTurnJsonTokens} tok, `
  + `firstTry=${report.firstTryPassed}/${report.buildersCovered}, `
  + `repair=${report.repairPassed}/${report.repairTotal}, ${report.totalElapsedMs.toFixed(0)} ms)`,
);

const rawJson = execFileSync(process.execPath, [BENCH_SCRIPT, '--json'], {
  cwd: ROOT,
  encoding: 'utf8',
});
const cliReport = JSON.parse(rawJson);
assertBenchmarkInvariants(cliReport, 'CLI --json');
console.log(`  PASS  node scripts/benchmark_mcp.mjs --json (${cliReport.totalElapsedMs.toFixed(0)} ms)`);
console.log('\nALL MCP benchmark regression checks PASSED');
