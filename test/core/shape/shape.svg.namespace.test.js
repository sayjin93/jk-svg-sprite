import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import File from 'vinyl';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import SVGShape from '../../../lib/core/shape.js';
import SVGSpriter from '../../../lib/index.js';
import * as csso from 'csso';
import NotPermittedError from '../../../lib/core/errors/not-permitted-error.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

const TEST_SPRITER = {
  config: {
    shape: {
      meta: {},
      align: {}
    },
    svg: {
      doctypeDeclaration: ''
    }
  },
  verbose: vi.fn()
};
const TEST_FILE = new File({
  contents: Buffer.from('<svg></svg>'),
  path: '/test_base/test_path',
  base: '/test_base/',
  cwd: '/'
});

// `minifyBlock` is a pass-through spy around the real csso, so that tests can
// assert on its arguments while still observing the real minified output.
// (`mockReset` in the vitest config clears the implementation before each test,
// hence it is restored in `beforeEach` below.)
vi.mock('csso', () => {
  return {
    minifyBlock: vi.fn()
  };
});

/**
 * Wrap a body in an SVG root with the SVG and XLink namespaces declared
 *
 * @param {string} body                 SVG content
 * @param {string} [rootAttributes]     Additional attributes of the root element
 * @returns {string}                    SVG source
 */
const svg = (body, rootAttributes = '') => `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}"${rootAttributes ? ` ${rootAttributes}` : ''}>${body}</svg>`;

/**
 * @param {object} dom      DOM
 * @returns {string}        Serialized DOM
 */
const serialize = dom => new XMLSerializer().serializeToString(dom);

/**
 * Return all elements of a DOM in document order
 *
 * @param {object} dom      DOM
 * @returns {Array}         Elements
 */
const allElements = dom => [...dom.getElementsByTagName('*')];

/**
 * Return the first element carrying a given attribute value
 *
 * @param {object} dom          DOM
 * @param {string} name         Attribute name
 * @param {string} value        Attribute value
 * @returns {object}            Element
 */
const findBy = (dom, name, value) => allElements(dom).find(elem => elem.getAttribute(name) === value);

beforeEach(async() => {
  const actual = await vi.importActual('csso');
  // Cleared explicitly as well: the call counts asserted below were seen to leak between
  // tests on rare runs, in spite of `clearMocks` / `mockReset` in the vitest config
  vi.mocked(csso.minifyBlock).mockClear();
  vi.mocked(csso.minifyBlock).mockImplementation(actual.minifyBlock);
});

