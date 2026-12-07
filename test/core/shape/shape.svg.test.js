import { Buffer } from 'node:buffer';
import File from 'vinyl';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import SVGShape from '../../../lib/core/shape.js';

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

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const ROOT_ATTRS = `xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" id="root" width="10" height="20" viewBox="0 0 10 20"`;

// Several nested children, text and comment siblings; declarations on the root only
const PLAIN_TREE = `<svg ${ROOT_ATTRS}><title>t</title><!-- c --><g id="g1"><path d="M0 0"/><g id="g2"><rect width="1" height="1"/>text</g></g><defs><linearGradient id="lg"/></defs><use xlink:href="#g1"/></svg>`;
// A descendant redeclares the default SVG namespace
const NESTED_XMLNS_TREE = `<svg ${ROOT_ATTRS}><g id="g1"><svg xmlns="${SVG_NS}" id="inner" width="5"><rect width="1" height="1"/></svg></g><path d="M0 0"/></svg>`;
// A descendant redeclares the xlink namespace
const NESTED_XLINK_TREE = `<svg ${ROOT_ATTRS}><g id="g1"><use xmlns:xlink="${XLINK_NS}" xlink:href="#g1"/></g><path d="M0 0"/></svg>`;

const FALLBACK_TREES = [
  ['a nested xmlns declaration', NESTED_XMLNS_TREE],
  ['a nested xmlns:xlink declaration', NESTED_XLINK_TREE]
];

const createShape = (svg, spriterOverride = TEST_SPRITER) => new SVGShape(new File({
  base: TEST_FILE.base,
  path: TEST_FILE.path,
  cwd: TEST_FILE.cwd,
  contents: Buffer.from(svg)
}), spriterOverride);

const serialize = node => new XMLSerializer().serializeToString(node);

const addAttr = node => {
  node.setAttribute('data-added', 'yes');
};

// Mirrors the callback of lib/core/mode/symbol.js: renames the root in place and drops attributes
const renameRootLikeSymbolMode = node => {
  node.nodeName = 'symbol';
  node.tagName = 'symbol';
  node.localName = 'symbol';

  for (const { name } of Object.values(node.attributes)) {
    if (!['viewBox', 'preserveAspectRatio'].includes(name)) {
      node.removeAttribute(name);
    }
  }

  node.setAttribute('id', 'renamed');
};

const firstElementChild = node => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) {
      return child;
    }
  }

  return null;
};

const childrenOf = node => {
  const children = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    children.push(child);
  }

  return children;
};

const rootAttributes = node => Object.values(node.attributes).map(({ name, value }) => [name, value]);

