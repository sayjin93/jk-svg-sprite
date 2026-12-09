/**
 * End-to-end tests of CDATA sections in namespaced `<style>` elements (shape.js `setStyleText()`), run with real
 * spriters, SVGO off, symbol mode, against the serialised sprite string:
 *
 * D1. a style that held a CDATA section is written as a CDATA section again, with the rewritten text unescaped
 * D2. a style without CDATA is serialised without CDATA (entities as before)
 * D3. text and CDATA children collapse into one CDATA section, a whitespace-only CDATA leaves an empty style, `]]>`
 *     in the text keeps the XML well-formed
 * D4. without namespacing the CDATA section is passed through untouched
 */

import { DOMParser } from '@xmldom/xmldom';
import SVGSpriter from '../../lib/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const BODY = '<defs><linearGradient id="g"/></defs><rect id="a" class="c" width="1" height="1"/>';

/**
 * Compile one SVG with the given style content and return the sprite
 *
 * @param {string} style        Content of the style element (XML source)
 * @param {object} [svg]        Spriter option `svg`
 * @returns {Promise<string>}   Serialised sprite
 */
const compile = async(style, svg = {}) => {
  const spriter = new SVGSpriter({ log: false, shape: { transform: [] }, svg, mode: { symbol: true } });

  spriter.add('/base/one.svg', 'one.svg', `<svg xmlns="${SVG_NS}" width="10" height="10" viewBox="0 0 10 10"><style>${style}</style>${BODY}</svg>`);

  const { result } = await spriter.compileAsync();

  return String(result.symbol.sprite.contents);
};

/**
 * @param {string} sprite       Serialised sprite
 * @returns {string}            Source of the style element (between the tags), '' for an empty element
 */
const styleSource = sprite => {
  const match = /<style(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/style>)/.exec(sprite);

  return match[1] ?? '';
};

describe('D1: a CDATA section of a style is kept', () => {
  it('writes the rewritten text as a CDATA section, with literal characters and renamed class and ID', async() => {
    expect.hasAssertions();

    const sprite = await compile('<![CDATA[ a > b { fill: red } .c { content: "<&"; fill: url(#g) } ]]>');
    const source = styleSource(sprite);

    expect(source).toMatch(/^<!\[CDATA\[[\s\S]*\]\]>$/);
    expect(source).toContain(' > ');
    expect(source).toContain('"<&"');
    expect(source).toContain('.ac {');
    expect(source).toContain('fill: url(#ag)');
    expect(source).not.toContain('&gt;');
    expect(source).not.toContain('&lt;');
    expect(source).not.toContain('&amp;');
    expect(source).toBe('<![CDATA[a > b { fill: red } .ac { content: "<&"; fill: url(#ag) }]]>');
  });

  it('is well-formed XML and its text is the rewritten stylesheet', async() => {
    expect.hasAssertions();

    const sprite = await compile('<![CDATA[ a > b { fill: red } .c { content: "<&"; fill: url(#g) } ]]>');
    const dom = new DOMParser().parseFromString(sprite, 'text/xml');

    expect(dom.getElementsByTagName('style')[0].textContent).toBe('a > b { fill: red } .ac { content: "<&"; fill: url(#ag) }');
  });
});

describe('D2: a style without CDATA is serialised without CDATA', () => {
  it('escapes the text with entities', async() => {
    expect.hasAssertions();

    const sprite = await compile('a &gt; b { fill: red } .c { content: "&lt;&amp;"; fill: url(#g) }');
    const source = styleSource(sprite);

    expect(sprite).not.toContain('<![CDATA[');
    expect(source).toContain('&gt;');
    expect(source).toContain('&lt;');
    expect(source).toContain('&amp;');
    expect(new DOMParser().parseFromString(sprite, 'text/xml').getElementsByTagName('style')[0].textContent)
      .toBe('a > b { fill: red } .ac { content: "<&"; fill: url(#ag) }');
  });
});

describe('D3: mixed content, whitespace and "]]>"', () => {
  it('collapses text and CDATA children into one CDATA section with the concatenated rewritten text', async() => {
    expect.hasAssertions();

    const sprite = await compile(' .c { fill: url(#g) } <![CDATA[ a > b { fill: red } ]]> #a { x: y } ');
    const source = styleSource(sprite);

    expect(source.match(/<!\[CDATA\[/g)).toHaveLength(1);
    expect(source).toBe('<![CDATA[.ac { fill: url(#ag) }  a > b { fill: red }  #aa { x: y }]]>');
    expect(new DOMParser().parseFromString(sprite, 'text/xml').getElementsByTagName('style')[0].textContent)
      .toBe('.ac { fill: url(#ag) }  a > b { fill: red }  #aa { x: y }');
  });

  it('serialises a style that holds only a whitespace CDATA as an empty style element', async() => {
    expect.hasAssertions();

    const sprite = await compile('<![CDATA[   \n\t ]]>');
    const source = styleSource(sprite);

    expect(sprite).not.toContain('<![CDATA[');
    expect(source).toBe('');
    expect(new DOMParser().parseFromString(sprite, 'text/xml').getElementsByTagName('style')[0].textContent).toBe('');
  });

  it('keeps the XML well-formed if the text contains "]]>"', async() => {
    expect.hasAssertions();

    const sprite = await compile('<![CDATA[ a > b { fill: red } ]]>.c{content:"]]&gt;"}');
    const errors = [];
    const parser = new DOMParser({ onError: (level, message) => errors.push(`${level}: ${message}`) });
    const dom = parser.parseFromString(sprite, 'text/xml');
    const text = dom.getElementsByTagName('style')[0].textContent;

    expect(errors).toStrictEqual([]);
    expect(text).toContain(']]>');
    expect(text).toBe('a > b { fill: red } .ac{content:"]]>"}');
  });
});

describe('D4: without namespacing the CDATA section is passed through', () => {
  it('leaves the CDATA section untouched', async() => {
    expect.hasAssertions();

    const css = '<![CDATA[ a > b { fill: red } .c { content: "<&"; fill: url(#g) } ]]>';
    const sprite = await compile(css, { namespaceIDs: false, namespaceClassnames: false });

    expect(styleSource(sprite)).toBe(css);
    expect(sprite).toContain(css);
  });
});
