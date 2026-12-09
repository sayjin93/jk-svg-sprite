/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import path from 'node:path';
import { format } from 'node:util';
import { merge } from './utils/index.js';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { parse as parseCss, walk as walkCss, ident as cssIdent, tokenize as tokenizeCss, tokenTypes as cssTokenTypes } from 'css-tree';
// The dimension calculator was lazy-loaded upstream to keep it off the startup
// path. Its measured warm import cost is ~11ms (it pulls the native
// @resvg/resvg-js binary) against a ~1s build for 116 icons. Loading it
// statically keeps the consuming code synchronous and, unlike a `createRequire`
// shim, leaves it mockable.
import calculateSvgDimensions from './utils/calculate-svg-dimensions.js';
import * as async from './utils/async.js';
import fixXMLString from './utils/fix-xml-string.js';
import { isFunction, isString } from './utils/index.js';
import ArgumentError from './errors/argument-error.js';
import NotPermittedError from './errors/not-permitted-error.js';

const DEFAULT_XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';

// Nesting depth up to which nested style rules left as raw text by css-tree get parsed for selectors.
// Each level parses the rest of the block again, so the work grows with the depth times the length.
const MAX_RAW_CSS_NESTING = 32;

// A `url()` reference as a whole CSS token sequence (function name, parenthesis, possibly quoted reference)
const CSS_URL_REFERENCE = /^url\(\s*["']?([^\s"')]+)["']?\s*\)$/i;

// `url()` references within a presentation attribute: the function name must not continue an identifier
// (`xurl(`, `-x-url(`) and must be followed by the parenthesis right away (`url (` is no function)
const ATTRIBUTE_URL_REFERENCES = /(?<![\w-])url\(\s*["']?([^\s"')]+)["']?\s*\)/gi;

const CDATA_SECTION_NODE = 4;

/**
 * Collect all elements of a document (including the document element) in document order.
 *
 * Walks `firstChild` / `nextSibling` once and returns a plain array. Deliberately avoids
 * `getElementsByTagName('*')`, whose live xmldom list is recomputed after every DOM mutation.
 *
 * @param {Document} doc                Document
 * @returns {Array<Element>}            Elements in document order
 */
function collectElements(doc) {
  const elements = [];
  let node = doc.firstChild;

  while (node) {
    if (node.nodeType === node.ELEMENT_NODE) {
      elements.push(node);
      if (node.firstChild) {
        node = node.firstChild;
        continue;
      }
    }

    while (node && node !== doc && !node.nextSibling) {
      node = node.parentNode;
    }

    node = node && node !== doc ? node.nextSibling : null;
  }

  return elements;
}

/**
 * Return a snapshot of an element's attributes matching a namespace URI and local name
 *
 * @param {Element} element             Element
 * @param {string|null} namespaceURI    Namespace URI (null for no namespace)
 * @param {string} localName            Local name
 * @returns {Array<Attr>}               Matching attribute nodes
 */
function getAttributeNodes(element, namespaceURI, localName) {
  const attributes = [];
  const { attributes: nnm } = element;

  for (let i = 0; i < nnm.length; i++) {
    const attribute = nnm.item(i);
    if ((attribute.namespaceURI || null) === namespaceURI && (attribute.localName || attribute.nodeName) === localName) {
      attributes.push(attribute);
    }
  }

  return attributes;
}

/**
 * Strip leading and trailing CSS whitespace (space, tab, line feed, carriage return, form feed)
 *
 * Unlike String.prototype.trim(), leaves other Unicode white space alone, and unlike a regular
 * expression anchored at the end, takes linear time on long runs of whitespace within the text.
 *
 * @param {string} str                  String
 * @returns {string}                    String without leading and trailing CSS whitespace
 */
function trimCssWhitespace(str) {
  const isCssWhitespace = char => char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';
  let start = 0;
  let end = str.length;

  while (start < end && isCssWhitespace(str[start])) {
    start++;
  }

  while (end > start && isCssWhitespace(str[end - 1])) {
    end--;
  }

  return str.substring(start, end);
}

/**
 * Collect the replacements of `url()` references to substituted IDs within CSS text
 *
 * The text is tokenized once, as CSS does it, so only real URL tokens are considered: an unquoted
 * `url(…)` is a single URL token, a quoted one a `url(` function token followed by a string token and
 * the closing parenthesis (with optional whitespace in between). Comments, strings, nested rules and
 * a `url` that isn't a function name (`url (`, `xurl(`) are thereby left alone.
 *
 * @param {string} css                  CSS text
 * @param {object} substIds             ID substitutions (looked up with the reference as it is written)
 * @returns {Array}                     Replacements (`{start, end, text}`, in text order)
 */
function collectCssUrlReplacements(css, substIds) {
  const replacements = [];
  let functionStart = null;

  const substitute = (start, end) => {
    const match = CSS_URL_REFERENCE.exec(css.substring(start, end));
    if (match && Object.hasOwn(substIds, match[1])) {
      replacements.push({ start, end, text: `url(#${substIds[match[1]]})` });
    }
  };

  tokenizeCss(css, (type, start, end) => {
    if (type === cssTokenTypes.Url) {
      substitute(start, end);
    } else if (type === cssTokenTypes.Function) {
      functionStart = css.substring(start, end).toLowerCase() === 'url(' ? start : null;
    } else if (functionStart !== null) {
      if (type === cssTokenTypes.RightParenthesis) {
        substitute(functionStart, end);
        functionStart = null;
      } else if (type !== cssTokenTypes.WhiteSpace && type !== cssTokenTypes.String && type !== cssTokenTypes.Comment) {
        functionStart = null;
      }
    }
  });

  return replacements;
}

/**
 * Splice replacements into a text
 *
 * @param {string} str                  Original text
 * @param {Array} replacements          Non-overlapping replacements (`{start, end, text}`), in any order
 * @returns {string}                    Text with the replacements (the very same string if there are none)
 */
function spliceReplacements(str, replacements) {
  if (!replacements.length) {
    return str;
  }

  replacements.sort((a, b) => a.start - b.start);
  let result = '';
  let position = 0;
  for (const { start, end, text } of replacements) {
    result += str.substring(position, start) + text;
    position = end;
  }

  return result + str.substring(position);
}