describe('testing getSVG()', () => {
  it.each([
    ['no arguments', []],
    ['inline false', [false]]
  ])('should not clone anything and serialize the document element for %s', (name, args) => {
    expect.hasAssertions();

    const shape = createShape(PLAIN_TREE);
    shape.master = false;
    vi.spyOn(shape.dom.documentElement, 'cloneNode');

    const result = shape.getSVG(...args);

    expect(shape.dom.documentElement.cloneNode).not.toHaveBeenCalled();
    expect(result).toBe(serialize(shape.dom.documentElement));
  });

  it('should not clone anything for a plain getSVG() on the default test shape', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    shape.master = false;
    vi.spyOn(shape.dom.documentElement, 'cloneNode');

    expect(shape.getSVG()).toBe(serialize(shape.dom.documentElement));
    expect(shape.dom.documentElement.cloneNode).not.toHaveBeenCalled();
  });

  it('should prepend doctype and xml declaration to the serialized document element', () => {
    expect.hasAssertions();

    const shape = createShape(PLAIN_TREE, {
      config: {
        shape: { meta: {}, align: {} },
        svg: { doctypeDeclaration: true, xmlDeclaration: true }
      },
      verbose: vi.fn()
    });
    shape.doctypeDeclaration = 'DOCTYPE|';
    shape.xmlDeclaration = 'XML|';

    expect(shape.getSVG()).toBe(`XML|DOCTYPE|${serialize(shape.dom.documentElement)}`);
  });

  it('should only shallow clone the root for getSVG(true) without transform', () => {
    expect.hasAssertions();

    const shape = createShape(PLAIN_TREE);
    const deepReference = createShape(PLAIN_TREE).getSVG(true, () => {});
    vi.spyOn(shape.dom.documentElement, 'cloneNode');
    vi.spyOn(shape, '_stripOwnNamespaceDeclarations');
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations');

    const result = shape.getSVG(true);

    expect(shape.dom.documentElement.cloneNode).toHaveBeenCalledWith(false);
    expect(shape.dom.documentElement.cloneNode).not.toHaveBeenCalledWith(true);
    // Only the root is stripped, and it is the clone that is stripped
    expect(shape._stripInlineNamespaceDeclarations).not.toHaveBeenCalled();
    expect(shape._stripOwnNamespaceDeclarations).toHaveBeenCalledTimes(1);

    const stripped = shape._stripOwnNamespaceDeclarations.mock.calls[0][0];

    expect(stripped).not.toBe(shape.dom.documentElement);
    expect(stripped.hasAttribute('xmlns')).toBe(false);
    expect(stripped.hasAttribute('xmlns:xlink')).toBe(false);
    expect(result).toBe(deepReference);
    // The original keeps the root declarations
    expect(shape.dom.documentElement.getAttribute('xmlns')).toBe(SVG_NS);
    expect(shape.dom.documentElement.getAttribute('xmlns:xlink')).toBe(XLINK_NS);
  });

  it('should hand a shallow root clone sharing the original children to a root-only transform', () => {
    expect.hasAssertions();

    const shape = createShape(PLAIN_TREE);
    const original = shape.dom.documentElement;
    const firstChild = original.firstChild;
    const lastChild = original.lastChild;
    const transform = vi.fn();
    vi.spyOn(original, 'cloneNode');

    shape.getSVG(true, transform, true);

    expect(transform).toHaveBeenCalledTimes(1);

    const received = transform.mock.calls[0][0];

    expect(received).not.toBe(original);
    expect(received.firstChild).toBe(firstChild);
    expect(received.lastChild).toBe(lastChild);
    expect(original.cloneNode).not.toHaveBeenCalledWith(true);
    expect(original.cloneNode).toHaveBeenCalledWith(false);
  });

  it.each([
    ['inline true', true, undefined],
    ['inline true and rootTransform false', true, false],
    ['inline false', false, undefined],
    ['inline false and rootTransform false', false, false]
  ])('should hand a deep clone to the transform for %s', (name, inline, rootTransform) => {
    expect.hasAssertions();

    const shape = createShape(PLAIN_TREE);
    const original = shape.dom.documentElement;
    const originalFirstChild = original.firstChild;
    const before = serialize(shape.dom);
    const transform = vi.fn(node => {
      // A descendant mutation must stay inside the clone
      firstElementChild(node).setAttribute('data-mutated', 'yes');
      node.setAttribute('data-root', 'yes');
    });

    const result = rootTransform === undefined ?
      shape.getSVG(inline, transform) :
      shape.getSVG(inline, transform, rootTransform);

    const received = transform.mock.calls[0][0];

    expect(received).not.toBe(original);
    expect(received.firstChild).not.toBe(originalFirstChild);
    expect(result).toContain('data-mutated="yes"');
    expect(serialize(shape.dom)).toBe(before);
    expect(original.hasAttribute('data-root')).toBe(false);
    expect(originalFirstChild.parentNode).toBe(original);
  });

  it.each(FALLBACK_TREES)('should fall back to a deep clone for getSVG(true) with %s and leave shape.dom untouched', (name, tree) => {
    expect.hasAssertions();

    const shape = createShape(tree);
    const before = serialize(shape.dom);
    vi.spyOn(shape.dom.documentElement, 'cloneNode');
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations');

    shape.getSVG(true);

    const stripped = shape._stripInlineNamespaceDeclarations.mock.calls[0][0];

    expect(shape.dom.documentElement.cloneNode).toHaveBeenCalledWith(true);
    expect(stripped).not.toBe(shape.dom.documentElement);
    expect(stripped.hasAttribute('xmlns')).toBe(false);
    expect(stripped.hasAttribute('xmlns:xlink')).toBe(false);
    expect(serialize(shape.dom)).toBe(before);
    expect(before.match(/xmlns/g).length).toBeGreaterThan(2);
  });

  it.each(FALLBACK_TREES)('should fall back to a deep clone for getSVG(true, fn, true) with %s and leave shape.dom untouched', (name, tree) => {
    expect.hasAssertions();

    const shape = createShape(tree);
    const before = serialize(shape.dom);
    const transform = vi.fn(addAttr);
    vi.spyOn(shape.dom.documentElement, 'cloneNode');
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations');

    const result = shape.getSVG(true, transform, true);

    const stripped = shape._stripInlineNamespaceDeclarations.mock.calls[0][0];

    expect(shape.dom.documentElement.cloneNode).toHaveBeenCalledWith(true);
    expect(transform.mock.calls[0][0].firstChild).not.toBe(shape.dom.documentElement.firstChild);
    expect(stripped).toBe(transform.mock.calls[0][0]);
    expect(stripped.hasAttribute('xmlns')).toBe(false);
    expect(stripped.hasAttribute('xmlns:xlink')).toBe(false);
    expect(result).toContain('data-added="yes"');
    expect(serialize(shape.dom)).toBe(before);
    expect(before.match(/xmlns/g).length).toBeGreaterThan(2);
  });

  it('should strip a nested xmlns:xlink declaration from the clone of the fallback tree', () => {
    expect.hasAssertions();

    const shape = createShape(NESTED_XLINK_TREE);
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations');

    shape.getSVG(true, addAttr, true);

    const nestedUse = shape._stripInlineNamespaceDeclarations.mock.calls[0][0].getElementsByTagName('use').item(0);

    expect(nestedUse.hasAttribute('xmlns:xlink')).toBe(false);
    expect(shape.dom.getElementsByTagName('use').item(0).getAttribute('xmlns:xlink')).toBe(XLINK_NS);
  });

  it('should keep the nested declaration reachable in shape.dom after a fallback call', () => {
    expect.hasAssertions();

    const shape = createShape(NESTED_XMLNS_TREE);
    const inner = shape.dom.getElementsByTagName('svg').item(1);

    shape.getSVG(true, addAttr, true);

    expect(inner.getAttribute('xmlns')).toBe(SVG_NS);
  });

  describe.each([
    ['a plain tree', PLAIN_TREE],
    ['a tree with a nested xmlns declaration', NESTED_XMLNS_TREE],
    ['a tree with a nested xmlns:xlink declaration', NESTED_XLINK_TREE]
  ])('on %s', (treeName, tree) => {
    it.each([
      ['getSVG(false)', shape => shape.getSVG(false)],
      ['getSVG(true)', shape => shape.getSVG(true)],
      ['getSVG(true, addAttr, true)', shape => shape.getSVG(true, addAttr, true)],
      ['getSVG(false, addAttr, true)', shape => shape.getSVG(false, addAttr, true)],
      ['getSVG(true, renameRootLikeSymbolMode, true)', shape => shape.getSVG(true, renameRootLikeSymbolMode, true)]
    ])('should not mutate shape.dom when calling %s twice', (name, call) => {
      expect.hasAssertions();

      const shape = createShape(tree);
      const original = shape.dom.documentElement;
      const before = serialize(shape.dom);
      const attributesBefore = rootAttributes(original);
      const nodeNameBefore = original.nodeName;
      const children = childrenOf(original);

      const first = call(shape);
      const second = call(shape);

      expect(second).toBe(first);
      expect(serialize(shape.dom)).toBe(before);
      expect(rootAttributes(shape.dom.documentElement)).toStrictEqual(attributesBefore);
      expect(shape.dom.documentElement).toBe(original);
      expect(original.nodeName).toBe(nodeNameBefore);
      expect(original.tagName).toBe(nodeNameBefore);
      expect(original.localName).toBe(nodeNameBefore);
      expect(childrenOf(original)).toStrictEqual(children);

      for (const child of children) {
        expect(child.parentNode).toBe(original);
      }
    });
  });

  describe.each([
    ['a plain tree', PLAIN_TREE],
    ['a tree with a nested xmlns declaration', NESTED_XMLNS_TREE],
    ['a tree with a nested xmlns:xlink declaration', NESTED_XLINK_TREE]
  ])('output equivalence on %s', (treeName, tree) => {
    it.each([
      ['addAttr', addAttr],
      ['renameRootLikeSymbolMode', renameRootLikeSymbolMode],
      ['a no-op', () => {}]
    ])('should return the same string with and without rootTransform for %s', (name, fn) => {
      expect.hasAssertions();

      for (const inline of [true, false]) {
        const withRootTransform = createShape(tree).getSVG(inline, fn, true);
        const withoutRootTransform = createShape(tree).getSVG(inline, fn);

        expect(withRootTransform).toBe(withoutRootTransform);
        expect(withRootTransform.length).toBeGreaterThan(0);
      }
    });
  });

  it('should wrap node if shape is master', () => {
    expect.hasAssertions();

    const TEST_ID = 'TEST_ID';
    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    shape.master = {
      id: TEST_ID
    };
    const TEST_SVG = {
      setAttributeNS: vi.fn()
    };
    // @xmldom/xmldom 0.9 validates what it serializes, so this has to be a
    // real node rather than the empty string 0.8 tolerated
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations').mockReturnValueOnce(shape.dom.documentElement);
    vi.spyOn(shape.dom, 'createElementNS').mockReturnValueOnce(TEST_SVG);

    shape.getSVG();

    expect(shape.dom.createElementNS).toHaveBeenCalledWith('http://www.w3.org/2000/svg', 'use');
    expect(TEST_SVG.setAttributeNS).toHaveBeenCalledWith('http://www.w3.org/1999/xlink', 'xlink:href', `#${TEST_ID}`);
  });

  it('should return serialized string with declarations if inline is true', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_NODE = shape.dom.documentElement;
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations').mockReturnValueOnce(TEST_NODE);

    expect(shape.getSVG(true)).toBe(new XMLSerializer().serializeToString(TEST_NODE));
  });

  it('should call transform if it is a function', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const testFn = vi.fn();

    shape.getSVG(false, testFn);

    expect(testFn).toHaveBeenCalledWith(expect.any(Object));
  });

  it('should return serialized xml if inline is true', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_NODE = shape.dom.documentElement;
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations').mockReturnValueOnce(TEST_NODE);

    expect(shape.getSVG(true)).toBe(new XMLSerializer().serializeToString(TEST_NODE));
  });

  it('should return serialized xml if shape is master', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    shape.master = {
      id: 2
    };
    const TEST_NODE = shape.dom.documentElement;
    vi.spyOn(shape, '_stripInlineNamespaceDeclarations').mockReturnValueOnce(TEST_NODE);

    expect(shape.getSVG(false)).toBe(new XMLSerializer().serializeToString(TEST_NODE));
  });

  it('should add declarations if provided', () => {
    expect.hasAssertions();

    const TEST_XML_DECLARATION = 'TEST XML DECLARATION';
    const TEST_DOCTYPE_DECLARATION = 'TEST DOCTYPE DECLARATION';
    const shape = new SVGShape(TEST_FILE, {
      config: {
        shape: {
          meta: {},
          align: {}
        },
        svg: {
          doctypeDeclaration: true,
          xmlDeclaration: true
        }
      },
      verbose: vi.fn()
    });
    shape.doctypeDeclaration = TEST_DOCTYPE_DECLARATION;
    shape.xmlDeclaration = TEST_XML_DECLARATION;

    expect(shape.getSVG()).toContain(TEST_DOCTYPE_DECLARATION);
    expect(shape.getSVG()).toContain(TEST_XML_DECLARATION);
  });

  it('should substitute ID references in href attributes', () => {
    expect.hasAssertions();

    const shape = new SVGShape(new File({
      base: TEST_FILE.base,
      path: TEST_FILE.path,
      cwd: TEST_FILE.cwd,
      contents: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" id="abc" height="0" width="0"><use href="#abc"/></svg>')
    }), {
      config: {
        shape: {
          meta: {},
          align: {}
        },
        svg: {
          doctypeDeclaration: '',
          namespaceIDPrefix: 'someprefix-',
          namespaceClassnames: false,
          namespaceIDs: true
        },
        mode: {
          view: true
        }
      },
      verbose: vi.fn()
    });
    shape.complement(vi.fn);
    shape.setNamespace('ns-');

    expect(shape.getSVG()).toBe('<svg xmlns="http://www.w3.org/2000/svg" id="someprefix-ns-abc" height="0" width="0" viewBox="0 0 0 0"><use href="#someprefix-ns-abc"/></svg>');
  });

  it('should substitute ID references in xlink:href attributes', () => {
    expect.hasAssertions();

    const shape = new SVGShape(new File({
      base: TEST_FILE.base,
      path: TEST_FILE.path,
      cwd: TEST_FILE.cwd,
      contents: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" id="abc" height="0" width="0"><use xlink:href="#abc"/></svg>')
    }), {
      config: {
        shape: {
          meta: {},
          align: {}
        },
        svg: {
          doctypeDeclaration: '',
          namespaceIDPrefix: 'someprefix-',
          namespaceClassnames: false,
          namespaceIDs: true
        },
        mode: {
          view: true
        }
      },
      verbose: vi.fn()
    });
    shape.complement(vi.fn);
    shape.setNamespace('ns-');

    expect(shape.getSVG()).toBe('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" id="someprefix-ns-abc" height="0" width="0" viewBox="0 0 0 0"><use xlink:href="#someprefix-ns-abc"/></svg>');
  });
});