describe('testing setNamespace()', () => {
  /**
   * @param {boolean} addNamespaceIds         shape.spriter.config.svg.namespaceIDs
   * @param {boolean} isNamespaced            shape._namespaced
   * @param {boolean} addNamespaceClassnames  shape.spriter.config.svg.namespaceClassnames
   * @param {string} [svgString]              SVG source to parse into shape.dom
   * @param {string} [idPrefix]               shape.spriter.config.svg.namespaceIDPrefix
   * @returns {object}                        SVGShape
   */
  const createShape = (addNamespaceIds, isNamespaced, addNamespaceClassnames, svgString = '<svg/>', idPrefix = undefined) => {
    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

    shape.spriter.config.svg.namespaceIDs = addNamespaceIds;
    shape.spriter.config.svg.namespaceClassnames = addNamespaceClassnames;
    shape.spriter.config.svg.namespaceIDPrefix = idPrefix;
    shape._namespaced = isNamespaced;
    shape.dom = new DOMParser().parseFromString(svgString, 'text/xml');
    shape.svg.ready = svgString;
    return shape;
  };

  it('should raise error if shape is not ready', () => {
    expect.hasAssertions();

    const shape = createShape(true, false, true);
    shape.svg.ready = false;

    expect(() => {
      shape.setNamespace({});
    }).toThrow(new NotPermittedError('Shape namespace cannot be set before complementing'));
  });

  it('should not change anything if already namespaced', () => {
    expect.hasAssertions();

    const shape = createShape(true, true, true, svg('<g id="a" class="c"/><use xlink:href="#a"/>'), 'pre-');
    const before = serialize(shape.dom);

    shape.setNamespace('123');

    expect(serialize(shape.dom)).toBe(before);
    expect(shape._namespaced).toBe(true);
    expect(csso.minifyBlock).not.toHaveBeenCalled();
  });

  it('should not change anything if shape has no namespaceIds and namespaceClassnames', () => {
    expect.hasAssertions();

    const shape = createShape(false, false, false, svg('<g id="a" class="c"/><use xlink:href="#a"/><style>#a{fill:red}</style>'), 'pre-');
    const before = serialize(shape.dom);

    shape.setNamespace('123');

    expect(serialize(shape.dom)).toBe(before);
    expect(shape._namespaced).toBe(false);
    expect(csso.minifyBlock).not.toHaveBeenCalled();
  });

  describe('if namespaceIds', () => {
    it('should prefix every id (root and nested) with namespaceIDPrefix and the namespace', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<g id="a"><rect id="b"/></g><circle/>', 'id="root"'), 'pre-');

      shape.setNamespace('ns-');

      const root = shape.dom.documentElement;
      expect(root.getAttribute('id')).toBe('pre-ns-root');
      expect(findBy(shape.dom, 'id', 'pre-ns-a').localName).toBe('g');
      expect(findBy(shape.dom, 'id', 'pre-ns-b').localName).toBe('rect');
      expect(allElements(shape.dom).filter(elem => elem.hasAttribute('id'))).toHaveLength(3);
      expect(shape.dom.getElementsByTagName('circle')[0].hasAttribute('id')).toBe(false);
      expect(shape._namespaced).toBe(true);
    });

    it('should use an empty prefix if namespaceIDPrefix is not configured', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<g id="a"/>', 'id="root"'));

      shape.setNamespace('ns-');

      expect(shape.dom.documentElement.getAttribute('id')).toBe('ns-root');
      expect(shape.dom.getElementsByTagName('g')[0].getAttribute('id')).toBe('ns-a');
    });

    it('should not touch classes', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<g id="a" class="c d"/>'), 'pre-');

      shape.setNamespace('ns-');

      expect(shape.dom.getElementsByTagName('g')[0].getAttribute('class')).toBe('c d');
    });

    it('should rewrite xlink:href and href references to known ids, including forward references', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<use id="u1" xlink:href="#a"/><use id="u2" href="#a"/><circle id="a"/>'), 'pre-');

      shape.setNamespace('ns-');

      const u1 = findBy(shape.dom, 'id', 'pre-ns-u1');
      const u2 = findBy(shape.dom, 'id', 'pre-ns-u2');
      expect(u1.getAttribute('xlink:href')).toBe('#pre-ns-a');
      expect(u1.hasAttribute('href')).toBe(false);
      expect(u2.getAttribute('href')).toBe('#pre-ns-a');
      expect(u2.hasAttribute('xlink:href')).toBe(false);
      expect(findBy(shape.dom, 'id', 'pre-ns-a').localName).toBe('circle');
    });

    it('should keep xlink:href resolvable in the XLink namespace after rewriting', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<circle id="a"/><use id="u" xlink:href="#a"/>'));

      shape.setNamespace('ns-');

      const use = findBy(shape.dom, 'id', 'ns-u');
      expect(use.getAttribute('xlink:href')).toBe('#ns-a');
      expect(serialize(shape.dom)).toContain('xlink:href="#ns-a"');
    });

    it('should leave data: URIs and references to unknown ids untouched', () => {
      expect.hasAssertions();

      const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
      const shape = createShape(true, false, false, svg(`<circle id="a"/><image id="i1" xlink:href="${dataUri}"/><image id="i2" href="${dataUri}"/><use id="u1" xlink:href="#unknown"/><use id="u2" href="#unknown"/><use id="u3" href="http://example.com/x.svg#a"/>`), 'pre-');

      shape.setNamespace('ns-');

      expect(findBy(shape.dom, 'id', 'pre-ns-i1').getAttribute('xlink:href')).toBe(dataUri);
      expect(findBy(shape.dom, 'id', 'pre-ns-i2').getAttribute('href')).toBe(dataUri);
      expect(findBy(shape.dom, 'id', 'pre-ns-u1').getAttribute('xlink:href')).toBe('#unknown');
      expect(findBy(shape.dom, 'id', 'pre-ns-u2').getAttribute('href')).toBe('#unknown');
      expect(findBy(shape.dom, 'id', 'pre-ns-u3').getAttribute('href')).toBe('http://example.com/x.svg#a');
    });

    it('should detect an XLink href written with a non-xlink prefix bound to the XLink namespace', () => {
      expect.hasAssertions();

      const source = `<svg xmlns="${SVG_NS}" xmlns:x="${XLINK_NS}"><circle id="a"/><use id="u" x:href="#a"/></svg>`;
      const shape = createShape(true, false, false, source);

      shape.setNamespace('ns-');

      // The attribute is updated in place: it keeps its prefix, and no second `xlink:href` is added
      const use = findBy(shape.dom, 'id', 'ns-u');
      expect(use.attributes).toHaveLength(2);
      expect(use.getAttribute('x:href')).toBe('#ns-a');
      expect(use.getAttribute('xlink:href')).toBeNull();
      expect(use.getAttributeNS(XLINK_NS, 'href')).toBe('#ns-a');
      expect(serialize(shape.dom)).toContain('<use id="ns-u" x:href="#ns-a"/>');
      expect(shape._namespaced).toBe(true);
    });

    it('should leave exactly one href attribute on an element using a non-xlink prefix, in document order', () => {
      expect.hasAssertions();

      const source = `<svg xmlns="${SVG_NS}" xmlns:x="${XLINK_NS}"><defs><path id="a" d="M0 0h1v1z"/></defs><use x:href="#a"/></svg>`;
      const shape = createShape(true, false, false, source);

      shape.setNamespace('ns-');

      const use = shape.dom.getElementsByTagName('use').item(0);
      expect([...use.attributes].map(({ name, value }) => [name, value])).toStrictEqual([['x:href', '#ns-a']]);
    });

    it('should keep the plain xlink:href case working with an in-place update', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<circle id="a"/><use id="u" xlink:href="#a"/>'));

      shape.setNamespace('ns-');

      const use = findBy(shape.dom, 'id', 'ns-u');
      expect(use.attributes).toHaveLength(2);
      expect(use.getAttribute('xlink:href')).toBe('#ns-a');
      expect(serialize(shape.dom)).toContain('<use id="ns-u" xlink:href="#ns-a"/>');
    });

    it.each(['style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-end', 'marker-mid'])('should rewrite url(#a) in the %s attribute', attribute => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg(`<g id="a"/><rect id="r" ${attribute}="url(#a)"/><rect id="s" ${attribute}="url(#unknown)"/><rect id="t" ${attribute}="none"/>`), 'pre-');

      shape.setNamespace('ns-');

      expect(findBy(shape.dom, 'id', 'pre-ns-r').getAttribute(attribute)).toBe('url(#pre-ns-a)');
      expect(findBy(shape.dom, 'id', 'pre-ns-s').getAttribute(attribute)).toBe('url(#unknown)');
      expect(findBy(shape.dom, 'id', 'pre-ns-t').getAttribute(attribute)).toBe('none');
    });

    it('should rewrite url(#a) references that appear before the definition', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<rect id="r" fill="url( \'#a\' )"/><linearGradient id="a"/>'));

      shape.setNamespace('ns-');

      expect(findBy(shape.dom, 'id', 'ns-r').getAttribute('fill')).toBe('url(#ns-a)');
    });

    it('should replace known ids in aria-labelledby of the root and keep unknown tokens', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<title id="t">T</title><desc id="d">D</desc>', 'aria-labelledby="t d other"'), 'pre-');

      shape.setNamespace('ns-');

      expect(shape.dom.documentElement.getAttribute('aria-labelledby')).toBe('pre-ns-t pre-ns-d other');
    });

    it('should not add aria-labelledby if the root has none', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<title id="t">T</title>'));

      shape.setNamespace('ns-');

      expect(shape.dom.documentElement.hasAttribute('aria-labelledby')).toBe(false);
    });

    it('should not match attribute names case-insensitively', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<rect ID="a"/><use href="#a"/>'), 'pre-');

      shape.setNamespace('ns-');

      const rect = shape.dom.getElementsByTagName('rect')[0];
      expect(rect.hasAttribute('id')).toBe(false);
      expect(rect.getAttribute('ID')).toBe('a');
      expect(shape.dom.getElementsByTagName('use')[0].getAttribute('href')).toBe('#a');
      expect(shape._namespaced).toBe(true);
    });

    it('should rewrite #a selectors and url(#a) in <style> and pass the result to minifyBlock', () => {
      expect.hasAssertions();

      const css = '#a{fill:url(#b)}#b{stroke:red}.c{fill:red}';
      const shape = createShape(true, false, false, svg(`<g id="a"/><g id="b"/><style>${css}</style>`), 'pre-');

      shape.setNamespace('ns-');

      expect(csso.minifyBlock).toHaveBeenCalledTimes(1);
      expect(csso.minifyBlock).toHaveBeenCalledWith('#pre-ns-a{fill:url(#pre-ns-b)}#pre-ns-b{stroke:red}.c{fill:red}', { restructure: false });
      expect(shape.dom.getElementsByTagName('style')[0].textContent).toBe('#pre-ns-a{fill:url(#pre-ns-b)}#pre-ns-b{stroke:red}.c{fill:red}');
    });

    it('should set the <style> content to the minified css', () => {
      expect.hasAssertions();

      vi.mocked(csso.minifyBlock).mockReturnValue({ css: '/*minified*/' });
      const shape = createShape(true, false, false, svg('<g id="a"/><style>#a{fill:red}</style>'));

      shape.setNamespace('ns-');

      expect(shape.dom.getElementsByTagName('style')[0].textContent).toBe('/*minified*/');
    });

    it('should namespace a <style> element in a document without ids to substitute', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, false, svg('<style>.c{fill:red}</style>'));

      shape.setNamespace('ns-');

      expect(csso.minifyBlock).toHaveBeenCalledWith('.c{fill:red}', { restructure: false });
    });
  });

  describe('with namespaceClassnames', () => {
    it('should prefix every class token with the namespace, collapse spaces and leave ids alone', () => {
      expect.hasAssertions();

      const shape = createShape(false, false, true, svg('<g id="a" class="1 2 3 4 5  6 "/><rect id="b" class="x"/>', 'class="root"'), 'pre-');

      shape.setNamespace('ns');

      expect(shape.dom.getElementsByTagName('g')[0].getAttribute('class')).toBe('ns1 ns2 ns3 ns4 ns5 ns6');
      expect(shape.dom.getElementsByTagName('rect')[0].getAttribute('class')).toBe('nsx');
      expect(shape.dom.documentElement.getAttribute('class')).toBe('nsroot');
      expect(shape.dom.getElementsByTagName('g')[0].getAttribute('id')).toBe('a');
      expect(shape.dom.getElementsByTagName('rect')[0].getAttribute('id')).toBe('b');
      expect(shape._namespaced).toBe(true);
    });

    it('should not touch references to ids', () => {
      expect.hasAssertions();

      const shape = createShape(false, false, true, svg('<g id="a" class="c"/><use xlink:href="#a"/><rect fill="url(#a)"/>', 'aria-labelledby="a"'));

      shape.setNamespace('ns-');

      expect(shape.dom.getElementsByTagName('use')[0].getAttribute('xlink:href')).toBe('#a');
      expect(shape.dom.getElementsByTagName('rect')[0].getAttribute('fill')).toBe('url(#a)');
      expect(shape.dom.documentElement.getAttribute('aria-labelledby')).toBe('a');
    });

    it('should rewrite .c selectors in <style> and leave #a selectors alone', () => {
      expect.hasAssertions();

      const shape = createShape(false, false, true, svg('<g id="a" class="c"/><style>.c{fill:red}#a{stroke:url(#a)}</style>'), 'pre-');

      shape.setNamespace('ns-');

      expect(csso.minifyBlock).toHaveBeenCalledTimes(1);
      expect(csso.minifyBlock).toHaveBeenCalledWith('.ns-c{fill:red}#a{stroke:url(#a)}', { restructure: false });
    });
  });

  describe('with namespaceIds and namespaceClassnames', () => {
    it('should rewrite both ids and classes, including in <style>', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, true, svg('<g id="a" class="c"/><style>#a.c{fill:red}</style>'), 'pre-');

      shape.setNamespace('ns-');

      const g = shape.dom.getElementsByTagName('g')[0];
      expect(g.getAttribute('id')).toBe('pre-ns-a');
      expect(g.getAttribute('class')).toBe('ns-c');
      expect(csso.minifyBlock).toHaveBeenCalledWith('#pre-ns-a.ns-c{fill:red}', { restructure: false });
    });
  });

  describe('with elements outside the SVG namespace', () => {
    const foreign = svg(`<g id="a" class="c"/><style>#a{fill:red}</style><foreignObject><div xmlns="${XHTML_NS}" id="h" class="k"><style>#a{color:red}</style></div></foreignObject>`);

    it('should not touch a <style> element that is not in the SVG namespace', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, true, foreign, 'pre-');

      shape.setNamespace('ns-');

      const styles = shape.dom.getElementsByTagName('style');
      expect(styles).toHaveLength(2);
      expect(styles[0].namespaceURI).toBe(SVG_NS);
      expect(styles[1].namespaceURI).toBe(XHTML_NS);
      expect(styles[1].textContent).toBe('#a{color:red}');
      expect(csso.minifyBlock).toHaveBeenCalledTimes(1);
      expect(csso.minifyBlock).toHaveBeenCalledWith('#pre-ns-a{fill:red}', { restructure: false });
    });

    it('should namespace id and class of an element in a foreign namespace', () => {
      expect.hasAssertions();

      const shape = createShape(true, false, true, foreign, 'pre-');

      shape.setNamespace('ns-');

      const div = shape.dom.getElementsByTagNameNS(XHTML_NS, 'div')[0];
      expect(div.getAttribute('id')).toBe('pre-ns-h');
      expect(div.getAttribute('class')).toBe('ns-k');
    });
  });
});

