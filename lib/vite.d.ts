/**
 * Type declarations for jk-svg-sprite/vite
 *
 * Hand-written to describe the runtime behaviour of lib/vite.js. The plugin and dev
 * server types are structural so that this file needs no `vite` types, while the
 * returned plugin is still assignable to Vite's `Plugin`.
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import type { Config } from './index.js';

/**
 * Options of the Vite plugin.
 */
export interface SvgSpriteOptions {
  /**
   * Glob pattern(s) for the SVG files, relative to the Vite `root`. Only matches ending in `.svg` are used.
   * In the dev server, the leading directory without glob characters of every pattern is watched.
   */
  input: string | string[];
  /**
   * The jk-svg-sprite configuration, or a function returning one. It is copied for every build
   * (plain objects and arrays deeply, functions and class instances by reference), so the given
   * object is never modified. `dest` is resolved against the Vite `root`, which is also its default.
   */
  config: Config | (() => Config);
  /**
   * Directory, relative to the Vite `root`, that the shape names (and so the shape IDs) are relative to.
   *
   * @default The leading directory without glob characters of each pattern
   */
  baseDir?: string;
}

/**
 * Logger as provided by Vite (`config.logger`).
 */
export interface SvgSpritePluginLogger {
  error(message: string, options?: { error?: Error | null; timestamp?: boolean }): void;
}

/**
 * The parts of Vite's resolved configuration the plugin reads.
 */
export interface SvgSpriteResolvedConfig {
  /** Absolute project root. */
  root: string;
  /** `'serve'` in the dev server, `'build'` otherwise. A failed build only rejects outside the dev server. */
  command?: string;
  /** Logger for errors in the dev server. */
  logger?: SvgSpritePluginLogger;
  /**
   * Vite's cache directory (absolute or relative to `root`). The plugin records the files it wrote in
   * `<cacheDir>/jk-svg-sprite/<key>.json`, so that files an earlier build wrote and the current build no
   * longer produces are deleted even after a restart. Without it, only the outputs of the same plugin
   * instance are tracked.
   */
  cacheDir?: string;
}

/**
 * Channel that sends a message to the client.
 */
export interface SvgSpriteHotChannel {
  send(payload: { type: 'full-reload' }): void;
}

/**
 * The parts of Vite's dev server the plugin uses.
 */
export interface SvgSpriteDevServer {
  /** File watcher (chokidar). */
  watcher: {
    add(paths: string | readonly string[]): unknown;
    on(event: 'add' | 'change' | 'unlink', listener: (path: string) => void): unknown;
  };
  /** Hot channel (Vite 5 and later); preferred over `ws`. */
  hot?: SvgSpriteHotChannel;
  /** WebSocket server (older Vite versions). */
  ws?: SvgSpriteHotChannel;
  /** Resolved configuration. */
  config: { logger: SvgSpritePluginLogger };
}

/**
 * The Vite plugin returned by `svgSprite()`.
 */
export interface SvgSpritePlugin {
  /** Plugin name: `'jk-svg-sprite'`. */
  name: string;
  /** Stores the root, the command, the logger and the cache directory. */
  configResolved(config: SvgSpriteResolvedConfig): void;
  /**
   * Runs one build. Rejects on failure, except in the dev server (`command: 'serve'`), where the error is logged.
   * After a successful build, files an earlier build wrote that are no longer produced are deleted.
   */
  buildStart(this: unknown): Promise<void>;
  /** Watches the input directories and rebuilds (debounced) on changes, followed by a full reload. */
  configureServer(server: SvgSpriteDevServer): void;
}

/**
 * Result of one build. All paths are absolute.
 */
export interface BuildSpriteResult {
  /** Files written because they were missing or their contents differed. */
  written: string[];
  /** Files left untouched because the contents on disk were identical. */
  skipped: string[];
  /** All output files. */
  files: string[];
  /** Files of an earlier build (see `previous`) that were deleted because the build no longer produces them. */
  removed: string[];
}

/**
 * Run one build: find the inputs, compile them with a fresh spriter and write the changed output files.
 * Used by the plugin; exported for tests and not part of the stable API.
 *
 * With `previous` (files written by an earlier build, absolute or relative to `root`), the files among them
 * that the build no longer produces are deleted after the new files were written, together with directories
 * that become empty (never `root`). Only regular files inside `root` that are not current input files are
 * deleted; files that cannot be deleted are left alone. Nothing is deleted when the build fails.
 * Without `previous`, the result's `removed` is empty.
 *
 * @throws Error (as a rejection) if no SVG file matches the patterns or the compilation fails.
 */
export function buildSprite(
  options: SvgSpriteOptions & { root: string; previous?: readonly string[] }
): Promise<BuildSpriteResult>;

/**
 * Create the Vite plugin that compiles SVG files into sprites and writes them to disk.
 *
 * @example
 * import svgSprite from 'jk-svg-sprite/vite';
 *
 * export default {
 *   plugins: [svgSprite({ input: 'icons/*.svg', config: { dest: 'public', mode: { symbol: true } } })]
 * };
 */
declare function svgSprite(options: SvgSpriteOptions): SvgSpritePlugin;

export default svgSprite;
