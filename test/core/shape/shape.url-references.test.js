/**
 * Tests of the `url()` rewriting of `_replaceIdAndClassnameReferences()` and of the references that namespacing
 * rewrites in attributes:
 *
 * U1. `url()` references to a known ID are rewritten to `url(#new)` (no quotes, no whitespace), whatever the quoting,
 *     the spacing and the case of the function name
 * U2. every other `url()` is returned byte for byte
 * U3. names of `Object.prototype` are no IDs (`url(constructor)`, `href="constructor"`)
 * U4. the same through real namespacing of the presentation attributes, the `style` attribute, `<style>` and `href`
 */

import { Buffer } from 'node:buffer';
import File from 'vinyl';
import { DOMParser } from '@xmldom/xmldom';
import SVGShape from '../../../lib/core/shape.js';
import SVGSpriter from '../../../lib/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const TEST_SPRITER = {
  config: {
    shape: {
      meta: {},
      align: {}
    }
  },
  verbose: vi.fn()
};
const TEST_FILE = new File({
  contents: Buffer.from('<svg></svg>'),
  path: 'test_path',
  base: '/test_base/',
  cwd: '/'
});

const SUBST_IDS = {
  '#a': 'ns_a',
  '#a.b': 'ns_a.b',
  '#a+b': 'ns_a+b',
  '#a$b': 'ns_a$b'
};

/**
 * Input and expected output of `_replaceIdAndClassnameReferences()` with the substitutions above
 */
const TABLE = [
  // Rewritten: known ID, whatever the quoting, spacing and case
  ['url(#a)', 'url(#ns_a)'],
  ['url(\'#a\')', 'url(#ns_a)'],
  ['url("#a")', 'url(#ns_a)'],
  ['url( #a )', 'url(#ns_a)'],
  ['url(\n#a\n)', 'url(#ns_a)'],
  ['URL(#a)', 'url(#ns_a)'],
  ['Url("#a")', 'url(#ns_a)'],
  ['.c{fill:url("#a")}', '.c{fill:url(#ns_a)}'],
  // IDs with characters that are special in regular expressions
  ['url(#a.b)', 'url(#ns_a.b)'],
  ['url(#a+b)', 'url(#ns_a+b)'],
  ['url("#a$b")', 'url(#ns_a$b)'],
  // Unknown IDs keep their exact quoting and spacing
  ['url(#nope)', 'url(#nope)'],
  ['url("#nope")', 'url("#nope")'],
  ['url( "#nope" )', 'url( "#nope" )'],
  ['URL( \'#nope\' )', 'URL( \'#nope\' )'],
  // Other references are not touched
  ['url(file.svg#a)', 'url(file.svg#a)'],
  ['url("file.svg#a")', 'url("file.svg#a")'],
  ['@import url("x.css");', '@import url("x.css");'],
  ['@font-face{src:url("f.woff2") format("woff2")}', '@font-face{src:url("f.woff2") format("woff2")}'],
  ['.c{background:url( "img.png" )}', '.c{background:url( "img.png" )}'],
  // Names of Object.prototype are no IDs
  ['url(constructor)', 'url(constructor)'],
  ['url(__proto__)', 'url(__proto__)'],
  ['url("toString")', 'url("toString")'],
  ['url( \'hasOwnProperty\' )', 'url( \'hasOwnProperty\' )'],
  // Mixed
  ['url("#a")  url(\'#nope\')', 'url(#ns_a)  url(\'#nope\')'],
  ['url(#nope) url( "#a" ) url(x.png)', 'url(#nope) url(#ns_a) url(x.png)']
];

describe('_replaceIdAndClassnameReferences() on url() references', () => {
  it.each(TABLE)('%j => %j', (input, expected) => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

    expect(shape._replaceIdAndClassnameReferences(input, SUBST_IDS, {}, false)).toBe(expected);
    // With selectors, there's nothing else to substitute
    expect(shape._replaceIdAndClassnameReferences(input, SUBST_IDS, {}, true)).toBe(expected);
  });

  it('should leave every url() alone without ID substitutions', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

    for (const [input] of TABLE) {
      expect(shape._replaceIdAndClassnameReferences(input, null, {}, false)).toBe(input);
    }
  });

  it('should rewrite a reference together with a selector in one go and keep the others', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const css = '@import url("x.css");\n#a{fill:url("#a")}\n.c{fill:url( "#nope" )}';

    expect(shape._replaceIdAndClassnameReferences(css, SUBST_IDS, { '.c': 'ns_c' }, true)).toBe('@import url("x.css");\n#ns_a{fill:url(#ns_a)}\n.ns_c{fill:url( "#nope" )}');
  });
});

