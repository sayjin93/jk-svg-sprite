/**
 * End-to-end tests for bug fixes, run against real spriters and real DOMs:
 *
 * 1. a failing shape transform (or complement) skips the shape instead of aborting the run (queue.js)
 * 2. `fileSize` is provided per mode, for the modes that render an example (layouter.js)
 * 3. no redundant `xmlns` declarations below `<symbol>` and below elements that declare nothing (shape.js)
 * 4. a distributed copy serialized standalone is well-formed XML (shape.js)
 * 5. an XLink `href` written with a non-`xlink` prefix is rewritten in place by `setNamespace()` (shape.js)
 * 6. a shape transform calling back with `false` drops the shape instead of hanging the run (index.js, queue.js)
 * 7. a per-mode `svg.transform` takes a function or an array and replaces the global list (config.js, layouter.js)
 * 8. defs/symbol/stack sprites know their mode key (mode/standalone.js)
 * 9. a shape transform that throws, rejects, or calls back more than once no longer crashes or hangs the run (index.js)
 * 10. sprites of different modes that resolve to the same path are reported (index.js)
 * 11. per-mode `svg.namespaceIDs`, `namespaceClassnames`, `namespaceIDPrefix` and `precision` take effect (shape.js, mode/*.js)
 * 12. the global `svg.precision` accepts `0` (integers) and treats anything negative or unparsable as full precision (config.js)
 * 13. `resetNamespace()` undoes the namespacing whatever options were used, so that a wider namespace gets applied to all shapes (shape.js, index.js)
 * 14. shapes keep their namespaces across compiles, whatever the order they were added in or the modes compiled (index.js)
 * 15. a shape transform that never calls back is given up on after `shape.transformTimeout`, and a late call is ignored (config.js, index.js)
 * 16. a failing SVGO transform logs a single error line, and exceptions of the processing chain are no SVGO failures (transform/svgo.js)
 * 17. `data.<key>.shapes[n].svg` keeps the value of the compile run it belongs to (mode/defs.js, mode/stack.js, mode/symbol.js)
 * 18. `shape.title` and `shape.description` reference the current document after `resetNamespace()` (shape.js)
 */

import path from 'node:path';
import { format } from 'node:util';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import SVGSpriter from '../../lib/index.js';
import { addFixtureFiles } from '../helpers/add-files.js';
import { paths } from '../helpers/constants.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_DECLARATION = `xmlns="${SVG_NS}"`;

const cwdWithoutDims = path.join(paths.fixtures, 'svg/special/without-dims');
const cwdCss = path.join(paths.fixtures, 'svg/css');
const cssFiles = ['weather-clear.svg', 'weather-snow.svg', 'weather-storm.svg'];

const SRC = `<svg ${SVG_DECLARATION} width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>`;

/**
 * Parse XML strictly: any warning, error or fatal error throws
 *
 * @param {string} xml    XML
 * @returns {Document}    Document
 */
const parseStrict = xml => new DOMParser({
  onError: (level, message) => {
    throw new Error(`${level}: ${message}`);
  }
}).parseFromString(xml, 'text/xml');

/**
 * @param {object} file   Vinyl file
 * @returns {string}      File contents
 */
const text = file => String(file.contents);

/**
 * Create a quiet spriter whose `error()` calls can be inspected
 *
 * @param {object} config   Spriter config
 * @returns {SVGSpriter}    Spriter
 */
const createSpriter = config => {
  const spriter = new SVGSpriter({ log: false, ...config });

  vi.spyOn(spriter, 'error');

  return spriter;
};

/**
 * Create a logger that records every message, in the shape the spriter recognises as a logger
 *
 * @returns {object}    Logger with a `messages(level)` accessor
 */
const createCapturingLogger = () => {
  const entries = [];
  const record = level => (...args) => {
    entries.push({ level, message: format(...args) });
  };

  return {
    level: 'debug',
    transports: [],
    log: (level, ...args) => record(level)(...args),
    error: record('error'),
    warn: record('warn'),
    info: record('info'),
    verbose: record('verbose'),
    debug: record('debug'),
    messages: level => entries.filter(entry => entry.level === level).map(entry => entry.message)
  };
};

/**
 * Fail fast instead of hanging the suite if the promise never settles
 *
 * @param {Promise} promise   Promise
 * @param {number} ms         Time to wait
 * @returns {Promise}         Promise that settles with the original one or rejects after `ms`
 */
const withTimeout = (promise, ms = 5000) => {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms: the run did not finish (hang)`)), ms);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * @param {Function} fn   Function expected to throw
 * @returns {any}         The thrown value, or `undefined` if nothing was thrown
 */
const catchError = fn => {
  try {
    fn();
  } catch (error) {
    return error;
  }
};

/**
 * Run a function, then watch for a moment for exceptions and rejections nobody handled
 *
 * The probes are added next to the handlers of the test runner and removed again afterwards.
 *
 * @param {Function} fn       Function (may be asynchronous)
 * @returns {Promise<Array>}  Everything that surfaced as an uncaught exception or unhandled rejection
 */
const collectProcessErrors = async fn => {
  const surfaced = [];
  const probe = error => {
    surfaced.push(error);
  };

  process.on('uncaughtException', probe);
  process.on('unhandledRejection', probe);

  try {
    await fn();
    // Late callbacks, timers and rejections get a chance to surface
    await new Promise(resolve => {
      setTimeout(resolve, 40);
    });
  } finally {
    process.off('uncaughtException', probe);
    process.off('unhandledRejection', probe);
  }

  return surfaced;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('bug 1: a failing shape transform or complement skips the shape', () => {
  it('1a: compileAsync() resolves with an empty sprite and one error log per shape if every transform fails', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({
      shape: {
        dest: 'shapes',
        transform: [(shape, _spriter, callback) => callback(new Error(`cannot transform ${shape.name}`))]
      },
      mode: { symbol: true, css: true }
    });
    spriter.add('/base/a.svg', 'a.svg', SRC);
    spriter.add('/base/b.svg', 'b.svg', SRC);

    const { result, data } = await spriter.compileAsync();

    expect(text(result.symbol.sprite)).not.toContain('<symbol');
    expect(data.symbol.shapes).toStrictEqual([]);
    expect(data.css.shapes).toStrictEqual([]);
    expect(result.shapes).toStrictEqual([]);
    expect(spriter.error).toHaveBeenCalledTimes(2);
    expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', 'a.svg', 'cannot transform a.svg');
    expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', 'b.svg', 'cannot transform b.svg');
  });

  it('1b: a string error skips only that shape, the other one ends up in the sprite', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({
      shape: {
        dest: 'shapes',
        transform: [(shape, _spriter, callback) => callback(shape.name === 'bad.svg' ? 'plain string failure' : null)]
      },
      mode: { symbol: true }
    });
    spriter.add('/base/bad.svg', 'bad.svg', SRC);
    spriter.add('/base/good.svg', 'good.svg', SRC);

    const { result, data } = await spriter.compileAsync();
    const sprite = text(result.symbol.sprite);

    expect(sprite).toContain('id="good"');
    expect(sprite).not.toContain('id="bad"');
    expect(data.symbol.shapes.map(shape => shape.name)).toStrictEqual(['good']);
    expect(result.shapes.map(file => path.basename(file.path))).toStrictEqual(['good.svg']);
    expect(spriter.error).toHaveBeenCalledTimes(1);
    expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', 'bad.svg', 'plain string failure');
  });

  it('1c: an error from shape.complement skips the shape', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ shape: { dest: 'shapes' }, mode: { symbol: true } });
    const transformShape = spriter._transformShape.bind(spriter);

    // The shape module only exports a factory, so make the shape's own `complement` fail
    vi.spyOn(spriter, '_transformShape').mockImplementation((shape, callback) => {
      if (shape.name === 'bad.svg') {
        shape.complement = complementCallback => complementCallback(new Error('cannot complement'), shape);
      }

      transformShape(shape, callback);
    });

    spriter.add('/base/bad.svg', 'bad.svg', SRC);
    spriter.add('/base/good.svg', 'good.svg', SRC);

    const { result } = await spriter.compileAsync();
    const sprite = text(result.symbol.sprite);

    expect(sprite).toContain('id="good"');
    expect(sprite).not.toContain('id="bad"');
    expect(result.shapes).toHaveLength(1);
    expect(spriter.error).toHaveBeenCalledTimes(1);
    expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', 'bad.svg', 'cannot complement');
  });

  it('1: the run still completes when the failing shape is the only one in flight (queue empties)', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({
      shape: { transform: [(_shape, _spriter, callback) => callback(new Error('boom'))] },
      mode: { symbol: true }
    });
    spriter.add('/base/only.svg', 'only.svg', SRC);

    await expect(spriter.compileAsync()).resolves.toHaveProperty('result.symbol.sprite');
    expect(spriter.error).toHaveBeenCalledTimes(1);
  });
});

describe('bug 2: fileSize is set per mode if the mode has an example', () => {
  const sizeOfSource = `${SRC.length} Bytes`;

  it('2a: css with example gets a size string, symbol without example gets null', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { css: { example: true }, symbol: true } });
    spriter.add('/base/a.svg', 'a.svg', SRC);
    spriter.add('/base/b.svg', 'b.svg', SRC);

    const { data } = await spriter.compileAsync();

    expect(data.css.shapes).toHaveLength(2);
    expect(data.symbol.shapes).toHaveLength(2);

    for (const shape of data.css.shapes) {
      expect(typeof shape.fileSize).toBe('string');
      expect(shape.fileSize).not.toBe('');
      expect(shape.fileSize).toBe(sizeOfSource);
    }

    for (const shape of data.symbol.shapes) {
      expect(shape.fileSize).toBeNull();
    }
  });

  it('2b: example given as an object with a dest enables it too', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { css: { example: { dest: 'x.html' } }, symbol: true } });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result, data } = await spriter.compileAsync();

    expect(path.basename(result.css.example.path)).toBe('x.html');
    expect(data.css.shapes[0].fileSize).toBe(sizeOfSource);
    expect(data.symbol.shapes[0].fileSize).toBeNull();
  });

  it('2: without any example every mode keeps fileSize null', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { css: true, symbol: true } });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { data } = await spriter.compileAsync();

    expect(data.css.shapes[0].fileSize).toBeNull();
    expect(data.symbol.shapes[0].fileSize).toBeNull();
  });

  it.each(['css', 'symbol'])('2c: the rendered example of the %s mode contains the size string', async mode => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { [mode]: { example: true } } });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result, data } = await spriter.compileAsync();
    const { fileSize } = data[mode].shapes[0];

    expect(fileSize).toBe(sizeOfSource);
    expect(text(result[mode].example)).toContain(fileSize);
  });
});

describe('bug 3: no redundant xmlns below <symbol> or below elements that declare nothing', () => {
  // Everything from the first shape element on: the sprite root is allowed to declare the namespace
  const afterRoot = (sprite, marker) => sprite.slice(sprite.indexOf(marker));

  describe.each([false, true])('3a: symbol sprite from the without-dims fixtures, inline: %s', inline => {
    it('has no xmlns="svg" on any descendant of <symbol>', async() => {
      expect.hasAssertions();

      const spriter = createSpriter({ mode: { symbol: { inline } } });
      addFixtureFiles(spriter, ['100x100.svg', '2048x2048.svg'], cwdWithoutDims);

      const { result } = await spriter.compileAsync();
      const sprite = text(result.symbol.sprite);

      expect(sprite.match(/<symbol /g)).toHaveLength(2);
      expect(afterRoot(sprite, '<symbol')).not.toContain(SVG_DECLARATION);
    });
  });

  it('3a: the nested <svg> elements of the symbols are still in the SVG namespace', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { symbol: true } });
    addFixtureFiles(spriter, ['100x100.svg', '2048x2048.svg'], cwdWithoutDims);

    const { result } = await spriter.compileAsync();
    const sprite = parseStrict(text(result.symbol.sprite));
    const symbols = [...sprite.getElementsByTagNameNS(SVG_NS, 'symbol')];

    expect(symbols).toHaveLength(2);

    for (const symbol of symbols) {
      const nested = [...symbol.getElementsByTagNameNS(SVG_NS, 'svg')];

      expect(nested.length).toBeGreaterThan(0);

      for (const element of [symbol, ...symbol.getElementsByTagName('*')]) {
        // A declaration attribute named `xmlns` (no prefix) with the SVG namespace is the redundant one
        expect(element.getAttribute('xmlns'), element.tagName).not.toBe(SVG_NS);
      }
    }
  });

  describe.each([
    ['defs', '<defs'],
    ['symbol', '<symbol'],
    ['stack', '<style']
  ])('3b: a nested <svg xmlns> below a <g> without declarations, %s sprite', (mode, marker) => {
    const NESTED = `<svg ${SVG_DECLARATION} xmlns:xlink="${XLINK_NS}" width="10" height="10" viewBox="0 0 10 10"><g><svg ${SVG_DECLARATION} id="inner"><path d="M0 0h1v1z"/></svg></g></svg>`;

    it.each([false, true])('loses the declaration, inline: %s', async inline => {
      expect.hasAssertions();

      const spriter = createSpriter({ shape: { transform: [] }, svg: { namespaceIDs: false }, mode: { [mode]: { inline } } });
      spriter.add('/base/nested.svg', 'nested.svg', NESTED);

      const { result } = await spriter.compileAsync();
      const sprite = text(result[mode].sprite);

      expect(sprite).toContain('id="inner"');
      expect(afterRoot(sprite, marker)).not.toContain(SVG_DECLARATION);
    });

    it('stays well-formed and keeps the nested svg in the SVG namespace', async() => {
      expect.hasAssertions();

      const spriter = createSpriter({ shape: { transform: [] }, svg: { namespaceIDs: false }, mode: { [mode]: true } });
      spriter.add('/base/nested.svg', 'nested.svg', NESTED);

      const { result } = await spriter.compileAsync();
      const sprite = parseStrict(text(result[mode].sprite));
      const nested = [...sprite.getElementsByTagNameNS(SVG_NS, 'svg')].find(element => element.getAttribute('id') === 'inner');

      expect(nested).toBeTruthy();
      expect(nested.namespaceURI).toBe(SVG_NS);
      expect(nested.parentNode.localName).toBe('g');
      expect(nested.parentNode.namespaceURI).toBe(SVG_NS);
    });
  });

  describe.each([false, true])('3c: declarations that must stay, symbol sprite, inline: %s', inline => {
    const OTHER_NS = 'urn:other';
    const KEEP = `<svg ${SVG_DECLARATION} xmlns:xlink="${XLINK_NS}" width="10" height="10" viewBox="0 0 10 10"><foreignObject width="10" height="10"><div xmlns="${XHTML_NS}"><svg ${SVG_DECLARATION} id="in-xhtml"><use xlink:href="#a"/></svg></div></foreignObject><g xmlns:xlink="${OTHER_NS}" xlink:foo="1"><use xmlns:xlink="${XLINK_NS}" xlink:href="#b"/></g></svg>`;
    let sprite;

    beforeEach(async() => {
      const spriter = createSpriter({ shape: { transform: [] }, svg: { namespaceIDs: false }, mode: { symbol: { inline } } });
      spriter.add('/base/keep.svg', 'keep.svg', KEEP);

      const { result } = await spriter.compileAsync();
      const raw = text(result.symbol.sprite);

      // An inline sprite is meant to be embedded in HTML and carries no declarations of its own
      sprite = inline ? parseStrict(`<svg ${SVG_DECLARATION} xmlns:xlink="${XLINK_NS}">${raw}</svg>`).documentElement.firstChild : parseStrict(raw).documentElement;
    });

    it('keeps the XHTML default namespace below <foreignObject>', () => {
      expect.hasAssertions();

      const divs = sprite.getElementsByTagNameNS(XHTML_NS, 'div');

      expect(divs).toHaveLength(1);
      expect(divs.item(0).getAttribute('xmlns')).toBe(XHTML_NS);
    });

    it('keeps the <svg xmlns=svg> nested inside the XHTML subtree', () => {
      expect.hasAssertions();

      const nested = [...sprite.getElementsByTagNameNS(SVG_NS, 'svg')].find(element => element.getAttribute('id') === 'in-xhtml');

      expect(nested).toBeTruthy();
      expect(nested.getAttribute('xmlns')).toBe(SVG_NS);
      expect(nested.parentNode.namespaceURI).toBe(XHTML_NS);
      expect(nested.getElementsByTagNameNS(SVG_NS, 'use').item(0).getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#a');
    });

    it('keeps xmlns:xlink re-declared below an ancestor that rebinds xlink to another URI', () => {
      expect.hasAssertions();

      const group = sprite.getElementsByTagNameNS(SVG_NS, 'g').item(0);
      const use = group.getElementsByTagNameNS(SVG_NS, 'use').item(0);

      expect(group.getAttribute('xmlns:xlink')).toBe(OTHER_NS);
      expect(group.getAttributeNodeNS(OTHER_NS, 'foo').value).toBe('1');
      expect(use.getAttribute('xmlns:xlink')).toBe(XLINK_NS);
      expect(use.getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#b');
    });
  });
});

describe('bug 4: a distributed copy serialized standalone is well-formed XML', () => {
  const setup = async() => {
    const spriter = createSpriter({
      shape: {
        dest: 'shapes',
        align: path.join(paths.fixtures, 'yaml/align.mixed.yaml'),
        dimension: { maxWidth: 200, maxHeight: 200 }
      },
      mode: { css: true }
    });
    addFixtureFiles(spriter, cssFiles, cwdCss);

    return spriter.compileAsync();
  };

  it('4c: every result.shapes file parses without error and the copies reference their master', async() => {
    expect.hasAssertions();

    const { result } = await setup();
    // weather-clear is distributed to two alignments, so there is at least one copy
    const documents = result.shapes.map(file => parseStrict(text(file)));
    const copies = documents.filter(document => document.documentElement.localName === 'use');

    expect(result.shapes.length).toBeGreaterThan(cssFiles.length);
    expect(copies.length).toBeGreaterThan(0);

    for (const { documentElement } of copies) {
      expect(documentElement.namespaceURI).toBe(SVG_NS);
      expect(documentElement.getAttributeNodeNS(XLINK_NS, 'href').value).toMatch(/^#\S+$/);
    }
  });

  it('4c: the href of a copy points to the id of a shape that exists in the run', async() => {
    expect.hasAssertions();

    const { result, data } = await setup();
    const ids = new Set(data.css.shapes.map(shape => shape.name));
    const copies = result.shapes
      .map(file => parseStrict(text(file)).documentElement)
      .filter(element => element.localName === 'use');

    expect(copies.length).toBeGreaterThan(0);

    for (const copy of copies) {
      expect(ids.has(copy.getAttributeNodeNS(XLINK_NS, 'href').value.slice(1))).toBe(true);
    }
  });

  it('4: the sprite of the same run is well-formed and its copies are bare <use> elements', async() => {
    expect.hasAssertions();

    const { result } = await setup();
    const sprite = text(result.css.sprite);

    expect(() => parseStrict(sprite)).not.toThrow();
  });
});

describe('bug 5: an XLink href with a non-xlink prefix is rewritten in place', () => {
  const sources = [
    ['x:href (non-xlink prefix)', `<svg ${SVG_DECLARATION} xmlns:x="${XLINK_NS}" width="10" height="10" viewBox="0 0 10 10"><defs><path id="a" d="M0 0h1v1z"/></defs><use x:href="#a"/></svg>`, 'x:href'],
    ['xlink:href (ordinary prefix)', `<svg ${SVG_DECLARATION} xmlns:xlink="${XLINK_NS}" width="10" height="10" viewBox="0 0 10 10"><defs><path id="a" d="M0 0h1v1z"/></defs><use xlink:href="#a"/></svg>`, 'xlink:href']
  ];

  /**
   * @param {Element} root    Root element to search
   * @returns {Element}       The <use> element
   */
  const findUse = root => root.getElementsByTagNameNS(SVG_NS, 'use').item(0);

  /**
   * Attributes of an element that are not namespace declarations
   *
   * @param {Element} element   Element
   * @returns {Array}           [name, value] pairs
   */
  const plainAttributes = element => [...element.attributes]
    .filter(({ name }) => name !== 'xmlns' && !name.startsWith('xmlns:'))
    .map(({ name, value }) => [name, value]);

  /**
   * Check that the <use> carries one href attribute, namespaced, pointing to an id of the same document
   *
   * @param {Document} document     Parsed document
   * @param {string} attribute      Expected attribute name
   */
  const expectResolvingReference = (document, attribute) => {
    const use = findUse(document.documentElement);
    const attributes = plainAttributes(use);

    expect(attributes).toHaveLength(1);
    expect(attributes[0][0]).toBe(attribute);
    expect(use.getAttribute('xlink:href') === null || attribute === 'xlink:href').toBe(true);

    const target = attributes[0][1];

    expect(target).toMatch(/^#.+/);
    expect(target).not.toBe('#a');
    expect(use.getAttributeNodeNS(XLINK_NS, 'href').value).toBe(target);

    const referenced = [...document.documentElement.getElementsByTagName('*')]
      .filter(element => element.getAttribute('id') === target.slice(1));

    expect(referenced).toHaveLength(1);
  };

  describe.each(sources)('5a/5c: shape file from %s', (name, source, attribute) => {
    it('has one namespaced href pointing to the namespaced id', async() => {
      expect.hasAssertions();

      const spriter = createSpriter({ shape: { dest: 'shapes', transform: [] }, svg: { namespaceIDs: true }, mode: { defs: true } });
      spriter.add('/base/c.svg', 'c.svg', source);

      const { result } = await spriter.compileAsync();

      expect(result.shapes).toHaveLength(1);
      expectResolvingReference(parseStrict(text(result.shapes[0])), attribute);
    });
  });

  describe.each(['defs', 'symbol', 'stack'])('5b: %s sprite', mode => {
    it.each(sources)('is well-formed and the reference resolves in the same document for %s', async(name, source, attribute) => {
      expect.hasAssertions();

      const spriter = createSpriter({ shape: { dest: 'shapes', transform: [] }, svg: { namespaceIDs: true }, mode: { [mode]: true } });
      spriter.add('/base/c.svg', 'c.svg', source);

      const { result } = await spriter.compileAsync();
      const sprite = parseStrict(text(result[mode].sprite));

      expectResolvingReference(sprite, attribute);
      expectResolvingReference(parseStrict(text(result.shapes[0])), attribute);
    });
  });

  it('5a: the same rewritten id is used by the definition and the reference', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ shape: { dest: 'shapes', transform: [] }, svg: { namespaceIDs: true }, mode: { defs: true } });
    spriter.add('/base/c.svg', 'c.svg', sources[0][1]);

    const { result } = await spriter.compileAsync();
    const shape = parseStrict(text(result.shapes[0])).documentElement;
    const path = shape.getElementsByTagNameNS(SVG_NS, 'path').item(0);

    expect(findUse(shape).getAttribute('x:href')).toBe(`#${path.getAttribute('id')}`);
  });
});

