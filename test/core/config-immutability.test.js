/**
 * Tests that the configuration objects handed to the spriter are not modified:
 *
 * B1. building a spriter and compiling leaves the config object as it was (functions by reference)
 * B2. two spriters built from the same config object produce identical sprites, in every mode
 * B3. the mode config of a `compile()` / `compileAsync()` call is not modified
 */

import os from 'node:os';
import path from 'node:path';
import SVGSpriter from '../../lib/index.js';

const MODES = ['css', 'view', 'defs', 'symbol', 'stack'];
const SHAPES = [['one.svg', 10], ['two.svg', 20], ['three.svg', 15]];

/**
 * A deep copy that keeps functions (and other non-plain values) by reference
 *
 * @param {any} value       Value
 * @returns {any}           Copy
 */
const snapshot = value => {
  if (Array.isArray(value)) {
    return value.map(item => snapshot(item));
  }

  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item)]));
  }

  return value;
};

/**
 * @param {number} width    Width of the shape
 * @returns {string}        SVG source
 */
const svgOfWidth = width => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 10" width="${width}" height="10"><rect width="${width}" height="10"/></svg>`;

/**
 * @param {object} config       Spriter configuration
 * @returns {SVGSpriter}        Spriter with the shapes added
 */
const createSpriter = config => {
  const spriter = new SVGSpriter(config);

  for (const [name, width] of SHAPES) {
    spriter.add(path.join(os.tmpdir(), 'jk-svg-sprite-immutability', name), name, svgOfWidth(width));
  }

  return spriter;
};

/**
 * @returns {object}    A configuration with the options the constructor used to modify
 */
const createConfig = () => ({
  log: false,
  dest: path.join(os.tmpdir(), 'jk-svg-sprite-immutability-out'),
  shape: {
    spacing: { padding: [1, 2] },
    transform: [(shape, spriter, done) => done(null)]
  },
  mode: {
    css: { render: { css: true } },
    symbol: true
  },
  variables: { sprite: 'sprite.svg', nested: { list: [1, 2, 3] } }
});

/**
 * The text of every file of a compile result, by mode and file key
 *
 * @param {object} result       Compile result
 * @returns {object}            Contents
 */
const contentsOf = result => Object.fromEntries(Object.entries(result).map(([mode, files]) => [
  mode,
  Object.fromEntries(Object.entries(files).map(([key, file]) => [key, String(file.contents)]))
]));

describe('B1: building a spriter and compiling does not modify the config object', () => {
  it('leaves the config as it was, and the transform function the same reference', async() => {
    expect.hasAssertions();

    const config = createConfig();
    const transform = config.shape.transform[0];
    const before = snapshot(config);

    await createSpriter(config).compileAsync();

    expect(config).toStrictEqual(before);
    expect(config.shape.transform).toHaveLength(1);
    expect(config.shape.transform[0]).toBe(transform);
  });

  it('leaves the padding as the list that was given', () => {
    expect.hasAssertions();

    const config = createConfig();

    createSpriter(config);

    expect(config.shape.spacing).toStrictEqual({ padding: [1, 2] });
  });

  it('leaves the render options of the mode as they were', async() => {
    expect.hasAssertions();

    const config = createConfig();

    await createSpriter(config).compileAsync();

    expect(config.mode.css).toStrictEqual({ render: { css: true } });
    expect(config.mode.symbol).toBe(true);
  });
});

describe('B2: spriters built from the same config object', () => {
  it('produce byte-identical files in every mode', async() => {
    expect.hasAssertions();

    const config = {
      ...createConfig(),
      mode: Object.fromEntries(MODES.map(mode => [mode, mode === 'css' ? { render: { css: true } } : true]))
    };

    const first = await createSpriter(config).compileAsync();
    const second = await createSpriter(config).compileAsync();

    expect(Object.keys(first.result).sort()).toStrictEqual([...MODES].sort());
    expect(contentsOf(second.result)).toStrictEqual(contentsOf(first.result));
    expect(second.data).toStrictEqual(first.data);
  });

  it('have the same root viewBox including the padding', async() => {
    expect.hasAssertions();

    const config = {
      ...createConfig(),
      mode: { css: { layout: 'vertical' }, view: true }
    };

    const rootViewBox = async() => {
      const { result } = await createSpriter(config).compileAsync();

      return ['css', 'view'].map(mode => /<svg[^>]*\sviewBox="([^"]+)"/.exec(String(result[mode].sprite.contents))[1]);
    };

    const first = await rootViewBox();
    const second = await rootViewBox();

    expect(second).toStrictEqual(first);
    // Widest shape 20, plus 2 left and 2 right padding of the padding [1, 2]
    expect(first[0]).toMatch(/^0 0 24 /);
  });
});

describe('B3: the mode config of a compile call', () => {
  const createModeConfig = () => ({
    symbol: { render: { css: true }, example: false },
    css: { layout: 'horizontal', render: { scss: { dest: 'scss/out' } } }
  });

  it('is not modified by compile()', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ log: false, dest: path.join(os.tmpdir(), 'jk-svg-sprite-immutability-out'), shape: { transform: [] } });
    const modeConfig = createModeConfig();
    const before = snapshot(modeConfig);

    await new Promise((resolve, reject) => {
      spriter.compile(modeConfig, error => error ? reject(error) : resolve());
    });

    expect(modeConfig).toStrictEqual(before);
  });

  it('is not modified by compileAsync()', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ log: false, dest: path.join(os.tmpdir(), 'jk-svg-sprite-immutability-out'), shape: { transform: [] } });
    const modeConfig = createModeConfig();
    const before = snapshot(modeConfig);

    await spriter.compileAsync(modeConfig);

    expect(modeConfig).toStrictEqual(before);
  });
});
