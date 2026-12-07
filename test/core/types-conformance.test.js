/**
 * Pins the runtime facts asserted by `lib/index.d.ts`.
 *
 * The type tests in `test/types/` only prove that the declarations are consistent with themselves.
 * These tests run real spriters against fixture SVGs, so a code change that invalidates a declared
 * type (a renamed key, a new optional result file, a different default) fails here.
 *
 * The numbers in the descriptions refer to the acceptance criteria of the typings task:
 * 12 default export, 13 results and templating data, 14 compile/add call forms, 15 custom transforms,
 * 16 `log` values, 17 mode normalisation.
 */

import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
import File from 'vinyl';
import SVGSpriter from '../../lib/index.js';
import { addFixtureFiles } from '../helpers/add-files.js';
import { paths } from '../helpers/constants.js';

const cwdCss = path.join(paths.fixtures, 'svg/css');
const cwdSingle = path.join(paths.fixtures, 'svg/single');
const cwdWithoutDims = path.join(paths.fixtures, 'svg/special/without-dims');
const cssFiles = ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg'];
const singleFiles = ['weather-clear.svg', 'weather-storm.svg', 'weather-storm~hover.svg'];
const withoutDimsFiles = ['32x32.svg'];
const SVG_SOURCE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>';

/**
 * Whether a value is a vinyl file with Buffer contents
 *
 * @param {any} file    Value
 * @returns {boolean}   Result
 */
const isBufferFile = file => File.isVinyl(file) && Buffer.isBuffer(file.contents);

/**
 * Run the callback-style `compile()` and wait for its callback
 *
 * @param {object} spriter      Spriter
 * @param {Array} args          Arguments before the callback
 * @returns {Promise<{returned: any, args: Array}>}  Return value of `compile()` and the callback arguments
 */
const compileWithCallback = async(spriter, ...args) => {
  let resolveArgs;
  const called = new Promise(resolve => {
    resolveArgs = resolve;
  });
  // The callback may run before `compile()` has returned, hence the separate promise
  const returned = spriter.compile(...args, (...callbackArgs) => {
    resolveArgs(callbackArgs);
  });

  return { returned, args: await called };
};

describe('types conformance: default export (12)', () => {
  it.each`
    form                            | create
    ${'without new, no config'}     | ${() => SVGSpriter()}
    ${'without new, with config'}   | ${() => SVGSpriter({ dest: 'out' })}
    ${'with new, no config'}        | ${() => new SVGSpriter()}
    ${'with new, with config'}      | ${() => new SVGSpriter({ dest: 'out' })}
  `('12: called $form returns a spriter with the declared methods', ({ create }) => {
    expect.hasAssertions();

    const spriter = create();

    expect(spriter).toBeInstanceOf(Object);

    for (const method of ['add', 'compile', 'compileAsync', 'getShapes', 'on', 'once', 'emit', 'info', 'verbose', 'debug', 'error']) {
      expect(typeof spriter[method], method).toBe('function');
    }

    expect('getShapesAsync' in spriter).toBe(false);
    expect(spriter.getShapesAsync).toBeUndefined();
  });

  it('12/11: the spriter is an EventEmitter that emits "compiled" after a compile run', async() => {
    expect.hasAssertions();

    const spriter = new SVGSpriter();
    const onCompiled = vi.fn();
    spriter.on('compiled', onCompiled);
    spriter.add(path.join(cwdSingle, 'weather-clear.svg'), 'weather-clear.svg', SVG_SOURCE);

    await compileWithCallback(spriter, { symbol: true });

    expect(spriter).toBeInstanceOf(EventEmitter);
    expect(onCompiled).toHaveBeenCalledTimes(1);
  });
});