describe('fix 6: a shape transform calling back with false drops the shape', () => {
  const NAMES = ['drop.svg', 'keep.svg'];
  const DROPPED_LOG = 'Skipping "drop.svg" (dropped by a transform)';

  /**
   * A transform dropping the shapes with the given names, recording what it saw
   *
   * @param {Array<string>} names     Names of the shapes to drop
   * @param {Array<string>} seen      Receives the names of the shapes the transform ran for
   * @param {boolean} defer           Call back asynchronously
   * @returns {Function}              Shape transform
   */
  const dropper = (names, seen = [], defer = false) => (shape, _spriter, callback) => {
    seen.push(shape.name);

    const result = names.includes(shape.name) ? false : null;

    if (defer) {
      setTimeout(() => callback(result), 5);
    } else {
      callback(result);
    }
  };

  /**
   * Record, per shape, whether `shape.complement()` ran
   *
   * @param {SVGSpriter} spriter        Spriter
   * @param {Array<string>} complemented  Receives the names of the complemented shapes
   */
  const recordComplements = (spriter, complemented) => {
    const transformShape = spriter._transformShape.bind(spriter);

    vi.spyOn(spriter, '_transformShape').mockImplementation((shape, callback) => {
      const complement = shape.complement.bind(shape);

      shape.complement = complementCallback => {
        complemented.push(shape.name);
        complement(complementCallback);
      };

      transformShape(shape, callback);
    });
  };

  describe.each([
    ['a function', transform => transform],
    ['a { custom } object', transform => ({ custom: transform })]
  ])('6a: one of two shapes dropped, transform given as %s', (form, wrap) => {
    describe.each([
      ['synchronously', false],
      ['asynchronously', true]
    ])('calling back %s', (when, defer) => {
      it('resolves, leaves the dropped shape out everywhere and logs it at verbose level only', async() => {
        expect.hasAssertions();

        const logger = createCapturingLogger();
        const laterSaw = [];
        const complemented = [];
        const spriter = new SVGSpriter({
          log: logger,
          shape: {
            dest: 'shapes',
            transform: [
              wrap(dropper(['drop.svg'], [], defer)),
              wrap((shape, _spriter, callback) => {
                laterSaw.push(shape.name);
                callback();
              })
            ]
          },
          mode: { symbol: true, css: true }
        });

        recordComplements(spriter, complemented);

        for (const name of NAMES) {
          spriter.add(`/base/${name}`, name, SRC);
        }

        const { result, data } = await withTimeout(spriter.compileAsync());
        const sprite = text(result.symbol.sprite);

        expect(sprite).toContain('id="keep"');
        expect(sprite).not.toContain('id="drop"');
        expect(data.symbol.shapes.map(shape => shape.name)).toStrictEqual(['keep']);
        expect(data.css.shapes.map(shape => shape.name)).toStrictEqual(['keep']);
        expect(result.shapes.map(file => path.basename(file.path))).toStrictEqual(['keep.svg']);

        expect(logger.messages('verbose')).toContain(DROPPED_LOG);
        expect(logger.messages('verbose').filter(message => message.startsWith('Skipping'))).toStrictEqual([DROPPED_LOG]);
        expect(logger.messages('error')).toStrictEqual([]);

        // A dropped shape is neither handed to the following transforms nor complemented
        expect(laterSaw).toStrictEqual(['keep.svg']);
        expect(complemented).toStrictEqual(['keep.svg']);
      });
    });
  });

  it('6a: the same holds for the callback form of compile()', async() => {
    expect.hasAssertions();

    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({
      log: logger,
      shape: { transform: [dropper(['drop.svg'])] },
      mode: { symbol: true }
    });

    for (const name of NAMES) {
      spriter.add(`/base/${name}`, name, SRC);
    }

    const { error, result } = await withTimeout(new Promise(resolve => {
      spriter.compile((compileError, compileResult) => resolve({ error: compileError, result: compileResult }));
    }));

    expect(error).toBeNull();
    expect(text(result.symbol.sprite)).toContain('id="keep"');
    expect(text(result.symbol.sprite)).not.toContain('id="drop"');
  });

  it('6b: dropping every shape resolves with an empty sprite', async() => {
    expect.hasAssertions();

    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({
      log: logger,
      shape: { dest: 'shapes', transform: [dropper(NAMES)] },
      mode: { symbol: true, css: true }
    });

    for (const name of NAMES) {
      spriter.add(`/base/${name}`, name, SRC);
    }

    const { result, data } = await withTimeout(spriter.compileAsync());

    expect(text(result.symbol.sprite)).not.toContain('<symbol');
    expect(data.symbol.shapes).toStrictEqual([]);
    expect(data.css.shapes).toStrictEqual([]);
    expect(result.shapes).toStrictEqual([]);
    expect(logger.messages('verbose')).toContain('Skipping "drop.svg" (dropped by a transform)');
    expect(logger.messages('verbose')).toContain('Skipping "keep.svg" (dropped by a transform)');
    expect(logger.messages('error')).toStrictEqual([]);
  });

  describe('6c: the built-in svgo transform in a list with a custom transform that drops shapes', () => {
    const COMMENT_SRC = `<svg ${SVG_DECLARATION} width="10" height="10" viewBox="0 0 10 10"><!-- remove me --><path d="M0 0h10v10z"/></svg>`;

    /**
     * @param {Array} transform     shape.transform list
     * @returns {SVGSpriter}        Spriter with the svgo transformer spied on
     */
    const create = transform => {
      const spriter = new SVGSpriter({ log: createCapturingLogger(), shape: { transform }, mode: { symbol: true } });

      vi.spyOn(spriter._shapeTransformers, 'svgo');

      for (const name of NAMES) {
        spriter.add(`/base/${name}`, name, COMMENT_SRC);
      }

      return spriter;
    };

    it('runs svgo for every shape when the dropping transform comes after it', async() => {
      expect.hasAssertions();

      const spriter = create(['svgo', dropper(['drop.svg'])]);
      const { result } = await withTimeout(spriter.compileAsync());
      const sprite = text(result.symbol.sprite);

      expect(spriter._shapeTransformers.svgo).toHaveBeenCalledTimes(2);
      expect(sprite).toContain('id="keep"');
      expect(sprite).not.toContain('id="drop"');
      // svgo really ran on the shape that stayed
      expect(sprite).not.toContain('remove me');
    });

    it('runs svgo only for the shapes that were not dropped before it', async() => {
      expect.hasAssertions();

      const spriter = create([dropper(['drop.svg']), 'svgo']);
      const { result } = await withTimeout(spriter.compileAsync());
      const sprite = text(result.symbol.sprite);

      expect(spriter._shapeTransformers.svgo).toHaveBeenCalledTimes(1);
      expect(sprite).toContain('id="keep"');
      expect(sprite).not.toContain('id="drop"');
      expect(sprite).not.toContain('remove me');
    });
  });
});

