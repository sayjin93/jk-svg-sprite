/**
 * Type tests for the default export and the `SVGSpriter` instance API.
 *
 * Covers acceptance criteria 1 (default export), 6 (`add`), 7 (`compile`, `compileAsync`),
 * 9 (`getShapes`) and 11 (`EventEmitter`).
 */

import { Buffer } from 'node:buffer';
import type { EventEmitter } from 'node:events';
import File from 'vinyl';
import svgSprite from 'jk-svg-sprite';
import type { CompileData, CompileResult, Modes, SVGSpriter } from 'jk-svg-sprite';
import type { Equal, Expect } from './helpers.js';

declare const spriter: SVGSpriter;

/* -------------------------------------------------------------------------- */
/* Criterion 1: default export, with and without `new`, with and without config */
/* -------------------------------------------------------------------------- */

export const called = svgSprite();
export const calledWithConfig = svgSprite({ dest: 'out', log: false });
export const constructed = new svgSprite();
export const constructedWithConfig = new svgSprite({ dest: 'out', mode: { css: true } });

export type _Called = Expect<Equal<typeof called, SVGSpriter>>;
export type _CalledWithConfig = Expect<Equal<typeof calledWithConfig, SVGSpriter>>;
export type _Constructed = Expect<Equal<typeof constructed, SVGSpriter>>;
export type _ConstructedWithConfig = Expect<Equal<typeof constructedWithConfig, SVGSpriter>>;

// A config that is not an object is rejected (with and without `new`)
// @ts-expect-error a string is not a configuration
svgSprite('out');
// @ts-expect-error a string is not a configuration
new svgSprite('out');

/* -------------------------------------------------------------------------- */
/* Criterion 6: add                                                           */
/* -------------------------------------------------------------------------- */

const vinylFile = new File({ path: '/abs/icons/a.svg', base: '/abs/icons', contents: Buffer.from('<svg/>') });

// Accepted forms
spriter.add(vinylFile);
spriter.add('/abs/icons/a.svg', 'a.svg', '<svg/>');
spriter.add('/abs/icons/a.svg', null, Buffer.from('<svg/>'));
spriter.add('/abs/icons/a.svg', undefined, '<svg/>');
spriter.add('/abs/icons/a.svg', 'a.svg', Buffer.from('<svg/>'));

// Rejected forms, one offending call per line
// @ts-expect-error a number is not a file
spriter.add(42);
// @ts-expect-error a path alone is not enough
spriter.add('/abs/icons/a.svg');
// @ts-expect-error the SVG source is missing
spriter.add('/abs/icons/a.svg', 'a.svg');
// @ts-expect-error the SVG source must be a string or Buffer
spriter.add('/abs/icons/a.svg', 'a.svg', 42);
// @ts-expect-error no arguments
spriter.add();

// Chainable: the return type is the spriter itself, for both overloads
export const chained = spriter.add(vinylFile).add('/abs/icons/b.svg', 'b.svg', '<svg/>').add(vinylFile);
export type _Chained = Expect<Equal<typeof chained, SVGSpriter>>;
export const chainedFromString = spriter.add('/abs/icons/b.svg', 'b.svg', '<svg/>');
export type _ChainedFromString = Expect<Equal<typeof chainedFromString, SVGSpriter>>;

/* -------------------------------------------------------------------------- */
/* Criterion 7: compile and compileAsync                                       */
/* -------------------------------------------------------------------------- */

const modes: Modes = { css: true, symbol: { inline: true } };

// All four call forms type-check
spriter.compile((error, result, data) => {
  type _Error = Expect<Equal<typeof error, Error | null>>;
  type _Result = Expect<Equal<typeof result, CompileResult>>;
  type _Data = Expect<Equal<typeof data, CompileData>>;
});
spriter.compile(modes, (error, result, data) => {
  type _Error = Expect<Equal<typeof error, Error | null>>;
  type _Result = Expect<Equal<typeof result, CompileResult>>;
  type _Data = Expect<Equal<typeof data, CompileData>>;
});
spriter.compile(undefined, (error, result, data) => {
  type _Error = Expect<Equal<typeof error, Error | null>>;
  type _Result = Expect<Equal<typeof result, CompileResult>>;
  type _Data = Expect<Equal<typeof data, CompileData>>;
});
spriter.compile(modes);
spriter.compile();