describe('testing setNamespace() with the svg options of a sprite', () => {
  const BODY = '<g id="a" class="c"/><use xlink:href="#a"/><style>.c{fill:red}#a{stroke:url(#a)}</style>';

  // Do not depend on the calls of earlier tests being cleared
  beforeEach(() => {
    vi.mocked(csso.minifyBlock).mockClear();
  });

  /**
   * @param {object} global                   Global svg options: namespaceIDs, namespaceClassnames, namespaceIDPrefix
   * @returns {object}                        SVGShape
   */
  const createShape = ({ namespaceIDs, namespaceClassnames, namespaceIDPrefix }) => {
    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

    shape.spriter.config.svg.namespaceIDs = namespaceIDs;
    shape.spriter.config.svg.namespaceClassnames = namespaceClassnames;
    shape.spriter.config.svg.namespaceIDPrefix = namespaceIDPrefix;
    shape._namespaced = false;
    shape.dom = new DOMParser().parseFromString(svg(BODY), 'text/xml');
    shape.svg.ready = svg(BODY);

    return shape;
  };

  /**
   * @param {object} global                   Global svg options
   * @param {Array} args                      Arguments of setNamespace()
   * @returns {object}                        SVGShape after setNamespace()
   */
  const namespaced = (global, ...args) => {
    const shape = createShape(global);

    shape.setNamespace(...args);

    return shape;
  };

  const GLOBAL_ALL = { namespaceIDs: true, namespaceClassnames: true, namespaceIDPrefix: 'pre-' };

  it('should behave as before with one argument', () => {
    expect.hasAssertions();

    const shape = namespaced(GLOBAL_ALL, 'ns-');
    const g = shape.dom.getElementsByTagName('g')[0];

    expect(g.getAttribute('id')).toBe('pre-ns-a');
    expect(g.getAttribute('class')).toBe('ns-c');
    expect(shape.dom.getElementsByTagName('use')[0].getAttribute('xlink:href')).toBe('#pre-ns-a');
    expect(shape._namespaced).toBe(true);
  });

  it('should treat an undefined or empty second argument like a missing one', () => {
    expect.hasAssertions();

    const expected = serialize(namespaced(GLOBAL_ALL, 'ns-').dom);

    expect(serialize(namespaced(GLOBAL_ALL, 'ns-', undefined).dom)).toBe(expected);
    expect(serialize(namespaced(GLOBAL_ALL, 'ns-', {}).dom)).toBe(expected);
  });

  it('should leave ids alone with namespaceIDs: false although the global option is true', () => {
    expect.hasAssertions();

    const shape = namespaced({ namespaceIDs: true, namespaceClassnames: false, namespaceIDPrefix: 'pre-' }, 'ns-', { namespaceIDs: false });
    const before = serialize(createShape({ namespaceIDs: true, namespaceClassnames: false, namespaceIDPrefix: 'pre-' }).dom);

    expect(serialize(shape.dom)).toBe(before);
    expect(csso.minifyBlock).not.toHaveBeenCalled();
  });

  it('should only turn off what the options turn off', () => {
    expect.hasAssertions();

    const shape = namespaced(GLOBAL_ALL, 'ns-', { namespaceIDs: false });
    const g = shape.dom.getElementsByTagName('g')[0];

    expect(g.getAttribute('id')).toBe('a');
    expect(g.getAttribute('class')).toBe('ns-c');
    expect(shape.dom.getElementsByTagName('use')[0].getAttribute('xlink:href')).toBe('#a');
    expect(csso.minifyBlock).toHaveBeenCalledWith('.ns-c{fill:red}#a{stroke:url(#a)}', { restructure: false });
  });

  it('should leave class names alone with namespaceClassnames: false although the global option is true', () => {
    expect.hasAssertions();

    const shape = namespaced(GLOBAL_ALL, 'ns-', { namespaceClassnames: false });
    const g = shape.dom.getElementsByTagName('g')[0];

    expect(g.getAttribute('id')).toBe('pre-ns-a');
    expect(g.getAttribute('class')).toBe('c');
    expect(csso.minifyBlock).toHaveBeenCalledWith('.c{fill:red}#pre-ns-a{stroke:url(#pre-ns-a)}', { restructure: false });
  });

  it('should switch on what the global options leave off, with its own prefix', () => {
    expect.hasAssertions();

    const shape = namespaced({ namespaceIDs: false, namespaceClassnames: false, namespaceIDPrefix: 'pre-' }, 'ns-', { namespaceIDs: true, namespaceIDPrefix: 'own-' });
    const g = shape.dom.getElementsByTagName('g')[0];

    expect(g.getAttribute('id')).toBe('own-ns-a');
    expect(g.getAttribute('class')).toBe('c');
    expect(shape._namespaced).toBe(true);
  });

  it('should fall back to the global options for every key that is undefined', () => {
    expect.hasAssertions();

    const expected = serialize(namespaced(GLOBAL_ALL, 'ns-').dom);
    const shape = namespaced(GLOBAL_ALL, 'ns-', { namespaceIDs: undefined, namespaceClassnames: undefined, namespaceIDPrefix: undefined });

    expect(serialize(shape.dom)).toBe(expected);
  });

  it('should fall back for the keys that are undefined and use the ones that are not', () => {
    expect.hasAssertions();

    const shape = namespaced(GLOBAL_ALL, 'ns-', { namespaceIDs: undefined, namespaceClassnames: false, namespaceIDPrefix: undefined });
    const g = shape.dom.getElementsByTagName('g')[0];

    expect(g.getAttribute('id')).toBe('pre-ns-a');
    expect(g.getAttribute('class')).toBe('c');
  });

  it('should do nothing the second time, whatever the options are', () => {
    expect.hasAssertions();

    const shape = namespaced(GLOBAL_ALL, 'first-');
    const after = serialize(shape.dom);

    shape.setNamespace('second-');
    shape.setNamespace('third-', { namespaceIDs: true, namespaceIDPrefix: 'other-' });
    shape.setNamespace('fourth-', { namespaceIDs: false, namespaceClassnames: false });

    expect(serialize(shape.dom)).toBe(after);
    expect(shape.dom.getElementsByTagName('g')[0].getAttribute('id')).toBe('pre-first-a');
    expect(shape._namespaced).toBe(true);
  });
});