describe('_replaceIdAndClassnameReferences() on stylesheets: only real url() tokens are rewritten', () => {
  const IDS = { '#a': 'ns_a' };
  const CLASSES = { '.x': 'ns_x' };

  const run = (input, ids = IDS, classes = CLASSES) => new SVGShape(TEST_FILE, TEST_SPRITER)._replaceIdAndClassnameReferences(input, ids, classes, true);

  it.each([
    // Not tokens of a url() function: a comment, a string, an attribute value
    ['a comment', '/* url(#a) */ .x{fill:red}', '/* url(#a) */ .ns_x{fill:red}'],
    ['a double-quoted string', '.x{content:"url(#a)"}', '.ns_x{content:"url(#a)"}'],
    ['a single-quoted string', '.x{content:\'url(#a)\'}', '.ns_x{content:\'url(#a)\'}'],
    ['a quoted attribute selector value', '[data-x="url(#a)"]{fill:red}', '[data-x="url(#a)"]{fill:red}'],
    ['a function name followed by whitespace', '.x{fill:url (#a)}', '.ns_x{fill:url (#a)}'],
    // Rewritten: whatever the quoting, spacing and case
    ['an unquoted reference', '.x{fill:url(#a)}', '.ns_x{fill:url(#ns_a)}'],
    ['a quoted reference with spaces', '.x{fill:url( "#a" )}', '.ns_x{fill:url(#ns_a)}'],
    ['an upper-case function name and a single-quoted reference', '.x{fill:URL(\'#a\')}', '.ns_x{fill:url(#ns_a)}'],
    ['a url() in a nested rule (exactly one rewrite)', '.x{ .y{fill:url(#a)} }', '.ns_x{ .y{fill:url(#ns_a)} }'],
    ['a url() in an at-rule prelude', '@import url(#a);', '@import url(#ns_a);'],
    // Unknown IDs
    ['an ID that is not substituted', '.x{fill:url(#b)}', '.ns_x{fill:url(#b)}']
  ])('%s: %j', (_description, input, expected) => {
    expect.hasAssertions();

    expect(run(input)).toBe(expected);
  });

  it('should rewrite a nested url() exactly once', () => {
    expect.hasAssertions();

    expect(run('.x{ .y{fill:url(#a)} }').split('url(#ns_a)')).toHaveLength(2);
    expect(run('.x{ .y{fill:url(#a)} }')).not.toContain('ns_ns_a');
  });

  it('should rewrite only the url() references if there are no class substitutions', () => {
    expect.hasAssertions();

    expect(run('.x{fill:url(#a)}', IDS, null)).toBe('.x{fill:url(#ns_a)}');
  });

  it('should rewrite only the selectors if there are no ID substitutions', () => {
    expect.hasAssertions();

    expect(run('.x{fill:url(#a)}', null, CLASSES)).toBe('.ns_x{fill:url(#a)}');
  });

  it('should not throw on an unterminated url()', () => {
    expect.hasAssertions();

    expect(() => run('.x{fill:url(#a')).not.toThrow();
    expect(typeof run('.x{fill:url(#a')).toBe('string');
  });
});

describe('_replaceIdAndClassnameReferences() on attribute values: url( must be a function name', () => {
  const run = input => new SVGShape(TEST_FILE, TEST_SPRITER)._replaceIdAndClassnameReferences(input, { '#a': 'ns_a' }, {}, false);

  it.each([
    ['url(#a)', 'url(#ns_a)'],
    ['url( "#a" )', 'url(#ns_a)'],
    ['URL(#a)', 'url(#ns_a)'],
    // Not a function call: kept
    ['url (#a)', 'url (#a)'],
    ['xurl(#a)', 'xurl(#a)'],
    ['-x-url(#a)', '-x-url(#a)']
  ])('%j => %j', (input, expected) => {
    expect.hasAssertions();

    expect(run(input)).toBe(expected);
  });
});

/**
 * Compile one SVG with real namespacing (SVGO off), return the document of the symbol
 *
 * @param {string} body       SVG content
 * @returns {Promise<object>} Parsed sprite
 */
const compile = async body => {
  const spriter = new SVGSpriter({ log: false, shape: { transform: [] }, mode: { symbol: true } });

  spriter.add('/base/one.svg', 'one.svg', `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" width="10" height="10" viewBox="0 0 10 10">${body}</svg>`);

  const { result } = await spriter.compileAsync();
  const sprite = String(result.symbol.sprite.contents);

  return { sprite, dom: new DOMParser().parseFromString(sprite, 'text/xml') };
};

/**
 * @param {object} dom      DOM
 * @param {string} id       ID
 * @returns {object}        Element
 */
const byId = (dom, id) => [...dom.getElementsByTagName('*')].find(element => element.getAttribute('id') === id);

