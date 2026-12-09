import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import removeTmpPath from '../helpers/remove-temp-path.js';
import { tmpRoot, tmpRunVariable } from '../helpers/constants.js';

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Remove run directories that an interrupted run left behind.
 *
 * @returns {Promise<void>}
 */
async function removeStaleRuns() {
  const entries = await readdir(tmpRoot).catch(() => []);
  await Promise.all(entries.map(async entry => {
    const entryPath = path.join(tmpRoot, entry);
    const stats = await stat(entryPath).catch(() => null);
    if (stats && Date.now() - stats.mtimeMs > STALE_AFTER_MS) {
      await removeTmpPath(entryPath);
    }
  }));
}

export default async() => {
  // Every run writes into its own directory, so that two runs at the same
  // time do not delete each other's files. Workers inherit the variable.
  process.env[tmpRunVariable] = `run-${process.pid}`;
  const runPath = path.join(tmpRoot, process.env[tmpRunVariable]);

  await removeStaleRuns();
  await removeTmpPath(runPath);

  return async() => {
    await removeTmpPath(runPath);
  };
};