const COMPILED_SOURCE = svg('<style>.c{fill:red}#p{stroke:blue}</style><defs><path id="p" d="M0 0h10v10z"/></defs><use xlink:href="#p" class="c d"/>', 'viewBox="0 0 10 10"');

/**
 * Compile a real spriter with one shape and return that shape, namespaced as the options say
 *
 * @param {object} svgConfig        Global `svg` options
 * @returns {Promise<SVGShape>}     Complemented shape, which got the namespace `a`
 */
const compiledShape = async svgConfig => {
  const spriter = new SVGSpriter({ log: false, svg: svgConfig, shape: { transform: [] } });

  spriter.add('/base/shape.svg', 'shape.svg', COMPILED_SOURCE);
  await spriter.compileAsync({ symbol: true });

  return spriter._shapes[0];
};

describe('testing resetNamespace()', () => {
  it('should not change _namespaced if it is already not namespaced', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    shape._namespaced = false;
    shape.resetNamespace();

    expect(shape._namespaced).toBe(false);
  });

  it('should reset _namespaced even if this.spriter.config.svg.namespaceIDs is falsy', async() => {
    expect.hasAssertions();

    // Only the class names are namespaced, so that namespaceIDs is falsy
    const shape = await compiledShape({ namespaceIDs: false, namespaceClassnames: true });

    expect(shape._namespaced).toBe(true);

    shape.resetNamespace();

    expect(shape._namespaced).toBe(false);
  });

  it('should change _namespaced if it is namespaced and this.spriter.config.svg.namespaceIDs is truthy', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    shape.spriter.config.svg.namespaceIDs = true;
    shape._namespaced = true;
    shape.svg.ready = TEST_FILE.contents.toString();
    shape.resetNamespace();

    expect(shape._namespaced).toBe(false);
  });
});