/**
 * Replace the content of a <style> element with its namespaced text
 *
 * If the element held a CDATA section, the text is written as a CDATA section again, so that the
 * stylesheet stays readable (`a > b` instead of `a &gt; b`). A text containing `]]>` is split into
 * several adjacent CDATA sections, as a single one can't contain it.
 *
 * @param {Document} dom                Document the element belongs to
 * @param {Element} style               <style> element
 * @param {string} text                 New text
 */
function setStyleText(dom, style, text) {
  const hasCdata = Array.prototype.some.call(style.childNodes, child => child.nodeType === CDATA_SECTION_NODE);
  if (!text || !hasCdata) {
    style.textContent = text;
    return;
  }

  while (style.firstChild) {
    style.removeChild(style.firstChild);
  }

  const pieces = text.split(']]>');
  pieces.forEach((piece, index) => {
    const data = (index ? '>' : '') + piece + (index < pieces.length - 1 ? ']]' : '');
    style.appendChild(dom.createCDATASection(data));
  });
}

/**
 * Default callback for shape ID generation
 *
 * @param {string} template         Template string
 * @returns {string}                Shape ID
 */
const createIdGenerator = template => {
  /**
   * ID generator
   *
   * @param {string} name         Relative file path
   * @returns {string}            Shape ID
   */
  const generator = function(name) {
    const pathname = this.separator ? name.split(path.sep).join(this.separator) : name;
    return format(template || '%s', path.basename(pathname.replaceAll(/\s+/g, this.whitespace), '.svg'));
  };

  return generator;
};

/**
 * Default shape configuration
 *
 * @type {object}
 */
const defaultConfig = {
  /**
   * Shape ID related options
   *
   * @type {object}
   */
  id: {
    /**
     * ID part separator (used for directory-to-ID traversal)
     *
     * @type {string}
     */
    separator: '--',
    /**
     * Pseudo selector separator
     *
     * @type {string}
     */
    pseudo: '~',
    /**
     * Whitespace replacement string
     *
     * @type {string}
     */
    whitespace: '_',
    /**
     * ID traversal callback
     *
     * @param {Function}
     */
    generator: createIdGenerator('%s')
  },
  /**
   * Dimension related options
   *
   * @type {object}
   */
  dimension: {
    /**
     * Max. shape width
     *
     * @type {number}
     */
    maxWidth: 2000,
    /**
     * Max. shape height
     *
     * @type {number}
     */
    maxHeight: 2000,
    /**
     * Coordinate decimal places
     *
     * @type {number}
     */
    precision: 2,
    /**
     * Add dimension attributes
     *
     * @type {boolean}
     */
    attributes: false
  },
  /**
   * Spacing related options
   *
   * @type {number}
   */
  spacing: {
    /**
     * Padding around the shape
     *
     * @type {number | Array}
     */
    padding: {
      top: 0, right: 0, bottom: 0, left: 0
    },
    /**
     * Box sizing strategy
     *
     * Might be 'content' (padding is added outside of the shape), 'padding' (shape plus padding will make for the given maximum size)
     * or 'contain' (like 'padding', but size will be fixed instead of maximum)
     *
     * @type {string}
     */
    box: 'content'
  }
};
const svgReferenceProperties = ['style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-end', 'marker-mid'];

/**
 * SVGShape
 *
 * @param {File} file                   Vinyl file
 * @param {SVGSpriter} spriter          Spriter instance
 */
function SVGShape(file, spriter) {
  this.source = file;
  this.spriter = spriter;
  this.svg = { current: this.source.contents.toString(), ready: null };
  this.name = this.source.path.substr(this.source.base.length + path.sep.length);
  // todo: get rid of setting empty object if this.spriter.config.shape is not provided
  this.config = merge(merge({}, defaultConfig), this.spriter.config.shape || {});

  if (!isFunction(this.config.id.generator)) {
    this.config.id.generator = createIdGenerator(isString(this.config.id.generator) ? this.config.id.generator + (this.config.id.generator.includes('%s') ? '' : '%s') : '%s');
  }

  this.id = this.config.id.generator(this.name, this.source);
  this.state = this.id.split(this.config.id.pseudo);
  this.base = this.state.shift();
  this.state = this.state.shift() || null;
  this.master = null;
  this.copies = 0;
  this._precision = 10 ** Number(this.config.dimension.precision);
  this._scale = 1;
  this._namespaced = false;
  this._namespace = null;
  this._namespaceKey = '';
  this._namespaceVariants = null;

  // Determine meta & alignment data
  // Meta and alignment data can be keyed by the shape ID, by the local path
  // without extension, or by the plain file name without extension
  const basename = path.basename(this.source.relative, '.svg');
  const localPath = path.join(path.dirname(this.source.relative), basename);
  const lookup = table => {
    const key = [this.id, localPath, basename].find(candidate => Object.hasOwn(table, candidate));
    return key === undefined ? {} : table[key];
  };
  this.meta = lookup(this.config.meta);
  this.align = Object.entries({ ...this.config.align['*'], ...lookup(this.config.align) });

  // Initially set the SVG of this shape
  this._initSVG();

  // XML declaration and doctype
  const xmldecl = this.svg.current.match(/<\?xml.*?>/g);
  const doctype = this.svg.current.match(/<!DOCTYPE.*?>/g);
  this.xmlDeclaration = xmldecl ? xmldecl[0] : DEFAULT_XML_DECLARATION;
  this.doctypeDeclaration = doctype ? doctype[0] : '';

  this.spriter.verbose('Added shape "%s:%s"', this.base, this.state || 'regular');
}

/**
 * Prototype properties
 *
 * @type {object}
 */
SVGShape.prototype = {};

/**
 * SVG stages
 *
 * @type {object}
 */
SVGShape.prototype.svg = null;

/**
 * Default SVG namespace
 *
 * @type {string}
 */
SVGShape.prototype.DEFAULT_SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * Xlink namespace
 *
 * @type {string}
 */
SVGShape.prototype.XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

/**
 * Return a string representation of the shape
 *
 * @returns {string} String representation
 */
SVGShape.prototype.toString = function() {
  return '[object SVGShape]';
};