describe('testing getSVG(true) namespace output', () => {
  const XHTML_NS = 'http://www.w3.org/1999/xhtml';
  const OTHER_NS = 'urn:other';
  const DECLARATION_SVG = `xmlns="${SVG_NS}"`;
  const DECLARATION_XLINK = `xmlns:xlink="${XLINK_NS}"`;

  // What a sprite does with an inline shape: place it inside a root declaring both namespaces,
  // parsed strictly so that an unbound prefix or a malformed fragment throws
  const parseInSprite = inline => new DOMParser({
    onError: (level, message) => {
      throw new Error(`${level}: ${message}`);
    }
  }).parseFromString(`<svg ${DECLARATION_SVG} ${DECLARATION_XLINK}>${inline}</svg>`, 'text/xml').documentElement;

  const NAMESPACED_TREE = `<svg ${ROOT_ATTRS}><g id="g1"><g id="g2"><use xlink:href="#a"/></g></g><use xlink:href="#a"/></svg>`;
  const FOREIGN_OBJECT_TREE = `<svg ${DECLARATION_SVG} ${DECLARATION_XLINK}><foreignObject><div xmlns="${XHTML_NS}"><svg ${DECLARATION_SVG}><use xlink:href="#a"/></svg></div></foreignObject></svg>`;
  const REDECLARED_XLINK_TREE = `<svg ${DECLARATION_SVG} ${DECLARATION_XLINK}><g xmlns:xlink="${OTHER_NS}" xlink:foo="1"><use xmlns:xlink="${XLINK_NS}" xlink:href="#a"/><use xlink:foo="2"/></g><use xlink:href="#b"/></svg>`;
  const LOOKALIKE_TREE = `<svg ${DECLARATION_SVG} ${DECLARATION_XLINK} data-x=" xmlns=&quot;${SVG_NS}&quot; &gt; &lt; &quot;"><text> ${DECLARATION_SVG} > &lt; &amp;</text><style><![CDATA[ ${DECLARATION_SVG} > < & ]]></style></svg>`;

  it('should emit neither declaration for a namespaced shape and keep the other root attributes in order', () => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    const { attributes } = shape.dom.documentElement;
    const otherAttributes = Array.from({ length: attributes.length }, (_, i) => attributes.item(i))
      .filter(({ name }) => !name.startsWith('xmlns'))
      .map(({ name, value }) => `${name}="${value}"`);

    const result = shape.getSVG(true);

    expect(otherAttributes).toStrictEqual(['id="root"', 'width="10"', 'height="20"', 'viewBox="0 0 10 20"']);
    expect(result).not.toContain('xmlns');
    expect(result).not.toContain(DECLARATION_SVG);
    expect(result).not.toContain(DECLARATION_XLINK);
    expect(result.startsWith(`<svg ${otherAttributes.join(' ')}>`)).toBe(true);
    expect(result).toBe('<svg id="root" width="10" height="20" viewBox="0 0 10 20"><g id="g1"><g id="g2"><use xlink:href="#a"/></g></g><use xlink:href="#a"/></svg>');
  });

  it('should keep both declarations for the same shape with getSVG(false)', () => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    const result = shape.getSVG(false);

    expect(result).toBe(serialize(shape.dom.documentElement));
    expect(result).toContain(DECLARATION_SVG);
    expect(result).toContain(DECLARATION_XLINK);
  });

  it('should round trip inside a root declaring both namespaces', () => {
    expect.hasAssertions();

    const sprite = parseInSprite(createShape(NAMESPACED_TREE).getSVG(true));
    const root = firstElementChild(sprite);

    expect(root.namespaceURI).toBe(SVG_NS);
    expect(root.getAttribute('id')).toBe('root');

    const uses = sprite.getElementsByTagNameNS(SVG_NS, 'use');

    expect(uses.length).toBe(2);

    for (let i = 0; i < uses.length; i++) {
      expect(uses.item(i).namespaceURI).toBe(SVG_NS);
      expect(uses.item(i).getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#a');
    }

    expect(sprite.getElementsByTagNameNS(SVG_NS, 'g').length).toBe(2);
  });

  it('should keep required re-declarations below a foreignObject and round trip them', () => {
    expect.hasAssertions();

    const result = createShape(FOREIGN_OBJECT_TREE).getSVG(true);

    expect(result).toBe(`<svg><foreignObject><div xmlns="${XHTML_NS}"><svg ${DECLARATION_SVG}><use xlink:href="#a"/></svg></div></foreignObject></svg>`);
    expect(result).toContain(`<div xmlns="${XHTML_NS}">`);
    expect(result).toContain(`<svg ${DECLARATION_SVG}>`);
    expect(result).not.toContain('xmlns:xlink');

    const sprite = parseInSprite(result);

    expect(firstElementChild(sprite).namespaceURI).toBe(SVG_NS);
    expect(sprite.getElementsByTagNameNS(XHTML_NS, 'div').length).toBe(1);

    const nested = sprite.getElementsByTagNameNS(SVG_NS, 'svg').item(1);

    expect(nested.parentNode.namespaceURI).toBe(XHTML_NS);
    expect(nested.getElementsByTagNameNS(SVG_NS, 'use').item(0).getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#a');
  });

  it('should keep a differing xlink prefix binding and still resolve the real XLink namespace below it', () => {
    expect.hasAssertions();

    const result = createShape(REDECLARED_XLINK_TREE).getSVG(true);

    expect(result).toContain(`<g xmlns:xlink="${OTHER_NS}" xlink:foo="1">`);
    expect(result).not.toContain(DECLARATION_SVG);

    const sprite = parseInSprite(result);
    const group = sprite.getElementsByTagNameNS(SVG_NS, 'g').item(0);
    const [redeclared, sameScope] = [0, 1].map(i => sprite.getElementsByTagNameNS(SVG_NS, 'use').item(i));
    const outside = sprite.getElementsByTagNameNS(SVG_NS, 'use').item(2);

    expect(group.getAttributeNodeNS(OTHER_NS, 'foo').value).toBe('1');
    expect(group.getAttributeNodeNS(XLINK_NS, 'foo')).toBeNull();
    expect(redeclared.getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#a');
    expect(sameScope.getAttributeNodeNS(OTHER_NS, 'foo').value).toBe('2');
    expect(outside.getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#b');
  });

  it('should strip an svg declaration on a nested svg below an element that declares nothing', () => {
    expect.hasAssertions();

    const tree = `<svg ${DECLARATION_SVG} ${DECLARATION_XLINK}><g><svg ${DECLARATION_SVG} id="in"><path d="M0 0h1v1z"/></svg></g></svg>`;
    const result = createShape(tree).getSVG(true);

    expect(result).toBe('<svg><g><svg id="in"><path d="M0 0h1v1z"/></svg></g></svg>');
    expect(result).not.toContain('xmlns');

    const nested = parseInSprite(result).getElementsByTagNameNS(SVG_NS, 'svg').item(1);

    expect(nested.getAttribute('id')).toBe('in');
    expect(nested.namespaceURI).toBe(SVG_NS);
  });

  it('should strip declarations below a root that a transform renamed to <symbol> and stripped of its declarations', () => {
    expect.hasAssertions();

    const tree = `<svg ${DECLARATION_SVG} ${DECLARATION_XLINK} viewBox="0 0 1 1"><svg ${DECLARATION_SVG} id="in"><use xmlns:xlink="${XLINK_NS}" xlink:href="#a"/></svg></svg>`;
    const result = createShape(tree).getSVG(true, renameRootLikeSymbolMode);

    expect(result.startsWith('<symbol')).toBe(true);
    expect(result).not.toContain('xmlns');

    const nested = parseInSprite(result).getElementsByTagNameNS(SVG_NS, 'svg').item(0);

    expect(nested.getAttribute('id')).toBe('in');
    expect(nested.namespaceURI).toBe(SVG_NS);
    expect(nested.getElementsByTagNameNS(SVG_NS, 'use').item(0).getAttributeNodeNS(XLINK_NS, 'href').value).toBe('#a');
  });

  it('should keep the XHTML default namespace and the svg declaration nested in it below a <symbol> root', () => {
    expect.hasAssertions();

    const result = createShape(FOREIGN_OBJECT_TREE).getSVG(true, renameRootLikeSymbolMode);

    expect(result).toBe(`<symbol id="renamed"><foreignObject><div xmlns="${XHTML_NS}"><svg ${DECLARATION_SVG}><use xlink:href="#a"/></svg></div></foreignObject></symbol>`);
  });

  it('should keep an xlink declaration below an ancestor that rebinds xlink, below a <symbol> root', () => {
    expect.hasAssertions();

    const result = createShape(REDECLARED_XLINK_TREE).getSVG(true, renameRootLikeSymbolMode);

    expect(result).toContain(`<g xmlns:xlink="${OTHER_NS}" xlink:foo="1">`);
    expect(result).toContain(`<use xmlns:xlink="${XLINK_NS}" xlink:href="#a"/>`);
    expect(result).not.toContain(DECLARATION_SVG);
  });

  it('should preserve attribute values and text that merely look like a declaration', () => {
    expect.hasAssertions();

    const shape = createShape(LOOKALIKE_TREE);
    const original = shape.dom.documentElement;
    const originalText = original.getElementsByTagName('text').item(0).textContent;
    const originalStyle = original.getElementsByTagName('style').item(0).textContent;
    const originalAttribute = original.getAttribute('data-x');

    expect(originalAttribute).toBe(` ${DECLARATION_SVG} > < "`);
    expect(originalText).toBe(` ${DECLARATION_SVG} > < &`);
    expect(originalStyle).toBe(` ${DECLARATION_SVG} > < & `);

    const result = shape.getSVG(true);

    // Only the genuine declarations are gone: the open tag still ends at its own `>`
    expect(result.startsWith('<svg data-x=" ')).toBe(true);
    expect(result).not.toContain(DECLARATION_XLINK);

    const root = firstElementChild(parseInSprite(result));

    expect(root.namespaceURI).toBe(SVG_NS);
    expect(root.getAttribute('data-x')).toBe(originalAttribute);
    expect(root.getElementsByTagNameNS(SVG_NS, 'text').item(0).textContent).toBe(originalText);
    expect(root.getElementsByTagNameNS(SVG_NS, 'style').item(0).textContent).toBe(originalStyle);
    expect(childrenOf(root)).toHaveLength(2);
  });

  it('should serialize a distributed copy as a bare use with getSVG(true) and keep its declarations with getSVG(false)', () => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    shape.master = { id: 'm' };

    expect(shape.getSVG(true)).toBe('<use xlink:href="#m"/>');

    const standalone = shape.getSVG(false);

    expect(standalone).toMatch(/^<use /);
    expect(standalone).toContain(DECLARATION_SVG);
    expect(standalone).toContain(DECLARATION_XLINK);
    expect(standalone).toContain('xlink:href="#m"');
  });

  it('should serialize a distributed copy standalone as well-formed XML with the href in the XLink namespace', () => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    shape.master = { id: 'm' };

    const standalone = shape.getSVG(false);
    const parsed = new DOMParser({
      onError: (level, message) => {
        throw new Error(`${level}: ${message}`);
      }
    }).parseFromString(standalone, 'text/xml');
    const { documentElement } = parsed;

    expect(documentElement.localName).toBe('use');
    expect(documentElement.namespaceURI).toBe(SVG_NS);
    expect(documentElement.attributes).toHaveLength(3);

    const href = documentElement.getAttributeNodeNS(XLINK_NS, 'href');

    expect(href).not.toBeNull();
    expect(href.namespaceURI).toBe(XLINK_NS);
    expect(href.value).toBe('#m');
  });

  it('should leave the master DOM of a distributed copy untouched', () => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    const before = serialize(shape.dom);
    shape.master = { id: 'm' };

    shape.getSVG(false);
    shape.getSVG(true);

    expect(serialize(shape.dom)).toBe(before);
  });

  it.each([
    ['no transform', shape => shape.getSVG(true), false],
    ['a root-only transform', shape => shape.getSVG(true, () => {}, true), false],
    ['a deep transform', shape => shape.getSVG(true, () => {}), true]
  ])('should produce the same declaration-free output on the clone path for %s', (name, call, deepClone) => {
    expect.hasAssertions();

    const shape = createShape(NAMESPACED_TREE);
    const before = serialize(shape.dom);
    vi.spyOn(shape.dom.documentElement, 'cloneNode');

    const result = call(shape);

    expect(shape.dom.documentElement.cloneNode).toHaveBeenCalledWith(deepClone);
    expect(shape.dom.documentElement.cloneNode).not.toHaveBeenCalledWith(!deepClone);
    expect(result).toBe(createShape(NAMESPACED_TREE).getSVG(true));
    expect(result).not.toContain('xmlns');
    expect(result).toBe('<svg id="root" width="10" height="20" viewBox="0 0 10 20"><g id="g1"><g id="g2"><use xlink:href="#a"/></g></g><use xlink:href="#a"/></svg>');
    expect(serialize(shape.dom)).toBe(before);
  });
});

