/**
 * Tests of `_replaceIdAndClassnameReferencesInCssSelectors()` on real CSS (css-tree is not mocked):
 * only ID and class selectors found in the substitution tables are rewritten, in place, and everything
 * else (comments, whitespace, at-rules, declarations, attribute selectors, unparsable text) stays as it is.
 */

import { Buffer } from 'node:buffer';
import File from 'vinyl';
import SVGShape from '../../../lib/core/shape.js';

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

const IDS = { '#a': 'ns_a', '#b': 'ns_b' };
const CLASSES = { '.a': 'ns_a', '.b': 'ns_b', '.c': 'ns_c', '.d': 'ns_d', '.st1': 'ns_st1' };

/**
 * Run the replacement
 *
 * @param {string} css          CSS
 * @param {object|null} ids     ID table
 * @param {object|null} classes Class name table
 * @returns {string}            Result
 */
const replace = (css, ids = IDS, classes = CLASSES) => {
  const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

  return shape._replaceIdAndClassnameReferencesInCssSelectors(css, ids, classes);
};

/**
 * Nest a rule `.c{x:y}` in `depth` rules `.a{…}`
 *
 * @param {number} depth    Number of wrapping rules
 * @returns {string}        CSS
 */
const nestRules = depth => `${'.a{'.repeat(depth)}.c{x:y}${'}'.repeat(depth)}`;

