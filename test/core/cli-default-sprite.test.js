/**
 * End-to-end tests of the default sprite path of the command line tool (bin/config.yaml `sprite` of each mode):
 *
 * D1. `--<mode>` writes `<mode>/svg/sprite.<mode>.svg`; css and view (cache-busted) add `-<hash>` before `.svg`
 * D2. `--<mode>-sprite custom.svg` wins over the default
 * D3. `--<mode>-example` renders an HTML document that references the sprite by its new name
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { paths } from '../helpers/constants.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const binPath = path.join(repoRoot, 'bin/jk-svg-sprite.js');
const files = ['weather-clear.svg', 'weather-snow.svg'].map(file => path.join(paths.fixtures, 'svg/single', file));

const MODES = ['css', 'view', 'defs', 'symbol', 'stack'];
const CACHE_BUSTED = new Set(['css', 'view']);

let scratch;

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-cli-default-sprite-'));
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

/**
 * Run the command line tool
 *
 * @param {Array<string>} args    Arguments
 * @returns {string}              Output directory
 */
const run = args => {
  const dest = fs.mkdtempSync(path.join(scratch, 'run-'));

  execFileSync(process.execPath, [binPath, ...args, '--dest', dest, ...files], {
    cwd: repoRoot,
    stdio: 'pipe',
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }
  });

  return dest;
};

/**
 * @param {string} dir    Directory
 * @returns {Array<string>}   Files below it, relative and with slashes, sorted
 */
const listFiles = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  .sort();

describe('default sprite path of the command line tool', () => {
  it.each(MODES)('--%s writes <mode>/svg/sprite.<mode>.svg', mode => {
    expect.hasAssertions();

    const written = listFiles(run([`--${mode}`]));

    expect(written).toHaveLength(1);
    if (CACHE_BUSTED.has(mode)) {
      expect(written[0]).toMatch(new RegExp(`^${mode}/svg/sprite\\.${mode}-[\\da-f]{8}\\.svg$`));
    } else {
      expect(written).toStrictEqual([`${mode}/svg/sprite.${mode}.svg`]);
    }
  }, 60_000);

  it.each(MODES)('--%s --%s-sprite custom.svg writes <mode>/custom.svg (cache-busted for css and view)', mode => {
    expect.hasAssertions();

    const written = listFiles(run([`--${mode}`, `--${mode}-sprite`, 'custom.svg']));

    expect(written).toHaveLength(1);
    if (CACHE_BUSTED.has(mode)) {
      expect(written[0]).toMatch(new RegExp(`^${mode}/custom-[\\da-f]{8}\\.svg$`));
    } else {
      expect(written).toStrictEqual([`${mode}/custom.svg`]);
    }
  }, 60_000);

  it.each(MODES)('--%s --%s-example references the sprite by its default name', mode => {
    expect.hasAssertions();

    const dest = run([`--${mode}`, `--${mode}-example`]);
    const written = listFiles(dest);
    const sprite = written.find(file => file.endsWith('.svg'));
    const html = fs.readFileSync(path.join(dest, mode, `sprite.${mode}.html`), 'utf8');

    expect(written).toHaveLength(2);
    expect(sprite).toMatch(CACHE_BUSTED.has(mode) ? new RegExp(`^${mode}/svg/sprite\\.${mode}-[\\da-f]{8}\\.svg$`) : new RegExp(`^${mode}/svg/sprite\\.${mode}\\.svg$`));
    expect(html).toContain(path.posix.basename(sprite));
    if (mode !== 'css') {
      expect(html).not.toContain('sprite.css');
    }
  }, 60_000);

  it('each mode writes only its own sprite when several are requested', () => {
    expect.hasAssertions();

    const written = listFiles(run(MODES.map(mode => `--${mode}`))).map(file => file.replace(/-[\da-f]{8}\.svg$/, '.svg'));

    expect(written).toStrictEqual(MODES.map(mode => `${mode}/svg/sprite.${mode}.svg`).sort());
  }, 60_000);
});