describe('types conformance: results and templating data (13)', () => {
  let result;
  let data;
  let withoutDest;

  beforeAll(async() => {
    const spriter = new SVGSpriter({
      dest: path.join(paths.tmp, 'types-conformance'),
      shape: { dest: 'svg' },
      mode: {
        css: { render: { css: true, scss: true }, example: true },
        symbol: true
      }
    });
    addFixtureFiles(spriter, cssFiles, cwdCss);

    ({ result, data } = await spriter.compileAsync());

    // The same shapes without `shape.dest`
    const spriterWithoutDest = new SVGSpriter({ mode: { symbol: true } });
    addFixtureFiles(spriterWithoutDest, cssFiles, cwdCss);
    withoutDest = (await spriterWithoutDest.compileAsync()).result;
  });

  it('13: result.<mode> files are vinyl files with Buffer contents', () => {
    expect.hasAssertions();

    expect(Object.keys(result.css).sort()).toStrictEqual(['css', 'example', 'scss', 'sprite']);
    expect(Object.keys(result.symbol)).toStrictEqual(['sprite']);

    for (const file of [result.css.sprite, result.css.css, result.css.scss, result.css.example, result.symbol.sprite]) {
      expect(isBufferFile(file), file && file.path).toBe(true);
    }
  });

  it('13: optional result files are absent (undefined) when not configured', () => {
    expect.hasAssertions();

    expect(result.symbol.example).toBeUndefined();
    expect(result.symbol.css).toBeUndefined();
    expect(result.css.less).toBeUndefined();
    expect(result.css.styl).toBeUndefined();
  });

  it('13: result.shapes is an array of vinyl files if shape.dest is set', () => {
    expect.hasAssertions();

    expect(Array.isArray(result.shapes)).toBe(true);
    expect(result.shapes).toHaveLength(cssFiles.length);

    for (const file of result.shapes) {
      expect(isBufferFile(file), file.path).toBe(true);
    }
  });

  it('13: result.shapes is undefined without shape.dest', () => {
    expect.hasAssertions();

    expect(withoutDest.shapes).toBeUndefined();
    expect('shapes' in withoutDest).toBe(false);
    expect(Object.keys(withoutDest)).toStrictEqual(['symbol']);
  });

  it('13: data.css has the declared keys with the declared primitive types', () => {
    expect.hasAssertions();

    const css = data.css;

    expect(css.mode).toBe('css');
    expect(css.key).toBe('css');
    expect(typeof css.sprite).toBe('string');
    // `example` is the path from the example document to the sprite, set because `example` is enabled
    expect(typeof css.example).toBe('string');
    expect(typeof css.date).toBe('string');

    for (const edge of ['top', 'right', 'bottom', 'left']) {
      expect(typeof css.padding[edge], `padding.${edge}`).toBe('number');
    }

    for (const fn of ['invert', 'classname', 'escape', 'encodeHashSign', 'jsString']) {
      expect(typeof css[fn], fn).toBe('function');
      // Mustache lambda: a function returning a function
      expect(typeof css[fn](), `${fn}()`).toBe('function');
    }

    expect(typeof css.spriteWidth).toBe('number');
    expect(typeof css.spriteHeight).toBe('number');
    expect(typeof css.hasCommon).toBe('boolean');
    expect(css.common === null || typeof css.common === 'string').toBe(true);
    expect(typeof css.commonName).toBe('string');
    expect(typeof css.hasMixin).toBe('boolean');
    expect(css.mixinName === null || typeof css.mixinName === 'string').toBe(true);
    expect(typeof css.includeDimensions).toBe('boolean');
  });

  it('13: data.css.shapes[] entries have the declared keys with the declared types', () => {
    expect.hasAssertions();

    expect(data.css.shapes).toHaveLength(cssFiles.length);

    for (const [index, shape] of data.css.shapes.entries()) {
      expect(typeof shape.name).toBe('string');
      expect(typeof shape.base).toBe('string');
      expect(shape.master === null || typeof shape.master === 'string').toBe(true);

      for (const dimension of ['width', 'height']) {
        expect(typeof shape[dimension].inner, `${dimension}.inner`).toBe('number');
        expect(typeof shape[dimension].outer, `${dimension}.outer`).toBe('number');
      }

      expect(shape.first).toBe(index === 0);
      expect(shape.last).toBe(index === cssFiles.length - 1);
      // «css» has `example` enabled, so the size of the source file is provided as a readable string
      expect(typeof shape.fileSize).toBe('string');
      expect(shape.fileSize).toMatch(/^\d+(?:\.\d+)? (?:Bytes|kB|MB)$/);
      // `svg` is an accessor in «css» mode, so it is not an own enumerable key but is readable
      expect(typeof shape.svg).toBe('string');

      expect(Array.isArray(shape.selector.shape)).toBe(true);
      expect(Array.isArray(shape.selector.dimensions)).toBe(true);

      for (const selector of [...shape.selector.shape, ...shape.selector.dimensions]) {
        expect(typeof selector.expression).toBe('string');
        expect(typeof selector.raw).toBe('string');
        expect(typeof selector.first).toBe('boolean');
        expect(typeof selector.last).toBe('boolean');
      }

      for (const kind of ['absolute', 'relative']) {
        expect(typeof shape.position[kind].x, `position.${kind}.x`).toBe('number');
        expect(typeof shape.position[kind].y, `position.${kind}.y`).toBe('number');
        expect(typeof shape.position[kind].xy, `position.${kind}.xy`).toBe('string');
      }

      expect(typeof shape.dimensions.inline).toBe('boolean');
      expect(typeof shape.dimensions.extra).toBe('boolean');
    }
  });

  it('13: data.symbol.inline is a boolean and its shapes have no position', () => {
    expect.hasAssertions();

    expect(typeof data.symbol.inline).toBe('boolean');
    expect(data.symbol.mode).toBe('symbol');
    expect(data.symbol.key).toBe('symbol');
    expect(data.symbol.shapes).toHaveLength(cssFiles.length);
    expect(data.symbol.shapes[0].position).toBeUndefined();
    expect(data.symbol.shapes[0].dimensions).toBeUndefined();
    expect(typeof data.symbol.shapes[0].svg).toBe('string');
    // «symbol» has no `example`: the file size is declared (as null), not computed
    expect(data.symbol.shapes.map(shape => shape.fileSize)).toStrictEqual(Array.from({ length: cssFiles.length }, () => null));
    expect(Array.isArray(data.symbol.shapes[0].selector.dimensions)).toBe(true);
  });

  it('13: «css»-only data keys are absent from «symbol» data, and the example path from data without example', () => {
    expect.hasAssertions();

    for (const key of ['spriteWidth', 'spriteHeight', 'hasCommon', 'common', 'commonName', 'hasMixin', 'mixinName', 'includeDimensions']) {
      expect(data.symbol[key], key).toBeUndefined();
    }

    expect(data.symbol.example).toBeUndefined();
    expect(data.symbol.shapes[0].selector.shape).toBeUndefined();
  });

  it('13: CompileData is keyed by mode key only (no `shapes` entry in data)', () => {
    expect.hasAssertions();

    expect(Object.keys(data).sort()).toStrictEqual(['css', 'symbol']);
  });
});