describe('_replaceIdAndClassnameReferencesInCssSelectors(): selectors', () => {
  it.each([
    ['a class', '.c{fill:red}', '.ns_c{fill:red}'],
    ['an ID', '#a{fill:red}', '#ns_a{fill:red}'],
    ['an ID and a class of the same name come from different tables', '#a.a{x:y}', '#ns_a.ns_a{x:y}'],
    ['a type with a class', 'path.c{x:y}', 'path.ns_c{x:y}'],
    ['compound class selectors', '.a.b.c{x:y}', '.ns_a.ns_b.ns_c{x:y}'],
    ['grouped selectors on one line', '.a,.b,#a{x:y}', '.ns_a,.ns_b,#ns_a{x:y}'],
    ['grouped selectors on several lines', '.a,\n.b,\r\n#a\n{x:y}', '.ns_a,\n.ns_b,\r\n#ns_a\n{x:y}'],
    ['combinators', '#a .c>.b+.d~.a{x:y}', '#ns_a .ns_c>.ns_b+.ns_d~.ns_a{x:y}'],
    ['the descendant combinator across tabs and newlines', '.a\t\n.b{x:y}', '.ns_a\t\n.ns_b{x:y}'],
    [':not()', '.a:not(.b){x:y}', '.ns_a:not(.ns_b){x:y}'],
    [':is() and :where()', ':is(#a,.c):where(.d){x:y}', ':is(#ns_a,.ns_c):where(.ns_d){x:y}'],
    ['a relative selector within :has()', '.a:has(> .d){x:y}', '.ns_a:has(> .ns_d){x:y}'],
    ['the selector list of :nth-child()', 'li:nth-child(2n+1 of .d){x:y}', 'li:nth-child(2n+1 of .ns_d){x:y}'],
    ['pseudo-classes and pseudo-elements', '.a:hover::before,.b::after{x:y}', '.ns_a:hover::before,.ns_b::after{x:y}'],
    ['the content of the declarations is not a selector', '.a::before{content:".a";x:#a;y:url(.c)}', '.ns_a::before{content:".a";x:#a;y:url(.c)}']
  ])('replaces %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it.each([
    ['a class name in a quoted attribute value', '.c[data-x=".c"]{x:y}', '.ns_c[data-x=".c"]{x:y}'],
    ['an ID in a quoted attribute value', '#a[href="#a"]{x:y}', '#ns_a[href="#a"]{x:y}'],
    ['an attribute value that is only a class name', '[href="#a"]{x:y}', '[href="#a"]{x:y}'],
    ['an unquoted attribute value', '[data-x=a].a{x:y}', '[data-x=a].ns_a{x:y}'],
    ['an attribute name', '[a].a{x:y}', '[a].ns_a{x:y}'],
    ['a colour in a declaration', '.a{fill:#a;stroke:#ABCDEF}', '.ns_a{fill:#a;stroke:#ABCDEF}'],
    ['a colour that is named like an ID of the table', '#a{fill:#b}', '#ns_a{fill:#b}']
  ])('leaves alone %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it('does not touch a name that merely starts with a name of the table', () => {
    expect.hasAssertions();

    expect(replace('.st1, .st10{x:y}')).toBe('.ns_st1, .st10{x:y}');
    expect(replace('.st10, .st1{x:y}')).toBe('.st10, .ns_st1{x:y}');
    expect(replace('.st1-x,.xst1,.st1{x:y}')).toBe('.st1-x,.xst1,.ns_st1{x:y}');
    expect(replace('#ab,#a,#ba{x:y}')).toBe('#ab,#ns_a,#ba{x:y}');
  });

  it('does not touch names that are not in the tables', () => {
    expect.hasAssertions();

    expect(replace('.zzz,#zzz,.a#zzz{x:y}')).toBe('.zzz,#zzz,.ns_a#zzz{x:y}');
    expect(replace('.zzz{x:y}')).toBe('.zzz{x:y}');
  });

  it('does not use a class name as an ID or the other way round', () => {
    expect.hasAssertions();

    expect(replace('.c,#c{x:y}', { '#c': 'id_c' }, { '.c': 'cls_c' })).toBe('.cls_c,#id_c{x:y}');
    expect(replace('.c,#c{x:y}', { '#x': 'id_x' }, { '.x': 'cls_x' })).toBe('.c,#c{x:y}');
    expect(replace('.c,#c{x:y}', {}, { '.c': 'cls_c' })).toBe('.cls_c,#c{x:y}');
  });

  it('does not touch a name that is substituted by itself', () => {
    expect.hasAssertions();

    expect(replace('.c,#a{x:y}', { '#a': 'a' }, { '.c': 'c' })).toBe('.c,#a{x:y}');
  });

  it('replaces every occurrence, also several in one rule and across rules', () => {
    expect.hasAssertions();

    expect(replace('.c .c .c{x:y}\n.c{x:y}')).toBe('.ns_c .ns_c .ns_c{x:y}\n.ns_c{x:y}');
  });

  describe('with null tables', () => {
    it('returns the same text if both tables are null', () => {
      expect.hasAssertions();

      const css = '.c, #a { fill: red }\n/* x */';

      expect(replace(css, null, null)).toBe(css);
    });

    it('replaces only classes if the ID table is null', () => {
      expect.hasAssertions();

      expect(replace('.c,#a{x:y}', null, CLASSES)).toBe('.ns_c,#a{x:y}');
    });

    it('replaces only IDs if the class table is null', () => {
      expect.hasAssertions();

      expect(replace('.c,#a{x:y}', IDS, null)).toBe('.c,#ns_a{x:y}');
    });
  });

  describe('with escaped names', () => {
    it('compares escaped names unescaped and writes the replacement escaped', () => {
      expect.hasAssertions();

      expect(replace('.a\\:b{x:y}', null, { '.a:b': 'ns_a:b' })).toBe('.ns_a\\:b{x:y}');
    });

    it('matches an escaped numeric ID with a plain name', () => {
      expect.hasAssertions();

      expect(replace('#\\31 23{x:y}', { '#123': 'ns_123' }, null)).toBe('#ns_123{x:y}');
    });

    it('escapes a replacement that is not a valid identifier', () => {
      expect.hasAssertions();

      expect(replace('.a{x:y}', null, { '.a': '1x' })).toBe('.\\31 x{x:y}');
      expect(replace('.a{x:y}', null, { '.a': 'a b' })).toBe('.a\\ b{x:y}');
    });

    it('matches a name written with and without an escape of an ordinary character', () => {
      expect.hasAssertions();

      expect(replace('.\\61 {x:y}', null, { '.a': 'ns_a' })).toBe('.ns_a{x:y}');
    });
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): url() references', () => {
  it('rewrites a url() reference to a substituted ID together with the selectors', () => {
    expect.hasAssertions();

    expect(replace('.c{fill:url(#a)}')).toBe('.ns_c{fill:url(#ns_a)}');
    expect(replace('.c{fill:url(#a)}', IDS, null)).toBe('.c{fill:url(#ns_a)}');
    expect(replace('.c{fill:url(#a)}', null, CLASSES)).toBe('.ns_c{fill:url(#a)}');
  });

  it('keeps a url() reference to an ID that is not substituted', () => {
    expect.hasAssertions();

    expect(replace('.c{fill:url(#zzz)}')).toBe('.ns_c{fill:url(#zzz)}');
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): at-rules', () => {
  it.each([
    ['@media', '@media (min-width:1px){.c{x:y}}', '@media (min-width:1px){.ns_c{x:y}}'],
    ['a nested @media', '@media (min-width:1px){@media print{.c{x:y}}}', '@media (min-width:1px){@media print{.ns_c{x:y}}}'],
    ['@supports', '@supports (display:grid){.c,#a{x:y}}', '@supports (display:grid){.ns_c,#ns_a{x:y}}'],
    ['@container', '@container (min-width:1px){.c{x:y}}', '@container (min-width:1px){.ns_c{x:y}}'],
    ['@layer with a block', '@layer base{.c{x:y}}', '@layer base{.ns_c{x:y}}'],
    ['@layer statements and blocks', '@layer base,.c;@layer base{.c{x:y}}', '@layer base,.c;@layer base{.ns_c{x:y}}'],
    ['@page', '@page :first{margin:1in}.c{x:y}', '@page :first{margin:1in}.ns_c{x:y}'],
    ['@page with a margin box', '@page{@top-center{content:".c"}}.c{x:y}', '@page{@top-center{content:".c"}}.ns_c{x:y}']
  ])('rewrites the rules within %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it.each([
    ['@font-face', '@font-face{font-family:x;src:url(.c)}.c{x:y}', '@font-face{font-family:x;src:url(.c)}.ns_c{x:y}'],
    ['@keyframes', '@keyframes c{from{x:y}50%{x:y}to{x:y}}.c{x:y}', '@keyframes c{from{x:y}50%{x:y}to{x:y}}.ns_c{x:y}'],
    ['@-webkit-keyframes', '@-webkit-keyframes c{from{x:y}50%{x:y}to{x:y}}.c{x:y}', '@-webkit-keyframes c{from{x:y}50%{x:y}to{x:y}}.ns_c{x:y}'],
    ['@keyframes whose name is a class name of the table', '@keyframes a{0%{x:y}100%{x:y}}.a{animation:a 1s}', '@keyframes a{0%{x:y}100%{x:y}}.ns_a{animation:a 1s}'],
    ['@import', '@import ".c";@import url(.c) screen;.c{x:y}', '@import ".c";@import url(.c) screen;.ns_c{x:y}'],
    ['@charset', '@charset "utf-8";.c{x:y}', '@charset "utf-8";.ns_c{x:y}'],
    ['@namespace', '@namespace svg url(.c);.c{x:y}', '@namespace svg url(.c);.ns_c{x:y}']
  ])('keeps %s and its content as it is', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it('keeps a keyframes rule once and unchanged next to a rewritten class', () => {
    expect.hasAssertions();

    const keyframes = '@keyframes dash {\n  from { stroke-dashoffset: 22; }\n  50% { stroke-dashoffset: 11; }\n  to { stroke-dashoffset: 0; }\n}';
    const result = replace(`.c { animation: dash 1s }\n${keyframes}`);

    expect(result).toBe(`.ns_c { animation: dash 1s }\n${keyframes}`);
    expect(result.split('@keyframes')).toHaveLength(2);
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): nesting', () => {
  it.each([
    ['native nesting with &', '.a{&.c{x:y}}', '.ns_a{&.ns_c{x:y}}'],
    ['native nesting with & after the selector', '.a{.b &{x:y}}', '.ns_a{.ns_b &{x:y}}'],
    ['native nesting without &', '.a{.c{x:y}}', '.ns_a{.ns_c{x:y}}'],
    ['native nesting with a combinator and without &', '.a{> .c{x:y}}', '.ns_a{> .ns_c{x:y}}'],
    ['deeper native nesting without &', '.a{.b{.c{x:y}}}', '.ns_a{.ns_b{.ns_c{x:y}}}'],
    ['deeper native nesting with &', '.a{&.b{&.c{x:y}}}', '.ns_a{&.ns_b{&.ns_c{x:y}}}'],
    ['a declaration before and after a nested rule', '.a{x:y;.c{x:y}z:w}', '.ns_a{x:y;.ns_c{x:y}z:w}'],
    ['@media inside a rule', '.a{@media print{.c{x:y}}}', '.ns_a{@media print{.ns_c{x:y}}}'],
    ['@media inside a rule with a nested @media', '.a{@media print{@media (min-width:1px){.c{x:y}}}}', '.ns_a{@media print{@media (min-width:1px){.ns_c{x:y}}}}'],
    ['@media inside an @media inside a rule with & and without', '.a{@media print{&.b{x:y}.c{x:y}}}', '.ns_a{@media print{&.ns_b{x:y}.ns_c{x:y}}}'],
    ['a rule within @media within a rule within @media', '@media screen{.a{@media print{.c{x:y}}}}', '@media screen{.ns_a{@media print{.ns_c{x:y}}}}']
  ])('rewrites %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it('keeps the keyframes within a rule as they are', () => {
    expect.hasAssertions();

    expect(replace('.a{@keyframes c{from{x:y}to{x:y}}.c{x:y}}')).toBe('.ns_a{@keyframes c{from{x:y}to{x:y}}.ns_c{x:y}}');
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): text that is not a selector is kept byte for byte', () => {
  it.each([
    ['a comment before', '/*.c*/.c{x:y}', '/*.c*/.ns_c{x:y}'],
    ['a comment between rules', '.c{x:y}/* .a */.a{x:y}', '.ns_c{x:y}/* .a */.ns_a{x:y}'],
    ['a comment within a selector list', '.c/*.c*/,/*.a*/.a{x:y}', '.ns_c/*.c*/,/*.a*/.ns_a{x:y}'],
    ['a comment within a rule', '.c{/*.c*/x:y/*#a*/}', '.ns_c{/*.c*/x:y/*#a*/}'],
    ['a comment after the last rule', '.c{x:y}\n/* .c */', '.ns_c{x:y}\n/* .c */'],
    ['a multi-line comment', '/*\n .c\n #a\n*/\n.c{x:y}', '/*\n .c\n #a\n*/\n.ns_c{x:y}'],
    ['whitespace around and within the rules', '\n\n  .c  ,\t#a   {\n  x : y ;\n}\n\n\n  .b{ }  \n', '\n\n  .ns_c  ,\t#ns_a   {\n  x : y ;\n}\n\n\n  .ns_b{ }  \n'],
    ['CRLF line breaks', '.c{\r\n  x:y;\r\n}\r\n.a{\r\n}\r\n', '.ns_c{\r\n  x:y;\r\n}\r\n.ns_a{\r\n}\r\n'],
    ['!important and vendor hacks', '.c{x:y!important;*z:w;_q:r}', '.ns_c{x:y!important;*z:w;_q:r}'],
    ['custom properties', '.c{--a: {.a{x:y}};--b:#a}', '.ns_c{--a: {.a{x:y}};--b:#a}'],
    ['non-ASCII text', '.c{content:"日本 ✓"}\n/* ü */', '.ns_c{content:"日本 ✓"}\n/* ü */']
  ])('keeps %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(replace(css)).toBe(expected);
  });

  it('returns CSS without any selector as it is', () => {
    expect.hasAssertions();

    const css = '/* c */\n@charset "utf-8";\n@import url(x.css);\n';

    expect(replace(css)).toBe(css);
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): invalid CSS', () => {
  it.each([
    ['an empty string', '', ''],
    ['whitespace only', '   \n\t\r\n ', '   \n\t\r\n '],
    ['a stray closing brace', '}.c{x:y}', '}.c{x:y}'],
    ['a stray closing brace after a rule', '.c{x:y}}', '.ns_c{x:y}}'],
    ['a stray closing brace: only the rule directly after it stays unrenamed', '} .c{x:y} .c{x:y}', '} .c{x:y} .ns_c{x:y}'],
    ['an unclosed rule', '.c{fill:red', '.ns_c{fill:red'],
    ['an unclosed rule with a nested rule', '.a{.c{x:y}', '.ns_a{.ns_c{x:y}'],
    ['an unterminated comment', '/* unterminated .c{}', '/* unterminated .c{}'],
    ['an unterminated comment after a rule', '.c{x:y}/* unterminated .c{}', '.ns_c{x:y}/* unterminated .c{}'],
    ['an unterminated string', '.c{content:"abc', '.ns_c{content:"abc'],
    ['an unterminated string in an attribute selector (invalid selector, kept)', '.c[a="b', '.c[a="b'],
    ['garbage', '!!!@@@ garbage', '!!!@@@ garbage'],
    ['a rule without a selector', '{x:y}.c{x:y}', '{x:y}.ns_c{x:y}'],
    ['a selector without a block (not a rule, kept)', '.c', '.c'],
    ['a declaration only', 'x:y;', 'x:y;'],
    ['a lone brace', '{', '{'],
    ['an empty selector in a group (invalid selector list, kept)', '.c,,.a{x:y}', '.c,,.a{x:y}'],
    ['a NUL character', '.c{x:"\u0000"}', '.ns_c{x:"\u0000"}']
  ])('does not throw on %s', (_description, css, expected) => {
    expect.hasAssertions();

    expect(() => replace(css)).not.toThrow();
    expect(replace(css)).toBe(expected);
  });

  it('does not throw if a table is empty for invalid CSS either', () => {
    expect.hasAssertions();

    expect(replace('.c{', {}, {})).toBe('.c{');
    expect(replace('.c{', null, null)).toBe('.c{');
  });
});

describe('_replaceIdAndClassnameReferencesInCssSelectors(): robustness', () => {
  it('returns promptly on 20000 unclosed rules and rewrites the first levels only', () => {
    expect.hasAssertions();

    const css = '.c{'.repeat(20_000);
    const start = Date.now();
    const result = replace(css);

    expect(Date.now() - start).toBeLessThan(5000);
    // The 33 outermost rules (see below) are rewritten, the other ones kept
    expect(result).toHaveLength(css.length + (33 * 3));
    expect(result.startsWith('.ns_c{'.repeat(33) + '.c{')).toBe(true);
  }, 15_000);

  it('returns promptly on 5000 unclosed @media rules, unchanged', () => {
    expect.hasAssertions();

    const css = '@media x{'.repeat(5000);
    const start = Date.now();
    const result = replace(css);

    expect(Date.now() - start).toBeLessThan(5000);
    expect(result).toBe(css);
  }, 15_000);

  it('does not throw on @media rules nested so deep that css-tree gives up, and leaves the text as it is', () => {
    expect.hasAssertions();

    const css = `${'@media x{'.repeat(5000)}.c{x:y}${'}'.repeat(5000)}`;
    const start = Date.now();
    let result;

    expect(() => {
      result = replace(css);
    }).not.toThrow();
    expect(Date.now() - start).toBeLessThan(5000);
    expect(result).toBe(css);
  }, 15_000);

  it('rewrites @media rules nested a hundred levels deep', () => {
    expect.hasAssertions();

    const result = replace(`${'@media x{'.repeat(100)}.c{x:y}${'}'.repeat(100)}`);

    expect(result).toBe(`${'@media x{'.repeat(100)}.ns_c{x:y}${'}'.repeat(100)}`);
  });

  it('handles a long selector list', () => {
    expect.hasAssertions();

    const count = 50_000;
    const result = replace(`${'.c,'.repeat(count)}.a{x:y}`);

    expect(result).toBe(`${'.ns_c,'.repeat(count)}.ns_a{x:y}`);
  }, 15_000);

  describe('nesting of rules without & (parsed from raw text, MAX_RAW_CSS_NESTING = 32)', () => {
    it.each([1, 2, 10, 31, 32])('rewrites every rule of %i nested rules plus the innermost one', depth => {
      expect.hasAssertions();

      expect(replace(nestRules(depth))).toBe(`${'.ns_a{'.repeat(depth)}.ns_c{x:y}${'}'.repeat(depth)}`);
    });

    it('leaves the selector 33 levels down and everything below it unchanged', () => {
      expect.hasAssertions();

      // 33 wrapping rules: the outermost rule and 32 raw levels are rewritten, the innermost `.c` is on level 34
      expect(replace(nestRules(33))).toBe(`${'.ns_a{'.repeat(33)}.c{x:y}${'}'.repeat(33)}`);
    });

    it('rewrites the first 33 levels and keeps deeper ones as they are', () => {
      expect.hasAssertions();

      expect(replace(nestRules(34))).toBe(`${'.ns_a{'.repeat(33)}.a{.c{x:y}}${'}'.repeat(33)}`);
      expect(replace(nestRules(40))).toBe(`${'.ns_a{'.repeat(33)}${'.a{'.repeat(7)}.c{x:y}${'}'.repeat(40)}`);
    });

    it('does not apply the limit to rules nested with &', () => {
      expect.hasAssertions();

      const depth = 100;
      const css = `.a{${'&.a{'.repeat(depth)}&.c{x:y}${'}'.repeat(depth)}}`;

      expect(replace(css)).toBe(`.ns_a{${'&.ns_a{'.repeat(depth)}&.ns_c{x:y}${'}'.repeat(depth)}}`);
    });
  });
});