describe('fix 7: a per-mode svg.transform takes a function or an array and replaces the global list', () => {
  const mark = name => svg => `${svg}<!--${name}-->`;
  const INVALID_MESSAGE = catchError(() => new SVGSpriter({ log: false, svg: { transform: 'x' } })).message;

  /**
   * @param {object} config     Spriter config
   * @param {object} [modes]    Modes to pass to compile()
   * @returns {Promise<{result: object, data: object}>}   Compiled spriter
   */
  const run = async(config, modes) => {
    const spriter = createSpriter(config);
    spriter.add('/base/a.svg', 'a.svg', SRC);

    return modes ? spriter.compileAsync(modes) : spriter.compileAsync();
  };

  it('7: the message of the global option is the one the per-mode checks are compared with', () => {
    expect.hasAssertions();

    expect(INVALID_MESSAGE).toBe('Expected transform property to be a function or array');
  });

  describe.each([
    ['the constructor config', false],
    ['the modes given to compile()', true]
  ])('7a/7b/7c: modes given in %s', (where, viaCompile) => {
    /**
     * @param {object} global     Global svg options
     * @param {object} modes      Modes
     * @returns {Promise<{result: object, data: object}>}   Compiled spriter
     */
    const compileModes = (global, modes) => viaCompile ?
      run({ svg: global, mode: { symbol: true } }, modes) :
      run({ svg: global, mode: modes });

    it('7a: a function replaces the global transforms for that mode only', async() => {
      expect.hasAssertions();

      const { result } = await compileModes({ transform: mark('global') }, {
        symbol: { svg: { transform: mark('mode') } },
        defs: true
      });

      expect(text(result.symbol.sprite)).toContain('<!--mode-->');
      expect(text(result.symbol.sprite)).not.toContain('<!--global-->');
      expect(text(result.defs.sprite)).toContain('<!--global-->');
      expect(text(result.defs.sprite)).not.toContain('<!--mode-->');
    });

    it('7a: a function applies where there is no global transform at all', async() => {
      expect.hasAssertions();

      const { result } = await compileModes({}, { symbol: { svg: { transform: mark('mode') } }, defs: true });

      expect(text(result.symbol.sprite)).toContain('<!--mode-->');
      expect(text(result.defs.sprite)).not.toContain('<!--');
    });

    it('7b: an array replaces the global array instead of merging by index', async() => {
      expect.hasAssertions();

      const { result } = await compileModes({ transform: [mark('g1'), mark('g2')] }, {
        symbol: { svg: { transform: [mark('m')] } },
        defs: true
      });
      const symbol = text(result.symbol.sprite);

      expect(symbol).toContain('<!--m-->');
      expect(symbol).not.toContain('<!--g1-->');
      expect(symbol).not.toContain('<!--g2-->');
      expect(text(result.defs.sprite)).toContain('<!--g1--><!--g2-->');
    });

    it('7b: a longer array than the global one runs all of its entries in order', async() => {
      expect.hasAssertions();

      const { result } = await compileModes({ transform: [mark('g1')] }, {
        symbol: { svg: { transform: [mark('m1'), mark('m2'), mark('m3')] } }
      });
      const symbol = text(result.symbol.sprite);

      expect(symbol).toContain('<!--m1--><!--m2--><!--m3-->');
      expect(symbol).not.toContain('<!--g1-->');
    });

    it('7c: an empty array turns the transforms off for that mode', async() => {
      expect.hasAssertions();

      const { result } = await compileModes({ transform: [mark('g1'), mark('g2')] }, {
        symbol: { svg: { transform: [] } },
        defs: true
      });

      expect(text(result.symbol.sprite)).not.toContain('<!--');
      expect(text(result.defs.sprite)).toContain('<!--g1--><!--g2-->');
    });

    it('7c: the sprite of a mode with an empty array equals the sprite of a run without any transform', async() => {
      expect.hasAssertions();

      const withEmptyOverride = await compileModes({ transform: mark('g1') }, { symbol: { svg: { transform: [] } } });
      const withoutTransform = await compileModes({}, { symbol: true });

      expect(text(withEmptyOverride.result.symbol.sprite)).toBe(text(withoutTransform.result.symbol.sprite));
    });
  });

  describe.each([
    ['a string', 'x'],
    ['a number', 42],
    ['a plain object', {}]
  ])('7d: %s as per-mode svg.transform', (kind, value) => {
    const modes = () => ({ symbol: { svg: { transform: value } } });

    it('throws a TypeError from the constructor with the message of the global option', () => {
      expect.hasAssertions();

      const error = catchError(() => new SVGSpriter({ log: false, mode: modes() }));

      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe(INVALID_MESSAGE);
    });

    it('throws a TypeError synchronously from compile(modes, cb) without calling back or queuing a run', async() => {
      expect.hasAssertions();

      const spriter = createSpriter({ mode: { symbol: true } });
      const callback = () => {
        throw new Error('the callback must not be called');
      };

      spriter.add('/base/a.svg', 'a.svg', SRC);

      const error = catchError(() => spriter.compile(modes(), callback));

      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe(INVALID_MESSAGE);

      // The spriter stays usable
      await expect(spriter.compileAsync()).resolves.toHaveProperty('result.symbol.sprite');
    });

    it('rejects compileAsync(modes) with a TypeError', async() => {
      expect.hasAssertions();

      const spriter = createSpriter({ mode: { symbol: true } });
      spriter.add('/base/a.svg', 'a.svg', SRC);

      const error = await withTimeout(spriter.compileAsync(modes())).catch(compileError => compileError);

      expect(error).toBeInstanceOf(TypeError);
      expect(error.message).toBe(INVALID_MESSAGE);
    });
  });

  describe('7e: the svg object of the user is not mutated', () => {
    it.each([
      ['function', () => mark('mode')],
      ['array', () => [mark('m1'), mark('m2')]]
    ])('%s form, mode in the constructor config', async(form, createTransform) => {
      expect.hasAssertions();

      const transform = createTransform();
      const entries = Array.isArray(transform) ? [...transform] : null;
      const svg = { namespaceIDs: false, transform };
      const before = { ...svg };

      const { result } = await run({ mode: { symbol: { svg } } });

      expect(text(result.symbol.sprite)).toContain(entries ? '<!--m1--><!--m2-->' : '<!--mode-->');
      expect(svg).toStrictEqual(before);
      expect(svg.transform).toBe(transform);

      if (entries) {
        expect(transform).toStrictEqual(entries);
      }
    });

    it.each([
      ['function', () => mark('mode')],
      ['array', () => [mark('m1'), mark('m2')]]
    ])('%s form, mode given to compile()', async(form, createTransform) => {
      expect.hasAssertions();

      const transform = createTransform();
      const svg = { namespaceIDs: false, transform };
      const before = { ...svg };

      const { result } = await run({ mode: { symbol: true } }, { symbol: { svg } });

      expect(text(result.symbol.sprite)).toContain(Array.isArray(transform) ? '<!--m1--><!--m2-->' : '<!--mode-->');
      expect(svg).toStrictEqual(before);
      expect(svg.transform).toBe(transform);
    });

    it('the global svg object is not mutated either', async() => {
      expect.hasAssertions();

      const transform = [mark('g1'), mark('g2')];
      const svg = { transform };

      await run({ svg, mode: { symbol: { svg: { transform: [mark('m')] } }, defs: true } });

      expect(svg.transform).toBe(transform);
      expect(transform).toHaveLength(2);
    });
  });

  describe('7f: no per-mode override behaves as before', () => {
    it.each([
      ['no mode options', () => true],
      ['an empty svg object', () => ({ svg: {} })],
      ['other svg options without a transform', () => ({ svg: { rootAttributes: {} } })]
    ])('output equals the one of the same run with only the global transform: %s', async(name, createModeConfig) => {
      expect.hasAssertions();

      const baseline = await run({ svg: { transform: [mark('g1'), mark('g2')] }, mode: { symbol: true, defs: true } });
      const { result } = await run({ svg: { transform: [mark('g1'), mark('g2')] }, mode: { symbol: createModeConfig(), defs: createModeConfig() } });

      expect(text(result.symbol.sprite)).toBe(text(baseline.result.symbol.sprite));
      expect(text(result.defs.sprite)).toBe(text(baseline.result.defs.sprite));
      expect(text(result.symbol.sprite)).toContain('<!--g1--><!--g2-->');
    });

    it('a per-mode svg option other than transform keeps the global transforms', async() => {
      expect.hasAssertions();

      const { result } = await run({
        svg: { transform: mark('global') },
        mode: { symbol: { svg: { xmlDeclaration: false } } }
      });
      const sprite = text(result.symbol.sprite);

      expect(sprite).toContain('<!--global-->');
      expect(sprite).not.toContain('<?xml');
    });
  });
});

describe('fix 8: defs, symbol and stack sprites know their mode key', () => {
  const MODES = () => ({
    symbol: true,
    symbolInline: { mode: 'symbol', inline: true },
    defs: true,
    myStack: { mode: 'stack' }
  });

  it('8a: data and result carry all four keys with the right key, mode and inline flag', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: MODES() });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result, data } = await spriter.compileAsync();

    expect(Object.keys(data).sort()).toStrictEqual(['defs', 'myStack', 'symbol', 'symbolInline']);
    expect(Object.keys(result).sort()).toStrictEqual(['defs', 'myStack', 'symbol', 'symbolInline']);

    expect(data.symbolInline.key).toBe('symbolInline');
    expect(data.symbolInline.mode).toBe('symbol');
    expect(data.symbolInline.inline).toBe(true);
    expect(data.symbol.key).toBe('symbol');
    expect(data.symbol.mode).toBe('symbol');
    expect(data.symbol.inline).toBe(false);
    expect(data.defs.key).toBe('defs');
    expect(data.defs.mode).toBe('defs');
    expect(data.myStack.key).toBe('myStack');
    expect(data.myStack.mode).toBe('stack');
  });

  it('8a: the four results hold distinct sprites', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: MODES() });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result } = await spriter.compileAsync();
    const sprites = ['symbol', 'symbolInline', 'defs', 'myStack'].map(key => result[key].sprite);

    expect(new Set(sprites).size).toBe(4);
    expect(new Set(sprites.map(text)).size).toBe(4);
  });

  it('8b: the example of a custom-keyed standalone mode defaults to sprite.<key>.html', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({
      mode: {
        symbolInline: { mode: 'symbol', inline: true, example: true },
        myDefs: { mode: 'defs', example: true },
        myStack: { mode: 'stack', example: true }
      }
    });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result } = await spriter.compileAsync();

    expect(path.basename(result.symbolInline.example.path)).toBe('sprite.symbolInline.html');
    expect(path.basename(result.myDefs.example.path)).toBe('sprite.myDefs.html');
    expect(path.basename(result.myStack.example.path)).toBe('sprite.myStack.html');
  });

  it('8b: a mode keyed by its own name keeps sprite.<mode>.html', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { symbol: { example: true }, defs: { example: true }, stack: { example: true } } });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result } = await spriter.compileAsync();

    expect(path.basename(result.symbol.example.path)).toBe('sprite.symbol.html');
    expect(path.basename(result.defs.example.path)).toBe('sprite.defs.html');
    expect(path.basename(result.stack.example.path)).toBe('sprite.stack.html');
  });

  it('8b: an explicit example dest still wins over the key', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({ mode: { symbolInline: { mode: 'symbol', inline: true, example: { dest: 'own.html' } } } });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result } = await spriter.compileAsync();

    expect(path.basename(result.symbolInline.example.path)).toBe('own.html');
  });

  it('8c: css and view with custom keys keep their key, mode and example name', async() => {
    expect.hasAssertions();

    const spriter = createSpriter({
      mode: {
        myCss: { mode: 'css', example: true },
        myView: { mode: 'view', example: true }
      }
    });
    spriter.add('/base/a.svg', 'a.svg', SRC);

    const { result, data } = await spriter.compileAsync();

    expect(data.myCss.key).toBe('myCss');
    expect(data.myCss.mode).toBe('css');
    expect(data.myView.key).toBe('myView');
    expect(data.myView.mode).toBe('view');
    expect(path.basename(result.myCss.example.path)).toBe('sprite.myCss.html');
    expect(path.basename(result.myView.example.path)).toBe('sprite.myView.html');
  });
});

describe('fix 9: a shape transform that misbehaves neither crashes nor hangs the run', () => {
  const NAMES = ['bad.svg', 'good.svg'];

  /**
   * Create a spriter that logs into a capturing logger
   *
   * @param {Array} transform     shape.transform list
   * @param {object} [config]     Further spriter config
   * @returns {{spriter: SVGSpriter, logger: object}}   Spriter and logger
   */
  const create = (transform, config = {}) => {
    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({ log: logger, shape: { transform }, mode: { symbol: true }, ...config });

    return { spriter, logger };
  };

  /**
   * Add the shapes of this block, expecting that adding does not throw
   *
   * @param {SVGSpriter} spriter      Spriter
   * @param {Array<string>} names     Shape names
   */
  const addAll = (spriter, names = NAMES) => {
    expect(() => {
      for (const name of names) {
        spriter.add(`/base/${name}`, name, SRC);
      }
    }).not.toThrow();
  };

  it('9a: extra values passed to a callback do not shift the arguments of the next transform', async() => {
    expect.hasAssertions();

    const thirdArguments = [];
    const { spriter, logger } = create([
      (_shape, _spriter, callback) => callback(null, 'extra', 42),
      (_shape, _spriter, callback) => {
        thirdArguments.push(typeof callback);
        callback();
      }
    ]);

    addAll(spriter);

    const { result } = await withTimeout(spriter.compileAsync());
    const sprite = text(result.symbol.sprite);

    expect(thirdArguments).toStrictEqual(['function', 'function']);
    expect(sprite).toContain('id="bad"');
    expect(sprite).toContain('id="good"');
    expect(logger.messages('error')).toStrictEqual([]);
  });

  describe('9b: a transform that throws synchronously', () => {
    const throwingFor = (name, value) => (shape, _spriter, callback) => {
      if (shape.name === name) {
        throw value;
      }

      callback();
    };

    it('skips only that shape, logs one error and neither throws from add() nor hangs compileAsync()', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([throwingFor('bad.svg', new Error('kaboom'))]);

      addAll(spriter);

      const { result, data } = await withTimeout(spriter.compileAsync());
      const sprite = text(result.symbol.sprite);

      expect(sprite).toContain('id="good"');
      expect(sprite).not.toContain('id="bad"');
      expect(data.symbol.shapes.map(shape => shape.name)).toStrictEqual(['good']);
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (kaboom)']);
    });

    it('does the same for the callback form of compile()', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([throwingFor('bad.svg', new Error('kaboom'))]);

      addAll(spriter);

      const { error, result } = await withTimeout(new Promise(resolve => {
        spriter.compile((compileError, compileResult) => resolve({ error: compileError, result: compileResult }));
      }));

      expect(error).toBeNull();
      expect(text(result.symbol.sprite)).toContain('id="good"');
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (kaboom)']);
    });

    it('is caught after an earlier asynchronous transform too: no uncaught exception, no hang', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([
        (_shape, _spriter, callback) => {
          setTimeout(() => callback(null), 5);
        },
        throwingFor('bad.svg', new Error('late kaboom'))
      ]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="good"');
      expect(sprite).not.toContain('id="bad"');
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (late kaboom)']);
    });

    it('treats `throw undefined` as a failure with a message of its own', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([throwingFor('bad.svg', undefined)]);

      addAll(spriter);

      const { result } = await withTimeout(spriter.compileAsync());
      const sprite = text(result.symbol.sprite);

      expect(sprite).toContain('id="good"');
      expect(sprite).not.toContain('id="bad"');
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (Transform failed with undefined)']);
    });
  });

  describe('9c: the svgo transform with an option that makes it throw outside of its own try/catch', () => {
    it('skips the shapes with an error log and completes the run', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([{ svgo: { plugins: {} } }], { svg: { xmlDeclaration: false } });

      addAll(spriter);

      const { result, data } = await withTimeout(spriter.compileAsync());

      expect(text(result.symbol.sprite)).not.toContain('<symbol');
      expect(data.symbol.shapes).toStrictEqual([]);
      expect(logger.messages('error')).toHaveLength(2);
      expect(logger.messages('error')[0]).toMatch(/^Skipping "bad\.svg" \(.+\)$/);
      expect(logger.messages('error')[1]).toMatch(/^Skipping "good\.svg" \(.+\)$/);
    });
  });

  describe.each([
    ['a function', transform => transform],
    ['a { custom } object', transform => ({ custom: transform })]
  ])('9d: a callback called more than once, transform given as %s', (form, wrap) => {
    const REPEATED = name => `Ignoring repeated callback from the "custom" transform of "${name}"`;

    it('ignores the repeated synchronous call', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([wrap((_shape, _spriter, callback) => {
        callback();
        callback();
      })]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="bad"');
      expect(sprite).toContain('id="good"');
      expect(logger.messages('verbose')).toContain(REPEATED('bad.svg'));
      expect(logger.messages('verbose')).toContain(REPEATED('good.svg'));
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('ignores the repeated call that comes later through a timer', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([wrap((_shape, _spriter, callback) => {
        callback();
        setTimeout(callback, 5);
      })]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="bad"');
      expect(sprite).toContain('id="good"');
      expect(logger.messages('verbose')).toContain(REPEATED('bad.svg'));
      expect(logger.messages('verbose')).toContain(REPEATED('good.svg'));
      expect(logger.messages('error')).toStrictEqual([]);
    });
  });

  it('9d: a repeated call carrying an error does not skip the shape either', async() => {
    expect.hasAssertions();

    const { spriter, logger } = create([(_shape, _spriter, callback) => {
      callback();
      callback(new Error('too late'));
    }]);

    addAll(spriter);

    const { result } = await withTimeout(spriter.compileAsync());
    const sprite = text(result.symbol.sprite);

    expect(sprite).toContain('id="bad"');
    expect(sprite).toContain('id="good"');
    expect(logger.messages('verbose').filter(message => message.startsWith('Ignoring repeated callback from the "custom" transform of "bad.svg"'))).toHaveLength(1);
    expect(logger.messages('error')).toStrictEqual([]);
  });

  describe('9e: an asynchronous transform that rejects', () => {
    it('before calling back: skips the shape with an error log and leaves no unhandled rejection', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([async(shape, _spriter, callback) => {
        await Promise.resolve();

        if (shape.name === 'bad.svg') {
          throw new Error('async boom');
        }

        callback();
      }]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="good"');
      expect(sprite).not.toContain('id="bad"');
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (async boom)']);
    });

    it('after calling back: keeps the shapes, logs at verbose level and leaves no unhandled rejection', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([async(_shape, _spriter, callback) => {
        callback();
        await Promise.resolve();
        throw new Error('too late');
      }]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);
      const ignored = logger.messages('verbose').filter(message => message.startsWith('Ignoring rejection from'));

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="bad"');
      expect(sprite).toContain('id="good"');
      expect(ignored).toHaveLength(2);
      expect(ignored[0]).toMatch(/^Ignoring rejection from the "custom" transform of "(?:bad|good)\.svg"/);
      expect(ignored[0]).toContain('too late');
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('without a value: fails with a message of its own', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([(shape, _spriter, callback) => {
        if (shape.name === 'bad.svg') {
          return Promise.reject();
        }

        callback();
      }]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync());
      });
      const sprite = text(compiled.result.symbol.sprite);

      expect(surfaced).toStrictEqual([]);
      expect(sprite).toContain('id="good"');
      expect(sprite).not.toContain('id="bad"');
      expect(logger.messages('error')).toStrictEqual(['Skipping "bad.svg" (Transform failed with undefined)']);
    });
  });

  describe('9f: exceptions that do not belong to the transform are not swallowed', () => {
    it('a transform that calls back and then throws synchronously still throws from add()', () => {
      expect.hasAssertions();

      const { spriter, logger } = create([(_shape, _spriter, callback) => {
        callback();
        throw new Error('after the callback');
      }]);

      const error = catchError(() => spriter.add('/base/bad.svg', 'bad.svg', SRC));

      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe('after the callback');
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('an exception of the compile callback is rethrown and not reported as a transform error', () => {
      expect.hasAssertions();

      const pending = [];
      const { spriter, logger } = create([(_shape, _spriter, callback) => {
        pending.push(callback);
      }]);
      const compileCallback = vi.fn(() => {
        throw new Error('from the compile callback');
      });

      addAll(spriter);
      spriter.compile(compileCallback);

      // The last transform to finish completes the run, so the callback runs on top of its stack
      const error = catchError(() => {
        for (const callback of pending) {
          callback();
        }
      });

      expect(compileCallback).toHaveBeenCalledTimes(1);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe('from the compile callback');
      expect(logger.messages('error')).toStrictEqual([]);
    });
  });
});

