/**
 * End-to-end tests of the size of css and view sprites with fractional shape sizes (mode/css.js), run against real
 * spriters with SVGO off:
 *
 * Z1. In the horizontal and vertical layouts the secondary dimension of the sprite is rounded up, like the primary one,
 *     so that the sprite size is an integer in every layout (css and view mode)
 * Z2. `position.absolute.xy` of a shape is rebuilt from its final x/y after alignment (vertical and horizontal layout)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import SVGSpriter from '../../lib/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const SHAPE_A = `<svg xmlns="${SVG_NS}" width="10.5" height="48.999882" viewBox="0 0 10.5 48.999882"><rect width="10" height="10"/></svg>`;
const SHAPE_B = `<svg xmlns="${SVG_NS}" viewBox="0 0 20.25 30.5"><rect width="10" height="10"/></svg>`;

/**
 * @param {string} key              Mode
 * @param {string} layout           Layout
 * @param {Array<Array<string>>} shapes   Pairs of file name and SVG
 * @param {object} [shape]          Shape options
 * @returns {Promise<{sprite: string, data: object}>}   Sprite and mode data
 */
const compile = async(key, layout, shapes, shape = {}) => {
  const spriter = new SVGSpriter({
    log: false,
    shape: { ...shape, transform: [] },
    mode: { [key]: { layout } }
  });

  for (const [name, svg] of shapes) {
    spriter.add(`/base/${name}`, name, svg);
  }

  const { result, data } = await spriter.compileAsync();

  return { sprite: String(result[key].sprite.contents), data: data[key] };
};

describe('Z1: the secondary dimension of the sprite is rounded up', () => {
  it.each([
    ['horizontal', 32, 49],
    ['vertical', 21, 80],
    ['diagonal', 32, 80],
    ['packed', 31, 49]
  ])('%s layout: sprite size is %i x %i in css and view mode', async(layout, width, height) => {
    expect.hasAssertions();

    const shapes = [['a.svg', SHAPE_A], ['b.svg', SHAPE_B]];
    // The view mode has no diagonal and no packed layout
    const keys = ['horizontal', 'vertical'].includes(layout) ? ['css', 'view'] : ['css'];

    for (const key of keys) {
      const { sprite, data } = await compile(key, layout, shapes);
      const root = new DOMParser().parseFromString(sprite, 'text/xml').documentElement;

      expect(data.spriteWidth, `${key} spriteWidth`).toBe(width);
      expect(data.spriteHeight, `${key} spriteHeight`).toBe(height);
      expect(root.getAttribute('width'), `${key} width`).toBe(String(width));
      expect(root.getAttribute('height'), `${key} height`).toBe(String(height));
      expect(root.getAttribute('viewBox'), `${key} viewBox`).toBe(`0 0 ${width} ${height}`);
    }
  }, 60_000);
});

describe('Z2: position.absolute.xy follows the aligned x/y', () => {
  let tmpDir = null;
  let alignFile = null;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-align-'));
    alignFile = path.join(tmpDir, 'align.yaml');
    fs.writeFileSync(alignFile, '"*": {"%s": .5, "%s-end": 1}\n');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const SHAPES = [
    ['s10.svg', `<svg xmlns="${SVG_NS}" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`],
    ['s30.svg', `<svg xmlns="${SVG_NS}" width="30" height="20" viewBox="0 0 30 20"><rect width="30" height="20"/></svg>`]
  ];

  const px = n => n === 0 ? '0' : `${n}px`;

  it.each([
    ['vertical', ['-10px 0', '-20px -10px', '0 -20px', '0 -40px']],
    ['horizontal', ['0 -5px', '-10px -10px', '-20px 0', '-50px 0']]
  ])('%s layout: xy is built from the final x and y of every shape and copy', async(layout, expected) => {
    expect.hasAssertions();

    const { data } = await compile('css', layout, SHAPES, { align: alignFile });

    expect(data.shapes.map(shape => shape.name)).toStrictEqual(['s10', 's10-end', 's30', 's30-end']);

    for (const shape of data.shapes) {
      const { x, y, xy } = shape.position.absolute;

      expect(xy, `${shape.name}: xy`).toBe(`${px(x)} ${px(y)}`);
    }

    expect(data.shapes.map(shape => shape.position.absolute.xy)).toStrictEqual(expected);
  }, 60_000);
});