describe('testing resetNamespace() of a complemented shape', () => {
  const CLASSES_ONLY = { namespaceIDs: false, namespaceClassnames: true };
  const IDS_ONLY = { namespaceIDs: true, namespaceClassnames: false };
  const BOTH = { namespaceIDs: true, namespaceClassnames: true };
  const NOTHING = { namespaceIDs: false, namespaceClassnames: false };

  /**
   * @param {SVGShape} shape      Shape
   * @returns {Array<string>}     `class` attributes of the `use` elements
   */
  const classesOf = shape => [...shape.dom.getElementsByTagName('use')].map(use => use.getAttribute('class'));

  it('should restore class names and selectors when only the class names were namespaced', async() => {
    expect.hasAssertions();

    const shape = await compiledShape(CLASSES_ONLY);
    const style = () => shape.dom.getElementsByTagName('style')[0].textContent;

    expect(shape._namespaced).toBe(true);
    expect(classesOf(shape)).toStrictEqual(['ac ad']);
    expect(style()).toBe('.ac{fill:red}#p{stroke:blue}');

    const namespacedDom = shape.dom;

    shape.resetNamespace();

    expect(shape._namespaced).toBe(false);
    expect(shape.dom).not.toBe(namespacedDom);
    expect(classesOf(shape)).toStrictEqual(['c d']);
    expect(style()).toBe('.c{fill:red}#p{stroke:blue}');
    expect(serialize(shape.dom)).toBe(serialize(new DOMParser().parseFromString(shape.svg.ready, 'text/xml')));
  });

  it.each([
    ['class names only', CLASSES_ONLY],
    ['IDs only', IDS_ONLY],
    ['IDs and class names', BOTH]
  ])('should clear the recorded state of a shape namespaced with %s', async(name, options) => {
    expect.hasAssertions();

    const shape = await compiledShape(options);

    expect(shape._namespaced).toBe(true);
    expect(shape._namespace).toBe('a');
    expect(shape._namespaceKey).not.toBe('');

    shape.resetNamespace();

    expect(shape._namespaced).toBe(false);
    expect(shape._namespace).toBeNull();
    expect(shape._namespaceKey).toBe('');
    expect(shape._namespaceVariants).toBeNull();
    // Back to the source
    expect(shape.dom.getElementsByTagName('path')[0].getAttribute('id')).toBe('p');
    expect(classesOf(shape)).toStrictEqual(['c d']);
  });

  it('should restore a document with IDs namespaced and references rewritten', async() => {
    expect.hasAssertions();

    const shape = await compiledShape(BOTH);
    const use = () => shape.dom.getElementsByTagName('use')[0];

    expect(use().getAttribute('xlink:href')).toBe('#ap');

    shape.resetNamespace();

    expect(use().getAttribute('xlink:href')).toBe('#p');
    expect(shape.dom.getElementsByTagName('style')[0].textContent).toBe('.c{fill:red}#p{stroke:blue}');
  });

  it('should drop the document variants namespaced for other sprite options', async() => {
    expect.hasAssertions();

    // Namespaced for the global options (nothing), but the sprite of a mode wants IDs namespaced
    const shape = await compiledShape(NOTHING);

    shape._getNamespacedDOM({ namespaceIDs: true });

    expect(shape._namespaceVariants).not.toBeNull();

    shape.resetNamespace();

    expect(shape._namespaceVariants).toBeNull();
    expect(shape._namespace).toBeNull();
  });

  it('should not parse a shape again that is not namespaced, but forget its namespace', async() => {
    expect.hasAssertions();

    const shape = await compiledShape(NOTHING);
    const dom = shape.dom;

    expect(shape._namespaced).toBe(false);
    // Recorded for the sprites that namespace on their own
    expect(shape._namespace).toBe('a');

    shape.resetNamespace();

    expect(shape.dom).toBe(dom);
    expect(shape._namespaced).toBe(false);
    expect(shape._namespace).toBeNull();
    expect(shape._namespaceKey).toBe('');
    expect(shape._namespaceVariants).toBeNull();
  });

  it.each([
    ['class names only', CLASSES_ONLY, ['zzc zzd'], '.zzc{fill:red}#p{stroke:blue}', 'p'],
    ['IDs only', IDS_ONLY, ['c d'], '.c{fill:red}#zzp{stroke:blue}', 'zzp'],
    ['IDs and class names', BOTH, ['zzc zzd'], '.zzc{fill:red}#zzp{stroke:blue}', 'zzp']
  ])('should apply the next namespace after a reset (%s)', async(name, options, classes, css, id) => {
    expect.hasAssertions();

    const shape = await compiledShape(options);

    shape.resetNamespace();
    shape.setNamespace('zz');

    expect(shape._namespaced).toBe(true);
    expect(shape._namespace).toBe('zz');
    expect(classesOf(shape)).toStrictEqual(classes);
    expect(shape.dom.getElementsByTagName('style')[0].textContent).toBe(css);
    expect(shape.dom.getElementsByTagName('path')[0].getAttribute('id')).toBe(id);
  });

  it('should leave a namespaced shape alone without a reset: setNamespace() is a no-op', async() => {
    expect.hasAssertions();

    const shape = await compiledShape(CLASSES_ONLY);

    shape.setNamespace('zz');

    expect(shape._namespace).toBe('a');
    expect(classesOf(shape)).toStrictEqual(['ac ad']);
  });
});

