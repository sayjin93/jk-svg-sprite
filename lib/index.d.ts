/**
 * Type declarations for jk-svg-sprite
 *
 * Hand-written to describe the runtime behaviour of lib/index.js and lib/core/**.
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import type { Buffer } from 'node:buffer';
import type { EventEmitter } from 'node:events';
import type { Document, Element } from '@xmldom/xmldom';
import type { Config as SvgoConfig } from 'svgo';
// @types/vinyl uses `export =`; this form needs neither esModuleInterop nor allowSyntheticDefaultImports
import type File = require('vinyl');

/* -------------------------------------------------------------------------- */
/* Logging                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Log level of the built-in console logger.
 */
export type LogLevel = 'info' | 'verbose' | 'debug';

/**
 * Logger-like object, e.g. a `winston` logger.
 *
 * An object is used as logger only if `level` is defined, `transports` is an array and `log` is a function.
 */
export interface Logger {
  /** Current log level. Must not be `undefined`. */
  level: string;
  /** Transports; the SVGO transform reads each `level` to decide whether to log savings. */
  transports: Array<{ level?: string }>;
  /** Generic log method. */
  log(...args: unknown[]): unknown;
  /** Log an error message. */
  error(...args: unknown[]): unknown;
  /** Log an info message. */
  info(...args: unknown[]): unknown;
  /** Log a verbose message. */
  verbose(...args: unknown[]): unknown;
  /** Log a debug message. */
  debug(...args: unknown[]): unknown;
}

/* -------------------------------------------------------------------------- */
/* Shape configuration                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Shape ID options.
 */
export interface ShapeIdConfig {
  /**
   * Separator that replaces directory separators when a nested file name is turned into a shape ID.
   * An empty string disables directory traversal (only the file name is used).
   *
   * @default '--'
   */
  separator?: string;
  /**
   * Separator between a shape name and its state in file names, e.g. `icon~hover.svg`.
   *
   * @default '~'
   */
  pseudo?: string;
  /**
   * Replacement for whitespace in file names.
   *
   * @default '_'
   */
  whitespace?: string;
  /**
   * Shape ID generator. A function receives the file path relative to the base directory
   * (including the `.svg` extension) and the vinyl file, and is called with the resolved ID options as `this`.
   * A string is used as template: `%s` is replaced by the default ID; without `%s` the string is a prefix.
   *
   * @default '%s'
   */
  generator?: string | ((this: { separator: string; pseudo: string; whitespace: string }, name: string, file: File) => string);
}

/**
 * Shape dimension options.
 */
export interface ShapeDimensionConfig {
  /**
   * Maximum shape width in pixels.
   *
   * @default 2000
   */
  maxWidth?: number;
  /**
   * Maximum shape height in pixels.
   *
   * @default 2000
   */
  maxHeight?: number;
  /**
   * Number of decimal places for dimension calculations.
   *
   * @default 2
   */
  precision?: number;
  /**
   * Keep `width` and `height` attributes on embedded shapes («defs» and «stack» mode only).
   *
   * @default false
   */
  attributes?: boolean;
}

/**
 * Shape spacing options.
 */
export interface ShapeSpacingConfig {
  /**
   * Padding around each shape in pixels: a single value for all edges or 1 to 4 values in CSS order.
   *
   * @default 0
   */
  padding?: number | number[];
  /**
   * Box sizing strategy. `'content'` adds the padding outside the shape, `'padding'` keeps shape plus
   * padding within `dimension.maxWidth`/`maxHeight`, `'icon'` uses those maxima as fixed tile size.
   *
   * @default 'content'
   */
  box?: 'content' | 'padding' | 'icon';
}

/**
 * Custom shape transformation. Must call `callback` exactly once.
 *
 * A transform that returns without having called back must do so within `shape.transformTimeout`
 * milliseconds; otherwise the shape is skipped with an error log, and a later call is ignored
 * (logged at `verbose` level).
 */