/**
 * Recursively strip unneeded namespace declarations
 *
 * `nsMap` holds the prefix bindings in scope at the element (`''` for the default namespace),
 * defaulting to the SVG namespace the enclosing sprite declares (an absent `xlink` binding counts
 * as the one the sprite provides). The children get these bindings, overridden by the
 * declarations the element still carries (xmldom keeps them in `_nsMap`). Deriving them from the
 * scope rather than from the parent's own declarations keeps a declaration redundant below an
 * element that declares nothing, or whose declarations a transform removed (the <symbol> root in
 * symbol mode).
 *
 * @param   {HTMLElement} element    Element
 * @param   {object=} nsMap          Namespace bindings in scope
 * @returns {HTMLElement}            Element
 */
SVGShape.prototype._stripInlineNamespaceDeclarations = function(element, nsMap) {
  nsMap = nsMap || { '': this.DEFAULT_SVG_NAMESPACE };

  this._stripOwnNamespaceDeclarations(element, nsMap);

  let childNsMap = null;
  for (let index = 0; index < element.childNodes.length; index++) {
    const child = element.childNodes.item(index);
    if (child.nodeType === 1) {
      childNsMap = childNsMap || { ...nsMap, ...element._nsMap };
      this._stripInlineNamespaceDeclarations(child, childNsMap);
    }
  }

  return element;
};

/**
 * Strip unneeded namespace declarations from a single element (not its descendants)
 *
 * @param   {HTMLElement} element    Element
 * @param   {object=} nsMap          Namespace map
 * @returns {HTMLElement}            Element
 */
SVGShape.prototype._stripOwnNamespaceDeclarations = function(element, nsMap) {
  nsMap = nsMap || { '': this.DEFAULT_SVG_NAMESPACE };

  // Strip the default SVG namespace
  if (nsMap[''] === this.DEFAULT_SVG_NAMESPACE) {
    const defaultNamespace = element.attributes.getNamedItem('xmlns');
    // @xmldom/xmldom 0.9 returns `null` for a missing attribute (per the DOM
    // spec); 0.8 returned `undefined`, so a `!== undefined` guard now passes
    // for missing attributes and throws on the property access.
    if (defaultNamespace && defaultNamespace.value === this.DEFAULT_SVG_NAMESPACE) {
      element.attributes.removeNamedItem('xmlns');
    }
  }

  if (!('xlink' in nsMap) || nsMap.xlink === this.XLINK_NAMESPACE) {
    const xlinkNamespace = element.attributes.getNamedItem('xmlns:xlink');
    if (xlinkNamespace && xlinkNamespace.value === this.XLINK_NAMESPACE) {
      element.attributes.removeNamedItem('xmlns:xlink');
    }
  }

  return element;
};

/**
 * Check whether any descendant element (not the element itself) carries a
 * namespace declaration that _stripInlineNamespaceDeclarations() may remove
 *
 * @param   {HTMLElement} element    Element
 * @returns {boolean}                Whether a descendant declares `xmlns` or `xmlns:xlink`
 */
SVGShape.prototype._hasDescendantNamespaceDeclarations = function(element) {
  const pending = [];
  let node = element.firstChild;

  while (node) {
    if (node.nodeType === 1) {
      if (node.attributes.getNamedItem('xmlns') || node.attributes.getNamedItem('xmlns:xlink')) {
        return true;
      }

      if (node.firstChild) {
        if (node.nextSibling) {
          pending.push(node.nextSibling);
        }

        node = node.firstChild;
        continue;
      }
    }

    node = node.nextSibling || pending.pop() || null;
  }

  return false;
};

/**
 * Return a shallow clone of the shape's root element that shares (but does not adopt)
 * the original's children
 *
 * A deep clone of the whole shape costs far more than serializing it (xmldom's cloneNode
 * dominated sprite builds), so callers that only touch the root get this instead. The clone
 * points its child links at the original children without reparenting them: the children
 * keep their `parentNode` and the original tree is not modified. This relies on xmldom
 * keeping `firstChild`, `lastChild` and `childNodes` as plain properties, which its
 * serializer reads directly. The clone must never be used to modify those children.
 *
 * @returns {HTMLElement}            Shallow root clone
 */
SVGShape.prototype._cloneRootSharingChildren = function() {
  const original = this.dom.documentElement;
  const root = original.cloneNode(false);

  root.firstChild = original.firstChild;
  root.lastChild = original.lastChild;
  root.childNodes = original.childNodes;

  return root;
};

/**
 * Serialize a detached element for inline use, i.e. as if it were a child of an element
 * declaring the default SVG namespace and the `xlink` prefix
 *
 * Stripping `xmlns` / `xmlns:xlink` from an element is not enough to keep them out of the
 * output: xmldom's serializer only knows the namespaces declared by attributes of the nodes it
 * walks (its initial entry for the default namespace uses the prefix `null`, which never matches
 * the `''` it compares against), so it re-declares the SVG namespace on the root and the XLink
 * namespace on every element using an `xlink:` attribute. Serializing the element inside a
 * throwaway wrapper that declares both namespaces makes those declarations visible; required
 * re-declarations (e.g. below an XHTML `<foreignObject>` child) are still emitted. The wrapper
 * points its child links at the element without adopting it (see _cloneRootSharingChildren()),
 * which is why the element must be detached: the serializer walks siblings via `previousSibling`.
 * Its tags are cut off at the first `>` (attribute values are escaped, so this ends its open tag)
 * and at the last `<` (which starts its close tag).
 *
 * @param   {HTMLElement} element    Detached element (no parent, no siblings)
 * @returns {string}                 Serialized element
 */
SVGShape.prototype._serializeInline = function(element) {
  const wrapper = this.dom.createElementNS(this.DEFAULT_SVG_NAMESPACE, 'svg');
  wrapper.setAttributeNS(XMLNS_NAMESPACE, 'xmlns', this.DEFAULT_SVG_NAMESPACE);
  wrapper.setAttributeNS(XMLNS_NAMESPACE, 'xmlns:xlink', this.XLINK_NAMESPACE);
  wrapper.firstChild = element;
  wrapper.lastChild = element;

  const serialized = new XMLSerializer().serializeToString(wrapper);
  return serialized.slice(serialized.indexOf('>') + 1, serialized.lastIndexOf('<'));
};

