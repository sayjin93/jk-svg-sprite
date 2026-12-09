/**
 * Tests of the Vite plugin (lib/vite.js, `jk-svg-sprite/vite`). Vite is not installed: the hooks are called with
 * fake objects, the way Vite calls them.
 *
 * C10. build start writes the sprite and the ts file below `dest`, from the files matching `input`
 * C11. a second build with unchanged inputs writes nothing
 * C12. the dev server watches the input directory; changes lead to one debounced rebuild and a full reload,
 *      unrelated events to none
 * C13. a rebuild with an identical result sends no reload
 * C14. no matching files: rejects in a build, logs in the dev server; failing rebuilds are logged
 * C15. the configuration is copied for every build, a configuration function is called once per build
 * C16. invalid options throw a TypeError
 * C17. `baseDir`
 * C18. `jk-svg-sprite/vite` resolves through the exports map of the package
 */

import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import svgSprite, { buildSprite } from '../../lib/vite.js';
import { paths } from '../helpers/constants.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const fixtureDir = path.join(paths.fixtures, 'svg/single');
const names = ['weather-clear', 'weather-snow', 'weather-storm'];

const WAIT_TIMEOUT = 20_000;
const TEST_TIMEOUT = 60_000;
// Bounded wait that gives a debounced rebuild (100 ms) ample time to start, when none is expected
const QUIET_PERIOD = 600;

const tsConfig = { dest: 'out', mode: { symbol: { render: { ts: true } } } };

/** @type {Array<string>} */
let directories = [];

beforeEach(() => {
  directories = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of directories) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

/**
 * Create a temporary root directory with fixture SVG files in `icons/`
 *
 * @param {Array<string>} [files]     Fixture names (without extension) to copy to `icons/`
 * @returns {string}                  Root
 */
const createRoot = (files = names) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-vite-')));
  directories.push(root);
  fs.mkdirSync(path.join(root, 'icons'));
  for (const name of files) {
    fs.copyFileSync(path.join(fixtureDir, `${name}.svg`), path.join(root, 'icons', `${name}.svg`));
  }

  return root;
};

/**
 * Replace the content of an input file with that of another fixture
 *
 * @param {string} file       File
 * @param {string} fixture    Fixture name (without extension)
 */
const overwrite = (file, fixture) => {
  fs.writeFileSync(file, fs.readFileSync(path.join(fixtureDir, `${fixture}.svg`)));
};

/**
 * @returns {{errors: Array<string>, error: (message: string) => void}} Fake logger
 */
const createLogger = () => {
  const errors = [];
  return {
    errors,
    error(message) {
      errors.push(message);
    }
  };
};

/**
 * Create the plugin and call `configResolved`
 *
 * @param {object} options              Plugin options
 * @param {string} root                 Root
 * @param {string} [command]            Vite command
 * @returns {{plugin: object, logger: object, build: () => Promise<void>}} Plugin, logger, and a function that calls buildStart
 */
const createPlugin = (options, root, command) => {
  const plugin = svgSprite(options);
  const logger = createLogger();
  plugin.configResolved({ root, command, logger });

  return {
    plugin,
    logger,
    build: () => plugin.buildStart.call({
      error(error) {
        throw error;
      }
    })
  };
};

/**
 * @param {object} logger   Logger of the dev server
 * @returns {{watcher: EventEmitter, added: Array<Array>, sent: Array<object>, server: object}} Fake dev server
 */
const createServer = logger => {
  const added = [];
  const sent = [];
  const watcher = new EventEmitter();
  watcher.add = (...args) => {
    added.push(args);
  };

  return { watcher, added, sent, server: { watcher, hot: { send: payload => sent.push(payload) }, config: { logger } } };
};

/**
 * Poll until a condition holds
 *
 * @param {() => any} condition   Returns a truthy value once the wait is over
 * @param {string} description    What is waited for
 * @param {number} [timeout]      Maximum time in milliseconds
 * @returns {Promise<any>}        The truthy value
 */
