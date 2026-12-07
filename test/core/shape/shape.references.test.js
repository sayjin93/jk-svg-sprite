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

describe('testing _replaceIdAndClassnameReferences()', () => {
  it('should replace ids if subs ids passed', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_STRING = 'url(id1) url(id2)';
    const TEST_SUBS_IDS = {
      id1: 'NEW ID 1'
    };

    expect(shape._replaceIdAndClassnameReferences(TEST_STRING, TEST_SUBS_IDS, {}, false)).toBe('url(#NEW ID 1) url(id2)');
  });

  it('should not change string if subs ids is null', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_STRING = 'url(id1) url(id2)';

    expect(shape._replaceIdAndClassnameReferences(TEST_STRING, null, {}, false)).toBe(TEST_STRING);
  });

  it('should return value of _replaceIdAndClassnameReferencesInCssSelectors() if selectors passed', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_RESULT = 'test result';
    const TEST_STR = 'test str';
    const TEST_SUBS_IDS = { a: '1' };
    const TEST_SUBST_CLASSNAMES = { b: 2 };
    vi.spyOn(shape, '_replaceIdAndClassnameReferencesInCssSelectors').mockReturnValueOnce(TEST_RESULT);

    expect(shape._replaceIdAndClassnameReferences(TEST_STR, TEST_SUBS_IDS, TEST_SUBST_CLASSNAMES, true)).toBe(TEST_RESULT);
    expect(shape._replaceIdAndClassnameReferencesInCssSelectors).toHaveBeenCalledWith(TEST_STR, TEST_SUBS_IDS, TEST_SUBST_CLASSNAMES);
  });
});


describe('testing _replaceIdAndClassnameReferences() on real CSS', () => {
  it('should replace url() references and selectors in one go if selectors passed', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_CSS = '.c{fill:url(g1)}\n#g1.c{stroke:url("g2")}';

    expect(shape._replaceIdAndClassnameReferences(TEST_CSS, { g1: 'ns_g1', g2: 'ns_g2', '#g1': 'ns_g1' }, { '.c': 'ns_c' }, true)).toBe(
      '.ns_c{fill:url(#ns_g1)}\n#ns_g1.ns_c{stroke:url(#ns_g2)}'
    );
  });

  it('should leave the selectors alone if selectors is false', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_CSS = '.c{fill:url(g1)}';

    expect(shape._replaceIdAndClassnameReferences(TEST_CSS, { g1: 'ns_g1' }, { '.c': 'ns_c' }, false)).toBe('.c{fill:url(#ns_g1)}');
  });
});

describe('testing _replaceIdAndClassnameReferencesInCssSelectors()', () => {
  it('should follow at-rules and nested rules, keeping the keyframes and the font-face rule as they are', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_CSS = [
      '@font-face{font-family:x;src:url(.c)}',
      '@keyframes c{from{opacity:0}to{opacity:1}}',
      '@media (min-width:1px){.c{opacity:0}}'
    ].join('\n');

    expect(shape._replaceIdAndClassnameReferencesInCssSelectors(TEST_CSS, {}, { '.c': 'NOCLS' })).toBe([
      '@font-face{font-family:x;src:url(.c)}',
      '@keyframes c{from{opacity:0}to{opacity:1}}',
      '@media (min-width:1px){.NOCLS{opacity:0}}'
    ].join('\n'));
  });

  it('should follow selectors', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_ID = 'test-id';
    const TEST_CSS = `div.cls1:has(div),#${TEST_ID}{a:b}\n.cls2,.x,.xx{a:b}\na#a[href="test"]{a:b}`;
    const TEST_SUBS_IDS = {
      [`#${TEST_ID}`]: 'NO',
      '#a': 'b'
    };
    const TEST_CLASS_SUBS = {
      '.cls2': 'NOCLS',
      '.x': 'y',
      '.xx': 'yy'
    };

    expect(shape._replaceIdAndClassnameReferencesInCssSelectors(TEST_CSS, TEST_SUBS_IDS, TEST_CLASS_SUBS)).toBe(
      'div.cls1:has(div),#NO{a:b}\n.NOCLS,.y,.yy{a:b}\na#b[href="test"]{a:b}'
    );
  });

  it('should return the very same text if there is nothing to substitute', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_CSS = '.a { b : c }\n\n/* d */';

    expect(shape._replaceIdAndClassnameReferencesInCssSelectors(TEST_CSS, {}, {})).toBe(TEST_CSS);
  });
});