/**
 * Return the SVG of this shape
 *
 * @param {boolean} inline                   Prepare for inline usage (strip redundant XML namespaces)
 * @param {Function|undefined} transform     Final transformer before serialization (operating on a clone)
 * @param {boolean} [rootTransform]          The transformer only modifies the root element itself (its attributes
 *                                           and name), never its descendants; allows skipping the deep clone
 * @returns {string}                         SVG
 */
SVGShape.prototype.getSVG = function(inline, transform, rootTransform = false) {
  const hasTransform = isFunction(transform);
  let svg;
  let sharesChildren = false;

  if (this.master) {
    // If this is a distributed copy
    svg = this.dom.createElementNS(this.DEFAULT_SVG_NAMESPACE, 'use');
    // In the XLink namespace (not just named `xlink:href`), so that serializing the copy
    // standalone declares the prefix along with the default namespace
    svg.setAttributeNS(this.XLINK_NAMESPACE, 'xlink:href', `#${this.master.id}`);
  } else if (!hasTransform && !inline) {
    // Neither a transform nor namespace stripping will modify the DOM: serialize it as is
    svg = this.dom.documentElement;
  } else if ((!hasTransform || rootTransform === true) &&
    !(inline && this._hasDescendantNamespaceDeclarations(this.dom.documentElement))) {
    // Only the root gets modified: clone just the root and let it share the original children.
    // Namespace stripping must then never reach those children, so this path is only taken
    // when no descendant has a declaration to strip.
    svg = this._cloneRootSharingChildren();
    sharesChildren = true;
  } else {
    svg = this.dom.documentElement.cloneNode(true);
  }

  // Call the final transformer (if available)
  if (hasTransform) {
    transform(svg);
  }

  // If the SVG is to be used inline or as part of a sprite or is a distributed copy: Strip redundant namespace declarations
  if (inline || this.master) {
    // With shared children only the root clone may be modified; its descendants have
    // nothing to strip anyway, so stripping the root alone yields the same result
    const stripped = sharesChildren ?
      this._stripOwnNamespaceDeclarations(svg) :
      this._stripInlineNamespaceDeclarations(svg);
    // Only inline output may rely on an enclosing element declaring the namespaces: a
    // distributed copy serialized standalone (e.g. as a shape file) keeps its declarations
    return inline ?
      this._serializeInline(stripped) :
      new XMLSerializer().serializeToString(stripped);
  }

  // Else: Add XML and DOCTYPE declarations if required
  svg = new XMLSerializer().serializeToString(svg);

  // Add DOCTYPE declaration
  if (this.spriter.config.svg.doctypeDeclaration) {
    svg = this.doctypeDeclaration + svg;
  }

  // Add XML declaration
  if (this.spriter.config.svg.xmlDeclaration) {
    svg = this.xmlDeclaration + svg;
  }

  return svg;
};

/**
 * Set the SVG of this shape
 *
 * @param {string} svg      SVG
 * @returns {SVGShape}      Self reference
 */
SVGShape.prototype.setSVG = function(svg) {
  this.svg.current = svg;
  this.svg.ready = null;
  return this._initSVG();
};

/**
 * Initialize the SVG of this shape
 *
 * @returns {SVGShape}       Self reference
 */