export type ShapeTransformCallback = (
  shape: SVGShape,
  spriter: SVGSpriter,
  /**
   * Call with nothing (or `null`) to continue, with an error to skip the shape and log the error,
   * or with `false` to drop the shape silently: it is left out of the sprites, logged at `verbose`
   * level only, and the remaining transforms are not run for it.
   */
  callback: (error?: Error | null | false) => void
) => void;

/**
 * Entry of `shape.transform`: the name `'svgo'`, the SVGO transform with options,
 * an object whose first function value is a custom transform, or a bare custom transform.
 */
export type ShapeTransform =
  | 'svgo'
  | { svgo: true | SvgoConfig }
  | { [name: string]: ShapeTransformCallback }
  | ShapeTransformCallback;

/**
 * Options for the individual SVG shapes.
 */
export interface ShapeConfig {
  /** Shape ID options. */
  id?: ShapeIdConfig;
  /** Shape dimension options. */
  dimension?: ShapeDimensionConfig;
  /** Shape spacing options. */
  spacing?: ShapeSpacingConfig;
  /**
   * Transformations applied in order to each shape when it is added. An empty array disables them.
   *
   * @default ['svgo']
   */
  transform?: ShapeTransform[];
  /**
   * Time in milliseconds a single transform may take to call back after it has returned. A transform
   * that has not called back by then fails: the shape is skipped with an error log. Applies to each
   * transform call separately. `0` (or any value that is not a positive number) disables the timeout.
   *
   * @default 30000
   */
  transformTimeout?: number;
  /**
   * Shape sort callback.
   *
   * @default Ascending order of shape IDs
   */
  sort?: (a: SVGShape, b: SVGShape) => number;
  /** Path to a YAML file with title and description meta data per shape. */
  meta?: string;
  /** Path to a YAML file with alignment data for «vertical» and «horizontal» layouts. */
  align?: string;
  /**
   * Output directory for the intermediate shape SVGs, relative to the main `dest`.
   * If set, compile results carry a `shapes` list.
   */
  dest?: string;
}

/* -------------------------------------------------------------------------- */
/* Sprite SVG configuration                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Post-processing callback for a sprite's SVG source. A falsy return value yields an empty string.
 */
export type SvgTransform = (svg: string) => string;

/**
 * Options for the sprite SVG documents.
 */
export interface SvgConfig {
  /**
   * XML declaration. `true` uses the first declaration found in the shapes, a string is used verbatim.
   *
   * @default true
   */
  xmlDeclaration?: boolean | string;
  /**
   * DOCTYPE declaration. `true` uses the first declaration found in the shapes, a string is used verbatim.
   *
   * @default true
   */
  doctypeDeclaration?: boolean | string;
  /**
   * Prefix all IDs in the shapes with a unique namespace to avoid clashes.
   *
   * @default true
   */
  namespaceIDs?: boolean;
  /**
   * Custom string prepended to the generated ID namespaces.
   *
   * @default ''
   */
  namespaceIDPrefix?: string;
  /**
   * Prefix all CSS class names in the shapes with a unique namespace to avoid clashes.
   *
   * @default true
   */
  namespaceClassnames?: boolean;
  /**
   * Set `width` and `height` attributes on the sprite's root `<svg>` element where applicable.
   *
   * @default true
   */
  dimensionAttributes?: boolean;
  /**
   * Additional attributes for the sprite's root `<svg>` element. Calculated attributes such as `viewBox` take precedence.
   *
   * @default {}
   */
  rootAttributes?: Record<string, string | number>;
  /**
   * Decimal places for CSS positioning values; `-1` means full precision.
   *
   * @default -1
   */
  precision?: number;
  /** Post-processing callback or list of callbacks applied to each sprite's SVG source. */
  transform?: SvgTransform | SvgTransform[];
}

/* -------------------------------------------------------------------------- */
/* Mode configuration                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Output mode name.
 */
export type ModeName = 'css' | 'view' | 'defs' | 'symbol' | 'stack';

/**
 * Template rendering configuration.
 */
export interface TemplateConfig {
  /** Mustache template path, relative to the current working directory. */
  template?: string;
  /** Output file path, relative to the mode's `dest` directory. */
  dest?: string;
}

