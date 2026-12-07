/**
 * Type tests for the configuration types.
 *
 * Covers acceptance criteria 2 (named types), 3 (full realistic config),
 * 4 (rejected configs) and the config side of 5 (`shape.transform` forms).
 *
 * The package is imported by its own name: it self-resolves through `exports` under `nodenext`,
 * so this also checks the `types` condition of `package.json`.
 */

import svgSprite from 'jk-svg-sprite';
import type {
  BaseModeConfig,
  CompileCallback,
  CompileData,
  CompileResult,
  Config,
  CssModeConfig,
  DefsModeConfig,
  GetShapesCallback,
  LogLevel,
  Logger,
  ModeConfig,
  ModeName,
  ModeResult,
  Modes,
  RenderConfig,
  SVGShape,
  SVGSpriter,
  ShapeConfig,
  ShapeDimensionConfig,
  ShapeIdConfig,
  ShapeSpacingConfig,
  ShapeTransform,
  ShapeTransformCallback,
  StackModeConfig,
  SvgConfig,
  SvgTransform,
  TemplateConfig,
  TemplateData,
  TemplateShapeData
} from 'jk-svg-sprite';
import type { Equal, Expect } from './helpers.js';

/* -------------------------------------------------------------------------- */
/* Criterion 2: every named type of the contract is importable                */
/* -------------------------------------------------------------------------- */

// Each import above is used here, so a missing or renamed export fails with TS2305 at the import
// and a non-type export fails below.
export type AllNamedTypes = [
  Config,
  ShapeConfig,
  ShapeIdConfig,
  ShapeDimensionConfig,
  ShapeSpacingConfig,
  ShapeTransform,
  ShapeTransformCallback,
  SvgConfig,
  SvgTransform,
  ModeName,
  Modes,
  ModeConfig,
  BaseModeConfig,
  CssModeConfig,
  DefsModeConfig,
  StackModeConfig,
  RenderConfig,
  TemplateConfig,
  LogLevel,
  Logger,
  SVGSpriter,
  SVGShape,
  CompileResult,
  ModeResult,
  CompileData,
  TemplateData,
  TemplateShapeData,
  CompileCallback,
  GetShapesCallback
];

// Value-level facts of a few small types
export type _ModeNames = Expect<Equal<ModeName, 'css' | 'view' | 'defs' | 'symbol' | 'stack'>>;
export type _LogLevels = Expect<Equal<LogLevel, 'info' | 'verbose' | 'debug'>>;

/* -------------------------------------------------------------------------- */
/* Criterion 3: a full, realistic configuration type-checks                    */
/* -------------------------------------------------------------------------- */

const logger: Logger = {
  level: 'info',
  transports: [{ level: 'info' }],
  log: () => undefined,
  error: () => undefined,
  info: () => undefined,
  verbose: () => undefined,
  debug: () => undefined
};

export const fullConfig: Config = {
  dest: 'out',
  log: 'debug',
  shape: {
    id: {
      separator: '--',
      generator(name, file) {
        return `${this.pseudo}${this.whitespace}${name}${file.relative}`;
      },
      pseudo: '~',
      whitespace: '_'
    },
    dimension: {
      maxWidth: 2000,
      maxHeight: 2000,
      precision: 2,
      attributes: false
    },
    spacing: {
      padding: [1, 2, 3, 4],
      box: 'icon'
    },
    transform: [
      'svgo',
      { svgo: {} },
      {
        svgo: {
          plugins: [{
            name: 'preset-default',
            params: {
              overrides: {
                convertShapeToPath: false,
                moveGroupAttrsToElems: false
              }
            }
          }]
        }
      },
      { custom: (shape, spriter, callback) => {
        shape.setSVG(shape.getSVG(false));
        spriter.debug('transformed %s', shape.id);
        callback(null);
      } }
    ],
    sort: (shape1, shape2) => shape1.id.localeCompare(shape2.id),
    meta: 'meta.yaml',
    align: 'align.yaml',
    dest: 'svg'
  },
  svg: {
    xmlDeclaration: '<?xml version="1.0" encoding="utf-8"?>',
    doctypeDeclaration: false,
    namespaceIDs: true,
    namespaceIDPrefix: 'icon-',
    namespaceClassnames: false,
    dimensionAttributes: true,
    rootAttributes: { 'aria-hidden': 'true', tabindex: -1 },
    precision: 2,
    transform: [
      svg => svg.replace('<svg', '<svg data-sprite="1"'),
      svg => svg
    ]
  },
  variables: {
    now: Number(new Date()),
    png() {
      return (sprite: string, render: (text: string) => string) => render(sprite).split('.svg').join('.png');
    }
  },
  mode: {
    css: {
      dest: 'css',
      prefix: '.svg-%s',
      dimensions: '-dims',
      sprite: 'svg/sprite.css.svg',
      bust: true,
      render: {
        css: true,
        scss: { dest: '_sprite.scss', template: 'tmpl/scss.mustache' },
        less: false,
        styl: {},
        ts: { dest: 'types/icons' }
      },
      example: { template: 'tmpl/example.html', dest: 'demo.html' },
      variables: { size: 16 },
      svg: { precision: 3, transform: [svg => svg] },
      layout: 'packed',
      common: 'svg-common',
      mixin: 'svg-mixin'
    },
    view: {
      dest: 'view',
      dimensions: true,
      layout: 'diagonal',
      common: null,
      mixin: true,
      render: { css: true, ts: true },
      example: true
    },
    defs: {
      dest: 'defs',
      sprite: 'svg/sprite.defs',
      bust: false,
      inline: true,
      example: false
    },
    symbol: {
      dest: 'symbol',
      inline: false,
      render: { css: { dest: 'symbol.css' }, ts: { template: 'tmpl/ids.ts', dest: 'ids.ts' } },
      example: true
    },
    stack: {
      dest: 'stack',
      rootviewbox: false,
      example: { dest: 'stack.html' }
    },
    sprite1: {
      mode: 'css',
      layout: 'vertical'
    },
    sprite2: {
      mode: 'symbol',
      inline: true
    },
    sprite3: {
      mode: 'stack',
      rootviewbox: true
    },
    sprite4: {
      mode: 'view',
      layout: 'horizontal'
    },
    sprite5: {
      mode: 'defs'
    },
    disabled: false
  }
};