describe('fix 10: sprites that resolve to the same path are reported', () => {
  const HINT_SPRITE = 'set a different "dest" or "sprite" for one of them';
  const dest = path.join(paths.tmp, 'collisions');
  const SPRITE_PATH = path.join('symbol', 'svg', 'sprite.symbol.svg');

  /**
   * Compile a single shape with the given config (nothing gets written)
   *
   * @param {object} config     Spriter config
   * @returns {Promise<{logger: object, error: Error|null, result: object, data: object}>}   Logger and compile outcome
   */
  const run = async config => {
    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({ log: logger, dest, ...config });

    spriter.add('/base/a.svg', 'a.svg', SRC);

    const outcome = await withTimeout(new Promise(resolve => {
      spriter.compile((error, result, data) => resolve({ error, result, data }));
    }));

    return { logger, ...outcome };
  };

  describe('10a: two modes of the same type with default paths', () => {
    const modes = () => ({ symbol: true, symbolInline: { mode: 'symbol', inline: true } });

    it('logs exactly one error naming both keys, the sprite path and what to change', async() => {
      expect.hasAssertions();

      const { logger } = await run({ mode: modes() });
      const errors = logger.messages('error');

      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('«symbol»');
      expect(errors[0]).toContain('«symbolInline»');
      expect(errors[0]).toContain(`"${SPRITE_PATH}"`);
      expect(errors[0]).toContain(HINT_SPRITE);
      expect(errors[0]).toBe(`Sprites «symbol» and «symbolInline» both produce "${SPRITE_PATH}"; ${HINT_SPRITE}`);
    });

    it('leaves the compile result alone: both keys are there and the callback gets no error', async() => {
      expect.hasAssertions();

      const { error, result, data } = await run({ mode: modes() });

      expect(error).toBeNull();
      expect(Object.keys(result).sort()).toStrictEqual(['symbol', 'symbolInline']);
      expect(Object.keys(data).sort()).toStrictEqual(['symbol', 'symbolInline']);
      expect(text(result.symbol.sprite)).toContain('<symbol');
      expect(text(result.symbolInline.sprite)).toContain('<symbol');
      expect(result.symbol.sprite.path).toBe(result.symbolInline.sprite.path);
    });

    it('is reported for the callback form and for compileAsync() alike', async() => {
      expect.hasAssertions();

      const logger = createCapturingLogger();
      const spriter = new SVGSpriter({ log: logger, dest, mode: modes() });

      spriter.add('/base/a.svg', 'a.svg', SRC);

      const { result } = await withTimeout(spriter.compileAsync());

      expect(Object.keys(result).sort()).toStrictEqual(['symbol', 'symbolInline']);
      expect(logger.messages('error')).toHaveLength(1);
    });
  });

  describe('10b: the paths are told apart', () => {
    it('by a different sprite for one of the modes', async() => {
      expect.hasAssertions();

      const { logger, result } = await run({ mode: { symbol: true, symbolInline: { mode: 'symbol', inline: true, sprite: 'svg/inline.svg' } } });

      expect(path.basename(result.symbolInline.sprite.path)).toBe('inline.svg');
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('by a different dest for one of the modes', async() => {
      expect.hasAssertions();

      const { logger, result } = await run({ mode: { symbol: true, symbolInline: { mode: 'symbol', inline: true, dest: 'inline' } } });

      expect(result.symbolInline.sprite.path).toBe(path.join(dest, 'inline', 'svg', 'sprite.symbol.svg'));
      expect(logger.messages('error')).toStrictEqual([]);
    });
  });

  describe('10c: two css modes rendering a stylesheet', () => {
    it('logs one line for the sprite and one for the stylesheet', async() => {
      expect.hasAssertions();

      const css = () => ({ mode: 'css', render: { css: true }, bust: false });
      const { logger } = await run({ mode: { first: css(), second: css() } });
      const errors = logger.messages('error');

      expect(errors).toStrictEqual([
        `Sprites «first» and «second» both produce "${path.join('css', 'svg', 'sprite.css.svg')}"; ${HINT_SPRITE}`,
        `Sprites «first» and «second» both produce "${path.join('css', 'sprite.css')}"; set a different "dest" or "render.css.dest" for one of them`
      ]);
    });
  });

  it('10d: three modes on one path say that all of them produce it', async() => {
    expect.hasAssertions();

    const { logger } = await run({ mode: { one: { mode: 'symbol' }, two: { mode: 'symbol' }, three: { mode: 'symbol' } } });
    const errors = logger.messages('error');

    expect(errors).toStrictEqual([`Sprites «one», «two» and «three» all produce "${SPRITE_PATH}"; ${HINT_SPRITE}`]);
  });

  it('10e: a mode whose sprite and stylesheet are the same file says that it produces it more than once', async() => {
    expect.hasAssertions();

    const { logger } = await run({ mode: { css: { sprite: 'both.css', render: { css: { dest: 'both.css' } }, bust: false } } });
    const errors = logger.messages('error');

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Sprite «css» produces');
    expect(errors[0]).toContain(`"${path.join('css', 'both.css')}" more than once`);
    expect(errors[0]).not.toContain('Sprites');
    expect(errors[0]).toContain('"sprite" or "render.css.dest"');
  });

  describe('10f: nothing to report', () => {
    it('for modes of different types', async() => {
      expect.hasAssertions();

      const { logger, result } = await run({ mode: { symbol: true, defs: true, css: true } });

      expect(Object.keys(result).sort()).toStrictEqual(['css', 'defs', 'symbol']);
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('for intermediate shape files, even if one of them has the path of a sprite', async() => {
      expect.hasAssertions();

      const { logger, result } = await run({
        shape: { dest: 'svg' },
        mode: { symbol: { dest: 'svg', sprite: 'a.svg' } }
      });

      expect(result.shapes.map(file => file.path)).toStrictEqual([result.symbol.sprite.path]);
      expect(logger.messages('error')).toStrictEqual([]);
    });

    it('for a single mode', async() => {
      expect.hasAssertions();

      const { logger } = await run({ mode: { symbol: true } });

      expect(logger.messages('error')).toStrictEqual([]);
    });
  });

  describe('10g: the path is shown relative to the main dest if it is inside of it', () => {
    it('does not show the absolute path of a sprite in dest', async() => {
      expect.hasAssertions();

      const { logger } = await run({ mode: { symbol: true, other: { mode: 'symbol' } } });
      const [message] = logger.messages('error');

      expect(message).toContain(`"${SPRITE_PATH}"`);
      expect(message).not.toContain(path.resolve(dest));
      expect(message).not.toContain(path.join(dest, SPRITE_PATH));
    });

    it('shows the absolute path of a sprite outside of dest', async() => {
      expect.hasAssertions();

      const outside = path.resolve(dest, '..', 'collisions-elsewhere');
      const { logger } = await run({ mode: { symbol: { dest: outside }, other: { mode: 'symbol', dest: outside } } });

      expect(logger.messages('error')).toStrictEqual([`Sprites «symbol» and «other» both produce "${path.join(outside, 'svg', 'sprite.symbol.svg')}"; ${HINT_SPRITE}`]);
    });
  });
});

describe('fix 11: per-mode svg options take effect', () => {
  const NS_SRC = `<svg ${SVG_DECLARATION} viewBox="0 0 10 10"><style>.c{fill:red}</style><defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p" class="c"/></svg>`;
  // The first shape gets the namespace `a`, the second one `b`
  const PLAIN = { id: 'id="p"', href: 'href="#p"', klass: 'class="c"', selector: '.c{fill:red}' };
  const NAMESPACED = { id: 'id="ap"', href: 'href="#ap"', klass: 'class="ac"', selector: '.ac{fill:red}' };

  /**
   * Create a spriter that has the given shapes
   *
   * @param {object} config           Spriter config (`shape.transform` defaults to none)
   * @param {Array<string>} names     Shape names
   * @returns {SVGSpriter}            Spriter
   */
  const build = (config, names = ['a.svg']) => {
    const spriter = new SVGSpriter({ log: false, ...config, shape: { transform: [], ...config.shape } });

    for (const name of names) {
      spriter.add(`/base/${name}`, name, NS_SRC);
    }

    return spriter;
  };

  /**
   * Compile a spriter built from the given config
   *
   * @param {object} config           Spriter config
   * @param {Array<string>} [names]   Shape names
   * @returns {Promise<{spriter: SVGSpriter, result: object, data: object}>}   Spriter and compile outcome
   */
  const compile = async(config, names) => {
    const spriter = build(config, names);
    const { result, data } = await withTimeout(spriter.compileAsync());

    return { spriter, result, data };
  };

  /**
   * @param {Document} doc    Document
   * @returns {Array}         All elements
   */
  const elementsOf = doc => [...doc.getElementsByTagName('*')];

  /**
   * @param {Document} doc    Document
   * @returns {Array<string>} The IDs of all elements that have one
   */
  const idsOf = doc => elementsOf(doc).map(element => element.getAttribute('id')).filter(Boolean);

  /**
   * @param {Document} doc    Document
   * @returns {Array<string>} The IDs that `href`, `xlink:href` and `url(#…)` references point to
   */
  const referencesOf = doc => {
    const references = [];

    for (const element of elementsOf(doc)) {
      for (let index = 0; index < element.attributes.length; index++) {
        const { localName, value } = element.attributes.item(index);

        if (localName === 'href' && value.startsWith('#')) {
          references.push(value.slice(1));
        }

        for (const match of value.matchAll(/url\(\s*["']?#([^)"'\s]+)/g)) {
          references.push(match[1]);
        }
      }
    }

    return references;
  };

  /**
   * @param {object} file     Sprite file
   * @returns {Array<string>} References in the sprite that do not resolve to an ID in the sprite
   */
  const unresolvedReferences = file => {
    const doc = parseStrict(text(file));
    const ids = new Set(idsOf(doc));

    return referencesOf(doc).filter(reference => !ids.has(reference));
  };

  /**
   * @param {object} files    Result of one compile run, keyed by mode key
   * @returns {object}        Sprite contents, keyed by mode key
   */
  const spritesOf = files => Object.fromEntries(Object.entries(files).filter(([key]) => key !== 'shapes').map(([key, resources]) => [key, text(resources.sprite)]));

  /**
   * @param {object} data     Data of one compile run, keyed by mode key
   * @returns {object}        `svg` of every shape, keyed by mode key
   */
  const shapeSVGsOf = data => Object.fromEntries(Object.entries(data).map(([key, mode]) => [key, mode.shapes.map(shape => shape.svg)]));

  describe('11a: namespaceIDs', () => {
    it('is switched off for one mode while the global option is on', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: true, namespaceClassnames: false },
        mode: { symbol: { svg: { namespaceIDs: false } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain(PLAIN.id);
      expect(text(result.symbol.sprite)).toContain(PLAIN.href);
      expect(text(result.defs.sprite)).toContain(NAMESPACED.id);
      expect(text(result.defs.sprite)).toContain(NAMESPACED.href);
      expect(text(result.defs.sprite)).not.toContain(PLAIN.id);
    });

    it('is switched on for one mode while the global option is off', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: false, namespaceClassnames: false },
        mode: { symbol: { svg: { namespaceIDs: true } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain(NAMESPACED.id);
      expect(text(result.symbol.sprite)).toContain(NAMESPACED.href);
      expect(text(result.symbol.sprite)).not.toContain(PLAIN.id);
      expect(text(result.defs.sprite)).toContain(PLAIN.id);
      expect(text(result.defs.sprite)).toContain(PLAIN.href);
    });
  });

  describe('11b: namespaceClassnames', () => {
    it('is switched off for one mode while the global option is on', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: false, namespaceClassnames: true },
        mode: { symbol: { svg: { namespaceClassnames: false } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain(PLAIN.klass);
      expect(text(result.symbol.sprite)).toContain(PLAIN.selector);
      expect(text(result.defs.sprite)).toContain(NAMESPACED.klass);
      expect(text(result.defs.sprite)).toContain(NAMESPACED.selector);
    });

    it('is switched on for one mode while the global option is off', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: false, namespaceClassnames: false },
        mode: { symbol: { svg: { namespaceClassnames: true } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain(NAMESPACED.klass);
      expect(text(result.symbol.sprite)).toContain(NAMESPACED.selector);
      expect(text(result.defs.sprite)).toContain(PLAIN.klass);
      expect(text(result.defs.sprite)).toContain(PLAIN.selector);
    });

    it('is independent of namespaceIDs: IDs stay namespaced where only class names are switched off', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: true, namespaceClassnames: true },
        mode: { symbol: { svg: { namespaceClassnames: false } } }
      });
      const sprite = text(result.symbol.sprite);

      expect(sprite).toContain(NAMESPACED.id);
      expect(sprite).toContain(NAMESPACED.href);
      expect(sprite).toContain(PLAIN.klass);
      expect(sprite).toContain(PLAIN.selector);
    });
  });

  describe('11c: namespaceIDPrefix', () => {
    it('changes the prefix for one mode only', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: true, namespaceClassnames: false, namespaceIDPrefix: 'glob-' },
        mode: { symbol: { svg: { namespaceIDPrefix: 'pre' } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain('id="preap"');
      expect(text(result.symbol.sprite)).toContain('href="#preap"');
      expect(text(result.symbol.sprite)).not.toContain('glob-');
      expect(text(result.defs.sprite)).toContain('id="glob-ap"');
      expect(text(result.defs.sprite)).toContain('href="#glob-ap"');
      expect(text(result.defs.sprite)).not.toContain('pre');
    });

    it('is the prefix of a mode that sets it where the global option has none', async() => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: { namespaceIDs: true, namespaceClassnames: false },
        mode: { symbol: { svg: { namespaceIDPrefix: 'pre' } }, defs: true }
      });

      expect(text(result.symbol.sprite)).toContain('id="preap"');
      expect(text(result.defs.sprite)).toContain('id="ap"');
    });
  });

  describe('11d: every mode honours an override', () => {
    const KEYS = {
      css: { mode: 'css' },
      view: { mode: 'view' },
      defs: { mode: 'defs' },
      defsInline: { mode: 'defs', inline: true },
      symbol: { mode: 'symbol' },
      symbolInline: { mode: 'symbol', inline: true },
      stack: { mode: 'stack' }
    };
    let outcome;

    beforeAll(async() => {
      const mode = {};

      for (const [key, config] of Object.entries(KEYS)) {
        mode[key] = { ...config, svg: { namespaceIDs: true, namespaceClassnames: true, namespaceIDPrefix: `${key}-` } };
      }

      outcome = await compile({ svg: { namespaceIDs: false, namespaceClassnames: false }, mode }, ['a.svg', 'b.svg']);
    });

    it.each(Object.keys(KEYS))('«%s» has its own prefix on the IDs, namespaced class names and resolving references', key => {
      expect.hasAssertions();

      const sprite = text(outcome.result[key].sprite);
      const ids = idsOf(parseStrict(sprite));

      expect(ids).toContain(`${key}-ap`);
      expect(ids).toContain(`${key}-bp`);
      expect(ids).not.toContain('p');
      expect(sprite).toContain(`href="#${key}-ap"`);
      expect(sprite).toContain('class="ac"');
      expect(sprite).toContain('.bc{fill:red}');
      expect(unresolvedReferences(outcome.result[key].sprite)).toStrictEqual([]);

      for (const otherKey of Object.keys(KEYS).filter(other => other !== key)) {
        expect(sprite).not.toContain(`"${otherKey}-`);
        expect(sprite).not.toContain(`#${otherKey}-`);
      }
    });
  });

  describe('11e: the options of one mode do not leak', () => {
    const OVERRIDES = () => ({
      symbol: { svg: { namespaceIDs: false } },
      defs: { svg: { namespaceIDPrefix: 'd-' } },
      stack: {},
      css: { svg: { namespaceClassnames: false } }
    });
    const GLOBAL = { namespaceIDs: true, namespaceClassnames: true };
    const NAMES = ['a.svg', 'b.svg'];

    it('gives every mode its own output, in either order of the keys', async() => {
      expect.hasAssertions();

      const forward = await compile({ svg: GLOBAL, mode: OVERRIDES() }, NAMES);
      const backward = await compile({ svg: GLOBAL, mode: Object.fromEntries(Object.entries(OVERRIDES()).reverse()) }, NAMES);

      expect(Object.keys(spritesOf(backward.result))).toStrictEqual(['css', 'stack', 'defs', 'symbol']);
      expect(spritesOf(backward.result)).toStrictEqual(spritesOf(forward.result));
      expect(shapeSVGsOf(backward.data)).toStrictEqual(shapeSVGsOf(forward.data));

      const sprites = spritesOf(forward.result);

      expect(sprites.symbol).toContain(PLAIN.id);
      expect(sprites.symbol).toContain(NAMESPACED.klass);
      expect(sprites.defs).toContain('id="d-ap"');
      expect(sprites.defs).toContain(NAMESPACED.klass);
      expect(sprites.stack).toContain(NAMESPACED.id);
      expect(sprites.stack).toContain(NAMESPACED.klass);
      expect(sprites.css).toContain(NAMESPACED.id);
      expect(sprites.css).toContain(PLAIN.klass);
    });

    it('gives every mode the output it has when it is compiled on its own', async() => {
      expect.hasAssertions();

      const together = await compile({ svg: GLOBAL, mode: OVERRIDES() }, NAMES);

      for (const [key, override] of Object.entries(OVERRIDES())) {
        const alone = await compile({ svg: GLOBAL, mode: { [key]: override } }, NAMES);

        expect(text(together.result[key].sprite)).toBe(text(alone.result[key].sprite));
        expect(shapeSVGsOf(together.data)[key]).toStrictEqual(shapeSVGsOf(alone.data)[key]);
      }
    });

    it('gives the same output when the spriter compiles a second time', async() => {
      expect.hasAssertions();

      const spriter = build({ svg: GLOBAL, mode: OVERRIDES() }, NAMES);
      const first = await withTimeout(spriter.compileAsync());
      const sprites = spritesOf(first.result);
      const shapeSVGs = shapeSVGsOf(first.data);
      const second = await withTimeout(spriter.compileAsync());

      expect(spritesOf(second.result)).toStrictEqual(sprites);
      expect(shapeSVGsOf(second.data)).toStrictEqual(shapeSVGs);
      // The ones of the first run still read the same
      expect(shapeSVGsOf(first.data)).toStrictEqual(shapeSVGs);
    });

    describe.each([
      ['namespacing on globally, off in the modes', { namespaceIDs: true, namespaceClassnames: true }, { namespaceIDs: false, namespaceClassnames: false }],
      ['namespacing off globally, on in the modes', { namespaceIDs: false, namespaceClassnames: false }, { namespaceIDs: true, namespaceClassnames: true, namespaceIDPrefix: 'x-' }]
    ])('the shape files and getShapes() with %s', (when, global, override) => {
      const config = mode => ({ svg: global, shape: { dest: 'shapes' }, mode });
      const modes = withOverride => ({
        symbol: withOverride ? { svg: override } : true,
        defs: withOverride ? { svg: override } : true,
        css: withOverride ? { svg: override } : true
      });

      it('are the same as without any override', async() => {
        expect.hasAssertions();

        const overridden = build(config(modes(true)), NAMES);
        const plain = build(config(modes(false)), NAMES);
        const [overriddenRun, plainRun] = await Promise.all([withTimeout(overridden.compileAsync()), withTimeout(plain.compileAsync())]);
        const shapeFiles = files => files.map(file => ({ path: file.path, contents: text(file) }));
        const getShapes = spriter => new Promise(resolve => {
          spriter.getShapes('elsewhere', (error, files) => resolve(files));
        });

        expect(overriddenRun.result.shapes).toHaveLength(2);
        expect(shapeFiles(overriddenRun.result.shapes)).toStrictEqual(shapeFiles(plainRun.result.shapes));
        expect(shapeFiles(await getShapes(overridden))).toStrictEqual(shapeFiles(await getShapes(plain)));
        // The override is in effect, the comparison is not between two plain runs
        expect(text(overriddenRun.result.symbol.sprite)).not.toBe(text(plainRun.result.symbol.sprite));
      });
    });

    it('lets data.<key>.shapes[n].svg, read after the compilation, match what is in the sprite of that key', async() => {
      expect.hasAssertions();

      const { result, data } = await compile({ svg: GLOBAL, mode: { ...OVERRIDES(), defsInline: { mode: 'defs', inline: true, svg: { namespaceIDs: false } } } }, NAMES);

      for (const [key, { shapes }] of Object.entries(data)) {
        const sprite = text(result[key].sprite);

        expect(shapes).toHaveLength(2);

        for (const shape of shapes) {
          expect(sprite).toContain(shape.svg);
        }
      }
    });

    it.each(['symbol', 'defs'])('lets the HTML example of the «%s» mode match the namespacing of its sprite', async mode => {
      expect.hasAssertions();

      const { result } = await compile({
        svg: GLOBAL,
        mode: {
          off: { mode, example: true, svg: { namespaceIDs: false, namespaceClassnames: false } },
          on: { mode, example: true, svg: { namespaceIDPrefix: 'on-' }, dest: 'on', sprite: 'svg/on.svg' }
        }
      }, NAMES);

      const off = text(result.off.example);
      const on = text(result.on.example);

      expect(text(result.off.sprite)).toContain(PLAIN.id);
      expect(off).toContain('<path id="p"');
      expect(off).toContain(PLAIN.href);
      expect(off).not.toContain('id="ap"');
      expect(off).toContain(PLAIN.klass);
      expect(on).toContain('<path id="on-ap"');
      expect(on).toContain('href="#on-ap"');
      expect(on).toContain('id="on-bp"');
      expect(on).not.toContain(PLAIN.id);
      expect(on).toContain(NAMESPACED.klass);
    });
  });

  describe.each([
    ['namespacing on globally', { namespaceIDs: true, namespaceClassnames: false, namespaceIDPrefix: 'g-' }],
    ['namespacing off globally', { namespaceIDs: false, namespaceClassnames: false }],
    ['only class names namespaced globally', { namespaceIDs: false, namespaceClassnames: true }]
  ])('11f: shape.dom with %s', (when, global) => {
    it('is neither replaced nor mutated by a mode with an override', async() => {
      expect.hasAssertions();

      const captured = [];
      const serialize = dom => new XMLSerializer().serializeToString(dom);
      const flipped = { namespaceIDs: !global.namespaceIDs, namespaceClassnames: !global.namespaceClassnames, namespaceIDPrefix: 'over-' };
      const spriter = build({
        svg: global,
        shape: {
          transform: [(shape, _spriter, callback) => {
            captured.push(shape);
            callback();
          }]
        }
      }, ['a.svg', 'b.svg']);

      const plain = await withTimeout(spriter.compileAsync({ symbol: true, defs: true, css: true }));
      const doms = captured.map(shape => ({ dom: shape.dom, xml: serialize(shape.dom) }));

      expect(doms).toHaveLength(2);

      const overridden = await withTimeout(spriter.compileAsync({ symbol: { svg: flipped }, defs: { svg: flipped }, css: { svg: flipped } }));

      // The sprites do differ, so the override was in effect
      expect(text(overridden.result.symbol.sprite)).not.toBe(text(plain.result.symbol.sprite));

      for (const [index, shape] of captured.entries()) {
        expect(shape.dom).toBe(doms[index].dom);
        expect(serialize(shape.dom)).toBe(doms[index].xml);
      }
    });
  });

  describe.each([
    ['all options on, a prefix', { namespaceIDs: true, namespaceClassnames: true, namespaceIDPrefix: 'g-' }],
    ['IDs only', { namespaceIDs: true, namespaceClassnames: false, namespaceIDPrefix: '' }],
    ['class names only', { namespaceIDs: false, namespaceClassnames: true, namespaceIDPrefix: '' }],
    ['all options off', { namespaceIDs: false, namespaceClassnames: false, namespaceIDPrefix: '' }]
  ])('11g: an override equal to the global option, %s', (when, global) => {
    const MODES = {
      css: { mode: 'css' },
      view: { mode: 'view' },
      defs: { mode: 'defs' },
      symbol: { mode: 'symbol' },
      symbolInline: { mode: 'symbol', inline: true },
      stack: { mode: 'stack' }
    };

    it('produces output byte-identical to the one without any override', async() => {
      expect.hasAssertions();

      const withOverride = Object.fromEntries(Object.entries(MODES).map(([key, config]) => [key, { ...config, svg: { ...global } }]));
      const plain = await compile({ svg: global, shape: { dest: 'shapes' }, mode: MODES }, ['a.svg', 'b.svg']);
      const overridden = await compile({ svg: global, shape: { dest: 'shapes' }, mode: withOverride }, ['a.svg', 'b.svg']);

      expect(spritesOf(overridden.result)).toStrictEqual(spritesOf(plain.result));
      expect(shapeSVGsOf(overridden.data)).toStrictEqual(shapeSVGsOf(plain.data));
      expect(overridden.result.shapes.map(text)).toStrictEqual(plain.result.shapes.map(text));
    });
  });

  describe.each([
    ['css', 'vertical'],
    ['css', 'horizontal'],
    ['view', 'vertical']
  ])('11i: distributed copies in a «%s» mode with a %s layout', (mode, layout) => {
    const align = path.join(paths.fixtures, 'yaml/align.mixed.yaml');

    /**
     * @param {object} svg              Global svg options
     * @param {object} [modeOptions]    Options of the mode
     * @returns {Promise<{result: object, data: object}>}   Compile outcome
     */
    const compileAligned = (svg, modeOptions = {}) => {
      const spriter = new SVGSpriter({
        log: false,
        svg,
        shape: { align, dimension: { maxWidth: 200, maxHeight: 200 } },
        mode: { [mode]: { layout, ...modeOptions } }
      });

      addFixtureFiles(spriter, cssFiles, cwdCss);

      return withTimeout(spriter.compileAsync());
    };

    it.each([
      ['namespaceIDs: false', { namespaceIDs: false }],
      ['a namespaceIDPrefix', { namespaceIDPrefix: 'pre' }]
    ])('compiles with %s: the references of the copies resolve and the sprite equals the one of the same global option', async(name, override) => {
      expect.hasAssertions();

      const { result, data } = await compileAligned({ namespaceIDs: true }, { svg: override });
      const global = await compileAligned({ namespaceIDs: true, ...override });
      const sprite = text(result[mode].sprite);

      expect(data[mode].shapes.filter(shape => shape.master).length).toBeGreaterThan(0);
      expect(unresolvedReferences(result[mode].sprite)).toStrictEqual([]);
      expect(sprite).toBe(text(global.result[mode].sprite));
      // The copies point to the shape they copy (a view's copy points to the view of that shape)
      expect(referencesOf(parseStrict(sprite))).toContain(mode === 'view' ? 'weather-clear-' : 'weather-clear');
    });
  });

  describe('11j: svg.precision of a css mode', () => {
    const FULL = [0, 100 * 10 / 30, 100 * 20 / 30, 100];

    /**
     * Four shapes of 10 x 10 in a row: the relative position of the 2nd one is 100 * 10 / 30 percent
     *
     * @param {object} globalSvg    Global svg options
     * @param {object} [modeSvg]    svg options of the mode (none if omitted)
     * @returns {Promise<{result: object, data: object}>}   Compile outcome
     */
    const compilePositions = (globalSvg, modeSvg) => {
      const spriter = new SVGSpriter({
        log: false,
        svg: globalSvg,
        shape: { transform: [] },
        mode: { css: { layout: 'horizontal', render: { css: true }, ...(modeSvg ? { svg: modeSvg } : {}) } }
      });

      for (const name of ['a', 'b', 'c', 'd']) {
        spriter.add(`/base/${name}.svg`, `${name}.svg`, SRC);
      }

      return withTimeout(spriter.compileAsync());
    };

    const positions = data => data.css.shapes.map(shape => shape.position.relative.x);

    it.each([
      [2, [0, 33.33, 66.67, 100]],
      ['2', [0, 33.33, 66.67, 100]],
      ['2.5', [0, 33.33, 66.67, 100]],
      ['2px', [0, 33.33, 66.67, 100]],
      [0, [0, 33, 67, 100]],
      [-1, FULL],
      [null, FULL],
      ['', FULL]
    ])('treats %j as %j', async(precision, expected) => {
      expect.hasAssertions();

      const { data } = await compilePositions({}, { precision });

      expect(positions(data)).toStrictEqual(expected);
    });

    it('shows in the rendered stylesheet', async() => {
      expect.hasAssertions();

      const { result } = await compilePositions({}, { precision: '2px' });
      const css = text(result.css.css);

      expect(css).toContain('33.33% 0');
      expect(css).toContain('66.67% 0');
      expect(css).not.toContain('33.333');
    });

    it('is inherited from the global option without an override', async() => {
      expect.hasAssertions();

      const none = await compilePositions({ precision: 1 });
      const empty = await compilePositions({ precision: 1 }, {});
      const undefinedPrecision = await compilePositions({ precision: 1 }, { precision: undefined });

      expect(positions(none.data)).toStrictEqual([0, 33.3, 66.7, 100]);
      expect(positions(empty.data)).toStrictEqual([0, 33.3, 66.7, 100]);
      expect(positions(undefinedPrecision.data)).toStrictEqual([0, 33.3, 66.7, 100]);
    });

    it('wins over the global option', async() => {
      expect.hasAssertions();

      const { data } = await compilePositions({ precision: 3 }, { precision: '1px' });

      expect(positions(data)).toStrictEqual([0, 33.3, 66.7, 100]);
    });
  });
});

