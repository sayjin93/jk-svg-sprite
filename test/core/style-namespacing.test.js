/**
 * End-to-end tests of the namespacing of `<style>` elements (css-tree based, see shape.js), run with real
 * spriters and real SVGO:
 *
 * B3. an SVG with `@keyframes`, a nested `@media` and a class used by an element gets a sprite with the
 *     keyframes exactly once and the class renamed consistently in the style and the `class` attribute
 * B3. `test/fixture/svg/animation/keyframes.svg` compiles to a style without the corruption of the old
 *     parser (`stroke-dashoffset:0{stroke-dashoffset:0}`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import SVGSpriter from '../../lib/index.js';
import { paths } from '../helpers/constants.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const KEYFRAMES = '@keyframes turn { from { stroke-dashoffset: 22 } to { stroke-dashoffset: 0 } }';
const SRC = `<svg xmlns="${SVG_NS}" width="10" height="10" viewBox="0 0 10 10"><style>
.spin { animation: turn 2s linear infinite; fill: #ff0000 }
${KEYFRAMES}
@media (min-width: 5px) { @media print { .spin { opacity: .5 } } }
</style><path class="spin" d="M0 0h10v10z"/></svg>`;

const SVGO_KEEPING_CLASSES = [{ svgo: { plugins: [{ name: 'preset-default', params: { overrides: { inlineStyles: false } } }] } }];

const MODES = ['symbol', 'defs', 'stack', 'css'];

/**
 * Compile the SVGs given as `{name: source}` with one mode
 *
 * @param {string} key              Mode
 * @param {Array} transform         Shape transformations
 * @param {object} sources          Sources by file name
 * @returns {Promise<string>}       Sprite
 */
const compileSprite = async(key, transform, sources) => {
  const spriter = new SVGSpriter({ log: false, shape: { transform }, mode: { [key]: true } });

  for (const [name, source] of Object.entries(sources)) {
    spriter.add(path.join('/base', name), name, source);
  }

  const { result } = await spriter.compileAsync();

  return String(result[key].sprite.contents);
};

/**
 * @param {string} sprite       Sprite
 * @returns {Array<{style: string, classes: Array<string>}>}    Style text and the classes used per `<style>` element's parent
 */
const readShapes = sprite => {
  const doc = new DOMParser().parseFromString(sprite, 'text/xml');
  const shapes = [];

  for (const style of [...doc.getElementsByTagNameNS(SVG_NS, 'style')]) {
    // The sprite of the stack mode has a style of its own below the root
    if (style.parentNode === doc.documentElement) {
      continue;
    }

    const classes = [];
    const collect = element => {
      if (element.hasAttribute('class')) {
        classes.push(...element.getAttribute('class').split(/\s+/));
      }

      for (const child of [...element.childNodes].filter(node => node.nodeType === 1)) {
        collect(child);
      }
    };
    collect(style.parentNode);
    shapes.push({ style: style.textContent, classes });
  }

  return shapes;
};

/**
 * @param {string} haystack     Text
 * @param {string} needle       Text to count
 * @returns {number}            Number of occurrences
 */
const count = (haystack, needle) => haystack.split(needle).length - 1;

