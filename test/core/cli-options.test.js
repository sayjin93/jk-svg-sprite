/**
 * End-to-end tests of command line options of bin/jk-svg-sprite.js:
 *
 * A1. `--help` lists `--shape-transform-timeout` (default 30000) and `--watch` (boolean, default false), the
 *     example destinations refer to their own mode, and `-w` is still the alias of `--shape-dim-width`
 * A2. `--shape-transform-timeout` reaches the library (observed through a preload script that wraps the spriter,
 *     and through a transform that never calls back), and is not mistaken for the config file of a transformer
 * A3. A run without `--watch` exits by itself with code 0 and writes the sprite
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { paths } from '../helpers/constants.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const binPath = path.join(repoRoot, 'bin/jk-svg-sprite.js');
const libIndexUrl = pathToFileURL(path.join(repoRoot, 'lib/index.js')).href;
const fixtureNames = ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg'];

/**
 * Preload script: reports the options that reach the spriter and registers a transform that never calls back
 */
const preload = `
const { default: svgSprite } = await import(${JSON.stringify(libIndexUrl)});
const proto = Object.getPrototypeOf(svgSprite());
const original = proto._transformShape;
proto._transformShape = function(shape, cb) {
  console.log('TIMEOUT=' + JSON.stringify(this.config.shape.transformTimeout));
  console.log('TRANSFORM=' + JSON.stringify(this.config.shape.transform));
  this._shapeTransformers.hang = () => {};
  return original.call(this, shape, cb);
};
`;

let scratch;
let preloadPath;

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-cli-options-'));
  preloadPath = path.join(scratch, 'preload.mjs');
  fs.writeFileSync(preloadPath, preload);
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/**
 * Create a working directory with the fixture SVG files in `in/`
 *
 * @returns {{cwd: string, input: Array<string>, dest: string}} Working directory, absolute input files, output directory
 */
const createWorkspace = () => {
  const cwd = fs.mkdtempSync(path.join(scratch, 'run-'));
  const inputDir = path.join(cwd, 'in');
  fs.mkdirSync(inputDir);

  const input = fixtureNames.map(name => {
    const target = path.join(inputDir, name);
    fs.copyFileSync(path.join(paths.fixtures, 'svg/single', name), target);
    return target;
  });

  return { cwd, input, dest: path.join(cwd, 'out') };
};

/**
 * Run the command line tool to its end
 *
 * @param {Array<string>} args        Arguments
 * @param {object} [options]          Options
 * @param {string} [options.cwd]      Working directory
 * @param {boolean} [options.preload] Load the preload script
 * @returns {import('node:child_process').SpawnSyncReturns<string>} Result
 */
const run = (args, { cwd = repoRoot, preload: usePreload = false } = {}) => spawnSync(
  process.execPath,
  [...(usePreload ? ['--import', pathToFileURL(preloadPath).href] : []), binPath, ...args],
  {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }
  }
);

/**
 * @param {string} output   Output of the preload script
 * @param {string} key      Key
 * @returns {any}           Parsed value that was reported for the key
 */
const reported = (output, key) => {
  const match = new RegExp(`^${key}=(.*)$`, 'mu').exec(output);
  return match ? JSON.parse(match[1]) : undefined;
};