describe('testing _serializeInline()', () => {
  const shape = createShape(PLAIN_TREE);
  const create = tag => shape.dom.createElementNS(SVG_NS, tag);

  it('should serialize an element without children as a single tag', () => {
    expect.hasAssertions();

    const element = create('symbol');
    element.setAttribute('id', 'x');

    expect(shape._serializeInline(element)).toBe('<symbol id="x"/>');
  });

  it('should serialize an element with one text child', () => {
    expect.hasAssertions();

    const element = create('text');
    element.appendChild(shape.dom.createTextNode('a < b > c & d'));

    const result = shape._serializeInline(element);

    expect(result).toBe('<text>a &lt; b &gt; c &amp; d</text>');
    expect(result.startsWith('<text')).toBe(true);
    expect(result.endsWith('</text>')).toBe(true);
  });

  it('should serialize an element with several element children', () => {
    expect.hasAssertions();

    const element = create('g');
    element.setAttribute('data-x', 'a>b');

    for (const tag of ['rect', 'circle', 'path']) {
      element.appendChild(create(tag));
    }

    const result = shape._serializeInline(element);

    expect(result).toBe('<g data-x="a&gt;b"><rect/><circle/><path/></g>');
    expect(result).not.toContain('xmlns');
    expect(element.parentNode).toBeNull();
    expect(childrenOf(element)).toHaveLength(3);
  });
});