describe('B3: <style> with @keyframes, nested @media and a class', () => {
  describe.each(MODES)('%s mode without SVGO', key => {
    let shapes;
    let sprite;

    beforeAll(async() => {
      sprite = await compileSprite(key, [], { 'anim.svg': SRC, 'other.svg': SRC });
      shapes = readShapes(sprite);
    });

    it('keeps the keyframes block exactly once per shape, unchanged', () => {
      expect.hasAssertions();

      expect(shapes).toHaveLength(2);

      for (const { style } of shapes) {
        expect(count(style, '@keyframes'), style).toBe(1);
        expect(style).toContain(KEYFRAMES);
      }
    });

    it('renames the class consistently in every rule of the style and in the class attribute', () => {
      expect.hasAssertions();

      expect(shapes.map(({ classes }) => classes)).toStrictEqual([['aspin'], ['bspin']]);

      for (const { style, classes } of shapes) {
        const [name] = classes;

        expect(style).not.toContain('.spin');
        expect(count(style, `.${name}`)).toBe(2);
        expect(style).toContain(`.${name} { animation: turn 2s linear infinite; fill: #ff0000 }`);
        expect(style).toContain(`@media (min-width: 5px) { @media print { .${name} { opacity: .5 } } }`);
      }
    });

    it('does not rename the keyframes or the animation using them', () => {
      expect.hasAssertions();

      for (const { style } of shapes) {
        expect(style).toContain('animation: turn 2s');
        expect(style).not.toMatch(/[ab]turn/);
      }
    });

    it('keeps the other text of the style as it is', () => {
      expect.hasAssertions();

      expect(shapes[0].style).toBe(SRC.slice(SRC.indexOf('<style>') + '<style>'.length, SRC.indexOf('</style>')).trim().replaceAll('.spin', '.aspin'));
    });
  });

  describe.each(MODES)('%s mode with SVGO (default configuration)', key => {
    it('keeps the keyframes block exactly once and leaves a well-formed sprite', async() => {
      expect.hasAssertions();

      const sprite = await compileSprite(key, ['svgo'], { 'anim.svg': SRC, 'other.svg': SRC });
      const shapes = readShapes(sprite);

      expect(shapes).toHaveLength(2);

      for (const { style } of shapes) {
        expect(count(style, '@keyframes'), style).toBe(1);
        expect(style).toBe('@keyframes turn{0%{stroke-dashoffset:22}to{stroke-dashoffset:0}}');
      }

      expect(sprite).not.toContain('{stroke-dashoffset:0{');
    });
  });

  describe.each(MODES)('%s mode with SVGO that keeps the classes', key => {
    it('renames the class consistently in the style and the class attribute, and keeps the keyframes once', async() => {
      expect.hasAssertions();

      const sprite = await compileSprite(key, SVGO_KEEPING_CLASSES, { 'anim.svg': SRC, 'other.svg': SRC });
      const shapes = readShapes(sprite);

      expect(shapes.map(({ classes }) => classes)).toStrictEqual([['aspin'], ['bspin']]);

      for (const { style, classes } of shapes) {
        const [name] = classes;

        expect(count(style, '@keyframes'), style).toBe(1);
        expect(style).toBe(`@keyframes turn{0%{stroke-dashoffset:22}to{stroke-dashoffset:0}}.${name}{animation:turn 2s linear infinite;fill:red}@media (min-width:5px){@media print{.${name}{opacity:.5}}}`);
      }
    });
  });
});

describe('B3: test/fixture/svg/animation/keyframes.svg', () => {
  const fixture = path.join(paths.fixtures, 'svg/animation/keyframes.svg');
  const source = fs.readFileSync(fixture, 'utf8');
  const OLD_CORRUPTION = 'stroke-dashoffset:0{stroke-dashoffset:0}';

  /**
   * @param {Array} transform   Shape transformations
   * @returns {Promise<string>} Symbol sprite
   */
  const compileFixture = async transform => {
    const spriter = new SVGSpriter({ log: false, shape: { transform }, mode: { symbol: true } });
    spriter.add(fixture, 'keyframes.svg', source);

    return String((await spriter.compileAsync()).result.symbol.sprite.contents);
  };

  it('compiles without SVGO to a style with the keyframes once and the classes renamed, without corruption', async() => {
    expect.hasAssertions();

    const sprite = await compileFixture([]);
    const [{ style, classes }] = readShapes(sprite);

    expect(sprite).not.toContain(OLD_CORRUPTION);
    expect(style).not.toMatch(/stroke-dashoffset:\s*0\s*\{/);
    expect(count(style, '@keyframes dashAnim')).toBe(1);
    expect(style).toContain('animation: dashAnim 1s linear both;');
    expect(style).toMatch(/@keyframes dashAnim \{\s*from \{\s*stroke-dashoffset: 22;\s*\}\s*to \{\s*stroke-dashoffset: 0;\s*\}\s*\}/);
    expect(style).toContain('.ast0{');
    expect(style).toContain('.ast1{');
    expect(style).toContain('.adraw {');
    expect(classes.sort()).toStrictEqual(['adraw', 'ast0', 'ast1']);
    // Whitespace between the rules is kept
    expect(style).toContain('}\n        .ast1{');
  });

  it('compiles with SVGO to a style with the keyframes once, without corruption', async() => {
    expect.hasAssertions();

    const sprite = await compileFixture(['svgo']);
    const [{ style }] = readShapes(sprite);

    expect(sprite).not.toContain(OLD_CORRUPTION);
    expect(style).toBe('@keyframes dashAnim{0%{stroke-dashoffset:22}to{stroke-dashoffset:0}}');
  });

  it('compiles with SVGO that keeps the classes to a style with all rules and the keyframes once', async() => {
    expect.hasAssertions();

    const sprite = await compileFixture(SVGO_KEEPING_CLASSES);
    const [{ style, classes }] = readShapes(sprite);

    expect(sprite).not.toContain(OLD_CORRUPTION);
    expect(count(style, '@keyframes')).toBe(1);
    expect(style).toContain('@keyframes dashAnim{0%{stroke-dashoffset:22}to{stroke-dashoffset:0}}');
    expect(classes.sort()).toStrictEqual(['adraw', 'ast0', 'ast1']);

    for (const name of classes) {
      expect(style, name).toContain(`.${name}{`);
    }
  });
});