describe('types conformance: call forms of compile() and add() (14)', () => {
  let spriter;

  beforeEach(() => {
    spriter = new SVGSpriter({ mode: { symbol: true } });
    addFixtureFiles(spriter, singleFiles.slice(0, 2), cwdSingle);
  });

  it('14: compile(cb) returns undefined and calls back with (null, result, data)', async() => {
    expect.hasAssertions();

    const { returned, args } = await compileWithCallback(spriter);

    expect(returned).toBeUndefined();
    expect(args).toHaveLength(3);

    const [error, result, data] = args;

    expect(error).toBeNull();
    expect(isBufferFile(result.symbol.sprite)).toBe(true);
    expect(data.symbol.key).toBe('symbol');
  });

  it('14: compile(modes, cb) returns undefined and calls back with (null, result, data)', async() => {
    expect.hasAssertions();

    const { returned, args } = await compileWithCallback(spriter, { defs: true });

    expect(returned).toBeUndefined();
    expect(args).toHaveLength(3);

    const [error, result, data] = args;

    expect(error).toBeNull();
    expect(Object.keys(result)).toStrictEqual(['defs']);
    expect(isBufferFile(result.defs.sprite)).toBe(true);
    expect(data.defs.mode).toBe('defs');
  });

  it('14: compile(undefined, cb) uses the configured modes', async() => {
    expect.hasAssertions();

    const { returned, args } = await compileWithCallback(spriter, undefined);

    expect(returned).toBeUndefined();
    expect(args[0]).toBeNull();
    expect(Object.keys(args[1])).toStrictEqual(['symbol']);
  });

  it('14: compile(modes) without callback returns undefined and does not throw on success', () => {
    expect.hasAssertions();

    let returned = 'not called';

    expect(() => {
      returned = spriter.compile({ symbol: true });
    }).not.toThrow();
    expect(returned).toBeUndefined();
  });

  it('14: compile() without callback returns undefined and does not throw on success', () => {
    expect.hasAssertions();

    let returned = 'not called';

    expect(() => {
      returned = spriter.compile();
    }).not.toThrow();
    expect(returned).toBeUndefined();
  });

  it('14: compileAsync() and compileAsync(modes) resolve to { result, data }', async() => {
    expect.hasAssertions();

    for (const modes of [undefined, { symbol: true }]) {
      const resolved = await spriter.compileAsync(modes);

      expect(Object.keys(resolved).sort()).toStrictEqual(['data', 'result']);
      expect(isBufferFile(resolved.result.symbol.sprite)).toBe(true);
      expect(resolved.data.symbol.key).toBe('symbol');
    }
  });

  it('14: add() returns the same spriter for every accepted form', () => {
    expect.hasAssertions();

    const absolute = path.join(cwdSingle, 'weather-snow.svg');
    const vinyl = new File({ path: absolute, base: cwdSingle, contents: Buffer.from(SVG_SOURCE) });

    expect(spriter.add(vinyl)).toBe(spriter);
    expect(spriter.add(absolute, 'weather-snow.svg', SVG_SOURCE)).toBe(spriter);
    expect(spriter.add(absolute, null, Buffer.from(SVG_SOURCE))).toBe(spriter);
    expect(spriter.add(absolute, undefined, SVG_SOURCE)).toBe(spriter);
    expect(spriter.add(absolute, 'weather-snow.svg', Buffer.from(SVG_SOURCE)).add(vinyl)).toBe(spriter);
  });

  it('14: add() with too few arguments throws', () => {
    expect.hasAssertions();

    expect(() => spriter.add('x.svg')).toThrow(/You must provide 3 arguments/);
    expect(() => spriter.add('x.svg', 'x.svg')).toThrow(/You must provide 3 arguments/);
    expect(() => spriter.add()).toThrow(/You must provide 3 arguments/);
  });

  it('14: add() with a non-string, non-vinyl file throws', () => {
    expect.hasAssertions();

    expect(() => spriter.add(42)).toThrow();
  });

  it('14: getShapes(dest, cb) calls back with (null, vinyl files)', async() => {
    expect.hasAssertions();

    const [error, shapes] = await new Promise(resolve => {
      spriter.getShapes('svg', (...args) => {
        resolve(args);
      });
    });

    expect(error).toBeNull();
    expect(Array.isArray(shapes)).toBe(true);
    expect(shapes).toHaveLength(2);
    expect(shapes.every(file => isBufferFile(file))).toBe(true);
  });
});

