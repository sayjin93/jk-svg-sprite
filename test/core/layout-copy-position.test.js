/**
 * End-to-end tests of the position of displaced copies in css and view sprites with vertical or horizontal layout
 * (mode/css.js `_layout()`), run against real spriters.
 *
 * A displaced copy is a `<use>` of its master, and a `<use>` adds its own x/y to the x/y of the nested `<svg>` it
 * references. The offset on the `<use>` must therefore be `copy position - master position` on both axes, so that the
 * copy ends up in its own cell:
 *
 * P1. Relation: the master's x/y plus the `<use>` x/y equal the cell of the copy (css and view, both layouts, SVGO on
 *     and off, two alignment files) and the concrete attribute strings
 * P2. Rendered: the sprite is rasterised (resvg) and the copies' cells show the masters' pixels, nothing is painted
 *     outside the cells
 * P3. Unchanged: copies of a first master, masters, sprites without copies, non-displaceable layouts, roots that
 *     declare `x="0px"`/`y="0px"`
 * P4. `_rootAttributes` is not enumerable
 */

import path from 'node:path';
import fs from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { Resvg } from '@resvg/resvg-js';
import SVGSpriter from '../../lib/index.js';
import { addFixtureFiles } from '../helpers/add-files.js';
import { paths } from '../helpers/constants.js';

const cwdSingle = path.join(paths.fixtures, 'svg/single');
const alignEnd = path.join(paths.fixtures, 'yaml/align.end.yaml');
const alignPrefix = path.join(paths.fixtures, 'yaml/align.prefix.yaml');
const alignMixed = path.join(paths.fixtures, 'yaml/align.mixed.yaml');
const FOUR_SHAPES = ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg', 'weather-storm~hover.svg'];

/**
 * @param {object} options                  Options
 * @param {string} options.key              Mode
 * @param {string} options.layout           Layout
 * @param {boolean} [options.svgo]          Whether to run SVGO
 * @param {string} [options.align]          Alignment file
 * @param {Array<string>} [options.files]   Files of the single fixtures
 * @param {string} [options.cwd]            Directory of the files
 * @returns {Promise<{sprite: string, data: object}>}   Sprite and mode data
 */
const compile = async({ key, layout, svgo = true, align, files = FOUR_SHAPES, cwd = cwdSingle }) => {
  const spriter = new SVGSpriter({
    log: false,
    shape: {
      ...(align ? { align } : {}),
      transform: svgo ? ['svgo'] : []
    },
    mode: { [key]: { layout } }
  });

  addFixtureFiles(spriter, files, cwd);

  const { result, data } = await spriter.compileAsync();

  return { sprite: String(result[key].sprite.contents), data: data[key] };
};

/**
 * Compile arbitrary fixture SVGs (relative to the SVG fixture directory) by their base names
 *
 * @param {string} key              Mode
 * @param {string} layout           Layout
 * @param {Array<string>} files     Files, relative to the SVG fixture directory
 * @returns {Promise<{sprite: string, data: object}>}   Sprite and mode data
 */
const compileRaw = async(key, layout, files) => {
  const spriter = new SVGSpriter({
    log: false,
    shape: { transform: [] },
    mode: { [key]: { layout } }
  });

  for (const file of files) {
    const filePath = path.resolve(paths.fixtures, 'svg', file);
    spriter.add(filePath, path.basename(file), fs.readFileSync(filePath, 'utf8'));
  }

  const { result, data } = await spriter.compileAsync();

  return { sprite: String(result[key].sprite.contents), data: data[key] };
};

/**
 * @param {Element} element     Element
 * @param {string} attribute    Attribute
 * @returns {number}            Numeric value of the attribute, 0 if the attribute is missing
 */
const coordinate = (element, attribute) => element.hasAttribute(attribute) ? Number(element.getAttribute(attribute)) : 0;

/**
 * Parse a sprite into the nested masters, the `<use>` elements of the copies and (view mode) the `<view>` elements,
 * all by shape name
 *
 * @param {string} sprite       Sprite
 * @param {string} key          Mode
 * @returns {{masters: object, uses: object, views: object}}   Elements by shape name
 */
const parseSprite = (sprite, key) => {
  const doc = new DOMParser().parseFromString(sprite, 'text/xml');
  const masters = {};
  const uses = {};
  const views = {};
  let lastView = null;

  for (let node = doc.documentElement.firstChild; node; node = node.nextSibling) {
    if (node.nodeType !== 1) {
      continue;
    }

    if (node.tagName === 'view') {
      lastView = node.getAttribute('id');
      views[lastView] = node;
    } else if (node.tagName === 'svg') {
      // The view mode appends "-" to the IDs of the nested SVGs
      const id = node.getAttribute('id');
      masters[key === 'view' ? id.slice(0, -1) : id] = node;
    } else if (node.tagName === 'use') {
      // The view mode has no ID on the `<use>`: it follows the `<view>` of the copy
      uses[key === 'view' ? lastView : node.getAttribute('id')] = node;
    }
  }

  return { masters, uses, views };
};