describe('testing _stripInlineNamespaceDeclarations()', () => {
  it('should deal with nsMap if passed', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_ELEMENT = {
      childNodes: []
    };
    const testFn = vi.fn().mockReturnValue(false);
    const MOCK_NS_MAP = {
      '': {},
      xlink: {}
    };

    Object.defineProperty(MOCK_NS_MAP, '', {
      get: testFn
    });
    Object.defineProperty(MOCK_NS_MAP, 'xlink', {
      get: testFn
    });

    shape._stripInlineNamespaceDeclarations(TEST_ELEMENT, MOCK_NS_MAP);

    expect(testFn).toHaveBeenCalledTimes(2);
  });

  it('should remove xmlns if it exists', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_ELEMENT = {
      attributes: {
        getNamedItem: vi.fn().mockReturnValueOnce({ value: shape.DEFAULT_SVG_NAMESPACE }),
        removeNamedItem: vi.fn()
      },
      childNodes: []
    };

    expect(shape._stripInlineNamespaceDeclarations(TEST_ELEMENT)).toBe(TEST_ELEMENT);
    expect(TEST_ELEMENT.attributes.getNamedItem).toHaveBeenCalledWith('xmlns');
    expect(TEST_ELEMENT.attributes.removeNamedItem).toHaveBeenCalledWith('xmlns');
  });

  it('should remove xmlns:xlink if it not exists in nsMap', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_ELEMENT = {
      attributes: {
        getNamedItem: vi.fn().mockReturnValueOnce({ value: shape.XLINK_NAMESPACE }),
        removeNamedItem: vi.fn()
      },
      childNodes: []
    };

    expect(shape._stripInlineNamespaceDeclarations(TEST_ELEMENT, {})).toBe(TEST_ELEMENT);
    expect(TEST_ELEMENT.attributes.getNamedItem).toHaveBeenCalledWith('xmlns:xlink');
    expect(TEST_ELEMENT.attributes.removeNamedItem).toHaveBeenCalledWith('xmlns:xlink');
  });

  it('should remove xmlns:xlink if it exists in nsMap', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_ELEMENT = {
      attributes: {
        getNamedItem: vi.fn().mockReturnValueOnce({ value: shape.XLINK_NAMESPACE }),
        removeNamedItem: vi.fn()
      },
      childNodes: []
    };

    expect(shape._stripInlineNamespaceDeclarations(TEST_ELEMENT, { xlink: shape.XLINK_NAMESPACE })).toBe(TEST_ELEMENT);
    expect(TEST_ELEMENT.attributes.getNamedItem).toHaveBeenCalledWith('xmlns:xlink');
    expect(TEST_ELEMENT.attributes.removeNamedItem).toHaveBeenCalledWith('xmlns:xlink');
  });

  it('should call _stripInlineNamespaceDeclarations() for each child element', () => {
    expect.hasAssertions();

    let isMethodMocked = false;
    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_CHILD_1 = { nodeType: 1 };
    const TEST_CHILD_2 = { nodeType: 1 };
    const TEST_CHILD_3 = { nodeType: 666 };
    const TEST_ELEMENT = {
      _nsMap: { TEST_NS_MAP: true },
      attributes: {
        getNamedItem: vi.fn().mockReturnValueOnce({ value: shape.XLINK_NAMESPACE }),
        removeNamedItem: vi.fn()
      },
      childNodes: {
        0: TEST_CHILD_1,
        1: TEST_CHILD_2,
        2: TEST_CHILD_3,
        length: 3,
        item(i) {
          if (!isMethodMocked) {
            isMethodMocked = true; // mocking the other calls
            vi.spyOn(shape, '_stripInlineNamespaceDeclarations').mockImplementation(() => {});
          }

          return this[i];
        }
      }
    };

    shape._stripInlineNamespaceDeclarations(TEST_ELEMENT, false);

    expect(shape._stripInlineNamespaceDeclarations).toHaveBeenCalledTimes(2);
    expect(shape._stripInlineNamespaceDeclarations.mock.calls[0][0]).toStrictEqual(TEST_CHILD_1);
    expect(shape._stripInlineNamespaceDeclarations.mock.calls[0][1]).toStrictEqual(expect.objectContaining(TEST_ELEMENT._nsMap));
    expect(shape._stripInlineNamespaceDeclarations.mock.calls[1][0]).toStrictEqual(TEST_CHILD_1);
    expect(shape._stripInlineNamespaceDeclarations.mock.calls[1][1]).toStrictEqual(expect.objectContaining(TEST_ELEMENT._nsMap));
  });
});

