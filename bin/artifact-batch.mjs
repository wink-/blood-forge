import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep potentially large binaries on disk. Render the entire requested set
// before replacing any previous files. Never remove unrelated output files.
export function withArtifactBatch(outDir, render) {
  mkdirSync(outDir, { recursive: true });
  const dir = mkdtempSync(join(outDir, '.blood-forge-'));
  const staged = new Map();
  const rollback = [];
  let preserve = false;
  function stageFile(path, data, encoding) {
    const temp = staged.get(path) ?? join(dir, String(staged.size));
    writeFileSync(temp, data, encoding);
    staged.set(path, temp);
  }
  try {
    const result = render(stageFile);
    for (const [path, temp] of staged) {
      const prior = lstatSync(path, { throwIfNoEntry: false });
      if (prior && !prior.isFile()) throw new Error(`Cannot replace non-file artifact destination: ${path}`);
      const backup = prior ? temp + '.previous' : null;
      if (backup) renameSync(path, backup);
      rollback.push({ path, backup });
      renameSync(temp, path);
    }
    return result;
  } catch (err) {
    for (const { path, backup } of rollback.reverse()) {
      try {
        if (backup) renameSync(backup, path);
        else rmSync(path, { force: true });
      } catch {
        preserve = true;
      }
    }
    if (preserve) throw new Error(`Artifact rollback incomplete. Saved backups in ${dir}.`, { cause: err });
    throw err;
  } finally {
    if (!preserve) rmSync(dir, { recursive: true, force: true });
  }
}
