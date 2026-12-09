/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * Vite plugin: compiles SVG files into sprites on build start and again whenever
 * an input SVG changes in the dev server. The generated files are written to
 * disk like the CLI does; the application imports or references them itself.
 * Files written by an earlier build that the current build no longer produces
 * are deleted; the written files are recorded in a manifest in Vite's cache
 * directory so that this also works across dev server restarts.
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import File from 'vinyl';
import SVGSpriter from './index.js';

/**
 * Plugin name
 *
 * @type {string}
 */
const PLUGIN_NAME = 'jk-svg-sprite';

/**
 * Delay in milliseconds between the last watcher event and the rebuild
 *
 * @type {number}
 */
const DEBOUNCE = 100;

/**
 * Characters that make a path segment a glob pattern
 *
 * @type {RegExp}
 */
const GLOB_CHARS = /[*?[\]{}()!+@]/;

/**
 * Version of the manifest format
 *
 * @type {number}
 */
const MANIFEST_VERSION = 1;

/**
 * Check whether a value is a plain object (created by an object literal or with a null prototype)
 *
 * @param {any} value Value
 * @returns {boolean} Plain object
 */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Copy a configuration: plain objects and arrays are copied deeply, functions,
 * class instances and primitives are kept by reference
 *
 * @param {any} value           Value
 * @param {WeakMap} [seen]      Copies made so far (guards against cycles)
 * @returns {any}               Copy
 */
function cloneConfig(value, seen = new WeakMap()) {
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return value;
  }

  if (seen.has(value)) {
    return seen.get(value);
  }

  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) {
    copy[key] = cloneConfig(item, seen);
  }

  return copy;
}

/**
 * Normalise the input option to a non-empty list of patterns
 *
 * @param {string | Array<string>} input Glob pattern(s)
 * @returns {Array<string>}             Patterns
 * @throws {TypeError}                  If the input is invalid
 */
function toPatterns(input) {
  const patterns = Array.isArray(input) ? input : [input];
  if (!patterns.length || patterns.some(pattern => typeof pattern !== 'string' || !pattern.trim().length)) {
    throw new TypeError(`${PLUGIN_NAME}: "input" must be a glob pattern or a non-empty array of glob patterns`);
  }

  return patterns;
}

/**
 * Leading directory of a glob pattern that contains no glob characters
 *
 * @param {string} pattern Glob pattern
 * @returns {string}       Directory (may be relative)
 */
function staticDirectory(pattern) {
  const segments = pattern.replaceAll('\\', '/').split('/');
  const index = segments.findIndex(segment => GLOB_CHARS.test(segment));
  // Without glob characters the pattern names a single file
  const dirSegments = index === -1 ? segments.slice(0, -1) : segments.slice(0, index);
  const directory = dirSegments.join('/');
  return directory || (pattern.startsWith('/') ? '/' : '.');
}

/**
 * Check whether a path lies inside a directory
 *
 * @param {string} file      Absolute path
 * @param {string} directory Absolute directory
 * @returns {boolean}        Inside
 */
