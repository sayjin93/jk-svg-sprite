/**
 * End-to-end tests of the watch mode of bin/jk-svg-sprite.js (`--watch`):
 *
 * B4. First build: a `Built` line, then a `Watching ... for changes` line; the sprite exists with all symbols
 * B5. Adding, modifying and deleting an input file rebuilds the sprite
 * B6. An output directory inside the watched directory does not trigger rebuilds, a real change still does (once)
 * B7. An invalid SVG file does not end the process
 * B8. A pattern whose directory does not exist is reported and the other one is still watched
 * B9. The process ends when it is killed
 * B10. Skipped shapes: with --watch and no --log the reason is printed to stderr as `[ERROR]` and the build line
 *      gets a `, skipped <n> shape(s)` suffix (also with --log=<level>, which prints its own lines); an invalid
 *      file matched by two patterns counts once; without --watch nothing is printed
 *
 * The tests wait for output lines or for file contents (polling with a generous timeout) and never use a fixed
 * sleep as the pass condition, except for the quiet periods that criterion B6 asks for.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { paths } from '../helpers/constants.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const binPath = path.join(repoRoot, 'bin/jk-svg-sprite.js');
const fixtureDir = path.join(paths.fixtures, 'svg/single');
const initialNames = ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg'];

// A build line, with the suffix a build that skipped shapes gets
const BUILT = /^\[\d\d:\d\d:\d\d\] Built \d+ file\(s\)(?:, skipped \d+ shape\(s\))?$/u;
// A build line of a build that skipped nothing
const BUILT_PLAIN = /^\[\d\d:\d\d:\d\d\] Built \d+ file\(s\)$/u;
const BUILT_SKIPPED_ONE = /^\[\d\d:\d\d:\d\d\] Built \d+ file\(s\), skipped 1 shape\(s\)$/u;
const ERROR_SKIPPING = /^\[\d\d:\d\d:\d\d\] \[ERROR\] Skipping "broken\.svg" \(.+\)$/u;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001B\[[\d;]*m/gu;
const WATCHING = /^Watching .* for changes \(Ctrl\+C to stop\)$/u;
const WAIT_TIMEOUT = 20_000;
const TEST_TIMEOUT = 60_000;
const QUIET_PERIOD = 2000;

/** @type {Array<{child: import('node:child_process').ChildProcess, exited: Promise<void>}>} */
let started = [];
/** @type {Array<string>} */
let directories = [];