/**
 * Stylesheet rendering configurations, keyed by file extension.
 * `true` uses the bundled template and default destination; `false` disables the entry.
 */
export interface RenderConfig {
  /** CSS stylesheet. */
  css?: boolean | TemplateConfig;
  /** Sass (SCSS) stylesheet. */
  scss?: boolean | TemplateConfig;
  /** Less stylesheet. */
  less?: boolean | TemplateConfig;
  /** Stylus stylesheet. */
  styl?: boolean | TemplateConfig;
  /** TypeScript module exporting the shape IDs as a `const` array and a union type. */
  ts?: boolean | TemplateConfig;
  /** Any other extension; requires a custom `template`, as only the five above are bundled. */
  [extension: string]: boolean | TemplateConfig | undefined;
}

/**
 * Options common to all output modes. Defaults are listed per mode where they differ.
 */
export interface BaseModeConfig {
  /**
   * Output mode. Required when the key in `mode` is not a mode name.
   *
   * @default The key in `mode`
   */
  mode?: ModeName;
  /**
   * Base directory for the sprite and stylesheets, relative to the main `dest`.
   *
   * @default The mode name, e.g. 'css'
   */
  dest?: string;
  /**
   * CSS selector prefix; `%s` is replaced by the shape ID and is appended if missing. Write `%%` for a literal `%`.
   *
   * @default '.svg-%s'
   */
  prefix?: string;
  /**
   * Suffix (or `%s` template based on `prefix`) for separate dimension CSS rules.
   * `true` puts dimensions into each shape rule («css» and «view» only); other modes ignore non-string values.
   *
   * @default '-dims'
   */
  dimensions?: string | boolean;
  /**
   * Sprite file path, relative to `dest`. `.svg` is appended if the name has no extension.
   *
   * @default 'svg/sprite.<mode>.svg'
   */
  sprite?: string;
  /**
   * Add a content hash to the sprite file name.
   *
   * @default true for «css» and «view», false otherwise
   */
  bust?: boolean;
  /**
   * Stylesheet rendering configurations, keyed by file extension.
   *
   * @default {}
   */
  render?: RenderConfig;
  /**
   * HTML example document. `true` uses the bundled template and writes `sprite.<key>.html`.
   *
   * @default false
   */
  example?: boolean | TemplateConfig;
  /** Templating variables for this mode only, merged over the global `variables`. */
  variables?: Record<string, unknown>;
  /**
   * Sprite SVG options for this mode, merged over the global `svg` options.
   * A `transform` given here replaces the global `svg.transform` list for this mode
   * entirely (an empty array disables it); without one the mode uses the global list.
   */
  svg?: SvgConfig;
}

/**
 * Options for the «css» and «view» modes.
 */
export interface CssModeConfig extends BaseModeConfig {
  /** Output mode. */
  mode?: 'css' | 'view';
  /**
   * Arrangement of the shapes within the sprite.
   *
   * @default 'packed'
   */
  layout?: 'vertical' | 'horizontal' | 'diagonal' | 'packed';
  /**
   * Selector name of a common CSS rule holding the shared `background` properties.
   *
   * @default null
   */
  common?: string | null;
  /**
   * Mixin name for preprocessor stylesheets. `true` uses the `common` name.
   *
   * @default null
   */
  mixin?: string | boolean | null;
}

/**
 * Options for the «defs» and «symbol» modes.
 */
export interface DefsModeConfig extends BaseModeConfig {
  /** Output mode. */
  mode?: 'defs' | 'symbol';
  /**
   * Prepare the sprite for inline embedding into HTML (no namespace declarations, hidden root element).
   *
   * @default false
   */
  inline?: boolean;
}

/**
 * Options for the «stack» mode.
 */
export interface StackModeConfig extends BaseModeConfig {
  /** Output mode. */
  mode?: 'stack';
  /**
   * Set a `viewBox` on the root element spanning the largest shape.
   *
   * @default true
   */
  rootviewbox?: boolean;
}

/**
 * Options for any output mode.
 */
export type ModeConfig = CssModeConfig | DefsModeConfig | StackModeConfig;