const ALIGNMENTS = { end: alignEnd, prefix: alignPrefix };

const RELATION_CASES = [];
for (const key of ['css', 'view']) {
  for (const layout of ['vertical', 'horizontal']) {
    for (const svgo of [true, false]) {
      for (const alignName of Object.keys(ALIGNMENTS)) {
        RELATION_CASES.push([key, layout, svgo, alignName]);
      }
    }
  }
}

describe('P1: the offset of a displaced copy is its position minus the position of its master', () => {
  it.each(RELATION_CASES)('%s, %s layout, svgo %s, align.%s: master x/y plus use x/y is the cell of the copy', async(key, layout, svgo, alignName) => {
    expect.hasAssertions();

    const { sprite, data } = await compile({ key, layout, svgo, align: ALIGNMENTS[alignName] });
    const { masters, uses, views } = parseSprite(sprite, key);
    const copies = data.shapes.filter(shape => shape.master);

    // One copy per shape, one <use> per copy, nothing else
    expect(copies).toHaveLength(4);
    expect(Object.keys(uses).toSorted()).toStrictEqual(copies.map(copy => copy.name).toSorted());

    for (const copy of copies) {
      const master = data.shapes.find(shape => shape.name === copy.master && !shape.master);
      const use = uses[copy.name];
      const masterSvg = masters[copy.master];

      // `position.absolute` holds negative background offsets: the cell of a shape is at -absolute
      const cell = { x: -copy.position.absolute.x, y: -copy.position.absolute.y };
      const offset = {
        x: master.position.absolute.x - copy.position.absolute.x,
        y: master.position.absolute.y - copy.position.absolute.y
      };

      // The master keeps its own position (its cell), a missing attribute is 0
      expect(coordinate(masterSvg, 'x'), `${copy.name}: x of the master ${copy.master}`).toBeCloseTo(-master.position.absolute.x, 5);
      expect(coordinate(masterSvg, 'y'), `${copy.name}: y of the master ${copy.master}`).toBeCloseTo(-master.position.absolute.y, 5);

      // use = copy position - master position (both in sprite coordinates)
      expect(coordinate(use, 'x'), `${copy.name}: x of the <use>`).toBeCloseTo(offset.x, 5);
      expect(coordinate(use, 'y'), `${copy.name}: y of the <use>`).toBeCloseTo(offset.y, 5);

      // ... so that the copy is drawn in its own cell
      expect(coordinate(masterSvg, 'x') + coordinate(use, 'x'), `${copy.name}: drawn x`).toBeCloseTo(cell.x, 5);
      expect(coordinate(masterSvg, 'y') + coordinate(use, 'y'), `${copy.name}: drawn y`).toBeCloseTo(cell.y, 5);

      // A zero offset omits the attribute, a non-zero one sets it
      for (const axis of ['x', 'y']) {
        expect(use.hasAttribute(axis), `${copy.name}: ${axis} attribute present`).toBe(Math.abs(offset[axis]) > 1e-9);
      }

      // The view mode has a <view> for every copy that frames its cell
      if (key === 'view') {
        const [viewX, viewY, viewWidth, viewHeight] = views[copy.name].getAttribute('viewBox').split(' ').map(Number);
        expect(viewX, `${copy.name}: viewBox x`).toBeCloseTo(cell.x, 5);
        expect(viewY, `${copy.name}: viewBox y`).toBeCloseTo(cell.y, 5);
        expect(viewWidth).toBeCloseTo(copy.width.outer, 3);
        expect(viewHeight).toBeCloseTo(copy.height.outer, 3);
      }
    }
  }, 60_000);

  it('css vertical, svgo on, align.end.yaml: pins the attributes of the nested masters and the <use> elements', async() => {
    expect.hasAssertions();

    const { sprite, data } = await compile({ key: 'css', layout: 'vertical', svgo: true, align: alignEnd });

    expect(sprite).toContain('id="weather-snow" y="96">');
    expect(sprite).toContain('<use xlink:href="#weather-clear" id="weather-clear-end" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-snow" id="weather-snow-end" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm" id="weather-storm-end" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm~hover" id="weather-storm-end~hover" x="4" y="-49"/>');
    expect(data.shapes.map(shape => [shape.name, shape.position.absolute.x + 0, shape.position.absolute.y + 0])).toStrictEqual([
      ['weather-clear', 0, 0],
      ['weather-clear-end', 0, -48],
      ['weather-snow', 0, -96],
      ['weather-snow-end', 0, -144],
      ['weather-storm', 0, -192],
      ['weather-storm-end', 0, -240],
      ['weather-storm-end~hover', -4, -288],
      ['weather-storm~hover', 0, -337]
    ]);
  }, 60_000);

  it('css vertical, svgo off, align.prefix.yaml: the copies sort before their masters and are offset backwards', async() => {
    expect.hasAssertions();

    const { sprite } = await compile({ key: 'css', layout: 'vertical', svgo: false, align: alignPrefix });

    expect(sprite).toContain('<use xlink:href="#weather-clear" id="a-weather-clear" y="-193"/>');
    expect(sprite).toContain('<use xlink:href="#weather-snow" id="a-weather-snow" y="-193"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm" id="a-weather-storm" y="-193"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm~hover" id="a-weather-storm~hover" x="4" y="-193"/>');
  }, 60_000);

  it('css horizontal, svgo off, align.prefix.yaml: pins the attributes of the <use> elements', async() => {
    expect.hasAssertions();

    const { sprite } = await compile({ key: 'css', layout: 'horizontal', svgo: false, align: alignPrefix });

    expect(sprite).toContain('<use xlink:href="#weather-clear" id="a-weather-clear" y="1" x="-189"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm~hover" id="a-weather-storm~hover" x="-189"/>');
  }, 60_000);

  it('view vertical, svgo off, align.end.yaml: pins the attributes of the <use> elements', async() => {
    expect.hasAssertions();

    const { sprite } = await compile({ key: 'view', layout: 'vertical', svgo: false, align: alignEnd });

    expect(sprite).toContain('<use xlink:href="#weather-clear-" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-snow-" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm-" y="48"/>');
    expect(sprite).toContain('<use xlink:href="#weather-storm~hover-" x="4" y="-49"/>');
  }, 60_000);
});