function isInside(file, directory) {
  const relative = path.relative(directory, file);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Normalise an absolute path for comparisons (separators, and case on Windows)
 *
 * @param {string} file Path
 * @returns {string}    Normalised path
 */
function normalisePath(file) {
  const resolved = path.resolve(file);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Check whether a file name has the SVG extension
 *
 * @param {string} file File name
 * @returns {boolean}   SVG file
 */
function isSvg(file) {
  return file.toLowerCase().endsWith('.svg');
}

/**
 * Collect all vinyl files of a compile result, recursively
 *
 * @param {object} files        Compile result (or part of it)
 * @param {Array<File>} [list]  Collected files
 * @returns {Array<File>}       Collected files
 */
function collectFiles(files, list = []) {
  for (const file of Object.values(files)) {
    if (File.isVinyl(file)) {
      list.push(file);
    } else if (typeof file === 'object' && file !== null) {
      collectFiles(file, list);
    }
  }

  return list;
}

/**
 * Find the input SVG files
 *
 * @param {string} root             Absolute root directory
 * @param {Array<string>} patterns  Glob patterns relative to the root
 * @param {string} [baseDir]        Directory the shape names are relative to
 * @returns {Array<{file: string, name: string}>} Absolute paths and shape names, sorted
 * @throws {Error}                  If a file lies outside its base directory
 */
function findInputs(root, patterns, baseDir) {
  const commonBase = baseDir === undefined ? null : path.resolve(root, baseDir);
  const inputs = new Map();

  for (const pattern of patterns) {
    const base = commonBase ?? path.resolve(root, staticDirectory(pattern));
    for (const match of fs.globSync(pattern, { cwd: root })) {
      const file = path.resolve(root, match);
      const key = normalisePath(file);
      if (inputs.has(key) || !isSvg(file) || !fs.statSync(file).isFile()) {
        continue;
      }

      if (!isInside(file, base)) {
        throw new Error(`"${file}" is not inside the base directory "${base}"`);
      }

      inputs.set(key, { file, name: path.relative(base, file), sortKey: path.relative(root, file).replaceAll('\\', '/') });
    }
  }

  // Code unit order, independent of the locale and the platform's path separator
  return [...inputs.values()]
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : (a.sortKey > b.sortKey ? 1 : 0)))
    .map(({ file, name }) => ({ file, name }));
}

/**
 * Compile a set of input files with a fresh configuration and spriter
 *
 * @param {string} root                         Absolute root directory
 * @param {Array<{file: string, name: string}>} inputs Input files
 * @param {object | Function} config            Configuration or configuration factory
 * @returns {Promise<Array<File>>}              Output files
 */
async function compile(root, inputs, config) {
  const spriterConfig = cloneConfig(typeof config === 'function' ? config() : config) ?? {};
  if (!isPlainObject(spriterConfig)) {
    throw new TypeError(`${PLUGIN_NAME}: "config" must be an object or a function returning an object`);
  }

  spriterConfig.dest = path.resolve(root, spriterConfig.dest ?? '.');

  const spriter = new SVGSpriter(spriterConfig);
  for (const { file, name } of inputs) {
    spriter.add(file, name, fs.readFileSync(file));
  }

  const { result } = await spriter.compileAsync();
  return collectFiles(result);
}

/**
 * Remove a directory and its parents while they are empty, stopping at the root
 *
 * @param {string} directory Absolute directory
 * @param {string} root      Absolute root directory (never removed)
 */
function removeEmptyDirectories(directory, root) {
  let current = directory;
  while (isInside(current, root)) {
    try {
      // Fails for a directory that is not empty
      fs.rmdirSync(current);
    } catch {
      return;
    }

    current = path.dirname(current);
  }
}

/**
 * Delete the files of an earlier build that the current build no longer produces.
 * Only regular files inside the root are deleted, never a current output or input
 * file; files that cannot be deleted are left alone.
 *
 * @param {string} root                 Absolute root directory
 * @param {Array<string>} previous      Files of an earlier build (absolute or relative to the root)
 * @param {Array<string>} keep          Absolute paths of the current output and input files
 * @returns {Array<string>}             Absolute paths of the deleted files
 */
function removeStale(root, previous, keep) {
  const kept = new Set(keep.map(normalisePath));
  const seen = new Set();
  const removed = [];
  let realRoot = root;
  try {
    realRoot = fs.realpathSync(root);
  } catch {}

  for (const entry of previous) {
    if (typeof entry !== 'string' || !entry.length) {
      continue;
    }

    const file = path.resolve(root, entry);
    const key = normalisePath(file);
    if (seen.has(key) || kept.has(key) || !isInside(file, root)) {
      continue;
    }

    seen.add(key);
    try {
      // Also inside the root once symbolic links in the directories are resolved
      const real = path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
      if (!isInside(real, realRoot) || !fs.lstatSync(file).isFile()) {
        continue;
      }

      fs.unlinkSync(file);
    } catch {
      // Missing, or not deletable: left as it is
      continue;
    }

    removed.push(file);
    removeEmptyDirectories(path.dirname(file), root);
  }

  return removed;
}

