/**
 * Type tests for `SVGShape`, as handed to custom transforms and sort callbacks.
 *
 * Covers acceptance criterion 10 (members of `SVGShape`) and the callback side of
 * criterion 5 (`shape`, `spriter` and `callback` inside a custom transform).
 */

import File from 'vinyl';
import svgSprite from 'jk-svg-sprite';
import type { SVGShape, SVGSpriter } from 'jk-svg-sprite';
import type { Element } from '@xmldom/xmldom';
import type { Equal, Expect } from './helpers.js';

declare const shape: SVGShape;

/* -------------------------------------------------------------------------- */
/* Criterion 5: parameters inside a custom transform                           */
/* -------------------------------------------------------------------------- */

svgSprite({
  shape: {
    transform: [
      // Bare callback
      (bareShape, bareSpriter, bareCallback) => {
        type _Shape = Expect<Equal<typeof bareShape, SVGShape>>;
        type _Spriter = Expect<Equal<typeof bareSpriter, SVGSpriter>>;
        bareCallback();
        bareCallback(null);
        bareCallback(new Error('x'));
        // @ts-expect-error a string is not an Error
        bareCallback('x');
      },
      // `{custom: callback}`
      { custom: (customShape, customSpriter, customCallback) => {
        type _Shape = Expect<Equal<typeof customShape, SVGShape>>;
        type _Spriter = Expect<Equal<typeof customSpriter, SVGSpriter>>;
        customCallback();
        customCallback(null);
        customCallback(new Error('x'));
        // @ts-expect-error a string is not an Error
        customCallback('x');
      } }
    ],
    // The sort callback gets two shapes
    sort: (a, b) => {
      type _A = Expect<Equal<typeof a, SVGShape>>;
      type _B = Expect<Equal<typeof b, SVGShape>>;
      return a.id < b.id ? -1 : 1;
    }
  }
});

// A callback that returns a value other than void is still accepted, one with a wrong arity is not
svgSprite({
  shape: {
    transform: [
      // @ts-expect-error a callback with four required parameters cannot be called with three
      (_a: SVGShape, _b: SVGSpriter, _c: (error?: Error | null) => void, _d: string) => undefined
    ]
  }
});

/* -------------------------------------------------------------------------- */
/* Criterion 10: SVGShape members                                              */
/* -------------------------------------------------------------------------- */

// getSVG
export const svgString = shape.getSVG(false);
export const svgInline = shape.getSVG(true, root => {
  type _Root = Expect<Equal<typeof root, Element>>;
  root.setAttribute('class', 'x');
  root.setAttribute('width', '10');
}, true);
export const svgWithTransform = shape.getSVG(true, root => root.setAttribute('x', '0'));
export type _SvgString = Expect<Equal<typeof svgString, string>>;
export type _SvgInline = Expect<Equal<typeof svgInline, string>>;
export type _SvgWithTransform = Expect<Equal<typeof svgWithTransform, string>>;

// @ts-expect-error `inline` is required
shape.getSVG();
// @ts-expect-error `inline` must be a boolean
shape.getSVG('yes');
// @ts-expect-error rootTransform must be a boolean
shape.getSVG(true, undefined, 'yes');

// setSVG and setDimensions are chainable
export const afterSetSVG = shape.setSVG('<svg/>');
export const afterSetDimensions = shape.setDimensions(10, 20);
export const afterBoth = shape.setSVG('<svg/>').setDimensions('10', '20').setSVG('<svg/>');
export type _AfterSetSVG = Expect<Equal<typeof afterSetSVG, SVGShape>>;
export type _AfterSetDimensions = Expect<Equal<typeof afterSetDimensions, SVGShape>>;
export type _AfterBoth = Expect<Equal<typeof afterBoth, SVGShape>>;

// @ts-expect-error setSVG needs a string
shape.setSVG(1);
// @ts-expect-error setDimensions needs two values
shape.setDimensions(10);

// getDimensions
export const dimensions = shape.getDimensions();
export type _Dimensions = Expect<Equal<typeof dimensions, { width: number | false; height: number | false }>>;

// getViewbox, both setViewbox overloads
export const viewbox = shape.getViewbox();
export const viewboxWithSize = shape.getViewbox(10, 20);
export const setFromArray = shape.setViewbox([0, 0, 10, 10]);
export const setFromNumbers = shape.setViewbox(0, 0, 10, 10);
export type _Viewbox = Expect<Equal<typeof viewbox, number[]>>;
export type _ViewboxWithSize = Expect<Equal<typeof viewboxWithSize, number[]>>;
export type _SetFromArray = Expect<Equal<typeof setFromArray, number[]>>;
export type _SetFromNumbers = Expect<Equal<typeof setFromNumbers, number[]>>;

// @ts-expect-error three numbers match neither overload
shape.setViewbox(0, 0, 10);
// @ts-expect-error an array of strings is not a view box
shape.setViewbox(['0']);