describe('testing the title and description of a shape after resetNamespace()', () => {
  const NAMESPACED = { namespaceIDs: true, namespaceClassnames: true };
  const NOT_NAMESPACED = { namespaceIDs: false, namespaceClassnames: false };
  const BODY = '<defs><path id="p" d="M0 0h10v10z"/></defs><use href="#p"/>';
  const WITH_METADATA = svg(`<title>Source title</title><desc>Source description</desc>${BODY}`, 'viewBox="0 0 10 10"');
  const WITHOUT_METADATA = svg(BODY, 'viewBox="0 0 10 10"');
  const tempDirs = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * Compile a real spriter with one shape and return that shape
   *
   * @param {string} source           SVG source
   * @param {object} svgConfig        Global `svg` options
   * @param {object} [shapeConfig]    Further `shape` options
   * @returns {Promise<SVGShape>}     Complemented shape
   */
  const compile = async(source, svgConfig, shapeConfig = {}) => {
    const spriter = new SVGSpriter({ log: false, svg: svgConfig, shape: { transform: [], ...shapeConfig } });

    spriter.add('/base/shape.svg', 'shape.svg', source);
    await spriter.compileAsync({ symbol: true });

    return spriter._shapes[0];
  };

  /**
   * Write a meta data file (in a directory removed after the test)
   *
   * @param {string} yaml     YAML
   * @returns {string}        Path of the file
   */
  const metaFile = yaml => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-meta-'));
    const file = path.join(dir, 'meta.yaml');

    tempDirs.push(dir);
    fs.writeFileSync(file, yaml);

    return file;
  };

  describe('metadata of the source', () => {
    it('should reference the elements of the new document after the reset re-parsed it', async() => {
      expect.hasAssertions();

      const shape = await compile(WITH_METADATA, NAMESPACED);
      const dom = shape.dom;
      const title = shape.title;
      const description = shape.description;

      expect(shape._namespaced).toBe(true);
      expect(title.ownerDocument).toBe(dom);
      expect(description.ownerDocument).toBe(dom);

      shape.resetNamespace();

      expect(shape.dom).not.toBe(dom);
      expect(shape.title).not.toBe(title);
      expect(shape.description).not.toBe(description);
      expect(shape.title.ownerDocument).toBe(shape.dom);
      expect(shape.description.ownerDocument).toBe(shape.dom);
      expect(shape.title).toBe(shape.dom.getElementsByTagName('title')[0]);
      expect(shape.description).toBe(shape.dom.getElementsByTagName('desc')[0]);
      expect(shape.title.textContent).toBe('Source title');
      expect(shape.description.textContent).toBe('Source description');
    });

    it('should keep both null for a shape without them', async() => {
      expect.hasAssertions();

      const shape = await compile(WITHOUT_METADATA, NAMESPACED);

      expect(shape.title).toBeNull();
      expect(shape.description).toBeNull();

      shape.resetNamespace();

      expect(shape.title).toBeNull();
      expect(shape.description).toBeNull();
    });

    it('should keep the very same elements if the reset does not re-parse (shape not namespaced)', async() => {
      expect.hasAssertions();

      const shape = await compile(WITH_METADATA, NOT_NAMESPACED);
      const dom = shape.dom;
      const title = shape.title;
      const description = shape.description;

      expect(shape._namespaced).toBe(false);

      shape.resetNamespace();

      expect(shape.dom).toBe(dom);
      expect(shape.title).toBe(title);
      expect(shape.description).toBe(description);
      expect(shape.title.ownerDocument).toBe(shape.dom);
    });
  });

  describe('metadata injected from shape.meta', () => {
    const META = 'shape:\n  title: Meta title\n  description: Meta description\n';

    it('should reference the injected elements of the new document after the reset', async() => {
      expect.hasAssertions();

      const shape = await compile(WITHOUT_METADATA, NAMESPACED, { meta: metaFile(META) });
      const dom = shape.dom;
      const title = shape.title;

      expect(title.textContent).toBe('Meta title');
      expect(title.ownerDocument).toBe(dom);

      shape.resetNamespace();

      expect(shape.dom).not.toBe(dom);
      expect(shape.title).not.toBe(title);
      expect(shape.title.ownerDocument).toBe(shape.dom);
      expect(shape.description.ownerDocument).toBe(shape.dom);
      expect(shape.title.textContent).toBe('Meta title');
      expect(shape.description.textContent).toBe('Meta description');
      expect(shape.title).toBe(shape.dom.getElementsByTagName('title')[0]);
      expect(shape.description).toBe(shape.dom.getElementsByTagName('desc')[0]);
    });

    it('should reference the elements carrying the values of the meta data if the source had its own', async() => {
      expect.hasAssertions();

      const shape = await compile(WITH_METADATA, NAMESPACED, { meta: metaFile(META) });

      shape.resetNamespace();

      expect(shape.title.ownerDocument).toBe(shape.dom);
      expect(shape.description.ownerDocument).toBe(shape.dom);
      expect(shape.title.textContent).toBe('Meta title');
      expect(shape.description.textContent).toBe('Meta description');
      expect(shape.dom.getElementsByTagName('title')).toHaveLength(1);
      expect(shape.dom.getElementsByTagName('desc')).toHaveLength(1);
    });

    it('should keep the very same elements if the reset does not re-parse (shape not namespaced)', async() => {
      expect.hasAssertions();

      const shape = await compile(WITHOUT_METADATA, NOT_NAMESPACED, { meta: metaFile(META) });
      const title = shape.title;
      const description = shape.description;

      shape.resetNamespace();

      expect(shape.title).toBe(title);
      expect(shape.description).toBe(description);
      expect(shape.title.ownerDocument).toBe(shape.dom);
      expect(shape.title.textContent).toBe('Meta title');
    });
  });

  describe('_getSpriteSVG() with namespacing options of its own', () => {
    it.each([
      ['global namespacing off, on in the sprite', NOT_NAMESPACED, { namespaceIDs: true }, 'id="ap"'],
      ['global namespacing on, off in the sprite', NAMESPACED, { namespaceIDs: false, namespaceClassnames: false }, 'id="p"']
    ])('should leave title, description and dom of the shape alone (%s)', async(name, svgConfig, override, expectedId) => {
      expect.hasAssertions();

      const shape = await compile(WITH_METADATA, svgConfig);
      const dom = shape.dom;
      const title = shape.title;
      const description = shape.description;

      // Twice: the second call uses the cached variant
      for (const attempt of [1, 2]) {
        const sprite = shape._getSpriteSVG(override, true);

        // The sprite's document was used, not the shape's own one
        expect(sprite, `call ${attempt}`).toContain(expectedId);
        expect(sprite, `call ${attempt}`).toContain('<title>Source title</title>');
        expect(shape.getSVG(true), `call ${attempt}`).not.toContain(expectedId);
        expect(shape.dom, `call ${attempt}`).toBe(dom);
        expect(shape.title, `call ${attempt}`).toBe(title);
        expect(shape.description, `call ${attempt}`).toBe(description);
        expect(shape.title.ownerDocument, `call ${attempt}`).toBe(shape.dom);
        expect(shape.description.ownerDocument, `call ${attempt}`).toBe(shape.dom);
      }
    });
  });
});
