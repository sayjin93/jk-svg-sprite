/**
 * Type tests for `jk-svg-sprite/vite` (lib/vite.d.ts).
 *
 * Covers acceptance criterion 19: the default export and `buildSprite` type-check, valid options compile,
 * a missing `input` and a config that is not an object or a function are rejected, and the plugin has a name.
 */

import svgSprite, { buildSprite } from '../../lib/vite.js';
import type { BuildSpriteResult, SvgSpriteDevServer, SvgSpriteOptions, SvgSpritePlugin } from '../../lib/vite.js';
import type { Equal, Expect } from './helpers.js';

/* -------------------------------------------------------------------------- */
/* Valid options                                                              */
/* -------------------------------------------------------------------------- */

export const stringInput = svgSprite({ input: 'icons/*.svg', config: { dest: 'out', mode: { symbol: true } } });
export const arrayInput = svgSprite({ input: ['icons/*.svg', 'more/**/*.svg'], config: { dest: 'out' } });
export const objectConfig = svgSprite({ input: 'icons/*.svg', config: { dest: 'out', mode: { symbol: { render: { ts: true } } } } });
export const functionConfig = svgSprite({ input: 'icons/*.svg', config: () => ({ dest: 'out', mode: { stack: true } }) });
export const withBaseDir = svgSprite({ input: 'icons/**/*.svg', config: {}, baseDir: 'icons' });

export const options: SvgSpriteOptions = { input: ['a/*.svg'], config: () => ({}), baseDir: 'a' };

/* -------------------------------------------------------------------------- */
/* The returned plugin                                                        */
/* -------------------------------------------------------------------------- */

export type _Plugin = Expect<Equal<typeof stringInput, SvgSpritePlugin>>;
export type _Name = Expect<Equal<typeof stringInput.name, string>>;

export const pluginName: string = stringInput.name;

// The hooks Vite calls
stringInput.configResolved({ root: '/project', command: 'serve', logger: { error: () => {} } });
stringInput.configResolved({ root: '/project' });
stringInput.configResolved({ root: '/project', cacheDir: 'node_modules/.vite' });

// @ts-expect-error `cacheDir` must be a string
stringInput.configResolved({ root: '/project', cacheDir: 1 });
export const started: Promise<void> = stringInput.buildStart.call({});

declare const devServer: SvgSpriteDevServer;
stringInput.configureServer(devServer);

// @ts-expect-error the root of the resolved configuration is required
stringInput.configResolved({ command: 'build' });

/* -------------------------------------------------------------------------- */
/* Invalid options                                                            */
/* -------------------------------------------------------------------------- */

// @ts-expect-error `input` is required
svgSprite({ config: {} });

// @ts-expect-error `config` must be an object or a function
svgSprite({ input: 'icons/*.svg', config: 42 });

// @ts-expect-error `input` must be a string or an array of strings
svgSprite({ input: 42, config: {} });

// @ts-expect-error `baseDir` must be a string
svgSprite({ input: 'icons/*.svg', config: {}, baseDir: 1 });

/* -------------------------------------------------------------------------- */
/* buildSprite                                                                */
/* -------------------------------------------------------------------------- */

export const built = buildSprite({ root: '/project', input: 'icons/*.svg', config: { dest: 'out' } });

export type _Built = Expect<Equal<typeof built, Promise<BuildSpriteResult>>>;
export type _BuiltResult = Expect<Equal<BuildSpriteResult, { written: string[]; skipped: string[]; files: string[]; removed: string[] }>>;

export const builtWithPrevious = buildSprite({ root: '/project', input: 'icons/*.svg', config: { dest: 'out' }, previous: ['out/old.svg', '/project/out/older.svg'] });

export type _BuiltWithPrevious = Expect<Equal<typeof builtWithPrevious, Promise<BuildSpriteResult>>>;

// @ts-expect-error `previous` must be an array of strings
buildSprite({ root: '/project', input: 'icons/*.svg', config: {}, previous: 'x' });

// @ts-expect-error `root` is required
buildSprite({ input: 'icons/*.svg', config: {} });