describe('command line options', () => {
  describe('--help', () => {
    let help;
    let lines;

    beforeAll(() => {
      const result = run(['--help']);
      help = result.stdout;
      lines = help.split(/\r?\n/u);
    }, 60_000);

    it('lists --shape-transform-timeout with its default', () => {
      expect.hasAssertions();

      const line = lines.find(l => /^\s+--shape-transform-timeout\s/u.test(l));

      expect(line).toBeDefined();
      expect(line).toContain('[default: 30000]');
    }, 60_000);

    it('lists --watch as a boolean that defaults to false, without a short alias', () => {
      expect.hasAssertions();

      const line = lines.find(l => /^\s*(?:-\w, )?--watch\s/u.test(l));

      expect(line).toBeDefined();
      expect(line).toContain('[boolean]');
      expect(line).toContain('[default: false]');
      expect(line).toMatch(/^\s+--watch\s/u);
      expect(line).not.toMatch(/^\s*-\w, --watch/u);
    }, 60_000);

    it('keeps -w as the alias of --shape-dim-width', () => {
      expect.hasAssertions();

      expect(lines.some(l => /^\s*-w, --shape-dim-width\s/u.test(l))).toBe(true);
      expect(help).not.toMatch(/-w, --watch/u);
    }, 60_000);

    it.each([
      ['symbol', 'css'],
      ['stack', 'css']
    ])('the %s example destination refers to --%s-dest and not to --%s-dest', (mode, other) => {
      expect.hasAssertions();

      const line = lines.find(l => new RegExp(`^\\s+--${mode}-example-dest\\s`, 'u').test(l));

      expect(line).toBeDefined();
      expect(line).toContain(`--${mode}-dest`);
      expect(line).not.toContain(`--${other}-dest`);
    }, 60_000);
  });

  describe('--shape-transform-timeout', () => {
    it('reaches the library with its default of 30000', () => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      const result = run(['--symbol', '--dest', dest, ...input], { cwd, preload: true });

      expect(result.status).toBe(0);
      expect(reported(result.stdout, 'TIMEOUT')).toBe(30_000);
    }, 60_000);

    it.each([0, 5000])('--shape-transform-timeout=%d succeeds, writes the sprite and reaches the library', timeout => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      const result = run(['--symbol', '--dest', dest, `--shape-transform-timeout=${timeout}`, ...input], { cwd, preload: true });

      expect(result.status).toBe(0);
      expect(fs.existsSync(path.join(dest, 'symbol/svg/sprite.symbol.svg'))).toBe(true);
      expect(reported(result.stdout, 'TIMEOUT')).toBe(timeout);
    }, 60_000);

    it('a transform that never calls back is dropped after the given number of milliseconds', () => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      const result = run(['--symbol', '--dest', dest, '--log=verbose', '--shape-transform=hang', '--shape-transform-timeout=300', ...input], { cwd, preload: true });

      expect(result.status).toBe(0);
      expect(`${result.stdout}\n${result.stderr}`).toContain('the "hang" transform did not call back within 300 ms');
    }, 60_000);

    it('does not take "timeout" in --shape-transform for a transformer with a config file', () => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      // The old behaviour read the value of --shape-transform-timeout as the path of a JSON config file
      fs.writeFileSync(path.join(cwd, '5000'), '{"marker":true}');
      const result = run(['--symbol', '--dest', dest, '--shape-transform=svgo,timeout', '--shape-transform-timeout=5000', ...input], { cwd, preload: true });

      expect(result.status).toBe(0);
      expect(result.stderr).not.toMatch(/ENOENT|no such file|not found|5000/iu);
      expect(JSON.stringify(reported(result.stdout, 'TRANSFORM'))).not.toContain('marker');
      expect(reported(result.stdout, 'TIMEOUT')).toBe(5000);
      expect(fs.existsSync(path.join(dest, 'symbol/svg/sprite.symbol.svg'))).toBe(true);
    }, 60_000);

    it('still reads the config file of an ordinary named transformer (control for the previous test)', () => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      fs.writeFileSync(path.join(cwd, 'svgo.json'), '{"marker":true}');
      const result = run(['--symbol', '--dest', dest, '--shape-transform=svgo', '--shape-transform-svgo=svgo.json', ...input], { cwd, preload: true });

      expect(result.status).toBe(0);
      expect(JSON.stringify(reported(result.stdout, 'TRANSFORM'))).toContain('marker');
    }, 60_000);
  });

  describe('without --watch', () => {
    it('exits by itself with code 0 and writes the sprite', () => {
      expect.hasAssertions();

      const { cwd, input, dest } = createWorkspace();
      const result = run(['--symbol', '--dest', dest, ...input], { cwd });

      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('Watching');
      expect(fs.readdirSync(dest, { recursive: true }).map(file => file.split(path.sep).join('/')).filter(file => file.endsWith('.svg')))
        .toStrictEqual(['symbol/svg/sprite.symbol.svg']);
      expect(fs.readFileSync(path.join(dest, 'symbol/svg/sprite.symbol.svg'), 'utf8').match(/<symbol\b/gu)).toHaveLength(3);
    }, 60_000);
  });
});
