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
 */

import path from 'node:path';
import { format } from 'node:util';
import { DOMParser } from '@xmldom/xmldom';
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
