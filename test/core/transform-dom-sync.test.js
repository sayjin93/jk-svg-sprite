/**
 * End-to-end tests of `shape.svg.current` after custom transforms (index.js `_transformShape()`): a transform
 * that edits `shape.dom` without calling `setSVG()` must not have its edit undone by a later transform that
 * works on `shape.svg.current`.
 *
 * F15. an edit of `shape.dom` and a later `setSVG(shape.svg.current.replace(...))` both end up in the sprite
 * F16. `shape.svg.current` holds the dom edit when the next transform runs
 * F17. a transform that calls `setSVG()` itself keeps its result; one that calls back with an error skips the shape
 */

import os from 'node:os';
import path from 'node:path';
import SVGSpriter from '../../lib/index.js';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect id="r" width="5" height="5"/></svg>';

/**
 * Compile a single shape named `icon.svg` through the given transforms
 *
 * @param {Array<Function>} transforms      Custom transforms
 * @returns {Promise<string>}               The symbol sprite
 */
const compileWith = async transforms => {
  const spriter = new SVGSpriter({
    log: false,
    dest: path.join(os.tmpdir(), 'jk-svg-sprite-transform-dom-sync'),
    svg: { namespaceIDs: false },
    shape: { transform: transforms },
    mode: { symbol: true }
  });

  spriter.add(path.join(os.tmpdir(), 'jk-svg-sprite-transform-dom-sync-shapes', 'icon.svg'), 'icon.svg', SVG);

  const { result } = await spriter.compileAsync();

  return String(result.symbol.sprite.contents);
};

/**
 * A transform that sets `fill="blue"` on the rectangle through the DOM only
 *
 * @param {object} shape    Shape
 * @param {object} _spriter Spriter
 * @param {Function} done   Callback
 */
const fillBlue = (shape, _spriter, done) => {
  shape.dom.getElementsByTagName('rect')[0].setAttribute('fill', 'blue');
  done(null);
};

describe('F15: a DOM edit followed by a setSVG() on the current source', () => {
  it('keeps both the fill and the width change', async() => {
    expect.hasAssertions();

    const widen = (shape, _spriter, done) => {
      shape.setSVG(shape.svg.current.replace('width="5"', 'width="6"'));
      done(null);
    };

    const sprite = await compileWith([fillBlue, widen]);

    expect(sprite).toContain('fill="blue"');
    expect(sprite).toContain('<rect id="r" width="6"');
    expect(sprite).not.toContain('width="5"');
  });

  it('does not keep the fill without the first transform', async() => {
    expect.hasAssertions();

    const widen = (shape, _spriter, done) => {
      shape.setSVG(shape.svg.current.replace('width="5"', 'width="6"'));
      done(null);
    };

    const sprite = await compileWith([widen]);

    expect(sprite).not.toContain('fill="blue"');
    expect(sprite).toContain('width="6"');
  });
});

describe('F16: shape.svg.current after a transform that only edits the DOM', () => {
  it('contains the edit when the next transform runs', async() => {
    expect.hasAssertions();

    let seen;
    const inspect = (shape, _spriter, done) => {
      seen = shape.svg.current;
      done(null);
    };

    await compileWith([fillBlue, inspect]);

    expect(seen).toContain('fill="blue"');
  });

  it('is the source without the edit if no transform edited the DOM', async() => {
    expect.hasAssertions();

    let seen;
    const inspect = (shape, _spriter, done) => {
      seen = shape.svg.current;
      done(null);
    };

    await compileWith([inspect]);

    expect(seen).not.toContain('fill=');
    expect(seen).toContain('<rect');
  });
});

describe('F17: transforms that call setSVG() or fail', () => {
  it('keeps the result of a transform that calls setSVG() itself', async() => {
    expect.hasAssertions();

    const replace = (shape, _spriter, done) => {
      shape.setSVG('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><circle id="c" r="4"/></svg>');
      done(null);
    };

    const sprite = await compileWith([replace]);

    expect(sprite).toContain('<circle id="c" r="4"');
    expect(sprite).not.toContain('<rect');
  });

  it('keeps the result of a setSVG() that follows a DOM edit in the same transform', async() => {
    expect.hasAssertions();

    const both = (shape, _spriter, done) => {
      shape.dom.getElementsByTagName('rect')[0].setAttribute('fill', 'red');
      shape.setSVG('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><circle id="c" r="4"/></svg>');
      done(null);
    };

    const sprite = await compileWith([both]);

    expect(sprite).toContain('<circle id="c" r="4"');
    expect(sprite).not.toContain('fill="red"');
  });

  it('skips the shape if a transform calls back with an error', async() => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({
      log: false,
      dest: path.join(os.tmpdir(), 'jk-svg-sprite-transform-dom-sync'),
      svg: { namespaceIDs: false },
      shape: {
        transform: [
          fillBlue,
          (shape, _spriter, done) => done(shape.name === 'bad.svg' ? new Error('no good') : null)
        ]
      },
      mode: { symbol: true }
    });

    for (const name of ['good.svg', 'bad.svg']) {
      spriter.add(path.join(os.tmpdir(), 'jk-svg-sprite-transform-dom-sync-shapes', name), name, SVG);
    }

    const { result } = await spriter.compileAsync();
    const sprite = String(result.symbol.sprite.contents);

    expect(sprite).toContain('id="good"');
    expect(sprite).not.toContain('id="bad"');
  });
});