const waitFor = async(condition, description, timeout = WAIT_TIMEOUT) => {
  const deadline = Date.now() + timeout;

  for (;;) {
    let value;
    try {
      value = condition();
    } catch {}

    if (value) {
      return value;
    }

    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeout} ms waiting for ${description}`);
    }

    await new Promise(resolve => {
      setTimeout(resolve, 20);
    });
  }
};

/**
 * @param {number} ms   Milliseconds
 * @returns {Promise<void>}
 */
const quiet = ms => new Promise(resolve => {
  setTimeout(resolve, ms);
});

/**
 * @param {string} root     Root
 * @returns {Array<string>} IDs listed in the generated ts file
 */
const readIds = root => [...fs.readFileSync(path.join(root, 'out/symbol/sprite.ts'), 'utf8').matchAll(/^\s+"([^"]+)",$/gmu)].map(match => match[1]);

/**
 * Set up a dev server after the first build
 *
 * @param {string} root         Root
 * @param {object} [options]    Plugin options (default: `icons/*.svg` with the ts config)
 * @returns {Promise<object>}   Plugin, logger and fake server
 */
const startDevServer = async(root, options = { input: 'icons/*.svg', config: tsConfig }) => {
  const created = createPlugin(options, root, 'serve');
  await created.build();

  const fake = createServer(created.logger);
  created.plugin.configureServer(fake.server);

  return { ...created, ...fake };
};

describe('vite plugin', () => {
  describe('build start', () => {
    it('writes the sprite and the ts file below dest, with the IDs of the file names (C10)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { plugin, build } = createPlugin({ input: 'icons/*.svg', config: tsConfig }, root, 'build');

      expect(plugin.name).toBe('jk-svg-sprite');

      await build();

      const sprite = path.join(root, 'out/symbol/svg/sprite.symbol.svg');
      const ts = path.join(root, 'out/symbol/sprite.ts');

      expect(fs.existsSync(sprite)).toBe(true);
      expect(fs.existsSync(ts)).toBe(true);
      expect(readIds(root)).toStrictEqual(names);
      expect(fs.readFileSync(sprite, 'utf8').match(/<symbol\b/gu)).toHaveLength(3);
      for (const name of names) {
        expect(fs.readFileSync(sprite, 'utf8')).toContain(`id="${name}"`);
      }
    }, TEST_TIMEOUT);

    it('writes nothing for unchanged inputs, and leaves the file times alone (C11)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const options = { root, input: 'icons/*.svg', config: tsConfig };
      const first = await buildSprite(options);

      expect(first.written).toHaveLength(2);
      expect(first.skipped).toStrictEqual([]);
      expect(first.files.every(file => path.isAbsolute(file))).toBe(true);
      expect([...first.files].sort()).toStrictEqual([path.join(root, 'out/symbol/sprite.ts'), path.join(root, 'out/symbol/svg/sprite.symbol.svg')].sort());

      // A rewrite would give the files a new time
      const past = new Date(Date.now() - 3_600_000);
      for (const file of first.files) {
        fs.utimesSync(file, past, past);
      }

      const before = first.files.map(file => fs.statSync(file).mtimeMs);
      const second = await buildSprite(options);

      expect(second.written).toStrictEqual([]);
      expect([...second.skipped].sort()).toStrictEqual([...first.files].sort());
      expect([...second.files].sort()).toStrictEqual([...first.files].sort());
      expect(first.files.map(file => fs.statSync(file).mtimeMs)).toStrictEqual(before);
    }, TEST_TIMEOUT);

    it('does not touch the files when the plugin builds twice (C11)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { build } = createPlugin({ input: 'icons/*.svg', config: tsConfig }, root, 'build');
      await build();

      const files = [path.join(root, 'out/symbol/sprite.ts'), path.join(root, 'out/symbol/svg/sprite.symbol.svg')];
      const past = new Date(Date.now() - 3_600_000);
      for (const file of files) {
        fs.utimesSync(file, past, past);
      }

      const before = files.map(file => fs.statSync(file).mtimeMs);
      await build();

      expect(files.map(file => fs.statSync(file).mtimeMs)).toStrictEqual(before);
    }, TEST_TIMEOUT);
  });

  describe('dev server', () => {
    it('adds the input directory to the watcher (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { added } = await startDevServer(root);

      expect(added.flat(2).map(dir => path.resolve(dir))).toContain(path.join(root, 'icons'));
    }, TEST_TIMEOUT);

    it('rebuilds once and reloads once after an input file really changed (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent } = await startDevServer(root);
      const sprite = path.join(root, 'out/symbol/svg/sprite.symbol.svg');
      const before = fs.readFileSync(sprite, 'utf8');
      const globSpy = vi.spyOn(fs, 'globSync');

      overwrite(path.join(root, 'icons/weather-snow.svg'), 'weather-severe-alert');
      watcher.emit('change', path.join(root, 'icons/weather-snow.svg'));

      await waitFor(() => sent.length > 0, 'a reload');
      await quiet(QUIET_PERIOD);

      expect(sent).toStrictEqual([{ type: 'full-reload' }]);
      expect(globSpy).toHaveBeenCalledTimes(1);
      expect(fs.readFileSync(sprite, 'utf8')).not.toBe(before);
    }, TEST_TIMEOUT);

    it('rebuilds once for several events in quick succession (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent } = await startDevServer(root);
      const file = path.join(root, 'icons/weather-snow.svg');
      const globSpy = vi.spyOn(fs, 'globSync');

      overwrite(file, 'weather-severe-alert');
      watcher.emit('change', file);
      watcher.emit('change', file);
      watcher.emit('change', file);

      await waitFor(() => sent.length > 0, 'a reload');
      await quiet(QUIET_PERIOD);

      expect(globSpy).toHaveBeenCalledTimes(1);
      expect(sent).toHaveLength(1);
    }, TEST_TIMEOUT);

    it.each([
      ['a non-SVG file in the input directory', root => path.join(root, 'icons/readme.txt')],
      ['an SVG file outside the input directory', root => path.join(root, 'other/elsewhere.svg')],
      ['an SVG file in the output directory', root => path.join(root, 'out/symbol/svg/sprite.symbol.svg')]
    ])('ignores events for %s (C12)', async(_description, getFile) => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent, logger } = await startDevServer(root);
      const file = getFile(root);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"/>');
      const globSpy = vi.spyOn(fs, 'globSync');

      for (const event of ['add', 'change', 'unlink']) {
        watcher.emit(event, file);
      }

      await quiet(QUIET_PERIOD);

      expect(globSpy).not.toHaveBeenCalled();
      expect(sent).toStrictEqual([]);
      expect(logger.errors).toStrictEqual([]);
    }, TEST_TIMEOUT);

    it('ignores events for an output file inside the input directory (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent, logger } = await startDevServer(root, {
        input: 'icons/*.svg',
        config: { dest: 'icons', mode: { symbol: { dest: '.', sprite: 'sprite.svg' } } }
      });
      const sprite = path.join(root, 'icons/sprite.svg');

      expect(fs.existsSync(sprite)).toBe(true);

      const globSpy = vi.spyOn(fs, 'globSync');
      watcher.emit('add', sprite);
      watcher.emit('change', sprite);

      await quiet(QUIET_PERIOD);

      expect(globSpy).not.toHaveBeenCalled();
      expect(sent).toStrictEqual([]);
      expect(logger.errors).toStrictEqual([]);
    }, TEST_TIMEOUT);

    it('removes the ID of a deleted input file from the ts file (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent } = await startDevServer(root);
      const file = path.join(root, 'icons/weather-snow.svg');

      expect(readIds(root)).toContain('weather-snow');

      fs.rmSync(file);
      watcher.emit('unlink', file);

      await waitFor(() => sent.length > 0, 'a reload');

      expect(readIds(root)).toStrictEqual(['weather-clear', 'weather-storm']);
    }, TEST_TIMEOUT);

    it('picks up a new input file (C12)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent } = await startDevServer(root);
      const file = path.join(root, 'icons/weather-overcast.svg');
      overwrite(file, 'weather-overcast');
      watcher.emit('add', file);

      await waitFor(() => sent.length > 0, 'a reload');

      expect(readIds(root)).toContain('weather-overcast');
    }, TEST_TIMEOUT);

    it('sends no reload when the rebuild result is identical (C13)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent, logger } = await startDevServer(root);
      const file = path.join(root, 'icons/weather-snow.svg');
      const outputs = [path.join(root, 'out/symbol/sprite.ts'), path.join(root, 'out/symbol/svg/sprite.symbol.svg')];
      const past = new Date(Date.now() - 3_600_000);
      for (const output of outputs) {
        fs.utimesSync(output, past, past);
      }

      // Read back: some file systems store a slightly different time than the one set
      const before = outputs.map(output => fs.statSync(output).mtimeMs);

      const globSpy = vi.spyOn(fs, 'globSync');
      // Touch: new modification time, same content
      const now = new Date();
      fs.utimesSync(file, now, now);
      watcher.emit('change', file);

      await waitFor(() => globSpy.mock.calls.length > 0, 'the rebuild');
      await quiet(QUIET_PERIOD);

      expect(globSpy).toHaveBeenCalledTimes(1);
      expect(sent).toStrictEqual([]);
      expect(logger.errors).toStrictEqual([]);
      expect(outputs.map(output => fs.statSync(output).mtimeMs)).toStrictEqual(before);
    }, TEST_TIMEOUT);
  });

  describe('errors', () => {
    const pattern = 'nothing-here/*.svg';

    it.each([
      ['command "build"', 'build'],
      ['no command', undefined]
    ])('rejects in a build when no file matches (%s) (C14)', async(_description, command) => {
      expect.hasAssertions();

      const root = createRoot();
      const { build } = createPlugin({ input: pattern, config: tsConfig }, root, command);

      await expect(build()).rejects.toThrow(pattern);
    }, TEST_TIMEOUT);

    it('rejects in a build when the input patterns match no SVG file (C14)', async() => {
      expect.hasAssertions();

      const root = createRoot([]);
      fs.writeFileSync(path.join(root, 'icons/readme.txt'), 'not an svg');
      const { build } = createPlugin({ input: 'icons/*', config: tsConfig }, root, 'build');

      await expect(build()).rejects.toThrow('icons/*');
    }, TEST_TIMEOUT);

    it('only logs in the dev server when no file matches (C14)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { build, logger } = createPlugin({ input: pattern, config: tsConfig }, root, 'serve');

      await expect(build()).resolves.toBeUndefined();

      expect(logger.errors).toHaveLength(1);
      expect(logger.errors[0]).toContain(pattern);
    }, TEST_TIMEOUT);

    it('logs a failing rebuild in the dev server, neither throwing nor reloading (C14)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const { watcher, sent, logger } = await startDevServer(root);
      for (const name of names) {
        fs.rmSync(path.join(root, `icons/${name}.svg`));
      }

      watcher.emit('unlink', path.join(root, 'icons/weather-snow.svg'));

      await waitFor(() => logger.errors.length > 0, 'a logged error');
      await quiet(QUIET_PERIOD);

      expect(logger.errors).toHaveLength(1);
      expect(logger.errors[0]).toContain('icons/*.svg');
      expect(sent).toStrictEqual([]);
    }, TEST_TIMEOUT);
  });

  describe('configuration', () => {
    it('does not modify the configuration, and two builds give identical output (C15)', async() => {
      expect.hasAssertions();

      const transform = vi.fn((_shape, _spriter, done) => {
        done();
      });
      const config = {
        dest: 'out',
        shape: { spacing: { padding: [1, 2] }, transform: [['noop', transform]] },
        mode: { symbol: { render: { ts: true } } }
      };
      // A copy that keeps functions by reference
      const snapshot = {
        dest: 'out',
        shape: { spacing: { padding: [1, 2] }, transform: [['noop', transform]] },
        mode: { symbol: { render: { ts: true } } }
      };
      const rootA = createRoot();
      const rootB = createRoot();

      const first = await buildSprite({ root: rootA, input: 'icons/*.svg', config });
      const second = await buildSprite({ root: rootB, input: 'icons/*.svg', config });

      expect(config).toStrictEqual(snapshot);
      expect(config.shape.transform[0][1]).toBe(transform);
      expect(config.dest).toBe('out');
      expect(first.written).toHaveLength(2);
      expect(second.written).toHaveLength(2);
      expect(transform).toHaveBeenCalled();
      for (const relative of ['out/symbol/sprite.ts', 'out/symbol/svg/sprite.symbol.svg']) {
        expect(fs.existsSync(path.join(rootB, relative))).toBe(true);
        expect(fs.readFileSync(path.join(rootB, relative)).equals(fs.readFileSync(path.join(rootA, relative)))).toBe(true);
      }
    }, TEST_TIMEOUT);

    it('calls a configuration function once per build (C15)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const config = vi.fn(() => ({ dest: 'out', mode: { symbol: true } }));

      await buildSprite({ root, input: 'icons/*.svg', config });

      expect(config).toHaveBeenCalledTimes(1);

      await buildSprite({ root, input: 'icons/*.svg', config });

      expect(config).toHaveBeenCalledTimes(2);
      expect(fs.existsSync(path.join(root, 'out/symbol/svg/sprite.symbol.svg'))).toBe(true);
    }, TEST_TIMEOUT);

    it('calls a configuration function once per build of the plugin (C15)', async() => {
      expect.hasAssertions();

      const root = createRoot();
      const config = vi.fn(() => ({ dest: 'out', mode: { symbol: true } }));
      const { build } = createPlugin({ input: 'icons/*.svg', config }, root, 'build');

      await build();

      expect(config).toHaveBeenCalledTimes(1);

      await build();

      expect(config).toHaveBeenCalledTimes(2);
    }, TEST_TIMEOUT);
  });

  describe('options', () => {
    it.each([
      ['missing input', { config: {} }],
      ['an empty input array', { input: [], config: {} }],
      ['an empty input pattern', { input: '', config: {} }],
      ['an input that is not a string', { input: 42, config: {} }],
      ['a config that is a number', { input: 'icons/*.svg', config: 42 }],
      ['a config that is a string', { input: 'icons/*.svg', config: 'symbol' }],
      ['a missing config', { input: 'icons/*.svg' }],
      ['options that are not an object', undefined]
    ])('throws a TypeError for %s (C16)', (_description, options) => {
      expect.hasAssertions();

      expect(() => svgSprite(options)).toThrow(TypeError);
    });

    it.each([
      ['a string input and an object config', { input: 'icons/*.svg', config: {} }],
      ['an array input and a function config', { input: ['icons/*.svg', 'more/*.svg'], config: () => ({}) }]
    ])('accepts %s (C16)', (_description, options) => {
      expect.hasAssertions();

      expect(svgSprite(options)).toHaveProperty('name', 'jk-svg-sprite');
    });
  });

  describe('baseDir', () => {
    /**
     * @returns {string} Root with `icons/weather-clear.svg` and `icons/sub/weather-overcast.svg`
     */
    const createNestedRoot = () => {
      const root = createRoot(['weather-clear']);
      fs.mkdirSync(path.join(root, 'icons/sub'));
      fs.copyFileSync(path.join(fixtureDir, 'weather-overcast.svg'), path.join(root, 'icons/sub/weather-overcast.svg'));
      return root;
    };

    it('includes the sub directory in the ID by default (C17)', async() => {
      expect.hasAssertions();

      const root = createNestedRoot();
      const { build } = createPlugin({ input: 'icons/**/*.svg', config: tsConfig }, root, 'build');
      await build();

      expect(readIds(root)).toStrictEqual(['sub--weather-overcast', 'weather-clear']);
    }, TEST_TIMEOUT);

    it('makes the names relative to an explicit baseDir (C17)', async() => {
      expect.hasAssertions();

      const root = createNestedRoot();
      const { build } = createPlugin({ input: 'icons/**/*.svg', config: tsConfig, baseDir: 'icons' }, root, 'build');
      await build();

      expect(readIds(root)).toStrictEqual(['sub--weather-overcast', 'weather-clear']);

      const second = createNestedRoot();
      await buildSprite({ root: second, input: 'icons/sub/*.svg', config: tsConfig, baseDir: 'icons/sub' });

      expect(readIds(second)).toStrictEqual(['weather-overcast']);
    }, TEST_TIMEOUT);

    it('rejects with the name of a file outside an explicit baseDir (C17)', async() => {
      expect.hasAssertions();

      const root = createNestedRoot();

      await expect(buildSprite({ root, input: 'icons/**/*.svg', config: tsConfig, baseDir: 'icons/sub' }))
        .rejects.toThrow(path.join(root, 'icons', 'weather-clear.svg'));
    }, TEST_TIMEOUT);

    it('makes a build with a file outside baseDir fail (C17)', async() => {
      expect.hasAssertions();

      const root = createNestedRoot();
      const { build } = createPlugin({ input: 'icons/**/*.svg', config: tsConfig, baseDir: 'icons/sub' }, root, 'build');

      await expect(build()).rejects.toThrow(path.join(root, 'icons', 'weather-clear.svg'));
    }, TEST_TIMEOUT);
  });

  describe('package export', () => {
    it('resolves jk-svg-sprite/vite through the exports map to the plugin function (C18)', () => {
      expect.hasAssertions();

      const script = [
        'import * as mod from "jk-svg-sprite/vite";',
        'console.log(JSON.stringify({ type: typeof mod.default, build: typeof mod.buildSprite, url: import.meta.resolve("jk-svg-sprite/vite") }));'
      ].join('\n');
      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 60_000
      });

      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);

      const { type, build, url } = JSON.parse(result.stdout);

      expect(type).toBe('function');
      expect(build).toBe('function');
      expect(url).toMatch(/\/lib\/vite\.js$/u);
    }, TEST_TIMEOUT);
  });
});
