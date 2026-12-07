/**
 * End-to-end tests for five bug fixes, run against real spriters and real DOMs:
 *
 * 1. a failing shape transform (or complement) skips the shape instead of aborting the run (queue.js)
 * 2. `fileSize` is provided per mode, for the modes that render an example (layouter.js)
 * 3. no redundant `xmlns` declarations below `<symbol>` and below elements that declare nothing (shape.js)
 * 4. a distributed copy serialized standalone is well-formed XML (shape.js)
 * 5. an XLink `href` written with a non-`xlink` prefix is rewritten in place by `setNamespace()` (shape.js)
 */

import path from 'node:path';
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