describe('fix 12: the global svg.precision accepts 0', () => {
  const FULL = [0, 100 * 10 / 30, 100 * 20 / 30, 100];
  const INTEGERS = [0, 33, 67, 100];

  /**
   * Four shapes of 10 x 10 in a row: the relative position of the 2nd one is 100 * 10 / 30 percent
   *
   * @param {object} globalSvg    Global svg options
   * @param {object} [modeSvg]    svg options of the mode (none if omitted)
   * @returns {Promise<{result: object, data: object}>}   Compile outcome
   */
  const compilePositions = (globalSvg, modeSvg) => {
    const spriter = new SVGSpriter({
      log: false,
      svg: globalSvg,
      shape: { transform: [] },
      mode: { css: { layout: 'horizontal', render: { css: true }, ...(modeSvg ? { svg: modeSvg } : {}) } }
    });

    for (const name of ['a', 'b', 'c', 'd']) {
      spriter.add(`/base/${name}.svg`, `${name}.svg`, SRC);
    }

    return withTimeout(spriter.compileAsync());
  };

  const positions = data => data.css.shapes.map(shape => shape.position.relative.x);

  it.each([
    [0, INTEGERS],
    ['0', INTEGERS],
    [1, [0, 33.3, 66.7, 100]],
    ['2.5', [0, 33.33, 66.67, 100]],
    [-1, FULL],
    [null, FULL],
    ['', FULL],
    ['abc', FULL]
  ])('12b: a global precision of %j gives the positions %j', async(precision, expected) => {
    expect.hasAssertions();

    const { data } = await compilePositions({ precision });

    expect(positions(data)).toStrictEqual(expected);
  });

  it('12b: gives full precision without a global precision', async() => {
    expect.hasAssertions();

    const { data } = await compilePositions({});

    expect(positions(data)).toStrictEqual(FULL);
  });

  it.each([0, '0'])('12b: a global precision of %j gives the output of the same precision set in the mode', async precision => {
    expect.hasAssertions();

    const global = await compilePositions({ precision });
    const perMode = await compilePositions({}, { precision });

    expect(positions(global.data)).toStrictEqual(INTEGERS);
    expect(positions(perMode.data)).toStrictEqual(INTEGERS);
    expect(global.data.css.shapes.map(shape => shape.position)).toStrictEqual(perMode.data.css.shapes.map(shape => shape.position));
    expect(text(global.result.css.sprite)).toBe(text(perMode.result.css.sprite));
    expect(text(global.result.css.css)).toBe(text(perMode.result.css.css));
  });

  it('12b: a precision of the mode still wins over the global 0', async() => {
    expect.hasAssertions();

    const { data } = await compilePositions({ precision: 0 }, { precision: 2 });

    expect(positions(data)).toStrictEqual([0, 33.33, 66.67, 100]);
  });
});