// A callback may take fewer parameters
spriter.compile(() => undefined);
spriter.compile(modes, error => {
  if (error) {
    throw error;
  }
});

// Return type is void for every form
export const compileReturn1 = spriter.compile(() => undefined);
export const compileReturn2 = spriter.compile(modes, () => undefined);
export const compileReturn3 = spriter.compile(modes);
export const compileReturn4 = spriter.compile();
export type _CompileReturn1 = Expect<Equal<typeof compileReturn1, void>>;
export type _CompileReturn2 = Expect<Equal<typeof compileReturn2, void>>;
export type _CompileReturn3 = Expect<Equal<typeof compileReturn3, void>>;
export type _CompileReturn4 = Expect<Equal<typeof compileReturn4, void>>;

// Negative cases
// @ts-expect-error a string is neither modes nor a callback
spriter.compile('css');
// @ts-expect-error the callback's first parameter is an Error | null, not a string
spriter.compile((error: string) => undefined);
// @ts-expect-error unknown mode option
spriter.compile({ css: { layout: 'spiral' } });

// compileAsync resolves to { result, data }
export const asyncDefault = spriter.compileAsync();
export const asyncWithModes = spriter.compileAsync(modes);
export const asyncUndefined = spriter.compileAsync(undefined);
export type _AsyncDefault = Expect<Equal<Awaited<typeof asyncDefault>, { result: CompileResult; data: CompileData }>>;
export type _AsyncWithModes = Expect<Equal<Awaited<typeof asyncWithModes>, { result: CompileResult; data: CompileData }>>;
export type _AsyncIsPromise = Expect<Equal<typeof asyncDefault, Promise<{ result: CompileResult; data: CompileData }>>>;

export async function useAsync(): Promise<string> {
  const { result, data } = await spriter.compileAsync({ css: true });
  type _Result = Expect<Equal<typeof result, CompileResult>>;
  type _Data = Expect<Equal<typeof data, CompileData>>;
  return result.css.sprite.path + data.css.sprite;
}

// @ts-expect-error compileAsync takes no callback
spriter.compileAsync(() => undefined);

/* -------------------------------------------------------------------------- */
/* Criterion 9: getShapes                                                      */
/* -------------------------------------------------------------------------- */

spriter.getShapes('svg', (error, shapes) => {
  type _Error = Expect<Equal<typeof error, null>>;
  type _Shapes = Expect<Equal<typeof shapes, File[]>>;
  const first: File = shapes[0];
  first.relative.toUpperCase();
});

// @ts-expect-error getShapes needs a callback
spriter.getShapes('svg');
// @ts-expect-error getShapesAsync does not exist
spriter.getShapesAsync('svg');
// @ts-expect-error `getShapesAsync` must not be on the type at all
export const getShapesAsyncMember = spriter.getShapesAsync;
export type _NoGetShapesAsync = Expect<Equal<'getShapesAsync' extends keyof SVGSpriter ? true : false, false>>;

/* -------------------------------------------------------------------------- */
/* Criterion 11: SVGSpriter is an EventEmitter                                 */
/* -------------------------------------------------------------------------- */

spriter.on('compiled', () => undefined);
spriter.once('compiled', () => undefined);
spriter.emit('compiled');
export const asEmitter: EventEmitter = spriter;
export type _IsEmitter = Expect<Equal<SVGSpriter extends EventEmitter ? true : false, true>>;
// The chainable return of `on` keeps the spriter type
export const afterOn = spriter.on('compiled', () => undefined);
export type _AfterOn = Expect<Equal<typeof afterOn, SVGSpriter>>;

// Logging helpers
spriter.info('Created %d files', 3);
spriter.verbose('verbose');
spriter.debug('debug');
spriter.error('error', new Error('x'));