SVGShape.prototype._initSVG = function() {
  // Basic check for basic SVG file structure
  const validSVGRegExp = /<svg(?:\s+[a-z\d-:]+=(["']).*?\1)*\s*(?:(\/)|(>[^]*<\/svg))>/i;
  let svgStart = this.svg.current.match(validSVGRegExp);

  if (!svgStart) {
    const throwError = () => {
      throw new ArgumentError('Invalid SVG file');
    };

    try {
      const fixedXMLString = fixXMLString(this.svg.current);
      svgStart = fixedXMLString.match(validSVGRegExp);

      if (!svgStart) {
        return throwError();
      }

      this.svg.current = fixedXMLString;
    } catch {
      throwError();
    }
  }

  // Resolve XML entities
  // The value capture is lazy: a greedy (.+) swallows everything up to the
  // last quote on the line, so two <!ENTITY> declarations sharing a line were
  // parsed as one entity with a corrupted value, which then injected raw
  // markup into the document when substituted.
  const entityRegExp = /<!ENTITY\s+(\S+)\s+(["'])(.+?)\2>/;
  const entityMap = {};
  let entityStart = 0;
  let entities = 0;
  let entity;

  do {
    entity = entityRegExp.exec(this.svg.current.substr(entityStart));
    if (entity) {
      ++entities;
      entityStart += entity.index + entity[0].length;
      entityMap[entity[1]] = entity[3];
    }
  } while (entity);

  if (entities) {
    let svg = this.svg.current.substr(svgStart.index);
    for (const [key, value] of Object.entries(entityMap)) {
      svg = svg.replace(`&${key};`, value);
    }

    this.svg.current = this.svg.current.substr(0, svgStart.index) + svg;
  }

  // Parse the XML
  this.dom = new DOMParser({
    // 0.9 renamed `errorHandler` to `onError` and dropped the `locator` option
    // (source positions are always tracked now)
    onError(level, message) {
      throw new ArgumentError(format('Invalid SVG file (%s)', String(message).split('\n').join(' ')));
    }
  }).parseFromString(this.svg.current, 'text/xml');

  // @xmldom/xmldom 0.9 returns `null` from getAttribute() for a missing
  // attribute (per the DOM spec), where 0.8 returned an empty string. These
  // three reads test `.length`, so the result is normalised back to a string.

  // Determine the shape width
  const width = this.dom.documentElement.getAttribute('width') ?? '';
  this.width = width.length ? Number.parseFloat(width) : false;

  // Determine the shape height
  const height = this.dom.documentElement.getAttribute('height') ?? '';
  this.height = height.length ? Number.parseFloat(height) : false;

  // Determine the viewbox
  let viewBox = this.dom.documentElement.getAttribute('viewBox') ?? '';
  if (viewBox.length) {
    viewBox = viewBox.split(/[^-\d.]+/);
    while (viewBox.length < 4) {
      viewBox.push(0);
    }

    for (const [index, value] of viewBox.entries()) {
      viewBox[index] = Number.parseFloat(value);
    }

    this.viewBox = viewBox;
  } else {
    this.viewBox = false;
  }

  this._findMetadataElements();

  return this;
};

/**
 * Point the `title` and `description` references at the root element's <title> and <desc>
 * children of the shape's current document (`null` if there is none, the last one if there are several)
 *
 * @returns {void}
 */
SVGShape.prototype._findMetadataElements = function() {
  this.title = null;
  this.description = null;

  const children = this.dom.documentElement.childNodes;
  const meta = { title: 'title', description: 'desc' };

  for (let child = 0; child < children.length; child++) {
    for (const [m, value] of Object.entries(meta)) {
      if (value === children.item(child).localName) {
        this[m] = children.item(child);
      }
    }
  }
};

/**
 * Return the dimensions of this shape
 *
 * @returns {object}             Dimensions
 */
SVGShape.prototype.getDimensions = function() {
  return {
    width: this.width,
    height: this.height
  };
};

/**
 * Set the dimensions of this shape
 *
 * @param {number} width        Width
 * @param {number} height       Height
 * @returns {SVGShape}          Self reference
 */
SVGShape.prototype.setDimensions = function(width, height) {
  this.width = this._round(Math.max(0, Number.parseFloat(width)));
  this.dom.documentElement.setAttribute('width', this.width);
  this.height = this._round(Math.max(0, Number.parseFloat(height)));
  this.dom.documentElement.setAttribute('height', this.height);
  return this;
};

/**
 * Return the shape's viewBox (and set it if it doesn't exist yet)
 *
 * @param {number} width        Width
 * @param {number} height       Height
 * @returns {Array}             Viewbox
 */
SVGShape.prototype.getViewbox = function(width, height) {
  if (!this.viewBox) {
    this.setViewbox(0, 0, width || this.width, height || this.height);
  }

  return this.viewBox;
};

/**
 * Set the shape's viewBox
 *
 * @param {number} x            X coordinate
 * @param {number} y            Y coordinate
 * @param {number} width        Width
 * @param {number} height       Height
 * @returns {Array}             Viewbox
 */
SVGShape.prototype.setViewbox = function(x, y, width, height) {
  if (Array.isArray(x)) {
    this.viewBox = x.map(n => Number.parseFloat(n));
    while (this.viewBox.length < 4) {
      this.viewBox.push(0);
    }
  } else {
    this.viewBox = [
      Number.parseFloat(x),
      Number.parseFloat(y),
      Number.parseFloat(width),
      Number.parseFloat(height)
    ];
  }

  this.dom.documentElement.setAttribute('viewBox', this.viewBox.join(' '));
  return this.viewBox;
};

/**
 * Complement the SVG shape by adding dimensions, padding and meta data
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype.complement = function(cb) {
  async.waterfall([
    // Prepare dimensions
    this._complementDimensions.bind(this),

    // Set padding
    this._addPadding.bind(this),

    // Set meta data
    this._addMetadata.bind(this)
  ], error => {
    // Save the transformed state
    this.svg.ready = new XMLSerializer().serializeToString(this.dom.documentElement);
    cb(error, this);
  });
};

/**
 * Complement the shape's dimensions
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype._complementDimensions = function(cb) {
  if (this.width && this.height) {
    this._setDimensions(cb);
  } else {
    this._determineDimensions(this._setDimensions.bind(this, cb));
  }
};

/**
 * Determine the shape's dimension by rendering it
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype._determineDimensions = function(cb) {
  // Try to use a viewBox attribute for image determination
  if (this.viewBox !== false) {
    this.width = this._round(this.viewBox[2]);
    this.height = this._round(this.viewBox[3]);
  }

  // If the viewBox attribute didn't suffice: Render the SVG image
  if (!this.width || !this.height) {
    try {
      const { width, height } = calculateSvgDimensions(this.getSVG(false));
      this.height = this._round(height);
      this.width = this._round(width);
      cb(null);
    } catch (error) {
      cb(error);
    }
  } else {
    cb(null);
  }
};

/**
 * Round a number considering the given decimal place precision
 *
 * @param {number} n            Number
 * @returns {number}            Rounded number
 */
SVGShape.prototype._round = function(n) {
  return Math.round(n * this._precision) / this._precision;
};

/**
 * Scale the shape if necessary
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype._setDimensions = function(cb) {
  // Ensure the original viewBox is set
  this.getViewbox(this.width, this.height);

  const includePadding = ['padding', 'icon'].includes(this.config.spacing.box);
  const forceScale = this.config.spacing.box === 'icon';
  const horizontalPadding = includePadding * Math.max(0, this.config.spacing.padding.right + this.config.spacing.padding.left);
  const width = this.width + horizontalPadding;
  const verticalPadding = includePadding * Math.max(0, this.config.spacing.padding.top + this.config.spacing.padding.bottom);
  const height = this.height + verticalPadding;

  // Does the shape need to be scaled?
  if (width > this.config.dimension.maxWidth || height > this.config.dimension.maxHeight || (forceScale && width < this.config.dimension.maxWidth && height < this.config.dimension.maxHeight)) {
    const maxWidth = this.config.dimension.maxWidth - horizontalPadding;
    const maxHeight = this.config.dimension.maxHeight - verticalPadding;
    this._scale = Math.min(maxWidth / this.width, maxHeight / this.height);
    this.width = Math.min(maxWidth, this._round(this.width * this._scale));
    this.height = Math.min(maxHeight, this._round(this.height * this._scale));
  }

  // In "icon" box sizing mode: Resize bounding box and center shape by adding padding
  if (forceScale) {
    const diffWidth = this.config.dimension.maxWidth - this.width - horizontalPadding;
    const diffHeight = this.config.dimension.maxHeight - this.height - verticalPadding;
    this.config.spacing.padding.left += diffWidth / 2;
    this.config.spacing.padding.right += diffWidth / 2;
    this.config.spacing.padding.top += diffHeight / 2;
    this.config.spacing.padding.bottom += diffHeight / 2;
  }

  const dimensions = this.getDimensions();

  for (const [attr, value] of Object.entries(dimensions)) {
    this.dom.documentElement.setAttribute(attr, value);
  }

  cb(null);
};

/**
 * Add padding to this shape
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype._addPadding = function(cb) {
  const { padding } = this.config.spacing;

  if (padding.top || padding.right || padding.bottom || padding.left) {
    // Update viewBox
    const viewBox = this.getViewbox();
    viewBox[0] -= this.config.spacing.padding.left / this._scale;
    viewBox[1] -= this.config.spacing.padding.top / this._scale;
    viewBox[2] += (this.config.spacing.padding.right + this.config.spacing.padding.left) / this._scale;
    viewBox[3] += (this.config.spacing.padding.top + this.config.spacing.padding.bottom) / this._scale;
    this.setViewbox(viewBox.map(this._round.bind(this)));

    // Update dimensions
    this.setDimensions(this.width + this.config.spacing.padding.right + this.config.spacing.padding.left, this.height + this.config.spacing.padding.top + this.config.spacing.padding.bottom);
  }

  cb(null);
};

/**
 * Add metadata to this shape
 *
 * @param {Function} cb         Callback
 */
SVGShape.prototype._addMetadata = function(cb) {
  const ariaLabelledBy = [];

  // Check if description meta data is available
  if ('description' in this.meta && isString(this.meta.description) && this.meta.description.length) {
    if (!this.description) {
      this.description = this.dom.documentElement.insertBefore(this.dom.createElementNS(this.DEFAULT_SVG_NAMESPACE, 'desc'), this.dom.documentElement.firstChild);
    }

    this.description.textContent = this.meta.description;
    this.description.setAttribute('id', `${this.id}-desc`);
    ariaLabelledBy.push(`${this.id}-desc`);
  }

  // Check if title meta data is available
  if ('title' in this.meta && isString(this.meta.title) && this.meta.title.length) {
    if (!this.title) {
      this.title = this.dom.documentElement.insertBefore(this.dom.createElementNS(this.DEFAULT_SVG_NAMESPACE, 'title'), this.dom.documentElement.firstChild);
    }

    this.title.textContent = this.meta.title;
    this.title.setAttribute('id', `${this.id}-title`);
    ariaLabelledBy.push(`${this.id}-title`);
  }

  if (ariaLabelledBy.length) {
    this.dom.documentElement.setAttribute('aria-labelledby', ariaLabelledBy.join(' '));
  } else if (this.dom.documentElement.hasAttribute('aria-labelledby')) {
    this.dom.documentElement.removeAttribute('aria-labelledby');
  }

  cb(null);
};

/**
 * Apply a namespace prefix to all IDs within the SVG document
 *
 * The namespacing options (`namespaceIDs`, `namespaceClassnames` and `namespaceIDPrefix`) are
 * taken from `svgConfig`; an option that is missing or `undefined` there falls back to the
 * global `svg` option of the spriter.
 *
 * @param {string} ns               ID namespace
 * @param {object} [svgConfig]      Sprite SVG options (e.g. the merged `svg` options of a mode)
 */
SVGShape.prototype.setNamespace = function(ns, svgConfig) {
  const options = this._namespaceOptions(svgConfig);

  if (this._namespaced) {
    return;
  }

  // Remember the namespace, so that sprites with other namespacing options can use it as well
  this._namespace = ns;

  if (!options.ids && !options.classnames) {
    return;
  }

  // Ensure the shape has been complemented before
  if (!this.svg.ready) {
    throw new NotPermittedError('Shape namespace cannot be set before complementing');
  }

  this._applyNamespace(this.dom, ns, options);
  this._namespaced = true;
  this._namespaceKey = this._getNamespaceKey(ns, options);
};

/**
 * Resolve the namespacing options
 *
 * @param {object} [svgConfig]      Sprite SVG options; missing or `undefined` options fall back to the global ones
 * @returns {object}                Namespacing options (`ids`, `classnames` and `idPrefix`)
 */
SVGShape.prototype._namespaceOptions = function(svgConfig) {
  const globalConfig = this.spriter.config.svg;
  const option = key => (svgConfig && svgConfig[key] !== undefined ? svgConfig[key] : globalConfig[key]);

  return {
    ids: Boolean(option('namespaceIDs')),
    classnames: Boolean(option('namespaceClassnames')),
    idPrefix: option('namespaceIDPrefix') || ''
  };
};

/**
 * Return a key identifying the outcome of namespacing with the given namespace and options
 *
 * @param {string} ns               ID namespace
 * @param {object} options          Namespacing options
 * @returns {string}                Key (an empty string if nothing gets namespaced)
 */
SVGShape.prototype._getNamespaceKey = function(ns, options) {
  if (!options.ids && !options.classnames) {
    return '';
  }

  return JSON.stringify([ns, options.ids, options.classnames, options.ids ? options.idPrefix : '']);
};

/**
 * Return the document a sprite should embed, namespaced according to the sprite's SVG options
 *
 * The shape's own document carries the namespacing applied by setNamespace() (with the global
 * options when the spriter compiles) and is returned whenever the sprite's options lead to the
 * same result. Otherwise the complemented SVG gets parsed and namespaced separately, using the
 * namespace setNamespace() was called with. These documents are cached per outcome and never
 * replace the shape's own one, so sprites with different options don't affect each other.
 *
 * @param {object} [svgConfig]      Sprite SVG options
 * @returns {Document}              Document
 */
SVGShape.prototype._getNamespacedDOM = function(svgConfig) {
  if (this.master || !this.svg.ready) {
    return this.dom;
  }

  const options = this._namespaceOptions(svgConfig);
  const key = this._getNamespaceKey(this._namespace, options);

  if (key === (this._namespaced ? this._namespaceKey : '') || (key && this._namespace === null)) {
    return this.dom;
  }

  if (!this._namespaceVariants || this._namespaceVariants.source !== this.svg.ready || this._namespaceVariants.ns !== this._namespace) {
    this._namespaceVariants = { source: this.svg.ready, ns: this._namespace, documents: new Map() };
  }

  let dom = this._namespaceVariants.documents.get(key);
  if (!dom) {
    dom = new DOMParser().parseFromString(this.svg.ready, 'text/xml');
    if (key) {
      this._applyNamespace(dom, this._namespace, options);
    }

    this._namespaceVariants.documents.set(key, dom);
  }

  return dom;
};

/**
 * Return the SVG of this shape for use in a sprite, namespaced according to the sprite's SVG options
 *
 * @param {object} svgConfig                 Sprite SVG options (see setNamespace())
 * @param {boolean} inline                   Prepare for inline usage (strip redundant XML namespaces)
 * @param {Function|undefined} transform     Final transformer before serialization (operating on a clone)
 * @param {boolean} [rootTransform]          The transformer only modifies the root element itself
 * @returns {string}                         SVG
 */
SVGShape.prototype._getSpriteSVG = function(svgConfig, inline, transform, rootTransform = false) {
  const dom = this._getNamespacedDOM(svgConfig);

  if (dom === this.dom) {
    return this.getSVG(inline, transform, rootTransform);
  }

  // getSVG() works on the shape's document: substitute the sprite's one for the call
  const original = this.dom;
  this.dom = dom;

  try {
    return this.getSVG(inline, transform, rootTransform);
  } finally {
    this.dom = original;
  }
};

/**
 * Apply a namespace prefix to the IDs and / or class names within a document
 *
 * @param {Document} dom            Document (the shape's own one or a copy)
 * @param {string} ns               ID namespace
 * @param {object} options          Namespacing options (see _namespaceOptions())
 */
SVGShape.prototype._applyNamespace = function(dom, ns, options) {
  const { ids: namespaceIds, classnames: namespaceClassnames, idPrefix: namespaceIDPrefix } = options;

  // Collect all elements once (the namespacing below doesn't add or remove elements)
  const elements = collectElements(dom);
  let substIds = null;
  let substClassnames = null;

  // If IDs should be namespaced
  if (namespaceIds) {
    // Build an ID substitution table (and alter the elements' IDs accordingly)
    substIds = {};
    for (const elem of elements) {
      if (getAttributeNodes(elem, null, 'id').length) {
        const id = elem.getAttribute('id');
        const substId = namespaceIDPrefix + ns + id;
        substIds[`#${id}`] = substId;
        elem.setAttribute('id', substId);
      }
    }

    // Substitute ID references in xlink:href attributes
    for (const elem of elements) {
      for (const xlink of getAttributeNodes(elem, this.XLINK_NAMESPACE, 'href')) {
        const xlinkValue = xlink.nodeValue;
        if (!xlinkValue.startsWith('data:') && Object.hasOwn(substIds, xlinkValue)) {
          // Update the attribute in place, whatever prefix the source bound the XLink namespace to
          elem.setAttributeNS(this.XLINK_NAMESPACE, xlink.name, `#${substIds[xlinkValue]}`);
        }
      }
    }

    // Substitute ID references in href attributes
    for (const elem of elements) {
      for (const href of getAttributeNodes(elem, null, 'href')) {
        const hrefValue = href.nodeValue;
        if (!hrefValue.startsWith('data:') && Object.hasOwn(substIds, hrefValue)) {
          elem.setAttribute('href', `#${substIds[hrefValue]}`);
        }
      }
    }

    // Substitute ID references in referencing attributes (the style attribute holds CSS declarations)
    for (const refProperty of svgReferenceProperties) {
      for (const elem of elements) {
        for (const ref of getAttributeNodes(elem, null, refProperty)) {
          elem.setAttribute(ref.localName, refProperty === 'style'
            ? spliceReplacements(ref.nodeValue, collectCssUrlReplacements(ref.nodeValue, substIds))
            : this._replaceIdAndClassnameReferences(ref.nodeValue, substIds, substClassnames, false));
        }
      }
    }

    // Substitute ID references in aria-labelledby attribute
    if (dom.documentElement.hasAttribute('aria-labelledby')) {
      dom.documentElement.setAttribute('aria-labelledby', dom.documentElement.getAttribute('aria-labelledby').split(' ').map(label => {
        return `#${label}` in substIds ? substIds[`#${label}`] : label;
      }).join(' '));
    }
  }

  // If CSS class names should be namespaced
  if (namespaceClassnames) {
    // Build a class name substitution table (and alter the elements' class names accordingly)
    substClassnames = {};
    for (const elem of elements) {
      if (!getAttributeNodes(elem, null, 'class').length) {
        continue;
      }

      const classnames = [];
      const trimmedClassnames = elem.getAttribute('class')
        .split(' ')
        .filter(classname => classname.trim());

      for (const classname of trimmedClassnames) {
        const substClassname = ns + classname;
        substClassnames[`.${classname}`] = substClassname;
        classnames.push(substClassname);
      }

      elem.setAttribute('class', classnames.join(' '));
    }
  }

  // Substitute ID references in <style> elements. Apart from the substituted references the text
  // is kept as it is; only leading and trailing whitespace is dropped. A CDATA section is kept.
  const styles = elements.filter(elem => elem.namespaceURI === this.DEFAULT_SVG_NAMESPACE && elem.localName === 'style');
  for (const style of styles) {
    setStyleText(dom, style, trimCssWhitespace(this._replaceIdAndClassnameReferences(style.textContent, substIds, substClassnames, true)));
  }
};

/**
 * Reset the shapes namespace
 *
 * Undoes setNamespace(), whatever options it was called with: a namespaced document is replaced
 * by a fresh parse of the complemented SVG, and the recorded namespace is forgotten along with the
 * documents namespaced for other sprite options, so that none of them is reused with a different
 * namespace. A shape that is not namespaced is not re-parsed. After a re-parse, `title` and
 * `description` reference the elements of the new document.
 */
SVGShape.prototype.resetNamespace = function() {
  if (this._namespaced) {
    this.dom = new DOMParser().parseFromString(this.svg.ready, 'text/xml');
    this._findMetadataElements();
  }

  this._namespaced = false;
  this._namespace = null;
  this._namespaceKey = '';
  this._namespaceVariants = null;
};

/**
 * Replace ID and class references
 *
 * Only `url()` references to a fragment whose ID is in the substitution table are rewritten (as
 * `url(#new-id)`, without quotes or whitespace); any other `url()` is left as it is. The function
 * name is matched case-insensitively, like CSS does.
 *
 * With `selectors`, the string is a stylesheet: the `url()` references and the selectors are replaced
 * by _replaceIdAndClassnameReferencesInCssSelectors(), which only considers real URL tokens. Without,
 * the string is a presentation attribute value, where `url(` must not continue an identifier and must
 * not have whitespace before its parenthesis.
 *
 * @param {string} str                  String
 * @param {object} substIds             ID substitutions
 * @param {object} substClassnames      Class name substitutions
 * @param {boolean} selectors           Substitute CSS selectors
 * @returns {string}                    String with replaced ID and class name references
 */
SVGShape.prototype._replaceIdAndClassnameReferences = function(str, substIds, substClassnames, selectors) {
  if (selectors) {
    return this._replaceIdAndClassnameReferencesInCssSelectors(str, substIds, substClassnames);
  }

  // If ID replacement is to be applied: Replace url()-style ID references
  if (substIds === null) {
    return str;
  }

  return str.replaceAll(ATTRIBUTE_URL_REFERENCES, (match, id) => {
    return Object.hasOwn(substIds, id) ? `url(#${substIds[id]})` : match;
  });
};

/**
 * Replace ID and class references in CSS selectors
 *
 * The stylesheet is parsed with css-tree, which never gives up on invalid CSS but turns the parts it
 * can't make sense of into raw text. The ID and class selectors whose name is in the substitution
 * tables are replaced at their positions in the original text, so that everything else (comments,
 * at-rules, declarations, formatting, unparsable parts) is kept as it is. Selector names are compared
 * unescaped (`.a\:b` matches the class `a:b`) and written as escaped identifiers where necessary.
 *
 * With ID substitutions, `url()` references to substituted IDs are replaced as well (see
 * collectCssUrlReplacements()), in the same go, from a single tokenization of the whole text.
 *
 * @param {string} str                  Original CSS text
 * @param {object} substIds             ID substitutions (`#id` => new ID), or null
 * @param {object} substClassnames      Class name substitutions (`.class` => new class name), or null
 * @returns {string}                    Substituted CSS text
 */
SVGShape.prototype._replaceIdAndClassnameReferencesInCssSelectors = function(str, substIds, substClassnames) {
  if (substIds === null && substClassnames === null) {
    return str;
  }

  // URL tokens are found in declarations and at-rule preludes, never within a selector token
  const replacements = substIds === null ? [] : collectCssUrlReplacements(str, substIds);

  // Nested rules css-tree leaves as raw text (see _collectCssSelectorReplacements()) are parsed in turn
  const pending = [{ css: str, offset: 0, depth: 0 }];
  while (pending.length) {
    const { css, offset, depth } = pending.pop();
    this._collectCssSelectorReplacements(css, offset, depth, substIds, substClassnames, replacements, pending);
  }

  // Replaced tokens never overlap: splice the replacements into the original text in order
  return spliceReplacements(str, replacements);
};

/**
 * Collect the replacements of ID and class selectors within a piece of CSS text
 *
 * css-tree only parses nested style rules that start with `&` and keeps any other nested rule (like
 * `.a { .b { … } }` or a style rule within an at-rule nested in a style rule) as raw text. Raw block
 * contents with a `{` are therefore queued to be parsed as rules on their own, down to a nesting depth
 * of MAX_RAW_CSS_NESTING (deeper raw text is left as it is). Being part of a block, they are always
 * shorter than the text they're found in.
 *
 * css-tree recovers from syntax errors on its own. Should parsing or walking fail anyway (with a syntax
 * error, or a stack overflow on extremely deeply nested input), the CSS text is left as it is.
 *
 * @param {string} css                  CSS text
 * @param {number} offset               Offset of the CSS text within the whole stylesheet
 * @param {number} depth                Number of raw nesting levels the CSS text is found in
 * @param {object} substIds             ID substitutions, or null
 * @param {object} substClassnames      Class name substitutions, or null
 * @param {Array} replacements          Replacements (`{start, end, text}`, offsets within the whole stylesheet)
 * @param {Array} pending               Raw pieces of CSS text (`{css, offset, depth}`) still to be processed
 */
SVGShape.prototype._collectCssSelectorReplacements = function(css, offset, depth, substIds, substClassnames, replacements, pending) {
  const found = [];
  const nested = [];

  const substitute = (node, prefix, table) => {
    const name = cssIdent.decode(node.name);
    if (table !== null && `${prefix}${name}` in table && table[`${prefix}${name}`] !== name) {
      found.push({ start: node.loc.start.offset, end: node.loc.end.offset, text: prefix + cssIdent.encode(table[`${prefix}${name}`]) });
    }
  };

  try {
    // Declaration values aren't of interest: leave them unparsed
    walkCss(parseCss(css, { positions: true, parseValue: false, offset }), {
      enter(node) {
        switch (node.type) {
          case 'Declaration': {
            return this.skip;
          }

          case 'IdSelector': {
            substitute(node, '#', substIds);
            break;
          }

          case 'ClassSelector': {
            substitute(node, '.', substClassnames);
            break;
          }

          case 'Block': {
            if (depth < MAX_RAW_CSS_NESTING) {
              node.children.forEach(child => {
                if (child.type === 'Raw' && child.value.includes('{')) {
                  nested.push({ css: child.value, offset: child.loc.start.offset, depth: depth + 1 });
                }
              });
            }

            break;
          }

          default: {
            break;
          }
        }
      }
    });
  } catch (error) {
    // css-tree's errors are SyntaxError instances
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return;
    }

    throw error;
  }

  // (No spreading: there may be more replacements than a call takes arguments)
  for (const replacement of found) {
    replacements.push(replacement);
  }

  for (const piece of nested) {
    pending.push(piece);
  }
};

/**
 * Create distribute to several copies (if configured)
 *
 * @returns {Array}              Displaced copies
 */
SVGShape.prototype.distribute = function() {
  const copies = [];
  const alignments = [...this.align];
  const align = alignments.shift();
  const { base } = this;
  this.base = format(align[0], this.base);
  this.id = this.base + (this.state ? this.config.id.pseudo + this.state : '');
  this.align = align[1];
  copies.push(this);

  // Run through all remaining alignments
  for (const alignment of alignments) {
    const copy = merge(new SVGShape(this.source, this.spriter), this);
    copy.base = format(alignment[0], base);
    copy.id = copy.base + (this.state ? this.config.id.pseudo + this.state : '');
    copy.align = alignment[1];
    copy.master = this;
    copies.push(copy);
  }

  this.copies = alignments.length;
  return copies;
};

/**
 * Module export (constructor wrapper)
 *
 * @param {File} file                   Vinyl file
 * @param {SVGSpriter} spriter          Spriter instance
 * @returns {SVGShape}                  SVGShape instance
 */
export default function(file, spriter) {
  return new SVGShape(file, spriter);
};