afterEach(async() => {
  // Always runs, also after a failed test: no child and no directory may survive
  const children = started;
  const dirs = directories;
  started = [];
  directories = [];

  for (const { child, exited } of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }

    await exited;
  }

  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

/**
 * Poll until a condition holds
 *
 * @param {() => any} condition     Returns a truthy value once the wait is over
 * @param {string} description      What is waited for (for the error message)
 * @param {number} [timeout]        Maximum time in milliseconds
 * @param {() => string} [context]  Adds information to the error message
 * @returns {Promise<any>}          The truthy value
 */
const waitFor = async(condition, description, timeout = WAIT_TIMEOUT, context = () => '') => {
  const deadline = Date.now() + timeout;

  for (;;) {
    let value;
    try {
      value = condition();
    } catch {
      // A file that is being replaced cannot be read for a moment
    }

    if (value) {
      return value;
    }

    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeout} ms waiting for ${description}\n${context()}`);
    }

    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/**
 * Pause for a bounded quiet period
 *
 * @param {number} ms   Milliseconds
 * @returns {Promise<void>}
 */
const quiet = ms => new Promise(resolve => {
  setTimeout(resolve, ms);
});

/**
 * Collects the lines of a stream
 */
class LineBuffer {
  lines = [];
  /** Everything received, as it was received */
  raw = '';
  #rest = '';

  /**
   * @param {import('node:stream').Readable} stream   Stream
   */
  constructor(stream) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      this.raw += chunk;
      this.#rest += chunk;
      const parts = this.#rest.split('\n');
      this.#rest = parts.pop();
      this.lines.push(...parts.map(line => line.replace(/\r$/u, '')));
    });
  }

  /**
   * @returns {number}  Number of lines so far (a mark for `since`)
   */
  get mark() {
    return this.lines.length;
  }

  /**
   * @param {RegExp} pattern    Pattern
   * @param {number} [since]    Only consider lines from this mark on
   * @returns {Array<string>}   Matching lines
   */
  matching(pattern, since = 0) {
    return this.lines.slice(since).filter(line => pattern.test(line));
  }
}

/**
 * Start the command line tool
 *
 * @param {Array<string>} args  Arguments
 * @param {string} cwd          Working directory
 * @returns {{child: import('node:child_process').ChildProcess, out: LineBuffer, err: LineBuffer, exited: Promise<void>, closed: Promise<void>, output: () => string}} Process
 */
const start = (args, cwd) => {
  const child = spawn(process.execPath, [binPath, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }
  });
  const out = new LineBuffer(child.stdout);
  const err = new LineBuffer(child.stderr);
  const exited = new Promise(resolve => {
    child.once('exit', () => {
      resolve();
    });
    child.once('error', () => {
      resolve();
    });
  });

  // Resolves once the process ended and its streams are drained
  const closed = new Promise(resolve => {
    child.once('close', () => {
      resolve();
    });
    child.once('error', () => {
      resolve();
    });
  });

  started.push({ child, exited });

  return {
    child,
    out,
    err,
    exited,
    closed,
    output: () => `stdout:\n${out.lines.join('\n')}\nstderr:\n${err.lines.join('\n')}`
  };
};

/**
 * Create a temporary working directory with the fixture files in `in/`
 *
 * @returns {{cwd: string, input: string, put: (name: string, content: string) => void, remove: (name: string) => void}} Workspace
 */
const createWorkspace = () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-cli-watch-')));
  directories.push(cwd);

  const input = path.join(cwd, 'in');
  fs.mkdirSync(input);
  fs.mkdirSync(path.join(cwd, 'staging'));
  for (const name of initialNames) {
    fs.copyFileSync(path.join(fixtureDir, name), path.join(input, name));
  }

  return {
    cwd,
    input,
    // Write the file somewhere else and move it in, so that a build never reads a half-written file
    put(name, content) {
      const staged = path.join(cwd, 'staging', `${name}.${process.hrtime.bigint()}`);
      fs.writeFileSync(staged, content);
      fs.renameSync(staged, path.join(input, name));
    },
    remove(name) {
      fs.rmSync(path.join(input, name));
    }
  };
};

/**
 * @param {string} file     Sprite file
 * @returns {string}        Contents
 */
const readSprite = file => fs.readFileSync(file, 'utf8');

/**
 * @param {string} file     Sprite file
 * @returns {number}        Number of symbols in the sprite, 0 if it cannot be read
 */
const countSymbols = file => {
  try {
    return (readSprite(file).match(/<symbol\b/gu) ?? []).length;
  } catch {
    return 0;
  }
};

/**
 * Start the watch mode and wait for the first build
 *
 * @param {object} workspace    Workspace
 * @param {string} [dest]       Value of --symbol-dest, relative to the working directory
 * @param {Array<string>} [patterns] Input patterns, relative to the working directory
 * @param {Array<string>} [extraArgs] Further arguments (e.g. `--log=info`)
 * @returns {Promise<object>}   Process and sprite path
 */
const startWatching = async(workspace, dest = 'out', patterns = ['in/*.svg'], extraArgs = []) => {
  const proc = start(['--watch', ...extraArgs, '--symbol', '--symbol-dest', dest, ...patterns], workspace.cwd);
  const sprite = path.join(workspace.cwd, dest, 'svg/sprite.symbol.svg');

  await waitFor(() => proc.out.matching(WATCHING).length > 0, 'the "Watching" line', WAIT_TIMEOUT, proc.output);

  return { ...proc, sprite };
};

describe('watch mode of the command line tool', () => {
  it('builds first, then reports what it watches, and exits only when killed (B4)', async() => {
    expect.hasAssertions();

    const workspace = createWorkspace();
    const { out, sprite, output } = await startWatching(workspace);

    const builtIndex = out.lines.findIndex(line => BUILT_PLAIN.test(line));
    const watchingIndex = out.lines.findIndex(line => WATCHING.test(line));

    expect(builtIndex, output()).toBeGreaterThanOrEqual(0);
    expect(watchingIndex, output()).toBe(builtIndex + 1);
    expect(out.lines[watchingIndex]).toMatch(/^Watching /u);
    expect(out.lines[watchingIndex]).toMatch(/for changes \(Ctrl\+C to stop\)$/u);
    expect(out.lines[watchingIndex]).toContain(workspace.input);
    expect(fs.existsSync(sprite)).toBe(true);
    expect(countSymbols(sprite)).toBe(3);
  }, TEST_TIMEOUT);

  describe('rebuilds', () => {
    it('adds a symbol for a new file (B5)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, sprite, output } = await startWatching(workspace);
      const mark = out.mark;

      workspace.put('weather-overcast.svg', fs.readFileSync(path.join(fixtureDir, 'weather-overcast.svg'), 'utf8'));
      await waitFor(() => countSymbols(sprite) === 4, 'four symbols in the sprite', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT, mark).length > 0, 'a new "Built" line', WAIT_TIMEOUT, output);

      expect(readSprite(sprite)).toContain('weather-overcast');
    }, TEST_TIMEOUT);

    it('changes the sprite when a file is modified (B5)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, sprite, output } = await startWatching(workspace);
      const before = readSprite(sprite);
      const mark = out.mark;

      // The content of another icon under the same name: same ID, different shape
      workspace.put('weather-snow.svg', fs.readFileSync(path.join(fixtureDir, 'weather-severe-alert.svg'), 'utf8'));
      await waitFor(() => readSprite(sprite) !== before, 'a changed sprite', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT, mark).length > 0, 'a new "Built" line', WAIT_TIMEOUT, output);

      const after = readSprite(sprite);

      expect(countSymbols(sprite)).toBe(3);
      expect(after).toContain('weather-snow');
    }, TEST_TIMEOUT);

    it('removes the symbol of a deleted file (B5)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, sprite, output } = await startWatching(workspace);
      const mark = out.mark;

      expect(readSprite(sprite)).toContain('weather-snow');

      workspace.remove('weather-snow.svg');
      await waitFor(() => countSymbols(sprite) === 2, 'two symbols in the sprite', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT, mark).length > 0, 'a new "Built" line', WAIT_TIMEOUT, output);

      expect(readSprite(sprite)).not.toContain('weather-snow');
      expect(readSprite(sprite)).toContain('weather-clear');
    }, TEST_TIMEOUT);
  });

  describe('output directory inside the watched directory (B6)', () => {
    it('does not rebuild on its own output, but does for a real change (once)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, sprite, output } = await startWatching(workspace, 'in/out');

      expect(out.matching(BUILT)).toHaveLength(1);
      expect(countSymbols(sprite)).toBe(3);

      // The quiet period is the assertion: writing the sprite must not lead to another build
      await quiet(QUIET_PERIOD);

      expect(out.matching(BUILT), output()).toHaveLength(1);

      const mark = out.mark;
      workspace.put('weather-overcast.svg', fs.readFileSync(path.join(fixtureDir, 'weather-overcast.svg'), 'utf8'));
      await waitFor(() => out.matching(BUILT, mark).length > 0, 'a "Built" line after the change', WAIT_TIMEOUT, output);
      await quiet(QUIET_PERIOD);

      expect(out.matching(BUILT, mark), output()).toHaveLength(1);
      expect(countSymbols(sprite)).toBe(4);
    }, TEST_TIMEOUT);
  });

  describe('failures', () => {
    it('keeps running when an invalid SVG file is written, and builds on the next valid change (B7)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { child, out, err, sprite, output } = await startWatching(workspace);
      const mark = out.mark;
      const errMark = err.mark;

      workspace.put('broken.svg', '<svg><this is not xml');
      // Either a build that skips the file or a failed build: some outcome is reported
      await waitFor(() => out.matching(BUILT, mark).length > 0 || err.matching(/Build failed|broken\.svg/u, errMark).length > 0, 'a result for the invalid file', WAIT_TIMEOUT, output);

      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();

      const markAfterInvalid = out.mark;
      workspace.put('weather-overcast.svg', fs.readFileSync(path.join(fixtureDir, 'weather-overcast.svg'), 'utf8'));
      await waitFor(() => out.matching(BUILT, markAfterInvalid).length > 0, 'a "Built" line after the valid change', WAIT_TIMEOUT, output);
      await waitFor(() => readSprite(sprite).includes('weather-overcast'), 'the new symbol in the sprite', WAIT_TIMEOUT, output);

      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
    }, TEST_TIMEOUT);

    it('reports a pattern whose directory does not exist and keeps watching the other one (B8)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const missing = path.join(workspace.cwd, 'missing');
      const { child, out, err, sprite, output } = await startWatching(workspace, 'out', ['in/*.svg', 'missing/*.svg']);

      expect(err.lines.some(line => line.includes(missing) && /not watching/iu.test(line)), output()).toBe(true);
      expect(out.lines.find(line => WATCHING.test(line))).toContain(workspace.input);
      expect(out.lines.find(line => WATCHING.test(line))).not.toContain(missing);
      expect(countSymbols(sprite)).toBe(3);

      const mark = out.mark;
      workspace.put('weather-overcast.svg', fs.readFileSync(path.join(fixtureDir, 'weather-overcast.svg'), 'utf8'));
      await waitFor(() => countSymbols(sprite) === 4, 'four symbols in the sprite', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT, mark).length > 0, 'a new "Built" line', WAIT_TIMEOUT, output);

      expect(child.exitCode).toBeNull();
    }, TEST_TIMEOUT);
  });

  describe('skipped shapes (B10)', () => {
    const readFixture = name => fs.readFileSync(path.join(fixtureDir, name), 'utf8');

    it('prints the reason to stderr and counts the skipped shape, without --log (B10)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { child, out, err, sprite, output } = await startWatching(workspace);
      const mark = out.mark;
      const errMark = err.mark;

      workspace.put('broken.svg', '<svg><this is not xml');
      await waitFor(() => err.matching(ERROR_SKIPPING, errMark).length > 0, 'the "[ERROR] Skipping" line on stderr', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT_SKIPPED_ONE, mark).length > 0, 'a build line with ", skipped 1 shape(s)"', WAIT_TIMEOUT, output);

      expect(out.matching(/Built 1 file\(s\), skipped 1 shape\(s\)$/u, mark), output()).not.toHaveLength(0);
      expect(out.matching(/\[ERROR\]/u, mark), output()).toStrictEqual([]);

      // Replacing the file with a valid one: nothing is skipped any more, so the line has no suffix
      const markAfterInvalid = out.mark;
      workspace.put('broken.svg', readFixture('weather-overcast.svg'));
      await waitFor(() => out.matching(BUILT, markAfterInvalid).length > 0, 'a "Built" line after the valid file', WAIT_TIMEOUT, output);
      await waitFor(() => countSymbols(sprite) === 4, 'four symbols in the sprite', WAIT_TIMEOUT, output);

      const lines = out.matching(BUILT, markAfterInvalid);

      expect(lines.length, output()).toBeGreaterThan(0);
      expect(lines.filter(line => BUILT_PLAIN.test(line)), output()).toHaveLength(lines.length);
      expect(lines.some(line => /Built 1 file\(s\)$/u.test(line)), output()).toBe(true);
      expect(child.exitCode).toBeNull();
    }, TEST_TIMEOUT);

    it('leaves the logging to the built-in logger with --log=info, and still counts the shape (B10)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, err, output } = await startWatching(workspace, 'out', ['in/*.svg'], ['--log=info']);
      const mark = out.mark;
      const errMark = err.mark;
      const plain = line => line.replaceAll(ANSI, '');

      workspace.put('broken.svg', '<svg><this is not xml');
      await waitFor(() => err.lines.slice(errMark).some(line => plain(line).includes('error: Skipping "broken.svg"')), 'the built-in logger line on stderr', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(BUILT_SKIPPED_ONE, mark).length > 0, 'a build line with ", skipped 1 shape(s)"', WAIT_TIMEOUT, output);

      expect(err.lines.some(line => plain(line).includes('[ERROR] Skipping')), output()).toBe(false);
      expect(out.lines.some(line => plain(line).includes('[ERROR] Skipping')), output()).toBe(false);
    }, TEST_TIMEOUT);

    it('counts an invalid file that two patterns match once (B10)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { out, err, output } = await startWatching(workspace, 'out', ['in/*.svg', 'in/b*.svg']);
      const mark = out.mark;
      const errMark = err.mark;

      workspace.put('broken.svg', '<svg><this is not xml');
      await waitFor(() => err.matching(ERROR_SKIPPING, errMark).length > 0, 'the "[ERROR] Skipping" line on stderr', WAIT_TIMEOUT, output);
      await waitFor(() => out.matching(/skipped \d+ shape\(s\)$/u, mark).length > 0, 'a build line with a skipped suffix', WAIT_TIMEOUT, output);

      expect(out.matching(BUILT_SKIPPED_ONE, mark), output()).not.toHaveLength(0);
      expect(out.matching(/skipped (?!1 shape\(s\)$)\d+ shape\(s\)$/u, mark), output()).toStrictEqual([]);
    }, TEST_TIMEOUT);

    it('prints nothing without --watch, and exits with 0 (B10)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      fs.writeFileSync(path.join(workspace.input, 'broken.svg'), '<svg><this is not xml');

      const { child, out, err, closed } = start(['--symbol', '--symbol-dest', 'out', 'in/*.svg'], workspace.cwd);
      await Promise.race([
        closed,
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('Timed out waiting for the process to end'));
          }, WAIT_TIMEOUT);
        })
      ]);

      expect(child.exitCode).toBe(0);
      expect(err.raw).toBe('');
      expect(out.raw).toBe('');
      expect(fs.existsSync(path.join(workspace.cwd, 'out/svg/sprite.symbol.svg'))).toBe(true);
    }, TEST_TIMEOUT);
  });

  describe('termination', () => {
    it('ends when it is killed and leaves no process behind (B9)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { child, exited } = await startWatching(workspace);

      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();

      child.kill();
      await exited;

      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    }, TEST_TIMEOUT);

    it.skipIf(process.platform === 'win32')('exits with code 0 on SIGINT (B9)', async() => {
      expect.hasAssertions();

      const workspace = createWorkspace();
      const { child, exited } = await startWatching(workspace);

      child.kill('SIGINT');
      await exited;

      expect(child.exitCode).toBe(0);
    }, TEST_TIMEOUT);
  });
});