describe('fix 13: resetNamespace() undoes the namespacing whatever options were used', () => {
  const SOURCE = `<svg ${SVG_DECLARATION} viewBox="0 0 10 10"><style>.c{fill:red}.ac{fill:blue}</style><defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p" class="c"/><use href="#p" class="ac"/></svg>`;
  const NAMES = count => Array.from({ length: count }, (_, index) => `s${String(index + 1).padStart(2, '0')}`);

  /**
   * @param {object} svg                 Global svg options
   * @param {Array<string>} names        Shape names
   * @returns {SVGSpriter}               Spriter that has the shapes
   */
  const build = (svg, names) => {
    const spriter = new SVGSpriter({ log: false, svg, shape: { transform: [] } });

    for (const name of names) {
      spriter.add(`/base/${name}.svg`, `${name}.svg`, SOURCE);
    }

    return spriter;
  };

  /**
   * Check the shapes of a sprite: namespaces of `width` letters, all of them distinct, no class name or id
   * shared by two shapes, and every reference resolving within its own shape
   *
   * @param {Array<object>} shapes    `data.<key>.shapes` of a compile run
   * @param {number} width            Letters of the namespace
   * @param {boolean} ids             IDs are namespaced
   * @returns {Array<string>}         The namespaces
   */
  const checkShapes = (shapes, width, ids) => {
    const prefixes = [];
    const seenClasses = new Map();
    const seenIds = new Map();

    for (const shape of shapes) {
      const doc = parseStrict(shape.svg);
      const elements = [...doc.getElementsByTagName('*')];
      const classes = new Set(elements.flatMap(element => (element.getAttribute('class') || '').split(' ')).filter(Boolean));
      const shapeIds = new Set(elements.map(element => element.getAttribute('id')).filter(Boolean));
      const prefix = new RegExp(`^([a-z]{${width}})c$`).exec(doc.getElementsByTagName('use')[0].getAttribute('class'));

      expect(prefix, `a ${width}-letter prefix on the classes of ${shape.name}: ${[...classes]}`).not.toBeNull();
      prefixes.push(prefix[1]);

      for (const name of classes) {
        expect(seenClasses.get(name), `class «${name}» of ${shape.name} is also in ${seenClasses.get(name)}`).toBeUndefined();
        seenClasses.set(name, shape.name);
      }

      // The selectors of the style element point to the classes of the shape
      const selectors = [...doc.getElementsByTagName('style')[0].textContent.matchAll(/\.([\w-]+)/g)].map(match => match[1]);

      expect(selectors.toSorted()).toStrictEqual([...classes].toSorted());

      if (ids) {
        expect(shapeIds.has(`${prefix[1]}p`), `id ${prefix[1]}p in ${shape.name}`).toBe(true);

        for (const id of shapeIds) {
          expect(seenIds.get(id), `id «${id}» of ${shape.name} is also in ${seenIds.get(id)}`).toBeUndefined();
          seenIds.set(id, shape.name);
        }
      }

      // The references resolve within the shape
      const references = elements.map(element => element.getAttribute('href')).filter(Boolean).map(reference => reference.slice(1));

      expect(references).toHaveLength(2);

      for (const reference of references) {
        expect(shapeIds.has(reference), `reference «${reference}» of ${shape.name} resolves within the shape`).toBe(true);
      }
    }

    expect(new Set(prefixes).size).toBe(shapes.length);

    return prefixes;
  };

  describe.each([
    ['class names only', { namespaceIDs: false, namespaceClassnames: true }, false],
    ['IDs and class names', { namespaceIDs: true, namespaceClassnames: true }, true]
  ])('13c: with %s namespaced', (when, svg, ids) => {
    it.each(['symbol', 'css'])('gives all shapes two-letter namespaces after the 27th shape was added to 26 (%s mode)', async mode => {
      expect.hasAssertions();

      const spriter = build(svg, NAMES(26));
      const first = await withTimeout(spriter.compileAsync({ [mode]: true }));

      expect(first.data[mode].shapes).toHaveLength(26);
      expect(checkShapes(first.data[mode].shapes, 1, ids)).toHaveLength(26);

      spriter.add('/base/s27.svg', 's27.svg', SOURCE);

      const second = await withTimeout(spriter.compileAsync({ [mode]: true }));

      expect(second.data[mode].shapes).toHaveLength(27);

      const prefixes = checkShapes(second.data[mode].shapes, 2, ids);

      // The same as if all 27 shapes had been there at the start
      const fresh = await withTimeout(build(svg, NAMES(27)).compileAsync({ [mode]: true }));

      expect(checkShapes(fresh.data[mode].shapes, 2, ids)).toStrictEqual(prefixes);
      expect(text(second.result[mode].sprite)).toBe(text(fresh.result[mode].sprite));
      expect(second.data[mode].shapes.map(shape => shape.svg)).toStrictEqual(fresh.data[mode].shapes.map(shape => shape.svg));
    });
  });
});

describe('fix 14: shapes keep their namespaces across compiles', () => {
  const SOURCE = `<svg ${SVG_DECLARATION} viewBox="0 0 10 10"><style>.c{fill:red}</style><defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p" class="c"/></svg>`;
  const SORTED = ['a', 'b', 'c', 'd', 'e'];
  const UNSORTED = ['d', 'a', 'e', 'c', 'b'];
  // Namespacing switched on globally, or only in the sprite of the mode
  const SCENARIOS = [
    ['namespacing on globally', { svg: { namespaceIDs: true, namespaceClassnames: true }, symbol: true }],
    ['namespacing off globally, on in the mode', { svg: { namespaceIDs: false, namespaceClassnames: false }, symbol: { svg: { namespaceIDs: true } } }]
  ];

  /**
   * Create a spriter that records its shapes (through the sort callback, which sees each of them on every run)
   *
   * @param {object} svg                Global svg options
   * @param {Array<string>} names       Shape names, in the order they are added
   * @returns {{spriter: SVGSpriter, shapes: Map<string, object>, add: Function}}   Spriter, the shapes seen so far by name, and a function adding shapes
   */
  const build = (svg, names = []) => {
    const shapes = new Map();
    const spriter = new SVGSpriter({
      log: false,
      svg,
      shape: {
        transform: [],
        sort: (shape1, shape2) => {
          shapes.set(shape1.id, shape1);
          shapes.set(shape2.id, shape2);

          return shape1.id === shape2.id ? 0 : (shape1.id > shape2.id ? 1 : -1);
        }
      }
    });
    const add = more => {
      for (const name of more) {
        spriter.add(`/base/${name}.svg`, `${name}.svg`, SOURCE);
      }
    };

    add(names);

    return { spriter, shapes, add };
  };

  /**
   * @param {object} files    Result of a compile run, keyed by mode key
   * @returns {object}        Sprite contents, keyed by mode key
   */
  const spritesOf = files => Object.fromEntries(Object.entries(files).filter(([key]) => key !== 'shapes').map(([key, resources]) => [key, text(resources.sprite)]));

  /**
   * @param {object} data     Data of a compile run, keyed by mode key
   * @returns {object}        `svg` of every shape, keyed by mode key
   */
  const shapeSVGsOf = data => Object.fromEntries(Object.entries(data).map(([key, mode]) => [key, mode.shapes.map(shape => shape.svg)]));

  /**
   * @param {object} data     Data of a compile run
   * @param {string} [key]    Mode key
   * @returns {object}        The namespace of every shape, read from the ID of its path, by shape name
   */
  const namespacesOf = (data, key = 'symbol') => Object.fromEntries(data[key].shapes.map(shape => [shape.name, /id="([a-z]*)p"/.exec(shape.svg)?.[1]]));

  /**
   * @param {object} spriter      Spriter
   * @param {object} setup        Scenario setup: `svg` options and `symbol` mode config
   * @returns {Promise<{result: object, data: object}>}   Compile outcome of the symbol mode
   */
  const compileSymbol = (spriter, setup) => withTimeout(spriter.compileAsync({ symbol: setup.symbol }));

  describe.each(SCENARIOS)('14a: a repeated compile with %s', (when, setup) => {
    it.each([
      ['sorted', SORTED],
      ['unsorted', UNSORTED]
    ])('gives the same output without parsing a shape again, shapes added %s', async(order, names) => {
      expect.hasAssertions();

      const { spriter, shapes } = build(setup.svg, names);
      const first = await compileSymbol(spriter, setup);
      const firstSprites = spritesOf(first.result);
      const firstSVGs = shapeSVGsOf(first.data);
      const doms = new Map([...shapes].map(([name, shape]) => [name, shape.dom]));
      const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');

      expect(shapes.size).toBe(5);

      const second = await compileSymbol(spriter, setup);

      // The shapes are the same, with the same documents, and nothing was parsed
      expect(parse).not.toHaveBeenCalled();

      for (const [name, shape] of shapes) {
        expect(shape.dom).toBe(doms.get(name));
      }

      expect(spritesOf(second.result)).toStrictEqual(firstSprites);
      expect(shapeSVGsOf(second.data)).toStrictEqual(firstSVGs);
      // The ones of the first run still read the same
      expect(shapeSVGsOf(first.data)).toStrictEqual(firstSVGs);
      expect(new Set(Object.values(namespacesOf(second.data))).size).toBe(5);
    });
  });

  describe.each(SCENARIOS)('14b: shapes added after a compile, with %s', (when, setup) => {
    it.each([
      ['sort before and between', ['a', 'd']],
      ['sort after', ['h', 'i']],
      ['sort between and after', ['f', 'h']],
      ['in reverse order', ['i', 'a', 'd']]
    ])('keeps the namespaces of the earlier shapes and equals a fresh spriter, new shapes that %s', async(when2, added) => {
      expect.hasAssertions();

      const earlier = ['c', 'e', 'g'];
      const { spriter, add } = build(setup.svg, earlier);
      const first = await compileSymbol(spriter, setup);
      const before = namespacesOf(first.data);

      expect(Object.keys(before).toSorted()).toStrictEqual(earlier);

      add(added);

      const second = await compileSymbol(spriter, setup);
      const after = namespacesOf(second.data);

      expect(Object.keys(after).toSorted()).toStrictEqual([...earlier, ...added].toSorted());
      // Five (or four) distinct ones
      expect(new Set(Object.values(after)).size).toBe(earlier.length + added.length);

      for (const name of earlier) {
        expect(after[name]).toBe(before[name]);
      }

      const fresh = build(setup.svg, [...earlier, ...added]);
      const freshRun = await compileSymbol(fresh.spriter, setup);

      expect(spritesOf(second.result)).toStrictEqual(spritesOf(freshRun.result));
      expect(shapeSVGsOf(second.data)).toStrictEqual(shapeSVGsOf(freshRun.data));

      // Another run, now that the shape list is sorted, changes nothing
      const third = await compileSymbol(spriter, setup);

      expect(namespacesOf(third.data)).toStrictEqual(after);
      expect(spritesOf(third.result)).toStrictEqual(spritesOf(second.result));
    });

    it('keeps the namespaces over several rounds of added shapes', async() => {
      expect.hasAssertions();

      const { spriter, add } = build(setup.svg, ['c', 'e', 'g']);
      const first = await compileSymbol(spriter, setup);

      add(['a', 'd']);

      const second = await compileSymbol(spriter, setup);

      add(['b', 'z']);

      const third = await compileSymbol(spriter, setup);

      expect(namespacesOf(third.data)).toStrictEqual({ ...namespacesOf(first.data), ...namespacesOf(second.data), ...Object.fromEntries(['b', 'z'].map((name, index) => [name, String.fromCharCode(97 + 5 + index)])) });

      const fresh = await compileSymbol(build(setup.svg, ['c', 'e', 'g', 'a', 'd', 'b', 'z']).spriter, setup);

      expect(spritesOf(third.result)).toStrictEqual(spritesOf(fresh.result));
    });
  });

  describe.each(SCENARIOS)('14c: compiling another mode first, with %s', (when, setup) => {
    it.each([
      ['sorted', SORTED],
      ['unsorted', UNSORTED]
    ])('gives the symbol sprite of a fresh spriter, shapes added %s', async(order, names) => {
      expect.hasAssertions();

      const { spriter } = build(setup.svg, names);

      await withTimeout(spriter.compileAsync({ css: true }));

      const second = await compileSymbol(spriter, setup);
      const fresh = await compileSymbol(build(setup.svg, names).spriter, setup);

      expect(spritesOf(second.result)).toStrictEqual(spritesOf(fresh.result));
      expect(shapeSVGsOf(second.data)).toStrictEqual(shapeSVGsOf(fresh.data));
      expect(new Set(Object.values(namespacesOf(second.data))).size).toBe(5);
    });
  });

  describe.each(SCENARIOS)('14d: the first compile with %s', (when, setup) => {
    it('assigns the namespaces in the order the shapes were added', async() => {
      expect.hasAssertions();

      const { spriter } = build(setup.svg, ['b', 'a']);
      const { data } = await compileSymbol(spriter, setup);

      expect(namespacesOf(data)).toStrictEqual({ b: 'a', a: 'b' });
    });

    it('does so in a longer unsorted order, and again in the next compile', async() => {
      expect.hasAssertions();

      const { spriter } = build(setup.svg, UNSORTED);
      const expected = Object.fromEntries(UNSORTED.map((name, index) => [name, String.fromCharCode(97 + index)]));

      expect(namespacesOf((await compileSymbol(spriter, setup)).data)).toStrictEqual(expected);
      expect(namespacesOf((await compileSymbol(spriter, setup)).data)).toStrictEqual(expected);
    });
  });

  describe.each([
    ['namespacing on globally', { namespaceIDs: true }],
    ['namespacing off globally, on in the mode', { namespaceIDs: false, namespaceClassnames: false }]
  ])('14e: distributed copies, with %s', (when, svg) => {
    const align = path.join(paths.fixtures, 'yaml/align.mixed.yaml');
    const modeSVG = svg.namespaceIDs ? undefined : { namespaceIDs: true };

    it('are given no namespace and do not disturb the order across two compiles', async() => {
      expect.hasAssertions();

      const seen = new Set();
      const spriter = new SVGSpriter({
        log: false,
        svg,
        shape: {
          align,
          dimension: { maxWidth: 200, maxHeight: 200 },
          sort: (shape1, shape2) => {
            seen.add(shape1);
            seen.add(shape2);

            return shape1.id === shape2.id ? 0 : (shape1.id > shape2.id ? 1 : -1);
          }
        }
      });
      const modeConfig = { css: { layout: 'vertical', ...(modeSVG ? { svg: modeSVG } : {}) } };

      // Added in an order that is not the sorted one
      addFixtureFiles(spriter, ['weather-storm.svg', 'weather-clear.svg', 'weather-snow.svg'], cwdCss);

      const first = await withTimeout(spriter.compileAsync(modeConfig));
      const copies = [...seen].filter(shape => shape.master);
      const masters = [...seen].filter(shape => !shape.master);
      const firstNamespaces = new Map(masters.map(shape => [shape.id, shape._namespace]));

      expect(copies.length).toBeGreaterThan(0);
      expect(masters).toHaveLength(3);
      expect([...firstNamespaces.values()].toSorted()).toStrictEqual(['a', 'b', 'c']);
      expect(firstNamespaces.get('weather-storm')).toBe('a');

      for (const copy of copies) {
        expect(copy._namespace).toBeNull();
        expect(copy._namespaced).toBe(false);
      }

      const second = await withTimeout(spriter.compileAsync(modeConfig));

      expect(new Map(masters.map(shape => [shape.id, shape._namespace]))).toStrictEqual(firstNamespaces);

      for (const copy of copies) {
        expect(copy._namespace).toBeNull();
        expect(copy._namespaced).toBe(false);
      }

      expect(text(second.result.css.sprite)).toBe(text(first.result.css.sprite));
      expect(shapeSVGsOf(second.data)).toStrictEqual(shapeSVGsOf(first.data));
    });
  });

  describe.each(SCENARIOS)('14f: a shape whose namespace was changed from outside, with %s', (when, setup) => {
    it('carries its assigned namespace again after the next compile', async() => {
      expect.hasAssertions();

      const { spriter, shapes } = build(setup.svg, UNSORTED);
      const first = await compileSymbol(spriter, setup);
      const sprites = spritesOf(first.result);
      const before = namespacesOf(first.data);
      const shape = shapes.get('e');

      shape.resetNamespace();
      shape.setNamespace('zz');

      expect(shape._namespace).toBe('zz');

      const second = await compileSymbol(spriter, setup);

      expect(shape._namespace).toBe(before.e);
      expect(namespacesOf(second.data)).toStrictEqual(before);
      expect(spritesOf(second.result)).toStrictEqual(sprites);
      expect(text(second.result.symbol.sprite)).not.toContain('zz');
    });
  });
});