/**
 * Output modes, keyed by result key. `true` enables a mode with default options; `false` disables it.
 * Custom keys need a `mode` property, otherwise they are ignored at runtime.
 */
export interface Modes {
  /** «css» sprite: shapes as CSS background images. */
  css?: boolean | CssModeConfig;
  /** «view» sprite: «css» sprite with `<view>` elements per shape. */
  view?: boolean | CssModeConfig;
  /** «defs» sprite: shapes inside a `<defs>` element. */
  defs?: boolean | DefsModeConfig;
  /** «symbol» sprite: shapes as `<symbol>` elements. */
  symbol?: boolean | DefsModeConfig;
  /** «stack» sprite: shapes shown one at a time via `:target`. */
  stack?: boolean | StackModeConfig;
  /** Additional sprite under a custom key. */
  [key: string]: boolean | ModeConfig | undefined;
}

/* -------------------------------------------------------------------------- */
/* Main configuration                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Main spriter configuration. All properties are optional.
 */
export interface Config {
  /**
   * Main output directory, used to resolve relative paths. No files are written by the spriter itself.
   *
   * @default '.'
   */
  dest?: string;
  /**
   * Log level of the built-in console logger, or a logger-like object. Other truthy values mean `'info'`,
   * falsy values disable logging.
   *
   * @default Logging disabled
   */
  log?: LogLevel | Logger | boolean | '' | null;
  /** Options for the individual SVG shapes. */
  shape?: ShapeConfig;
  /** Options for the sprite SVG documents. */
  svg?: SvgConfig;
  /** Output modes. */
  mode?: Modes;
  /** Global Mustache templating variables (values or Mustache lambdas). */
  variables?: Record<string, unknown>;
}

/* -------------------------------------------------------------------------- */
/* Resolved configuration (runtime state of `spriter.config`)                 */
/* -------------------------------------------------------------------------- */

/** Padding per edge in pixels. */
interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Meta data for one shape, as read from the `shape.meta` YAML file. */
interface ShapeMeta {
  title?: unknown;
  description?: unknown;
}

/** Shape options after normalisation by the spriter. */
interface ResolvedShapeConfig {
  /** Shape ID options as given. */
  id?: ShapeIdConfig;
  /** Shape dimension options as given. */
  dimension?: ShapeDimensionConfig;
  /** Spacing with the padding expanded to all four edges. */
  spacing: { padding: Padding; box?: 'content' | 'padding' | 'icon' };
  /** Normalised transforms as `[name, options or callback]` pairs. */
  transform: Array<[name: string, options: object]>;
  /** Transform timeout in whole milliseconds; `0` if disabled. */
  transformTimeout: number;
  /** Shape sort callback. */
  sort: (a: SVGShape, b: SVGShape) => number;
  /** Meta data keyed by shape ID or file name. */
  meta: Record<string, ShapeMeta>;
  /** Alignment data keyed by shape ID or file name, then by template. */
  align: Record<string, Record<string, number>>;
  /** Absolute intermediate shape directory, or `null`. */
  dest: string | null;
}

/** Sprite SVG options after normalisation by the spriter. */
interface ResolvedSvgConfig extends Required<Omit<SvgConfig, 'transform'>> {
  /** Post-processing callbacks. */
  transform: SvgTransform[];
}

/** Configuration as held by a spriter instance (`spriter.config`). */
interface ResolvedConfig {
  /** Logger in use. */
  log: Logger;
  /** Absolute main output directory. */
  dest: string;
  /** Normalised shape options. */
  shape: ResolvedShapeConfig;
  /** Normalised sprite SVG options. */
  svg: ResolvedSvgConfig;
  /** Enabled modes; every entry has its `mode` set. */
  mode: { [key: string]: ModeConfig };
  /** Global templating variables. */
  variables: Record<string, unknown>;
  /** Pick the enabled, known modes out of a mode map. */
  filter(modes?: Modes): { [key: string]: ModeConfig };
}