/**
 * Run one build: find the input files, compile them and write the output files
 * whose contents differ from the files on disk
 *
 * @param {object} options                        Options
 * @param {string} options.root                   Root directory the patterns, `dest` and `baseDir` are relative to
 * @param {string | Array<string>} options.input  Glob pattern(s) for the SVG files
 * @param {object | Function} options.config      Configuration or configuration factory
 * @param {string} [options.baseDir]              Directory the shape names are relative to
 * @param {Array<string>} [options.previous]      Files written by an earlier build (absolute or relative to the root);
 *                                                those the build no longer produces are deleted after a successful build
 * @returns {Promise<{written: Array<string>, skipped: Array<string>, files: Array<string>, removed: Array<string>}>} Absolute paths
 */
export async function buildSprite({ root, input, config, baseDir, previous }) {
  const resolvedRoot = path.resolve(root ?? process.cwd());
  const patterns = toPatterns(input);
  let inputs = findInputs(resolvedRoot, patterns, baseDir);
  let outputs = inputs.length ? await compile(resolvedRoot, inputs, config) : [];

  // Output files matched by the input patterns (e.g. a sprite written into an
  // input directory by an earlier build) must not become shapes themselves
  const outputPaths = new Set(outputs.map(file => normalisePath(file.path)));
  const ownInputs = inputs.filter(({ file }) => !outputPaths.has(normalisePath(file)));
  if (ownInputs.length !== inputs.length) {
    inputs = ownInputs;
    outputs = inputs.length ? await compile(resolvedRoot, inputs, config) : [];
  }

  if (!inputs.length) {
    const list = patterns.map(pattern => `"${pattern}"`).join(', ');
    throw new Error(`No SVG files match ${list} (root: ${resolvedRoot})`);
  }

  const written = [];
  const skipped = [];
  for (const file of outputs) {
    let current = null;
    try {
      current = fs.readFileSync(file.path);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }

    if (current && current.equals(file.contents)) {
      skipped.push(file.path);
    } else {
      fs.mkdirSync(path.dirname(file.path), { recursive: true });
      fs.writeFileSync(file.path, file.contents);
      written.push(file.path);
    }
  }

  const files = outputs.map(file => file.path);
  const removed = previous?.length ? removeStale(resolvedRoot, previous, [...files, ...inputs.map(({ file }) => file)]) : [];

  return { written, skipped, files, removed };
}

/**
 * Read the files recorded in a manifest
 *
 * @param {string} file     Manifest file
 * @returns {Array<string>} Recorded paths (relative to the root); empty if the manifest is missing, corrupt or foreign
 */
function readManifest(file) {
  try {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isPlainObject(manifest) && manifest.version === MANIFEST_VERSION && Array.isArray(manifest.files)) {
      return manifest.files.filter(entry => typeof entry === 'string' && entry.length);
    }
  } catch {}

  return [];
}

/**
 * Record the output files in a manifest, unless it already has this content
 *
 * @param {string} file           Manifest file
 * @param {string} root           Absolute root directory
 * @param {Array<string>} files   Absolute paths of the output files
 */
function writeManifest(file, root, files) {
  const manifest = {
    version: MANIFEST_VERSION,
    files: files.map(output => path.relative(root, output).replaceAll('\\', '/'))
  };
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) {
      return;
    }

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  } catch {}
}

/**
 * Create the Vite plugin
 *
 * @param {object} options                        Options
 * @param {string | Array<string>} options.input  Glob pattern(s) for the SVG files, relative to the Vite root
 * @param {object | Function} options.config      jk-svg-sprite configuration or a function returning one
 * @param {string} [options.baseDir]              Directory (relative to the root) the shape names are relative to
 * @returns {object}                              Vite plugin
 */