describe('types conformance: custom shape transforms (15)', () => {
  /** Public properties of SVGShape and the `typeof` they are declared with (`|` separates alternatives) */
  const PROPERTY_TYPES = {
    DEFAULT_SVG_NAMESPACE: ['string'],
    XLINK_NAMESPACE: ['string'],
    source: ['object'],
    spriter: ['object'],
    svg: ['object'],
    name: ['string'],
    config: ['object'],
    id: ['string'],
    base: ['string'],
    state: ['string', 'null'],
    master: ['null', 'object'],
    copies: ['number'],
    meta: ['object'],
    align: ['array'],
    dom: ['object'],
    width: ['number', 'false'],
    height: ['number', 'false'],
    viewBox: ['array', 'false'],
    title: ['null', 'object'],
    description: ['null', 'object'],
    xmlDeclaration: ['string'],
    doctypeDeclaration: ['string']
  };
  const METHODS = [
    'toString', 'getSVG', 'setSVG', 'getDimensions', 'setDimensions', 'getViewbox', 'setViewbox',
    'complement', 'setNamespace', 'resetNamespace', 'distribute'
  ];

  /**
   * Classify a value the way `PROPERTY_TYPES` does
   *
   * @param {any} value   Value
   * @returns {string}    `typeof`, with `null`, `array` and `false` told apart
   */
  const kind = value => {
    if (value === null) {
      return 'null';
    }

    if (Array.isArray(value)) {
      return 'array';
    }

    return value === false ? 'false' : typeof value;
  };

  /**
   * Collect everything the declarations assert about a shape, so it can be checked after the compile run
   * (an exception thrown inside a transform would not surface as a test failure)
   *
   * @param {object} shape      Shape
   * @param {object} spriter    Spriter passed to the transform
   * @param {Array} args        All arguments of the transform call
   * @returns {object}          Observations
   */
  const observe = (shape, spriter, args) => {
    const callbackArg = args[2];

    return {
      argCount: args.length,
      callbackIsFunction: typeof callbackArg === 'function',
      spriter,
      shapeSpriter: shape.spriter,
      kinds: Object.fromEntries(Object.keys(PROPERTY_TYPES).map(key => [key, kind(shape[key])])),
      methods: Object.fromEntries(METHODS.map(method => [method, typeof shape[method]])),
      sourceIsVinyl: File.isVinyl(shape.source),
      svgKeys: Object.keys(shape.svg).sort(),
      svgCurrentType: typeof shape.svg.current,
      svgReady: shape.svg.ready,
      alignEntries: structuredClone(shape.align),
      rootTag: shape.dom.documentElement && shape.dom.documentElement.tagName,
      width: shape.width,
      height: shape.height,
      viewBox: shape.viewBox && [...shape.viewBox],
      state: shape.state,
      id: shape.id,
      toStringResult: shape.toString(),
      getSVGType: typeof shape.getSVG(false),
      getSVGInlineType: typeof shape.getSVG(true),
      getSVGTransformType: typeof shape.getSVG(true, root => root.setAttribute('data-x', '1'), true),
      dimensions: shape.getDimensions(),
      configKinds: {
        idSeparator: typeof shape.config.id.separator,
        idPseudo: typeof shape.config.id.pseudo,
        idWhitespace: typeof shape.config.id.whitespace,
        idGenerator: typeof shape.config.id.generator,
        maxWidth: typeof shape.config.dimension.maxWidth,
        maxHeight: typeof shape.config.dimension.maxHeight,
        precision: typeof shape.config.dimension.precision,
        attributes: typeof shape.config.dimension.attributes,
        box: shape.config.spacing.box,
        paddingEdges: Object.keys(shape.config.spacing.padding).sort(),
        sort: typeof shape.config.sort,
        transform: Array.isArray(shape.config.transform),
        meta: kind(shape.config.meta),
        align: kind(shape.config.align),
        dest: kind(shape.config.dest)
      },
      spriterConfig: {
        dest: typeof spriter.config.dest,
        padding: { ...spriter.config.shape.spacing.padding },
        svgTransform: Array.isArray(spriter.config.svg.transform),
        log: Object.fromEntries(['info', 'verbose', 'debug', 'error', 'log'].map(level => [level, typeof spriter.config.log[level]]))
      }
    };
  };

  describe.each`
    form                      | wrap
    ${'bare function'}        | ${fn => fn}
    ${'{custom: function}'}   | ${fn => ({ custom: fn })}
  `('15: transform given as $form', ({ wrap }) => {
    let spriter;
    let observed;

    beforeAll(async() => {
      observed = [];
      spriter = new SVGSpriter({
        dest: 'out',
        shape: {
          spacing: { padding: [1, 2] },
          transform: [wrap((...args) => {
            const [shape, shapeSpriter, callback] = args;
            observed.push(observe(shape, shapeSpriter, args));
            callback(null);
          })]
        },
        mode: { symbol: true }
      });
      addFixtureFiles(spriter, singleFiles, cwdSingle);
      addFixtureFiles(spriter, withoutDimsFiles, cwdWithoutDims);

      await spriter.compileAsync();
    });

    it('15: runs once per added shape with (shape, spriter, callback)', () => {
      expect.hasAssertions();

      expect(observed).toHaveLength(singleFiles.length + withoutDimsFiles.length);

      for (const entry of observed) {
        expect(entry.argCount).toBe(3);
        expect(entry.callbackIsFunction).toBe(true);
        expect(entry.spriter).toBe(spriter);
        expect(entry.shapeSpriter).toBe(spriter);
      }
    });

    it('15: the shape has every declared property with the declared type', () => {
      expect.hasAssertions();

      for (const entry of observed) {
        for (const [key, allowed] of Object.entries(PROPERTY_TYPES)) {
          expect(allowed, `${entry.id}.${key} is ${entry.kinds[key]}`).toContain(entry.kinds[key]);
        }

        expect(entry.sourceIsVinyl).toBe(true);
        expect(entry.svgKeys).toStrictEqual(['current', 'ready']);
        expect(entry.svgCurrentType).toBe('string');
        // Before the shape is complemented there is no serialised state
        expect(entry.svgReady).toBeNull();
        expect(entry.rootTag).toBe('svg');
        expect(entry.toStringResult).toBe('[object SVGShape]');
      }
    });

    it('15: the shape has every declared method', () => {
      expect.hasAssertions();

      for (const entry of observed) {
        for (const method of METHODS) {
          expect(entry.methods[method], method).toBe('function');
        }
      }
    });

    it('15: getSVG() returns a string and getDimensions() returns {width, height}', () => {
      expect.hasAssertions();

      for (const entry of observed) {
        expect(entry.getSVGType).toBe('string');
        expect(entry.getSVGInlineType).toBe('string');
        expect(entry.getSVGTransformType).toBe('string');
        expect(Object.keys(entry.dimensions).sort()).toStrictEqual(['height', 'width']);
        expect(entry.dimensions.width).toBe(entry.width);
        expect(entry.dimensions.height).toBe(entry.height);
      }
    });

    it('15: width, height and viewBox are `number | false` / `number[] | false`, state is `string | null`', () => {
      expect.hasAssertions();

      const byId = Object.fromEntries(observed.map(entry => [entry.id, entry]));

      expect(typeof byId['weather-clear'].width).toBe('number');
      expect(typeof byId['weather-clear'].height).toBe('number');
      expect(byId['weather-clear'].state).toBeNull();
      expect(byId['weather-storm~hover'].state).toBe('hover');
      // `32x32.svg` has a viewBox but neither width nor height
      expect(byId['32x32'].width).toBe(false);
      expect(byId['32x32'].height).toBe(false);
      expect(byId['32x32'].viewBox).toStrictEqual([0, 0, 32, 32]);
    });

    it('15: align is a list of [template, value] pairs before distribute()', () => {
      expect.hasAssertions();

      for (const entry of observed) {
        expect(entry.alignEntries).toStrictEqual([['%s', 0]]);
      }
    });

    it('15: shape.config has the declared defaults applied', () => {
      expect.hasAssertions();

      for (const { configKinds } of observed) {
        expect(configKinds).toStrictEqual({
          idSeparator: 'string',
          idPseudo: 'string',
          idWhitespace: 'string',
          idGenerator: 'function',
          maxWidth: 'number',
          maxHeight: 'number',
          precision: 'number',
          attributes: 'boolean',
          box: 'content',
          paddingEdges: ['bottom', 'left', 'right', 'top'],
          sort: 'function',
          transform: true,
          meta: 'object',
          align: 'object',
          dest: 'null'
        });
      }
    });

    it('15: spriter.config has the declared resolved shape', () => {
      expect.hasAssertions();

      for (const { spriterConfig } of observed) {
        expect(spriterConfig.dest).toBe('string');
        expect(spriterConfig.padding).toStrictEqual({ top: 1, right: 2, bottom: 1, left: 2 });
        expect(spriterConfig.svgTransform).toBe(true);
        expect(spriterConfig.log).toStrictEqual({
          info: 'function',
          verbose: 'function',
          debug: 'function',
          error: 'function',
          log: 'function'
        });
      }
    });
  });

  it('15: the callback of a transform may be called without an argument', async() => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({
      shape: { transform: [(_shape, _spriter, callback) => callback()] },
      mode: { symbol: true }
    });
    addFixtureFiles(spriter, singleFiles.slice(0, 1), cwdSingle);

    const { result } = await spriter.compileAsync();

    expect(isBufferFile(result.symbol.sprite)).toBe(true);
  });

  it('15: shapes handed to the sort callback are complemented and distributed', async() => {
    expect.hasAssertions();

    const seen = [];
    const spriter = new SVGSpriter({
      shape: {
        sort: (a, b) => {
          seen.push([a, b].map(shape => ({
            align: shape.align,
            ready: typeof shape.svg.ready,
            hasGetSVG: typeof shape.getSVG
          })));

          return a.id < b.id ? -1 : 1;
        }
      },
      mode: { symbol: true }
    });
    addFixtureFiles(spriter, singleFiles, cwdSingle);

    await spriter.compileAsync();

    expect(seen.length).toBeGreaterThan(0);

    for (const pair of seen.flat()) {
      // After distribute() a single number replaces the list of pairs
      expect(pair).toStrictEqual({ align: 0, ready: 'string', hasGetSVG: 'function' });
    }
  });
});