/** Shape options as held by a shape instance (`shape.config`), merged over the defaults. */
interface ShapeInstanceConfig extends Omit<ResolvedShapeConfig, 'id' | 'dimension' | 'spacing'> {
  /** Shape ID options with defaults applied; `generator` is always a function. */
  id: {
    separator: string;
    pseudo: string;
    whitespace: string;
    generator: (this: { separator: string; pseudo: string; whitespace: string }, name: string, file: File) => string;
  };
  /** Shape dimension options with defaults applied. */
  dimension: Required<ShapeDimensionConfig>;
  /** Spacing with defaults applied. */
  spacing: { padding: Padding; box: 'content' | 'padding' | 'icon' };
}

/* -------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * A single SVG shape. Passed to custom transforms and sort callbacks; not exported at runtime.
 */
export interface SVGShape {
  /** Default SVG namespace URI. */
  readonly DEFAULT_SVG_NAMESPACE: string;
  /** XLink namespace URI. */
  readonly XLINK_NAMESPACE: string;
  /** Source vinyl file. */
  source: File;
  /** Spriter instance the shape belongs to. */
  spriter: SVGSpriter;
  /** SVG source: `current` is the latest source, `ready` the serialised state after `complement()`. */
  svg: { current: string; ready: string | null };
  /** File path relative to the base directory. */
  name: string;
  /** Shape options merged over the defaults. */
  config: ShapeInstanceConfig;
  /** Shape ID. */
  id: string;
  /** Shape ID without the state part. */
  base: string;
  /** State part of the ID (e.g. `'hover'`), or `null`. */
  state: string | null;
  /** Master shape if this is a displaced copy, otherwise `null`. */
  master: SVGShape | null;
  /** Number of displaced copies of this shape. */
  copies: number;
  /** Meta data from the `shape.meta` file (`title`, `description`), as parsed from YAML. */
  meta: ShapeMeta;
  /** Alignment as `[template, value]` pairs; a single value after `distribute()`. */
  align: Array<[template: string, value: number]> | number;
  /**
   * Parsed SVG document. Custom transforms may edit it in place; `svg.current` is refreshed
   * from it after each custom transform. Edits made after the transforms have finished can be
   * lost, and the root `width`, `height` and `viewBox` should be changed with `setDimensions()`
   * and `setViewbox()`.
   */
  dom: Document;
  /** Width in pixels, or `false` if unknown. */
  width: number | false;
  /** Height in pixels, or `false` if unknown. */
  height: number | false;
  /** View box as `[x, y, width, height]`, or `false` if not set. */
  viewBox: number[] | false;
  /** Direct `<title>` child of the root element, or `null`. */
  title: Element | null;
  /** Direct `<desc>` child of the root element, or `null`. */
  description: Element | null;
  /** XML declaration of the source, or a default UTF-8 declaration. */
  xmlDeclaration: string;
  /** DOCTYPE declaration of the source, or an empty string. */
  doctypeDeclaration: string;
  /** Returns `'[object SVGShape]'`. */
  toString(): string;
  /**
   * Serialise the shape.
   *
   * @param inline - Strip namespace declarations redundant inside a sprite; omits XML and DOCTYPE declarations.
   * @param transform - Called with a copy of the root element (a `<use>` element for displaced copies) before serialisation.
   * @param rootTransform - Promise that `transform` only changes the root element itself, which avoids a deep copy.
   */
  getSVG(inline: boolean, transform?: (root: Element) => void, rootTransform?: boolean): string;
  /**
   * Replace the SVG source and re-parse it.
   *
   * @throws Error if the source is not valid SVG.
   */
  setSVG(svg: string): this;
  /** Current width and height. */
  getDimensions(): { width: number | false; height: number | false };
  /** Set width and height (rounded, at least 0) on the shape and its root element. */
  setDimensions(width: number | string, height: number | string): this;
  /** Return the view box, creating it from the given or current dimensions if missing. */
  getViewbox(width?: number, height?: number): number[];
  /** Set the view box from an array (padded with zeros to four values). */
  setViewbox(viewBox: number[]): number[];
  /** Set the view box from four values. */
  setViewbox(x: number, y: number, width: number, height: number): number[];
  /** Add dimensions, padding and meta data, then store the result in `svg.ready`. */
  complement(callback: (error: Error | null, shape: SVGShape) => void): void;
  /**
   * Prefix IDs and class names with a namespace, as configured in `svg`. Does nothing if the shape is already namespaced.
   *
   * @param ns - Namespace prepended to IDs (after `namespaceIDPrefix`) and class names.
   * @param svgConfig - Options overriding the global `svg` ones (e.g. a mode's `svg` options); a missing or `undefined` option falls back to the global value.
   * @throws Error if called before `complement()`.
   */
  setNamespace(ns: string, svgConfig?: Pick<SvgConfig, 'namespaceIDs' | 'namespaceClassnames' | 'namespaceIDPrefix'>): void;
  /** Undo `setNamespace()`: a namespaced shape is re-parsed from `svg.ready` and its recorded namespace is forgotten. */
  resetNamespace(): void;
  /** Split the shape into one copy per alignment; returns this shape followed by its copies. */
  distribute(): SVGShape[];
}