describe('fix 15: a shape transform that never calls back is given up on after shape.transformTimeout', () => {
  const NAMES = ['hang.svg', 'ok.svg'];
  const TIMEOUT = 100;
  // A run that is stuck for good must fail quickly instead of waiting for the test timeout
  const GUARD = 1500;
  const TIMEOUT_MESSAGE = (name, ms = TIMEOUT) => `Skipping "hang.svg" (the "${name}" transform did not call back within ${ms} ms)`;

  /**
   * @param {number} ms     Time to wait
   * @returns {Promise<void>}   Promise that resolves after `ms` (real) milliseconds
   */
  const sleep = ms => new Promise(resolve => {
    setTimeout(resolve, ms);
  });

  /**
   * Create a spriter that logs into a capturing logger
   *
   * @param {Array} transform     shape.transform list
   * @param {object} [shape]      Further shape options
   * @returns {{spriter: SVGSpriter, logger: object}}   Spriter and logger
   */
  const create = (transform, shape = { transformTimeout: TIMEOUT }) => {
    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({ log: logger, shape: { transform, ...shape }, mode: { symbol: true } });

    return { spriter, logger };
  };

  /**
   * @param {SVGSpriter} spriter      Spriter
   */
  const addAll = spriter => {
    for (const name of NAMES) {
      spriter.add(`/base/${name}`, name, SRC);
    }
  };

  /**
   * Check the outcome of a run in which `hang.svg` was given up on
   *
   * @param {object} compiled     Result of compileAsync()
   * @param {object} logger       Capturing logger
   * @param {string} name         Name of the transform that timed out
   * @param {number} [ms]         Timeout in the message
   */
  const expectHangSkipped = (compiled, logger, name, ms = TIMEOUT) => {
    const sprite = text(compiled.result.symbol.sprite);

    expect(sprite).toContain('id="ok"');
    expect(sprite).not.toContain('id="hang"');
    expect(compiled.data.symbol.shapes.map(shape => shape.name)).toStrictEqual(['ok']);
    expect(logger.messages('error')).toStrictEqual([TIMEOUT_MESSAGE(name, ms)]);
  };

  describe('15b: a transform that never calls back', () => {
    it('skips the shape with one error log, keeps the other one and completes the run', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([(shape, _spriter, callback) => {
        if (shape.name !== 'hang.svg') {
          callback();
        }
      }]);

      addAll(spriter);

      expectHangSkipped(await withTimeout(spriter.compileAsync(), GUARD), logger, 'custom');
    });

    it('does the same for an async transform awaiting a promise that never settles', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([async(shape, _spriter, callback) => {
        if (shape.name === 'hang.svg') {
          await new Promise(() => {});
        }

        callback();
      }]);

      addAll(spriter);

      expectHangSkipped(await withTimeout(spriter.compileAsync(), GUARD), logger, 'custom');
    });

    it('names the transform that timed out', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([
        (_shape, _spriter, callback) => callback(),
        {
          second: (shape, _spriter, callback) => {
            if (shape.name !== 'hang.svg') {
              callback();
            }
          }
        }
      ]);

      addAll(spriter);

      expectHangSkipped(await withTimeout(spriter.compileAsync(), GUARD), logger, 'second');
    });

    it('applies to each transform call separately', async() => {
      expect.hasAssertions();

      // 60 ms + 60 ms: longer than the timeout in total, shorter than it for each call
      const slow = (_shape, _spriter, callback) => {
        setTimeout(callback, 60);
      };
      const { spriter, logger } = create([slow, { second: slow }]);

      addAll(spriter);

      const { result, data } = await withTimeout(spriter.compileAsync(), GUARD);
      const sprite = text(result.symbol.sprite);

      expect(sprite).toContain('id="hang"');
      expect(sprite).toContain('id="ok"');
      expect(data.symbol.shapes).toHaveLength(2);
      expect(logger.messages('error')).toStrictEqual([]);
    });
  });

  describe('15c: a transform that calls back after the timeout', () => {
    const LATE = 300;

    it('skips the shape and ignores the late callback with a verbose log', async() => {
      expect.hasAssertions();

      const late = [];
      const { spriter, logger } = create([(shape, _spriter, callback) => {
        if (shape.name !== 'hang.svg') {
          callback();
          return;
        }

        late.push(new Promise(resolve => {
          setTimeout(() => {
            try {
              callback();
              resolve(undefined);
            } catch (error) {
              resolve(error);
            }
          }, LATE);
        }));
      }]);
      let compiled;
      let thrown;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync(), GUARD);
        thrown = await Promise.all(late);
      });

      expect(surfaced).toStrictEqual([]);
      expect(thrown).toStrictEqual([undefined]);
      expectHangSkipped(compiled, logger, 'custom');
      expect(logger.messages('verbose').filter(message => message.startsWith('Ignoring'))).toStrictEqual([
        'Ignoring late callback from the "custom" transform of "hang.svg" after the 100 ms timeout'
      ]);

      // The late callback did not bring the shape back
      const again = await withTimeout(spriter.compileAsync(), GUARD);

      expect(again.data.symbol.shapes.map(shape => shape.name)).toStrictEqual(['ok']);
      expect(text(again.result.symbol.sprite)).not.toContain('id="hang"');
      expect(logger.messages('error')).toHaveLength(1);
    });

    it('ignores a late rejection with a verbose log and leaves no unhandled rejection', async() => {
      expect.hasAssertions();

      const late = [];
      const { spriter, logger } = create([(shape, _spriter, callback) => {
        if (shape.name !== 'hang.svg') {
          callback();
          return undefined;
        }

        const promise = sleep(LATE).then(() => {
          throw new Error('late boom');
        });

        late.push(promise.catch(() => {}));

        return promise;
      }]);
      let compiled;

      const surfaced = await collectProcessErrors(async() => {
        addAll(spriter);
        compiled = await withTimeout(spriter.compileAsync(), GUARD);
        await Promise.all(late);
      });

      expect(surfaced).toStrictEqual([]);
      expectHangSkipped(compiled, logger, 'custom');
      expect(logger.messages('verbose').filter(message => message.startsWith('Ignoring'))).toStrictEqual([
        'Ignoring rejection from the "custom" transform of "hang.svg" after the 100 ms timeout (late boom)'
      ]);
    });
  });

  it('15d: a transform that calls back within the timeout keeps the shape and logs nothing about it', async() => {
    expect.hasAssertions();

    const { spriter, logger } = create([(_shape, _spriter, callback) => {
      setTimeout(callback, 50);
    }]);

    addAll(spriter);

    const { result } = await withTimeout(spriter.compileAsync(), GUARD);
    const sprite = text(result.symbol.sprite);

    expect(sprite).toContain('id="hang"');
    expect(sprite).toContain('id="ok"');
    expect(logger.messages('error')).toStrictEqual([]);
    expect(logger.messages('verbose').filter(message => /^(?:Ignoring|Skipping)/.test(message))).toStrictEqual([]);
  });

  it('15e: transformTimeout 0 leaves a transform that never calls back pending', async() => {
    expect.hasAssertions();

    const pending = [];
    const { spriter, logger } = create([(shape, _spriter, callback) => {
      if (shape.name === 'hang.svg') {
        pending.push(callback);
      } else {
        callback();
      }
    }], { transformTimeout: 0 });
    let settled = false;

    addAll(spriter);

    const compiled = spriter.compileAsync();
    const outcome = compiled.then(() => {
      settled = true;
    }, () => {
      settled = true;
    });

    await sleep(500);

    expect(pending).toHaveLength(1);
    expect(settled).toBe(false);
    expect(logger.messages('error')).toStrictEqual([]);

    // Leave nothing behind: let the transform finish, which completes the run
    pending[0]();
    await withTimeout(outcome, GUARD);

    const { result } = await compiled;
    const sprite = text(result.symbol.sprite);

    expect(settled).toBe(true);
    expect(sprite).toContain('id="hang"');
    expect(sprite).toContain('id="ok"');
    expect(logger.messages('error')).toStrictEqual([]);
  });

  describe('15f: synchronous transforms create no timer', () => {
    /**
     * Run a spriter with the given transforms while `setTimeout()` is watched
     *
     * Other code may legitimately call `setTimeout()` (the hang guard of the tests does), so
     * the delays are filtered: what must not appear is the default timeout of 30000 ms.
     *
     * @param {Array} transform     shape.transform list
     * @returns {Promise<Array<number>>}    Delays `setTimeout()` was called with
     */
    const watchedDelays = async transform => {
      const spy = vi.spyOn(globalThis, 'setTimeout');

      try {
        const { spriter } = create(transform, {});

        addAll(spriter);
        await spriter.compileAsync();

        return spy.mock.calls.map(call => call[1]);
      } finally {
        spy.mockRestore();
      }
    };

    it.each([
      ['svgo', ['svgo']],
      ['a synchronous custom transform', [(_shape, _spriter, callback) => callback()]]
    ])('does not call setTimeout() with the default timeout for %s', async(name, transform) => {
      expect.hasAssertions();

      expect(await watchedDelays(transform)).not.toContain(30000);
    });

    it('does call it for a transform that has not called back (control for the spy)', async() => {
      expect.hasAssertions();

      const delays = await watchedDelays([(_shape, _spriter, callback) => {
        setTimeout(callback, 5);
      }]);

      expect(delays.filter(delay => delay === 30000)).toHaveLength(NAMES.length);
    });
  });

  describe('15g: with fake timers', () => {
    // The guard needs the real timer function: the fake one would never fire
    const realSetTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;

    /**
     * @param {Promise} promise     Promise
     * @returns {Promise}           Promise that rejects after a real second instead of staying pending
     */
    const realGuard = promise => {
      let timer;
      const guard = new Promise((resolve, reject) => {
        timer = realSetTimeout(() => reject(new Error('not settled after the timeout (hang)')), 1000);
      });

      return Promise.race([promise, guard]).finally(() => realClearTimeout(timer));
    };

    beforeEach(() => {
      // Only the timers: the queue's own scheduling stays as it is
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('gives up on a transform after the default 30000 ms', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([(shape, _spriter, callback) => {
        if (shape.name !== 'hang.svg') {
          callback();
        }
      }], {});
      let settled = false;

      addAll(spriter);

      const compiled = spriter.compileAsync();

      compiled.then(() => {
        settled = true;
      }, () => {
        settled = true;
      });

      await vi.advanceTimersByTimeAsync(29999);

      expect(settled).toBe(false);
      expect(logger.messages('error')).toStrictEqual([]);

      await vi.advanceTimersByTimeAsync(1);

      expectHangSkipped(await realGuard(compiled), logger, 'custom', 30000);
    });

    it('clears the timer of a transform that called back', async() => {
      expect.hasAssertions();

      const { spriter, logger } = create([(_shape, _spriter, callback) => {
        setTimeout(callback, 50);
      }], {});

      addAll(spriter);

      const compiled = spriter.compileAsync();

      // Each shape has its own transform timer (30000 ms) next to the 50 ms one
      expect(vi.getTimerCount()).toBe(NAMES.length * 2);

      await vi.advanceTimersByTimeAsync(50);

      const { data } = await realGuard(compiled);

      expect(data.symbol.shapes).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
      expect(logger.messages('error')).toStrictEqual([]);
    });
  });
});