describe('P2: rendered sprites show the copies in their cells', () => {
  /**
   * @param {string} sprite       Sprite
   * @returns {{pixels: Buffer, width: number, height: number}}    RGBA pixels
   */
  const rasterise = sprite => {
    const image = new Resvg(sprite, { logLevel: 'error', font: { loadSystemFonts: false } }).render();

    return { pixels: image.pixels, width: image.width, height: image.height };
  };

  /**
   * @param {object} shape        Shape data
   * @returns {{x: number, y: number, width: number, height: number}}     Integer cell
   */
  const cellOf = shape => ({
    x: Math.round(-shape.position.absolute.x),
    y: Math.round(-shape.position.absolute.y),
    width: Math.round(shape.width.outer),
    height: Math.round(shape.height.outer)
  });

  /**
   * @param {{pixels: Buffer, width: number, height: number}} image   Image
   * @param {{x: number, y: number, width: number, height: number}} cell   Cell
   * @returns {Array<number>}     RGBA values of the cell
   */
  const crop = (image, cell) => {
    const values = [];
    for (let y = cell.y; y < cell.y + cell.height; y++) {
      for (let x = cell.x; x < cell.x + cell.width; x++) {
        const offset = (y * image.width + x) * 4;
        values.push(image.pixels[offset], image.pixels[offset + 1], image.pixels[offset + 2], image.pixels[offset + 3]);
      }
    }

    return values;
  };

  const opaquePixels = values => values.filter((_, index) => index % 4 === 3 && values[index] > 0).length;

  /**
   * @param {Array<number>} a     RGBA values
   * @param {Array<number>} b     RGBA values
   * @returns {number}            Greatest difference of a channel
   */
  const maxDifference = (a, b) => a.reduce((max, value, index) => Math.max(max, Math.abs(value - b[index])), 0);

  it.each([['vertical'], ['horizontal']])('css %s layout, svgo on, align.end.yaml: every copy shows its master and nothing is painted outside the cells', async layout => {
    expect.hasAssertions();

    const { sprite, data } = await compile({ key: 'css', layout, svgo: true, align: alignEnd });
    const image = rasterise(sprite);
    const cells = data.shapes.map(shape => ({ shape, cell: cellOf(shape) }));

    // Every cell shows something
    for (const { shape, cell } of cells) {
      expect(opaquePixels(crop(image, cell)), `${shape.name}: painted pixels in its cell`).toBeGreaterThan(0);
    }

    // A copy shows the pixels of its master, shifted on the secondary axis by its alignment
    const copies = cells.filter(({ shape }) => shape.master);
    expect(copies).toHaveLength(4);
    for (const { shape, cell } of copies) {
      const master = cells.find(candidate => candidate.shape.name === shape.master);
      expect(cell.width, `${shape.name}: same width as its master`).toBe(master.cell.width);
      expect(cell.height, `${shape.name}: same height as its master`).toBe(master.cell.height);
      expect(maxDifference(crop(image, cell), crop(image, master.cell)), `${shape.name}: pixels of the cell of ${master.shape.name}`).toBe(0);
    }

    // Control: the cells of different masters do differ, so the comparison above can fail
    const masters = cells.filter(({ shape }) => !shape.master);
    expect(maxDifference(crop(image, masters[0].cell), crop(image, masters[1].cell))).toBeGreaterThan(0);

    // Nothing is painted outside the union of the cells (the cells are widened to the pixel grid)
    const covered = new Set();
    for (const { cell } of cells) {
      for (let y = Math.max(0, cell.y - 1); y < Math.min(image.height, cell.y + cell.height + 1); y++) {
        for (let x = Math.max(0, cell.x - 1); x < Math.min(image.width, cell.x + cell.width + 1); x++) {
          covered.add(y * image.width + x);
        }
      }
    }

    const stray = [];
    for (let index = 0; index < image.width * image.height; index++) {
      if (image.pixels[index * 4 + 3] > 0 && !covered.has(index)) {
        stray.push([index % image.width, Math.floor(index / image.width)]);
      }
    }

    expect(stray.slice(0, 10)).toStrictEqual([]);
  }, 60_000);
});