/* -------------------------------------------------------------------------- */
/* Compilation results                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Files produced for one output mode.
 */
export interface ModeResult {
  /** The SVG sprite. */
  sprite: File;
  /** HTML example document, if `example` is enabled. */
  example?: File;
  /** CSS stylesheet, if rendered. */
  css?: File;
  /** Sass (SCSS) stylesheet, if rendered. */
  scss?: File;
  /** Less stylesheet, if rendered. */
  less?: File;
  /** Stylus stylesheet, if rendered. */
  styl?: File;
  /** TypeScript module with the shape IDs, if rendered. */
  ts?: File;
  /** Stylesheet for any other configured render extension. */
  [extension: string]: File | undefined;
}

/**
 * Files produced by a compile run, keyed by the mode key, plus `shapes` when `shape.dest` is set.
 *
 * Declared as an intersection so that `result.<key>` reads as `ModeResult` and `result.shapes` as `File[] | undefined`.
 */
export type CompileResult = { [modeKey: string]: ModeResult } & {
  /** Intermediate shape SVGs; present only if `shape.dest` is set. */
  shapes?: File[];
};

/**
 * CSS selector entry in the templating data.
 */
interface TemplateSelector {
  /** Selector with escaped special characters. */
  expression: string;
  /** Unescaped selector. */
  raw: string;
  /** First entry of the list. */
  first: boolean;
  /** Last entry of the list. */
  last: boolean;
}

/**
 * Position of a shape within the sprite.
 */
interface TemplatePosition {
  /** Horizontal position. */
  x: number;
  /** Vertical position. */
  y: number;
  /** Both positions as CSS value. */
  xy: string;
}

/**
 * Mustache lambda as provided to templates.
 */
type TemplateLambda<T> = () => (text: string, render: (text: string) => string) => T;

/**
 * Templating data for a single shape.
 */
export interface TemplateShapeData {
  /** Shape ID, including the state. */
  name: string;
  /** Shape ID without the state. */
  base: string;
  /** ID of the master shape for displaced copies, otherwise `null`. */
  master: string | null;
  /** Width in pixels, without (`inner`) and with (`outer`) padding. */
  width: { inner: number; outer: number };
  /** Height in pixels, without (`inner`) and with (`outer`) padding. */
  height: { inner: number; outer: number };
  /** First shape of the sprite. */
  first: boolean;
  /** Last shape of the sprite. */
  last: boolean;
  /** Formatted source file size, or `null` if it was not calculated. */
  fileSize: string | null;
  /** Inline SVG of the shape. */
  svg: string;
  /** CSS selectors: `shape` in «css» and «view» only; `dimensions` unless `dimensions` is `true`. */
  selector: { shape?: TemplateSelector[]; dimensions?: TemplateSelector[] };
  /** Absolute (pixels) and relative (percent) position («css» and «view» only). */
  position?: { absolute: TemplatePosition; relative: TemplatePosition };
  /** Dimension rule strategy («css» and «view» only). */
  dimensions?: { inline: boolean; extra: boolean };
}

/**
 * Templating data for one sprite, as passed to Mustache. User `variables` are merged in.
 */