// Every documented shape/svg option is also usable on its own
export const emptyConfig: Config = {};
export const modeTrue: Config = { mode: { css: true, view: true, defs: true, symbol: true, stack: true } };

export const logValues: Config[] = [
  { log: 'info' },
  { log: 'verbose' },
  { log: 'debug' },
  { log: true },
  { log: false },
  { log: '' },
  { log: null },
  { log: logger }
];

export const modeConfigs: ModeConfig[] = [
  { mode: 'css', layout: 'packed' },
  { mode: 'view', mixin: 'm' },
  { mode: 'defs', inline: true },
  { mode: 'symbol', inline: true },
  { mode: 'stack', rootviewbox: true },
  { sprite: 'x.svg' }
];

// Contextual typing of the nested callbacks
export const idGenerator: ShapeIdConfig = {
  generator(name, file) {
    expectString(name);
    expectString(file.path);
    expectString(this.separator);
    return name;
  }
};
export const idTemplate: ShapeIdConfig = { generator: 'icon-%s' };

declare function expectString(value: string): void;

/* -------------------------------------------------------------------------- */
/* Criterion 4: rejected configurations                                        */
/* -------------------------------------------------------------------------- */

export const rejected = [
  // 4.1 unknown layout
  svgSprite({ mode: { css: {
    // @ts-expect-error 'spiral' is not a layout
    layout: 'spiral' } } }),
  // 4.2 unknown spacing.box
  svgSprite({ shape: { spacing: {
    // @ts-expect-error 'border' is not a box strategy
    box: 'border' } } }),
  // 4.3 `inline` on css mode
  svgSprite({ mode: { css: {
    // @ts-expect-error `inline` only exists on defs and symbol
    inline: true } } }),
  // 4.4 `layout` on symbol mode
  svgSprite({ mode: { symbol: {
    // @ts-expect-error `layout` only exists on css and view
    layout: 'packed' } } }),
  // 4.5 `rootviewbox` on defs mode
  svgSprite({ mode: { defs: {
    // @ts-expect-error `rootviewbox` only exists on stack
    rootviewbox: true } } }),
  // 4.6 wrong mode name on a custom key
  svgSprite({ mode: { custom: {
    // @ts-expect-error 'sprite' is not a mode name
    mode: 'sprite' } } }),
  // 4.7 log level that is not a LogLevel
  svgSprite({
    // @ts-expect-error 'warn' is not a log level
    log: 'warn' }),
  // 4.8 non-function svg.transform
  svgSprite({ svg: {
    // @ts-expect-error transform must be a function or an array of functions
    transform: 'x' } }),
  // 4.9 shape.transform must be an array
  svgSprite({ shape: {
    // @ts-expect-error transform must be an array
    transform: 'svgo' } })
];

// More negatives around the same rules, each on its own offending line
export const rejectedMore: Config[] = [
  // @ts-expect-error mode.symbol must not take stack options
  { mode: { symbol: { rootviewbox: true } } },
  // @ts-expect-error render.ts takes a boolean or a template config, not a string
  { mode: { symbol: { render: { ts: 'types/icons.ts' } } } },
  // @ts-expect-error unknown top-level option
  { destination: 'out' },
  // @ts-expect-error padding must be numbers
  { shape: { spacing: { padding: '4px' } } },
  // @ts-expect-error svg.transform entries must be functions
  { svg: { transform: ['x'] } },
  // @ts-expect-error mode value must not be a string
  { mode: { css: 'yes' } }
];