// setNamespace, resetNamespace, distribute, complement
export const nsReturn = shape.setNamespace('a');
export const resetReturn = shape.resetNamespace();
export const copies = shape.distribute();
export type _NsReturn = Expect<Equal<typeof nsReturn, void>>;
export type _ResetReturn = Expect<Equal<typeof resetReturn, void>>;
export type _Copies = Expect<Equal<typeof copies, SVGShape[]>>;

// @ts-expect-error setNamespace needs the namespace
shape.setNamespace();
// @ts-expect-error the namespace is a string
shape.setNamespace(1);

// setNamespace takes the options of a sprite (e.g. the `svg` options of a mode) as an optional second argument
export const nsDefault = shape.setNamespace('a');
export const nsOverride = shape.setNamespace('a', { namespaceIDs: false, namespaceIDPrefix: 'x' });
export const nsClassnames = shape.setNamespace('a', { namespaceClassnames: true });
export const nsEmpty = shape.setNamespace('a', {});
export type _NsOverride = Expect<Equal<typeof nsOverride, void>>;

// @ts-expect-error namespaceIDs is a boolean
shape.setNamespace('a', { namespaceIDs: 'no' });
// @ts-expect-error namespaceIDPrefix is a string
shape.setNamespace('a', { namespaceIDPrefix: 1 });
// @ts-expect-error unknown option
shape.setNamespace('a', { unknownOption: true });
// @ts-expect-error only the namespacing options are taken, not any other svg option
shape.setNamespace('a', { precision: 2 });
// @ts-expect-error the options are an object
shape.setNamespace('a', true);

shape.complement((error, complemented) => {
  type _Error = Expect<Equal<typeof error, Error | null>>;
  type _Shape = Expect<Equal<typeof complemented, SVGShape>>;
});

// Properties
export type _Id = Expect<Equal<typeof shape.id, string>>;
export type _Base = Expect<Equal<typeof shape.base, string>>;
export type _Name = Expect<Equal<typeof shape.name, string>>;
export type _State = Expect<Equal<typeof shape.state, string | null>>;
export type _Master = Expect<Equal<typeof shape.master, SVGShape | null>>;
export type _Copies2 = Expect<Equal<typeof shape.copies, number>>;
export type _Width = Expect<Equal<typeof shape.width, number | false>>;
export type _Height = Expect<Equal<typeof shape.height, number | false>>;
export type _ViewBox = Expect<Equal<typeof shape.viewBox, number[] | false>>;
export type _Source = Expect<Equal<typeof shape.source, File>>;
export type _Spriter = Expect<Equal<typeof shape.spriter, SVGSpriter>>;
export type _Svg = Expect<Equal<typeof shape.svg, { current: string; ready: string | null }>>;
export type _Title = Expect<Equal<typeof shape.title, Element | null>>;
export type _Description = Expect<Equal<typeof shape.description, Element | null>>;
export type _XmlDeclaration = Expect<Equal<typeof shape.xmlDeclaration, string>>;
export type _DoctypeDeclaration = Expect<Equal<typeof shape.doctypeDeclaration, string>>;
export type _DefaultNs = Expect<Equal<typeof shape.DEFAULT_SVG_NAMESPACE, string>>;
export type _XlinkNs = Expect<Equal<typeof shape.XLINK_NAMESPACE, string>>;
export type _ToString = Expect<Equal<ReturnType<typeof shape.toString>, string>>;

// The namespace constants are read-only
// @ts-expect-error read-only property
shape.DEFAULT_SVG_NAMESPACE = 'x';

// Configuration of the shape (defaults applied)
export type _ConfigIdSeparator = Expect<Equal<typeof shape.config.id.separator, string>>;
export type _ConfigMaxWidth = Expect<Equal<typeof shape.config.dimension.maxWidth, number>>;
export type _ConfigBox = Expect<Equal<typeof shape.config.spacing.box, 'content' | 'padding' | 'icon'>>;
export type _ConfigPaddingTop = Expect<Equal<typeof shape.config.spacing.padding.top, number>>;
export type _ConfigGenerator = Expect<Equal<ReturnType<typeof shape.config.id.generator>, string>>;

// The DOM is usable: `documentElement` comes from @xmldom/xmldom and is nullable there
export const rootTag: string = shape.dom.documentElement!.tagName;
export const rootViewBox: string | null = shape.dom.documentElement!.getAttribute('viewBox');
export const rootOrNull: Element | null = shape.dom.documentElement;
export const children = shape.dom.documentElement?.childNodes.length;

// Underscore-prefixed members are internal and not on the type
// @ts-expect-error `_initSVG` is private
shape._initSVG();
// @ts-expect-error `_getSpriteSVG` is internal
shape._getSpriteSVG({}, true);
// @ts-expect-error `_precision` is private
export const precision = shape._precision;
// @ts-expect-error `_namespaced` is private
export const namespaced = shape._namespaced;

// The resolved timeout of the transforms is always a number (whole milliseconds, `0` if disabled)
export type _ConfigTransformTimeout = Expect<Equal<typeof shape.config.transformTimeout, number>>;
