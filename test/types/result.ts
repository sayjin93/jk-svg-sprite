/**
 * Type tests for compile results and templating data.
 *
 * Covers acceptance criterion 8: `result.css.sprite` is a vinyl `File` without a cast,
 * optional files are `File | undefined`, `result.shapes` is `File[] | undefined`
 * and `data.css.shapes[0].name` is a `string`.
 */

import { Buffer } from 'node:buffer';
import File from 'vinyl';
import type {
  CompileData,
  CompileResult,
  ModeResult,
  TemplateData,
  TemplateShapeData
} from 'jk-svg-sprite';
import type { Equal, Expect } from './helpers.js';

declare const result: CompileResult;
declare const data: CompileData;

/* -------------------------------------------------------------------------- */
/* Criterion 8: result                                                         */
/* -------------------------------------------------------------------------- */

// `sprite` is a File, usable without a cast
export const sprite: File = result.css.sprite;
export type _Sprite = Expect<Equal<typeof result.css.sprite, File>>;
export type _SymbolSprite = Expect<Equal<typeof result.symbol.sprite, File>>;
export const spritePath: string = result.css.sprite.path;
export const spriteContents: Buffer | null = result.css.sprite.contents as Buffer | null;

// Optional files are `File | undefined`
export type _Example = Expect<Equal<typeof result.css.example, File | undefined>>;
export type _Scss = Expect<Equal<typeof result.css.scss, File | undefined>>;
export type _Css = Expect<Equal<typeof result.css.css, File | undefined>>;
export type _Less = Expect<Equal<typeof result.css.less, File | undefined>>;
export type _Styl = Expect<Equal<typeof result.css.styl, File | undefined>>;
export type _Ts = Expect<Equal<typeof result.css.ts, File | undefined>>;
export type _SymbolTs = Expect<Equal<typeof result.symbol.ts, File | undefined>>;
// Arbitrary render extensions
export type _Other = Expect<Equal<typeof result.css.sass, File | undefined>>;

// `result.<key>` is a ModeResult for any key
export type _Mode = Expect<Equal<typeof result.css, ModeResult>>;
export type _CustomKey = Expect<Equal<typeof result.anything, ModeResult>>;

// `shapes` is not a ModeResult
export type _Shapes = Expect<Equal<typeof result.shapes, File[] | undefined>>;

// Narrowing on the optional members works
if (result.css.example) {
  const example: File = result.css.example;
  example.relative.toLowerCase();
}

// Using an optional file without a check is an error
// @ts-expect-error `ts` may be undefined
result.symbol.ts.path.toLowerCase();
// @ts-expect-error `scss` may be undefined
result.css.scss.path.toLowerCase();
// @ts-expect-error `shapes` may be undefined
result.shapes.length.toFixed();
// @ts-expect-error `sprite` is a File, not a string
export const spriteAsString: string = result.css.sprite;

// Iteration over the shapes after a check
export const shapePaths: string[] = (result.shapes ?? []).map(file => file.path);

/* -------------------------------------------------------------------------- */
/* Criterion 8: data                                                           */
/* -------------------------------------------------------------------------- */

export type _ShapeName = Expect<Equal<typeof data.css.shapes[0]['name'], string>>;
export const shapeName: string = data.css.shapes[0].name;
export type _Template = Expect<Equal<typeof data.css, TemplateData>>;
export type _TemplateShape = Expect<Equal<typeof data.css.shapes[number], TemplateShapeData>>;

// Declared fields of the templating data
export type _Mode2 = Expect<Equal<typeof data.css.mode, 'css' | 'view' | 'defs' | 'symbol' | 'stack'>>;
export type _Key = Expect<Equal<typeof data.css.key, string>>;
export type _SpriteField = Expect<Equal<typeof data.css.sprite, string>>;
export type _Date = Expect<Equal<typeof data.css.date, string>>;
export type _PaddingTop = Expect<Equal<typeof data.css.padding.top, number>>;
export type _Inline = Expect<Equal<typeof data.symbol.inline, boolean | undefined>>;
export type _SpriteWidth = Expect<Equal<typeof data.css.spriteWidth, number | undefined>>;
export type _ShapeWidthInner = Expect<Equal<typeof data.css.shapes[0]['width']['inner'], number>>;
export type _ShapeMaster = Expect<Equal<typeof data.css.shapes[0]['master'], string | null>>;
export type _ShapePosition = Expect<Equal<typeof data.css.shapes[0]['position'], { absolute: { x: number; y: number; xy: string }; relative: { x: number; y: number; xy: string } } | undefined>>;

// Template lambdas
export type _JsString = Expect<Equal<typeof data.css.jsString, typeof data.css.escape>>;
export const jsStringLambda: (text: string, render: (text: string) => string) => string = data.css.jsString();

// @ts-expect-error `name` is a string, not a number
export const shapeNameAsNumber: number = data.css.shapes[0].name;