// A per-mode `svg.transform` takes the same forms as the global one: a function or an array of
// functions. It replaces the global list for that mode (an empty array turns it off).
export const perModeTransform: Config = {
  svg: { transform: svg => svg },
  mode: {
    css: { svg: { transform: (svg: string) => svg } },
    symbol: { svg: { transform: [svg => svg, (svg: string) => svg.trim()] } },
    defs: { svg: { transform: [] } },
    stack: { svg: { namespaceIDs: false } },
    myView: { mode: 'view', svg: { transform: svg => svg.trim() } }
  }
};

export const perModeTransformRejected: Config[] = [
  { mode: { symbol: { svg: {
    // @ts-expect-error per-mode svg.transform must be a function or an array of functions
    transform: 'x' } } } },
  { mode: { css: { svg: {
    // @ts-expect-error per-mode svg.transform must be a function or an array of functions
    transform: 42 } } } },
  // @ts-expect-error per-mode svg.transform entries must be functions
  { mode: { stack: { svg: { transform: ['x'] } } } }
];

/* -------------------------------------------------------------------------- */
/* Criterion 5 (config side): all documented forms of shape.transform         */
/* -------------------------------------------------------------------------- */

export const transforms: ShapeTransform[] = [
  'svgo',
  { svgo: true },
  { svgo: {} },
  {
    svgo: {
      plugins: [
        'removeDimensions',
        { name: 'preset-default', params: { overrides: { removeTitle: false, removeDesc: false } } },
        { name: 'removeAttrs', params: { attrs: '(fill|stroke)' } }
      ],
      multipass: true,
      floatPrecision: 2
    }
  },
  { custom: (shape, spriter, callback) => {
    expectShape(shape);
    expectSpriter(spriter);
    callback();
  } },
  (shape, spriter, callback) => {
    expectShape(shape);
    expectSpriter(spriter);
    callback(null);
  }
];

declare function expectShape(value: SVGShape): void;
declare function expectSpriter(value: SVGSpriter): void;

// Exact types of the callback parameters in both callback forms
export const exactParams: ShapeTransform[] = [
  (shape, spriter, callback) => {
    type _Shape = Expect<Equal<typeof shape, SVGShape>>;
    type _Spriter = Expect<Equal<typeof spriter, SVGSpriter>>;
    type _Callback = Expect<Equal<typeof callback, (error?: Error | null | false) => void>>;
    callback();
  },
  { custom: (shape, spriter, callback) => {
    type _Shape = Expect<Equal<typeof shape, SVGShape>>;
    type _Spriter = Expect<Equal<typeof spriter, SVGSpriter>>;
    type _Callback = Expect<Equal<typeof callback, (error?: Error | null | false) => void>>;
    callback(new Error('x'));
  } }
];

// The callback accepts no argument, null, an Error ...
export const callbackArgs: ShapeTransformCallback = (_shape, _spriter, callback) => {
  callback();
  callback(null);
  callback(undefined);
  callback(new Error('failed'));
  // ... or `false`, which drops the shape
  callback(false);
  // ... and rejects a string or `true`
  // @ts-expect-error a string is not an Error
  callback('failed');
  // @ts-expect-error only `false` drops the shape, `true` is not allowed
  callback(true);
};

// `shape.transform` as a whole
export const shapeTransformList: ShapeConfig = {
  transform: ['svgo', { svgo: true }, (shape, _spriter, callback) => {
    expectShape(shape);
    callback();
  }]
};
export const noTransforms: ShapeConfig = { transform: [] };

// Invalid entries
export const invalidTransforms: ShapeTransform[] = [
  // @ts-expect-error only the name 'svgo' is a string transform
  'other',
  // @ts-expect-error svgo does not take a bare boolean false
  { svgo: false },
  // @ts-expect-error a number is not a transform
  42
];

/* -------------------------------------------------------------------------- */
/* shape.transformTimeout                                                     */
/* -------------------------------------------------------------------------- */

// A number of milliseconds; `0` turns the timeout off
export const transformTimeouts: ShapeConfig[] = [
  { transformTimeout: 500 },
  { transformTimeout: 0 },
  { transform: [], transformTimeout: 30000 }
];
export const transformTimeoutInConfig: Config = { shape: { transformTimeout: 500 } };
export const transformTimeoutSpriter = svgSprite({ shape: { transformTimeout: 0 } });

// Anything but a number is rejected
export const rejectedTransformTimeouts: ShapeConfig[] = [
  // @ts-expect-error a numeric string is not a number
  { transformTimeout: '500' },
  // @ts-expect-error a boolean is not a number
  { transformTimeout: false },
  // @ts-expect-error a boolean is not a number
  { transformTimeout: true }
];