export interface TemplateData {
  /** Output mode. */
  mode: ModeName;
  /** Result key. */
  key: string;
  /** Path from the stylesheet directory to the sprite. */
  sprite: string;
  /** Path from the example document to the sprite, if `example` is enabled. */
  example?: string;
  /** Shape padding in pixels. */
  padding: Padding;
  /** Shapes in the sprite. */
  shapes: TemplateShapeData[];
  /** Generation date as GMT string. */
  date: string;
  /** Lambda returning the negated number. */
  invert: TemplateLambda<number>;
  /** Lambda returning the last class name of a selector without the leading dot. */
  classname: TemplateLambda<string>;
  /** Lambda doubling backslashes. */
  escape: TemplateLambda<string>;
  /** Lambda encoding `#` as `%23`. */
  encodeHashSign: TemplateLambda<string>;
  /** Lambda returning the text as a double-quoted JavaScript (JSON) string literal. */
  jsString: TemplateLambda<string>;
  /** A `common` selector name is set («css» and «view» only). */
  hasCommon?: boolean;
  /** The `common` selector name («css» and «view» only). */
  common?: string | null;
  /** The `common` name, or `'svg-common'` («css» and «view» only). */
  commonName?: string;
  /** A mixin name is set («css» and «view» only). */
  hasMixin?: boolean;
  /** Mixin name («css» and «view» only). */
  mixinName?: string | null;
  /** Dimension rules are rendered («css» and «view» only). */
  includeDimensions?: boolean;
  /** Sprite width in pixels («css» and «view» only). */
  spriteWidth?: number;
  /** Sprite height in pixels («css» and «view» only). */
  spriteHeight?: number;
  /** Sprite is prepared for inline embedding («defs», «symbol» and «stack» only). */
  inline?: boolean;
  /** User templating variables. */
  [variable: string]: unknown;
}

/**
 * Templating data of a compile run, keyed by mode key.
 */
export interface CompileData {
  /** Templating data for the sprite under this key. */
  [modeKey: string]: TemplateData;
}

/**
 * Callback of `compile()`.
 */
export type CompileCallback = (error: Error | null, result: CompileResult, data: CompileData) => void;

/**
 * Callback of `getShapes()`.
 */
export type GetShapesCallback = (error: null, shapes: File[]) => void;

/* -------------------------------------------------------------------------- */
/* Spriter                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Spriter instance. Emits `'compiled'` after each compile run.
 */
export interface SVGSpriter extends EventEmitter {
  /** Normalised configuration. */
  config: ResolvedConfig;
  /**
   * Add a shape from a vinyl file.
   *
   * @throws Error if the argument is invalid.
   */
  add(file: File): this;
  /**
   * Add a shape from an absolute path, the path part relative to the base directory and the SVG source.
   * An empty `name` uses the base name of `file`.
   *
   * @throws Error if the arguments are invalid.
   */
  add(file: string, name: string | null | undefined, svg: string | Buffer): this;
  /** Compile the modes from the main configuration. */
  compile(callback: CompileCallback): void;
  /** Compile the given modes (or the configured ones if `undefined`). */
  compile(modes: Modes | undefined, callback: CompileCallback): void;
  /** Compile without a callback; a compile error is thrown instead of being passed on. Listen for `'compiled'` to know when it is done. */
  compile(modes?: Modes): void;
  /** Compile the given modes (or the configured ones). Rejects on error. */
  compileAsync(modes?: Modes): Promise<{ result: CompileResult; data: CompileData }>;
  /** Get the intermediate shape SVGs as vinyl files under `dest`, once all added shapes are processed. */
  getShapes(dest: string, callback: GetShapesCallback): void;
  /** Log an info message. */
  info(...args: unknown[]): void;
  /** Log a verbose message. */
  verbose(...args: unknown[]): void;
  /** Log a debug message. */
  debug(...args: unknown[]): void;
  /** Log an error message. */
  error(...args: unknown[]): void;
}

/**
 * Create a spriter instance. Can be called with or without `new`.
 */
declare const svgSprite: {
  (config?: Config): SVGSpriter;
  new (config?: Config): SVGSpriter;
};

export default svgSprite;

export {};