describe('types conformance: log values (16)', () => {
  beforeEach(() => {
    // The built-in logger writes to stderr; keep the test output clean. `mockReset` clears
    // spies between tests, so this has to be applied per test.
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  /**
   * Run a small compilation so that the logger is exercised
   *
   * @param {object} spriter    Spriter
   * @returns {Promise<void>}   Resolves after compilation
   */
  const run = async spriter => {
    spriter.add(path.join(cwdSingle, 'weather-clear.svg'), 'weather-clear.svg', SVG_SOURCE);
    const { result } = await spriter.compileAsync({ symbol: true });

    expect(isBufferFile(result.symbol.sprite)).toBe(true);
  };

  it.each(['info', 'verbose', 'debug'])('16: log: %j is accepted and logs through the built-in logger', async level => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({ log: level });

    expect(spriter.config.log.level).toBe(level);
    await run(spriter);

    expect(process.stderr.write).toHaveBeenCalled();
  });

  it('16: log: true is accepted and means "info"', async() => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({ log: true });

    expect(spriter.config.log.level).toBe('info');
    await run(spriter);

    expect(process.stderr.write).toHaveBeenCalled();
  });

  it.each([false, '', null])('16: log: %j is accepted and disables logging', async value => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({ log: value });
    await run(spriter);

    expect(process.stderr.write).not.toHaveBeenCalled();
  });

  it('16: a logger-like object matching the Logger interface is used as is', async() => {
    expect.hasAssertions();

    const logger = {
      level: 'info',
      transports: [{ level: 'info' }],
      log: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      verbose: vi.fn(),
      debug: vi.fn()
    };
    const spriter = new SVGSpriter({ log: logger });

    expect(spriter.config.log).toBe(logger);
    await run(spriter);

    expect(logger.info).toHaveBeenCalled();
    expect(logger.verbose).toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalled();
    expect(process.stderr.write).not.toHaveBeenCalled();
  });

  it('16: the spriter forwards info/verbose/debug/error to the logger', () => {
    expect.hasAssertions();

    const logger = {
      level: 'info',
      transports: [{ level: 'info' }],
      log: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      verbose: vi.fn(),
      debug: vi.fn()
    };
    const spriter = new SVGSpriter({ log: logger });

    spriter.info('a', 1);
    spriter.verbose('b', 2);
    spriter.debug('c', 3);
    spriter.error('d', 4);

    expect(logger.info).toHaveBeenLastCalledWith('a', 1);
    expect(logger.verbose).toHaveBeenLastCalledWith('b', 2);
    expect(logger.debug).toHaveBeenLastCalledWith('c', 3);
    expect(logger.error).toHaveBeenLastCalledWith('d', 4);
  });
});