export default function svgSprite(options) {
  if (!isPlainObject(options)) {
    throw new TypeError(`${PLUGIN_NAME}: options must be an object`);
  }

  const { input, config, baseDir } = options;
  const patterns = toPatterns(input);
  if (typeof config !== 'function' && !isPlainObject(config)) {
    throw new TypeError(`${PLUGIN_NAME}: "config" must be an object or a function returning an object`);
  }

  // Plugin instances with different inputs keep separate manifests
  const manifestKey = crypto.createHash('sha256')
    .update(JSON.stringify({ input: patterns, baseDir: baseDir ?? null }))
    .digest('hex')
    .slice(0, 16);

  let root = process.cwd();
  let command = null;
  let logger = null;
  let manifestFile = null;
  let devServer = null;
  // Normalised paths of the files produced by the last successful build
  let outputs = new Set();
  // Absolute paths of the files produced by the last successful build
  let outputFiles = [];
  // Build in progress (never rejects), and whether a rebuild was requested meanwhile
  let running = null;
  let again = false;
  let timer = null;

  const build = async () => {
    const recorded = manifestFile ? readManifest(manifestFile) : [];
    const previous = [...recorded, ...outputFiles];
    const result = await buildSprite({ root, input: patterns, config, baseDir, previous });
    outputs = new Set(result.files.map(normalisePath));
    outputFiles = result.files;
    if (manifestFile) {
      writeManifest(manifestFile, root, result.files);
    }

    return result;
  };

  const logError = (log, error) => {
    const message = `[${PLUGIN_NAME}] ${error?.message ?? error}`;
    if (log) {
      log.error(message, { error, timestamp: true });
    } else {
      console.error(message);
    }
  };

  const requestRebuild = server => {
    if (running) {
      again = true;
      return;
    }

    running = (async () => {
      do {
        again = false;
        try {
          const { written, removed } = await build();
          if (written.length || removed.length) {
            (server.hot ?? server.ws).send({ type: 'full-reload' });
          }
        } catch (error) {
          logError(server.config?.logger ?? logger, error);
        }
      } while (again);

      running = null;
    })();
  };

  return {
    name: PLUGIN_NAME,

    configResolved(resolved) {
      root = path.resolve(resolved.root);
      command = resolved.command ?? null;
      logger = resolved.logger ?? null;
      // Without a cache directory, only the outputs of this instance are tracked
      const cacheDir = typeof resolved.cacheDir === 'string' && resolved.cacheDir.length ? path.resolve(root, resolved.cacheDir) : null;
      manifestFile = cacheDir ? path.join(cacheDir, PLUGIN_NAME, `${manifestKey}.json`) : null;
    },

    async buildStart() {
      while (running) {
        await running;
      }

      const task = build();
      running = task.then(() => {}, () => {});
      try {
        await task;
      } catch (error) {
        // The dev server keeps running with a broken sprite; a production build fails
        if (command === 'serve') {
          logError(devServer?.config?.logger ?? logger, error);
          return;
        }

        if (this && typeof this.error === 'function') {
          this.error(error);
        }

        throw error;
      } finally {
        running = null;
        if (again && devServer) {
          again = false;
          requestRebuild(devServer);
        }
      }
    },

    configureServer(server) {
      devServer = server;
      const directories = patterns.map(pattern => path.resolve(root, staticDirectory(pattern)));
      server.watcher.add(directories);

      const onEvent = file => {
        if (typeof file !== 'string' || !isSvg(file)) {
          return;
        }

        const absolute = path.resolve(root, file);
        if (outputs.has(normalisePath(absolute)) || !directories.some(directory => isInside(absolute, directory))) {
          return;
        }

        clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          requestRebuild(server);
        }, DEBOUNCE);
      };

      for (const event of ['add', 'change', 'unlink']) {
        server.watcher.on(event, onEvent);
      }
    }
  };
}