describe('fix 16: a failing SVGO transform logs a single error line', () => {
  const SVGO_SRC = `<svg ${SVG_DECLARATION} width="10" height="10" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>`;

  /**
   * @param {Array} transform     shape.transform list
   * @returns {{spriter: SVGSpriter, logger: object}}   Spriter and logger
   */
  const create = transform => {
    const logger = createCapturingLogger();
    const spriter = new SVGSpriter({ log: logger, shape: { transform }, mode: { symbol: true } });

    return { spriter, logger };
  };

  it('16c: an SVGO plugin that throws logs one error and one debug line, skips the shape and completes the run', async() => {
    expect.hasAssertions();

    const { spriter, logger } = create([{
      svgo: {
        plugins: [{
          name: 'boom',
          fn: () => {
            throw new Error('boom from plugin');
          }
        }]
      }
    }]);

    spriter.add('/base/x.svg', 'x.svg', SVGO_SRC);

    const { result, data } = await withTimeout(spriter.compileAsync());

    expect(logger.messages('error')).toStrictEqual(['Skipping "x.svg" (SVGO: boom from plugin)']);

    const optimizing = logger.messages('debug').filter(message => message.includes('Optimizing'));

    expect(optimizing).toHaveLength(1);
    expect(optimizing[0]).toContain('"x.svg"');
    expect(optimizing[0]).toContain('boom from plugin');
    // The other levels do not repeat it
    for (const level of ['warn', 'info', 'verbose']) {
      expect(logger.messages(level).filter(message => message.includes('Optimizing'))).toStrictEqual([]);
    }

    expect(data.symbol.shapes).toStrictEqual([]);
    expect(text(result.symbol.sprite)).not.toContain('id="x"');
  });

  it('16d: an exception of the compile callback that surfaces through svgo is rethrown and not logged as an SVGO failure', () => {
    expect.hasAssertions();

    const pending = [];
    const { spriter, logger } = create([
      // Holds the shape until the test lets it go, so that svgo runs (synchronously) inside of that call
      (_shape, _spriter, callback) => {
        pending.push(callback);
      },
      'svgo'
    ]);
    const compileCallback = vi.fn(() => {
      throw new Error('from the compile callback');
    });

    spriter.add('/base/x.svg', 'x.svg', SVGO_SRC);
    spriter.compile(compileCallback);

    expect(compileCallback).not.toHaveBeenCalled();

    // svgo is the running transform when the queue empties: the compile callback runs on top of its stack
    const error = catchError(() => pending[0]());

    expect(compileCallback).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('from the compile callback');

    for (const level of ['error', 'warn', 'info', 'verbose', 'debug']) {
      expect(logger.messages(level).filter(message => message.includes('Optimizing') || message.includes('SVGO') || message.startsWith('Ignoring') || message.startsWith('Skipping'))).toStrictEqual([]);
    }
  });
});

describe('fix 17: data.<key>.shapes[n].svg keeps the value of its compile run', () => {
  const SOURCE = `<svg ${SVG_DECLARATION} viewBox="0 0 10 10"><defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p"/></svg>`;
  const MODES = ['symbol', 'defs', 'stack', 'css', 'view'];
  const STANDALONE_MODES = ['symbol', 'defs', 'stack'];
  const NAMES = count => Array.from({ length: count }, (_, index) => `s${String(index + 1).padStart(2, '0')}`);
  // Namespacing switched on globally, or only in the sprites of the modes
  const SCENARIOS = [
    ['namespacing on globally', { svg: {}, mode: Object.fromEntries(MODES.map(mode => [mode, true])) }],
    ['namespacing off globally, on in every mode', {
      svg: { namespaceIDs: false, namespaceClassnames: false },
      mode: Object.fromEntries(MODES.map(mode => [mode, { svg: { namespaceIDs: true } }]))
    }]
  ];

  /**
   * @param {object} setup            Scenario: global `svg` options and `mode` config
   * @param {number} count            Number of shapes
   * @param {object} [extra]          Further spriter config
   * @returns {SVGSpriter}            Spriter with the shapes
   */
  const build = (setup, count, extra = {}) => {
    const spriter = new SVGSpriter({ log: false, svg: setup.svg, shape: { transform: [] }, mode: setup.mode, ...extra });

    for (const name of NAMES(count)) {
      spriter.add(`/base/${name}.svg`, `${name}.svg`, SOURCE);
    }

    return spriter;
  };

  describe.each(SCENARIOS)('17a: 26 shapes, then a 27th, with %s', (when, setup) => {
    it('keeps the svg of every shape of the first run in the sprite of the first run, in every mode', async() => {
      expect.hasAssertions();

      const spriter = build(setup, 26);
      const first = await withTimeout(spriter.compileAsync());
      const sprites1 = Object.fromEntries(MODES.map(mode => [mode, text(first.result[mode].sprite)]));

      spriter.add('/base/s27.svg', 's27.svg', SOURCE);

      const second = await withTimeout(spriter.compileAsync());

      for (const mode of MODES) {
        const sprite1 = sprites1[mode];
        const sprite2 = text(second.result[mode].sprite);
        const svgs = first.data[mode].shapes.map(shape => shape.svg);

        // The namespace grew from one letter to two
        expect(sprite1, `${mode}: one-letter namespace in run 1`).toMatch(/id="[a-z]p"/);
        expect(sprite2, `${mode}: two-letter namespace in run 2`).toMatch(/id="[a-z]{2}p"/);
        expect(second.data[mode].shapes).toHaveLength(27);
        expect(svgs, `${mode}: shapes of run 1`).toHaveLength(26);
        expect(svgs.filter(svg => !sprite1.includes(svg)), `${mode}: svg of run 1 missing from the sprite of run 1`).toStrictEqual([]);
        expect(svgs.filter(svg => sprite2.includes(svg)), `${mode}: svg of run 1 found in the sprite of run 2`).toStrictEqual([]);
      }
    });
  });

  describe('17b: assigning to svg', () => {
    /**
     * @returns {Promise<{first: object, second: object}>}    Two compile runs, 26 and 27 shapes, of all modes
     */
    const twoRuns = async() => {
      const spriter = build(SCENARIOS[0][1], 26);
      const first = await withTimeout(spriter.compileAsync());

      spriter.add('/base/s27.svg', 's27.svg', SOURCE);

      return { first, second: await withTimeout(spriter.compileAsync()) };
    };

    it.each(MODES)('makes the getter return the string (%s mode)', async mode => {
      expect.hasAssertions();

      const { first } = await twoRuns();
      const shape = first.data[mode].shapes[0];

      shape.svg = '<svg id="assigned"/>';

      expect(shape.svg).toBe('<svg id="assigned"/>');
    });

    it.each(STANDALONE_MODES)('falls back to the value of its run if an empty string is assigned (%s mode)', async mode => {
      expect.hasAssertions();

      const { first, second } = await twoRuns();
      const shape = first.data[mode].shapes[0];
      const kept = shape.svg;

      shape.svg = '<svg id="assigned"/>';
      shape.svg = '';

      expect(shape.svg).toBe(kept);
      expect(text(first.result[mode].sprite)).toContain(kept);
      expect(text(second.result[mode].sprite)).not.toContain(kept);
    });

    it.each(['css', 'view'])('falls back to a live serialisation of the shape if an empty string is assigned (%s mode)', async mode => {
      expect.hasAssertions();

      const { first, second } = await twoRuns();
      const shape = first.data[mode].shapes[0];
      const kept = shape.svg;

      expect(kept).toMatch(/id="[a-z]p"/);

      shape.svg = '';

      // Pinned as observed: the getter of these modes memoises through the setter only,
      // so the fallback follows the current namespace of the shape (the second run's)
      expect(shape.svg).not.toBe(kept);
      expect(shape.svg).toMatch(/id="[a-z]{2}p"/);
      expect(second.data[mode].shapes).toHaveLength(27);
    });

    it.each(['css', 'view'])('falls back to the same serialisation if nothing changed in between (%s mode)', async mode => {
      expect.hasAssertions();

      const spriter = build(SCENARIOS[0][1], 26);
      const { data } = await withTimeout(spriter.compileAsync());
      const shape = data[mode].shapes[0];
      const kept = shape.svg;

      shape.svg = '';

      // The layout of a sprite strips the zero-valued x and y of the stored value, the live one has them
      expect(shape.svg.replaceAll(/ [xy]="0"/g, '')).toBe(kept);
    });
  });

  describe('17c: the shape of the data does not change by reading svg', () => {
    // As observed: standalone modes expose svg as an enumerable, configurable accessor; css and view
    // define it as a hidden accessor (not enumerable, not configurable), so it is not part of the JSON
    const EXPECTED = {
      symbol: { listed: true, enumerable: true, configurable: true },
      defs: { listed: true, enumerable: true, configurable: true },
      stack: { listed: true, enumerable: true, configurable: true },
      css: { listed: false, enumerable: false, configurable: false },
      view: { listed: false, enumerable: false, configurable: false }
    };

    /**
     * @param {object} shape    Data of a shape
     * @returns {object}        What can be observed from outside of the `svg` property
     */
    const describeShape = shape => {
      const descriptor = Object.getOwnPropertyDescriptor(shape, 'svg');

      return {
        keys: Object.keys(shape),
        enumerable: descriptor.enumerable,
        configurable: descriptor.configurable,
        json: Object.hasOwn(JSON.parse(JSON.stringify(shape)), 'svg')
      };
    };

    it.each(MODES)('keeps keys, descriptor flags and JSON the same (%s mode)', async mode => {
      expect.hasAssertions();

      const spriter = build(SCENARIOS[0][1], 26);
      const first = await withTimeout(spriter.compileAsync());
      const shape = first.data[mode].shapes[3];
      const before = describeShape(shape);

      spriter.add('/base/s27.svg', 's27.svg', SOURCE);
      await withTimeout(spriter.compileAsync());

      expect(shape.svg).toMatch(/^<(?:svg|symbol) /);

      const after = describeShape(shape);

      expect(after).toStrictEqual(before);
      expect(before.keys.includes('svg')).toBe(EXPECTED[mode].listed);
      expect(before.enumerable).toBe(EXPECTED[mode].enumerable);
      expect(before.configurable).toBe(EXPECTED[mode].configurable);
      expect(before.json).toBe(EXPECTED[mode].listed);
    });
  });

  describe('17d: the example', () => {
    it('contains the svg of each shape as it is in the sprite, and each shape is serialised once per mode and run', async() => {
      expect.hasAssertions();

      const spied = new Set();
      const spies = [];
      const sort = (shape1, shape2) => {
        for (const shape of [shape1, shape2]) {
          if (!spied.has(shape)) {
            spied.add(shape);
            spies.push({ shape, spy: vi.spyOn(shape, '_getSpriteSVG') });
          }
        }

        return shape1.id === shape2.id ? 0 : (shape1.id > shape2.id ? 1 : -1);
      };
      const spriter = build({ svg: {}, mode: { symbol: { example: true }, defs: { example: true } } }, 26, { shape: { transform: [], sort } });

      /**
       * @param {object} compiled   Result of compileAsync()
       * @param {number} count      Expected number of shapes
       */
      const check = (compiled, count) => {
        for (const mode of ['symbol', 'defs']) {
          const sprite = text(compiled.result[mode].sprite);
          const example = text(compiled.result[mode].example);
          const svgs = compiled.data[mode].shapes.map(shape => shape.svg);

          expect(svgs).toHaveLength(count);
          expect(svgs.filter(svg => !sprite.includes(svg)), `${mode}: svg missing from the sprite`).toStrictEqual([]);
          expect(svgs.filter(svg => !example.includes(svg)), `${mode}: svg missing from the example`).toStrictEqual([]);
        }

        expect(spies).toHaveLength(count);

        for (const { shape, spy } of spies) {
          const configs = spy.mock.calls.map(call => call[0]);

          // One call for each of the two modes, with the svg options of that mode
          expect(configs, `${shape.name}: calls of _getSpriteSVG()`).toHaveLength(2);
          expect(new Set(configs).size, `${shape.name}: modes it was serialised for`).toBe(2);
        }
      };

      check(await withTimeout(spriter.compileAsync()), 26);

      for (const { spy } of spies) {
        spy.mockClear();
      }

      spriter.add('/base/s27.svg', 's27.svg', SOURCE);

      check(await withTimeout(spriter.compileAsync()), 27);
    });
  });
});

describe('fix 18: shape.title and shape.description reference the current document after resetNamespace()', () => {
  const WITH_METADATA = `<svg ${SVG_DECLARATION} viewBox="0 0 10 10"><title>Source title</title><desc>Source description</desc><defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p"/></svg>`;
  const NAMES = count => Array.from({ length: count }, (_, index) => `s${String(index + 1).padStart(2, '0')}`);

  it('18c: a captured shape of 26 gets a title that belongs to its document after the 27th shape forced a reset', async() => {
    expect.hasAssertions();

    const shapes = new Map();
    const spriter = new SVGSpriter({
      log: false,
      shape: {
        transform: [],
        sort: (shape1, shape2) => {
          shapes.set(shape1.id, shape1);
          shapes.set(shape2.id, shape2);

          return shape1.id === shape2.id ? 0 : (shape1.id > shape2.id ? 1 : -1);
        }
      },
      mode: { symbol: true }
    });

    for (const name of NAMES(26)) {
      spriter.add(`/base/${name}.svg`, `${name}.svg`, WITH_METADATA);
    }

    await withTimeout(spriter.compileAsync());

    const shape = shapes.get('s05');
    const domBefore = shape.dom;
    const titleBefore = shape.title;

    expect(shape.title.ownerDocument).toBe(domBefore);

    spriter.add('/base/s27.svg', 's27.svg', WITH_METADATA);

    const { result } = await withTimeout(spriter.compileAsync());

    // The wider namespace re-parsed the document
    expect(shape.dom).not.toBe(domBefore);
    expect(shape.title).not.toBe(titleBefore);
    expect(shape.title.ownerDocument).toBe(shape.dom);
    expect(shape.description.ownerDocument).toBe(shape.dom);
    expect(shape.title.textContent).toBe('Source title');
    expect(shape.description.textContent).toBe('Source description');
    expect(text(result.symbol.sprite)).toContain('<title>Source title</title>');
  });
});