describe('testing _hasDescendantNamespaceDeclarations()', () => {
  const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
  const check = xml => shape._hasDescendantNamespaceDeclarations(new DOMParser().parseFromString(xml, 'text/xml').documentElement);

  it('should return false if only the root declares namespaces', () => {
    expect.hasAssertions();

    expect(check(PLAIN_TREE)).toBe(false);
  });

  it('should ignore the root declarations of an otherwise empty element', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}"/>`)).toBe(false);
  });

  it('should return true for a declaration on a direct child', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}"><g xmlns="${SVG_NS}"/></svg>`)).toBe(true);
  });

  it('should return true for a declaration on a deeply nested element', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}"><g><g><g><g><rect xmlns="${SVG_NS}"/></g></g></g></g></svg>`)).toBe(true);
  });

  it('should return true for a declaration on the last child of a last child', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}"><a><b/></a><c><d/><e><f/><g xmlns:xlink="${XLINK_NS}"/></e></c></svg>`)).toBe(true);
  });

  it('should return true for a declaration after text and comment siblings', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}">text<!-- c --><g><a/>more<!-- d --></g>tail<!-- e --><rect xmlns="${SVG_NS}"/></svg>`)).toBe(true);
  });

  it('should return true for a declaration in a later sibling subtree after a deep clean subtree', () => {
    expect.hasAssertions();

    expect(check(`<svg xmlns="${SVG_NS}"><g><g><g/></g></g><g><g><use xmlns:xlink="${XLINK_NS}"/></g></g></svg>`)).toBe(true);
  });

  it('should return false for a deep tree without any descendant declaration', () => {
    expect.hasAssertions();

    expect(check('<svg><a><b><c/>t</b><!-- x --><d/></a><e/>text<f><g/></f></svg>')).toBe(false);
  });
});

describe('testing setSVG()', () => {
  it('should set attributes to svg and call _initSVG()', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);
    const TEST_SVG = 'TEST_svg';
    const TEST_RESULT = { TEST: 'result' };

    vi.spyOn(shape, '_initSVG').mockReturnValueOnce(TEST_RESULT);

    expect(shape.setSVG(TEST_SVG)).toBe(TEST_RESULT);
    expect(shape.svg.current).toBe(TEST_SVG);
    expect(shape.svg.ready).toBeNull();
    expect(shape._initSVG).toHaveBeenCalledWith();
  });
});

describe('testing _round()', () => {
  it('should return expected result', () => {
    expect.hasAssertions();

    const shape = new SVGShape(TEST_FILE, TEST_SPRITER);

    shape._precision = 0.1;

    expect(shape._round(99.99)).toBe(100);

    shape._precision = 0.01;

    expect(shape._round(90)).toBe(100);

    shape._precision = 100;

    expect(shape._round(99.9)).toBe(99.9);
  });
});