describe('P3: positions that do not change', () => {
  it.each([['css', 'vertical', 'y'], ['css', 'horizontal', 'x'], ['view', 'vertical', 'y'], ['view', 'horizontal', 'x']])(
    '%s %s: a copy of the first shape keeps its master at 0 and is offset by its own position (align.mixed.yaml)',
    async(key, layout, axis) => {
      expect.hasAssertions();

      const { sprite, data } = await compile({
        key,
        layout,
        svgo: true,
        align: alignMixed,
        files: ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg']
      });
      const { masters, uses } = parseSprite(sprite, key);

      expect(data.shapes.map(shape => [shape.name, shape.master])).toStrictEqual([
        ['weather-clear', null],
        ['weather-clear-left', 'weather-clear'],
        ['weather-clear-right', 'weather-clear'],
        ['weather-snow', null],
        ['weather-storm', null]
      ]);

      // The first master has no position attributes at all
      expect(masters['weather-clear'].hasAttribute('x')).toBe(false);
      expect(masters['weather-clear'].hasAttribute('y')).toBe(false);

      // The copies are offset by their own cell on the layout axis only
      const other = axis === 'x' ? 'y' : 'x';
      expect(uses['weather-clear-left'].getAttribute(axis)).toBe('48');
      expect(uses['weather-clear-right'].getAttribute(axis)).toBe('96');
      expect(uses['weather-clear-left'].hasAttribute(other)).toBe(false);
      expect(uses['weather-clear-right'].hasAttribute(other)).toBe(false);

      // The masters behind keep their cells
      expect(masters['weather-snow'].getAttribute(axis)).toBe('144');
      expect(masters['weather-storm'].getAttribute(axis)).toBe('192');
      expect(masters['weather-snow'].hasAttribute(other)).toBe(false);
    }, 60_000);

  it.each([['css', 'vertical'], ['css', 'horizontal'], ['css', 'diagonal'], ['css', 'packed'], ['view', 'vertical'], ['view', 'horizontal']])(
    '%s %s: a sprite without copies has no <use> and the masters sit in their cells',
    async(key, layout) => {
      expect.hasAssertions();

      const { sprite, data } = await compile({ key, layout, svgo: true, files: ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg'] });
      const { masters, uses } = parseSprite(sprite, key);

      expect(Object.keys(uses)).toStrictEqual([]);
      expect(data.shapes.every(shape => shape.master === null)).toBe(true);
      expect(Object.keys(masters)).toStrictEqual(['weather-clear', 'weather-snow', 'weather-storm']);

      // The first shape has no position, the others sit at their cell
      expect(masters['weather-clear'].hasAttribute('x')).toBe(false);
      expect(masters['weather-clear'].hasAttribute('y')).toBe(false);
      for (const shape of data.shapes.slice(1)) {
        expect(coordinate(masters[shape.name], 'x')).toBeCloseTo(-shape.position.absolute.x, 5);
        expect(coordinate(masters[shape.name], 'y')).toBeCloseTo(-shape.position.absolute.y, 5);
        expect(Math.abs(coordinate(masters[shape.name], 'x')) + Math.abs(coordinate(masters[shape.name], 'y'))).toBeGreaterThan(0);
      }
    }, 60_000);

  it.each([['diagonal'], ['packed']])('css %s: the copies of a non-displaceable layout are dropped and the masters keep x/y', async layout => {
    expect.hasAssertions();

    const { sprite, data } = await compile({ key: 'css', layout, svgo: true, align: alignEnd, files: ['weather-clear.svg', 'weather-snow.svg'] });
    const { masters, uses } = parseSprite(sprite, 'css');

    expect(Object.keys(uses)).toStrictEqual([]);
    expect(data.shapes.map(shape => shape.name)).toStrictEqual(['weather-clear', 'weather-snow']);
    expect(coordinate(masters['weather-snow'], 'x')).toBe(48);
    expect(coordinate(masters['weather-snow'], 'y')).toBe(layout === 'diagonal' ? 48 : 0);
  }, 60_000);

  describe('roots that declare x="0px" y="0px"', () => {
    // keyframes.svg sorts before weather-snow.svg, with-entity.svg after it
    const files = ['animation/keyframes.svg', 'single/weather-snow.svg', 'special/with-entity.svg'];

    it.each([['css'], ['view']])('%s vertical: no stray attribute when first in the sprite, the right one when not', async key => {
      expect.hasAssertions();

      const { sprite, data } = await compileRaw(key, 'vertical', files);
      const { masters } = parseSprite(sprite, key);

      expect(data.shapes.map(shape => shape.name)).toStrictEqual(['keyframes', 'weather-snow', 'with-entity']);

      // First: neither the declared "0px" nor any position is left on the nested root
      expect(masters.keyframes.hasAttribute('x')).toBe(false);
      expect(masters.keyframes.hasAttribute('y')).toBe(false);

      // Not first: the declared x="0px" is gone, y is the cell
      expect(masters['with-entity'].hasAttribute('x')).toBe(false);
      expect(masters['with-entity'].getAttribute('y')).toBe('98');
      expect(masters['weather-snow'].getAttribute('y')).toBe('50');
      expect(sprite).not.toContain('0px"');
    }, 60_000);

    it.each([['css'], ['view']])('%s horizontal: no stray attribute when first in the sprite, the right one when not', async key => {
      expect.hasAssertions();

      const { sprite } = await compileRaw(key, 'horizontal', files);
      const { masters } = parseSprite(sprite, key);

      expect(masters.keyframes.hasAttribute('x')).toBe(false);
      expect(masters.keyframes.hasAttribute('y')).toBe(false);
      expect(masters['with-entity'].hasAttribute('y')).toBe(false);
      expect(masters['with-entity'].getAttribute('x')).toBe('98');
      expect(masters['weather-snow'].getAttribute('x')).toBe('50');
      expect(sprite).not.toContain('0px"');
    }, 60_000);

    it('css vertical: a root that declares x="0px" y="0px" is the only shape: no position attribute', async() => {
      expect.hasAssertions();

      const { sprite } = await compileRaw('css', 'vertical', ['special/with-entity.svg']);
      const { masters } = parseSprite(sprite, 'css');

      expect(masters['with-entity'].hasAttribute('x')).toBe(false);
      expect(masters['with-entity'].hasAttribute('y')).toBe(false);
    }, 60_000);
  });
});

describe('P4: _rootAttributes is not enumerable', () => {
  it.each([['css', 'vertical'], ['css', 'horizontal'], ['css', 'diagonal'], ['css', 'packed'], ['view', 'vertical'], ['view', 'horizontal']])(
    '%s %s: not in Object.keys, JSON.stringify or a spread, but present',
    async(key, layout) => {
      expect.hasAssertions();

      const { data } = await compile({ key, layout, svgo: true, align: alignEnd, files: ['weather-clear.svg', 'weather-snow.svg'] });

      expect(data.shapes.length).toBeGreaterThan(0);
      for (const shape of data.shapes) {
        expect(Object.keys(shape)).not.toContain('_rootAttributes');
        expect(JSON.stringify(shape)).not.toContain('_rootAttributes');
        expect(Object.keys({ ...shape })).not.toContain('_rootAttributes');
        expect(Object.getOwnPropertyDescriptor(shape, '_rootAttributes').enumerable).toBe(false);
        expect(Object.getOwnPropertyDescriptor(shape, '_rootAttributes').writable).toBe(true);
      }

      expect(JSON.stringify(data)).not.toContain('_rootAttributes');
    }, 60_000);
});