describe('url() references through real namespacing', () => {
  const DEFS = '<defs><linearGradient id="a"/><filter id="f"/><clipPath id="cp"/><mask id="m"/><marker id="mk"/><g id="a.b"/><g id="a+b"/><g id="a$b"/></defs>';

  it.each([
    ['fill', 'url(#a)', 'url(#aa)'],
    ['fill', 'url(\'#a\')', 'url(#aa)'],
    ['fill', 'URL( "#a" )', 'url(#aa)'],
    ['stroke', 'url(#a)', 'url(#aa)'],
    ['filter', 'url(#f)', 'url(#af)'],
    ['clip-path', 'url(#cp)', 'url(#acp)'],
    ['mask', 'url(#m)', 'url(#am)'],
    ['marker-start', 'url(#mk)', 'url(#amk)'],
    ['fill', 'url(#a.b)', 'url(#aa.b)'],
    ['fill', 'url(#a+b)', 'url(#aa+b)'],
    ['fill', 'url(#a$b)', 'url(#aa$b)'],
    // Unknown IDs and other references are kept as they are
    ['fill', 'url(#nope)', 'url(#nope)'],
    ['fill', 'url( \'#nope\' )', 'url( \'#nope\' )'],
    ['filter', 'url(file.svg#f)', 'url(file.svg#f)'],
    ['fill', 'url(constructor)', 'url(constructor)'],
    ['fill', 'url(__proto__)', 'url(__proto__)'],
    ['fill', 'url("toString")', 'url("toString")'],
    ['fill', 'none', 'none']
  ])('%s="%s" is written as %j', async(attribute, value, expected) => {
    expect.hasAssertions();

    const { dom } = await compile(`${DEFS}<rect id="r" ${attribute}="${value.replaceAll('"', '&quot;')}"/>`);

    expect(byId(dom, 'ar').getAttribute(attribute)).toBe(expected);
  });

  it('should rewrite known references in an inline style attribute and keep the others as they are', async() => {
    expect.hasAssertions();

    const { dom } = await compile(`${DEFS}<rect id="r" style="fill:url(#a);stroke:url(&quot;#nope&quot;);filter:URL( '#f' );mask:url(constructor)"/>`);

    expect(byId(dom, 'ar').getAttribute('style')).toBe('fill:url(#aa);stroke:url("#nope");filter:url(#af);mask:url(constructor)');
  });

  it('should rewrite known references in a <style> element and keep the others as they are', async() => {
    expect.hasAssertions();

    const { dom } = await compile(`${DEFS}<style>@import url("x.css");
@font-face{src:url("f.woff2") format("woff2")}
#a{fill:url("#a");stroke:url( "#nope" );filter:URL(#f);mask:url(__proto__)}</style>`);

    expect(dom.getElementsByTagName('style')[0].textContent).toBe('@import url("x.css");\n@font-face{src:url("f.woff2") format("woff2")}\n#aa{fill:url(#aa);stroke:url( "#nope" );filter:url(#af);mask:url(__proto__)}');
  });

  it('should rewrite only the real url() of a style attribute, not a url() in a string or a comment', async() => {
    expect.hasAssertions();

    const { dom } = await compile('<defs><linearGradient id="g"/></defs><rect id="r" style="fill:url(#g);content:\'url(#g)\'"/><rect id="r2" style="/* url(#g) */fill:red"/><rect id="r3" fill="url(#g)"/>');
    const gradientId = [...dom.getElementsByTagName('linearGradient')][0].getAttribute('id');

    expect(gradientId).not.toBe('g');
    expect(byId(dom, 'ar').getAttribute('style')).toBe(`fill:url(#${gradientId});content:'url(#g)'`);
    expect(byId(dom, 'ar2').getAttribute('style')).toBe('/* url(#g) */fill:red');
    expect(byId(dom, 'ar3').getAttribute('fill')).toBe(`url(#${gradientId})`);
  });

  it('should rewrite href and xlink:href of known IDs, and leave names of Object.prototype alone', async() => {
    expect.hasAssertions();

    const { sprite, dom } = await compile(`${DEFS}<use id="u1" href="constructor"/><use id="u2" xlink:href="__proto__"/><use id="u3" href="#a"/><use id="u4" xlink:href="#a"/><use id="u5" xlink:href="toString"/><use id="u6" href="hasOwnProperty"/>`);

    expect(byId(dom, 'au1').getAttribute('href')).toBe('constructor');
    expect(byId(dom, 'au2').getAttribute('xlink:href')).toBe('__proto__');
    expect(byId(dom, 'au3').getAttribute('href')).toBe('#aa');
    expect(byId(dom, 'au4').getAttribute('xlink:href')).toBe('#aa');
    expect(byId(dom, 'au5').getAttribute('xlink:href')).toBe('toString');
    expect(byId(dom, 'au6').getAttribute('href')).toBe('hasOwnProperty');
    expect(sprite).not.toContain('function');
    expect(sprite).not.toContain('#function');
  });
});