describe('types conformance: resolved configuration (17)', () => {
  it('17: spriter.config.mode keeps enabled modes with their `mode` set and drops disabled ones', () => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({
      mode: {
        css: true,
        symbol: { inline: true },
        custom: { mode: 'stack' },
        off: false
      }
    });

    expect(Object.keys(spriter.config.mode)).toStrictEqual(['css', 'symbol', 'custom']);
    expect(spriter.config.mode.css.mode).toBe('css');
    expect(spriter.config.mode.symbol).toStrictEqual({ inline: true, mode: 'symbol' });
    expect(spriter.config.mode.custom.mode).toBe('stack');
  });

  it('17: a custom key without a `mode` and an unknown mode name are ignored', () => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({
      mode: {
        css: true,
        custom: { sprite: 'x.svg' },
        wrong: { mode: 'sprite' }
      }
    });

    expect(Object.keys(spriter.config.mode)).toStrictEqual(['css']);
  });

  it('17: spriter.config.filter(modes) picks the enabled, known modes', () => {
    expect.hasAssertions();

    const spriter = new SVGSpriter();
    const filtered = spriter.config.filter({ view: true, defs: false, other: { mode: 'stack' }, nope: true });

    expect(Object.keys(filtered)).toStrictEqual(['view', 'other']);
    expect(filtered.view.mode).toBe('view');
    expect(filtered.other.mode).toBe('stack');
  });

  it('17: without configuration there are no modes, a resolved dest and the default shape/svg options', () => {
    expect.hasAssertions();

    const { config } = new SVGSpriter();

    expect(config.mode).toStrictEqual({});
    expect(config.variables).toStrictEqual({});
    expect(path.isAbsolute(config.dest)).toBe(true);
    expect(config.shape.dest).toBeNull();
    expect(config.shape.transform).toStrictEqual([['svgo', {}]]);
    expect(config.shape.meta).toStrictEqual({});
    expect(config.shape.align).toStrictEqual({ '*': { '%s': 0 } });
    expect(config.shape.spacing.padding).toStrictEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(typeof config.shape.sort).toBe('function');
    expect(config.svg).toStrictEqual({
      doctypeDeclaration: true,
      xmlDeclaration: true,
      namespaceIDs: true,
      namespaceIDPrefix: '',
      namespaceClassnames: true,
      dimensionAttributes: true,
      rootAttributes: {},
      precision: -1,
      transform: []
    });
  });

  it('17: svg.transform is normalised to an array of functions, shape.transform to [name, options] pairs', () => {
    expect.hasAssertions();

    const svgTransform = svg => svg;
    const custom = (_shape, _spriter, callback) => callback();
    const { config } = new SVGSpriter({
      svg: { transform: svgTransform },
      shape: { transform: ['svgo', { svgo: { multipass: true } }, custom, { named: custom }] }
    });

    expect(config.svg.transform).toStrictEqual([svgTransform]);
    expect(config.shape.transform).toStrictEqual([
      ['svgo', {}],
      ['svgo', { multipass: true }],
      ['custom', custom],
      ['named', custom]
    ]);
  });
});
