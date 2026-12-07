/**
 * End-to-end tests of the text of namespaced `<style>` elements (shape.js: only leading and trailing CSS
 * whitespace is dropped, nothing is minified), run with real spriters, SVGO off, symbol mode:
 *
 * S1. selectors that combine a type with an ID or a class keep no inserted space (`rect#aa.ac`)
 * S2. a leading comment, the newline after a statement at-rule and inner whitespace are kept
 * S3. leading and trailing CSS whitespace is trimmed (space, tab, LF, CR, FF), other white space is not
 * S4. without namespacing the text is left as it is
 */

import { Buffer } from 'node:buffer';
import File from 'vinyl';
import { DOMParser } from '@xmldom/xmldom';
import SVGShape from '../../lib/core/shape.js';
import SVGSpriter from '../../lib/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const BODY = '<rect id="a" class="c" width="1" height="1"/><g id="b"/>';

/**
 * Compile one SVG and return the text of its `<style>` element
 *
 * @param {string} css          Content of the style element (XML source)
 * @param {object} [svg]        Spriter option `svg`
 * @returns {Promise<string>}   Text content of the style element in the sprite
 */
const styleText = async(css, svg = {}) => {
  const spriter = new SVGSpriter({ log: false, shape: { transform: [] }, svg, mode: { symbol: true } });

  spriter.add('/base/one.svg', 'one.svg', `<svg xmlns="${SVG_NS}" width="10" height="10" viewBox="0 0 10 10"><style>${css}</style>${BODY}</svg>`);

  const { result } = await spriter.compileAsync();
  const dom = new DOMParser().parseFromString(String(result.symbol.sprite.contents), 'text/xml');

  return dom.getElementsByTagName('style')[0].textContent;
};

describe('text of a namespaced <style> element', () => {
  it.each([
    // Type, ID and class selectors: no space is inserted
    ['type and id', 'rect#a{fill:red}', 'rect#aa{fill:red}'],
    ['type, class and id', 'rect#a.c{fill:red}', 'rect#aa.ac{fill:red}'],
    ['type, id and class', 'rect.c#a{fill:red}', 'rect.ac#aa{fill:red}'],
    ['pseudo class and id', 'a:hover#b{fill:red}', 'a:hover#ab{fill:red}'],
    ['namespace prefix, type and id', '@namespace svg url(http://www.w3.org/2000/svg);\nsvg|rect#a{fill:red}', '@namespace svg url(http://www.w3.org/2000/svg);\nsvg|rect#aa{fill:red}'],
    // Kept as written
    ['leading comment', '/*! licence */\n.c{fill:red}', '/*! licence */\n.ac{fill:red}'],
    ['newline after @import', '@import "x.css";\n.c{fill:red}', '@import "x.css";\n.ac{fill:red}'],
    ['newline after @charset', '@charset "utf-8";\n.c{fill:red}', '@charset "utf-8";\n.ac{fill:red}'],
    ['newline after @layer statement', '@layer a, b;\n.c{fill:red}', '@layer a, b;\n.ac{fill:red}'],
    ['inner whitespace and empty rule', '.c  {\n fill : red;\n}\n\n.d{}', '.ac  {\n fill : red;\n}\n\n.d{}'],
    ['a bare declaration list is not minified', 'fill : red', 'fill : red'],
    // Trimmed
    ['leading and trailing whitespace', '\n  rect#a { fill: red }  \n', 'rect#aa { fill: red }'],
    ['tabs and newlines', '\t\n\t.c{fill:red}\n\t\n', '.ac{fill:red}'],
    ['only whitespace', '   \n\t ', ''],
    // Not CSS whitespace: kept
    ['no-break spaces at the edges', '\u00A0.c{fill:red}\u00A0', '\u00A0.ac{fill:red}\u00A0'],
    ['no-break space after trimmable whitespace', ' \u00A0 .c{fill:red} \u00A0 ', '\u00A0 .ac{fill:red} \u00A0']
  ])('%s', async(name, css, expected) => {
    expect.hasAssertions();

    expect(await styleText(css)).toBe(expected);
  });

  it('should leave the text of a <style> element alone, not even trim it, if namespacing is off', async() => {
    expect.hasAssertions();

    const css = '\n  rect#a.c { fill : red }  \n';

    expect(await styleText(css, { namespaceIDs: false, namespaceClassnames: false })).toBe(css);
    expect(await styleText('\u00A0 .c{fill:red}', { namespaceIDs: false, namespaceClassnames: false })).toBe('\u00A0 .c{fill:red}');
    expect(await styleText('   \n\t ', { namespaceIDs: false, namespaceClassnames: false })).toBe('   \n\t ');
  });

  it('should namespace only the classes, or only the IDs, with the same text handling', async() => {
    expect.hasAssertions();

    expect(await styleText('\n rect#a.c{fill:red} \n', { namespaceIDs: false })).toBe('rect#a.ac{fill:red}');
    expect(await styleText('\n rect#a.c{fill:red} \n', { namespaceClassnames: false })).toBe('rect#aa.c{fill:red}');
  });
});

describe('trimming of the text of a <style> element by setNamespace()', () => {
  const spriter = {
    config: {
      shape: { meta: {}, align: {} },
      svg: { doctypeDeclaration: '', namespaceIDs: true, namespaceClassnames: true }
    },
    verbose: vi.fn()
  };
  const file = new File({ contents: Buffer.from('<svg></svg>'), path: '/test_base/test_path', base: '/test_base/', cwd: '/' });

  /**
   * @param {string} css      Text of the style element, set after parsing (the XML parser would normalise line ends)
   * @returns {string}        Text after setNamespace()
   */
  const namespaced = css => {
    const source = `<svg xmlns="${SVG_NS}"><style/><g id="a" class="c"/></svg>`;
    const shape = new SVGShape(file, spriter);

    shape.dom = new DOMParser().parseFromString(source, 'text/xml');
    shape.svg.ready = source;
    shape._namespaced = false;
    shape.dom.getElementsByTagName('style')[0].textContent = css;
    shape.setNamespace('ns-');

    return shape.dom.getElementsByTagName('style')[0].textContent;
  };

  it('should trim space, tab, line feed, carriage return and form feed', () => {
    expect.hasAssertions();

    expect(namespaced(' \t\n\r\f.c{fill:red}\f\r\n\t ')).toBe('.ns-c{fill:red}');
  });

  it('should keep other white space and what is between the edges', () => {
    expect.hasAssertions();

    expect(namespaced('\f\u2003.c{fill:red}\u2003\f')).toBe('\u2003.ns-c{fill:red}\u2003');
    expect(namespaced('.c{fill:red}\f\n\r\t .c{fill:blue}')).toBe('.ns-c{fill:red}\f\n\r\t .ns-c{fill:blue}');
  });

  it('should reduce a style of only CSS whitespace to the empty string', () => {
    expect.hasAssertions();

    expect(namespaced(' \t\n\r\f')).toBe('');
  });

  it('should trim a long run of whitespace without quadratic cost', () => {
    expect.hasAssertions();

    const start = performance.now();
    const text = namespaced(`${' '.repeat(200_000)}.c{fill:red}${' \u00A0'.repeat(50_000)}x${' '.repeat(200_000)}`);

    expect(text).toBe(`.ns-c{fill:red}${' \u00A0'.repeat(50_000)}x`);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
