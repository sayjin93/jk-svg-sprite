/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import fs from 'node:fs';
import path from 'node:path';
// js-yaml 5 is ESM and exposes no default export
import { load as loadYaml } from 'js-yaml';
import { createLogger } from './utils/logger.js';
import { isFunction, isObject, isPlainObject, isString } from './utils/index.js';
import ArgumentError from './errors/argument-error.js';

/**
 * Sprite types
 *
 * @type {Set<string>}
 */
const spriteTypes = new Set(['css', 'view', 'defs', 'symbol', 'stack']);

/**
 * List of default shape transformations
 *
 * @type {Array}
 */
const defaultShapeTransform = ['svgo'];

/**
 * Default time in milliseconds a single shape transform may take to call back
 *
 * @type {number}
 */
const defaultShapeTransformTimeout = 30000;

/**
 * Longest delay `setTimeout()` supports; Node replaces longer ones with 1 ms
 *
 * @type {number}
 */
const maxTimeout = 2147483647;

/**
 * Default SVG configuration
 *
 * @type {object}
 */
const defaultSVGConfig = {
  /**
   * Add a DOCTYPE declaration to SVG documents
   *
   * @type {boolean}
   */
  doctypeDeclaration: true,
  /**
   * Add an XML declaration to SVG documents
   *
   * @type {boolean}
   */
  xmlDeclaration: true,
  /**
   * Namespace IDs in SVG documents to avoid ID clashes
   *
   * @type {boolean}
   */
  namespaceIDs: true,
  /**
   * Prefix the usual alphabetical Namespace IDs with a custom string
   *
   * @type {string}
   */
  namespaceIDPrefix: '',
  /**
   * Namespace CSS class names in SVG documents to avoid CSS clashes
   *
   * @type {boolean}
   */
  namespaceClassnames: true,
  /**
   * Add width and height attributes to the sprite SVG
   *
   * @type {boolean}
   */
  dimensionAttributes: true,
  /**
   * Additional root attributes for the outermost <svg> element
   *
   * @type {object}
   */
  rootAttributes: {},
  /**
   * Floating point precision for CSS positioning values
   *
   * @type {number}
   */
  precision: -1
};

/**
 * Duck-typing check for a logger instance.
 *
 * Deliberately unchanged from upstream so that a `winston` logger supplied by
 * the host application is still recognised and used as-is — only the *default*
 * logger changed. The built-in {@link Logger} satisfies the same shape.
 *
 * @param {any} logger  probable logger
 * @returns {boolean}   result
 */
const isLoggerLike = logger => {
  return (
    isObject(logger) &&
        logger.level !== undefined &&
        Array.isArray(logger.transports) &&
        isFunction(logger.log)
  );
};

/**
 * Describe a value read from a YAML file for an error message
 *
 * @param {any} value       Value
 * @returns {string}        Description
 */
const describeYamlValue = value => {
  if (Array.isArray(value)) {
    return 'a list';
  }

  if (value instanceof Date) {
    return `a date (${value.toISOString()})`;
  }

  if (isPlainObject(value)) {
    return 'a mapping';
  }

  return typeof value === 'string' ? JSON.stringify(value) : String(value);
};

/**
 * Normalise a shape key of a meta data or alignment file
 *
 * Strips a `.svg` extension and normalises the path (with the platform's separator, as in the
 * local file path of a shape), so that `icon.svg`, `./icon` and `icon` are the same key.
 *
 * @param {string} key      Shape ID or local file path
 * @returns {string}        Normalised key
 */
const normaliseShapeKey = key => path.join(path.dirname(key), path.basename(key, '.svg'));

export default class SVGSpriterConfig {
  /**
   * SVGSpriter configuration
   *
   * @param {object} config                 Configuration
   */
  constructor(config = {}) {
    // Logging
    this.log = this._setupLogger(config);

    this.log.debug('Started logging');
    this.dest = path.resolve(config.dest || '.');

    this.log.debug('Prepared general options');
    this.shape = 'shape' in config ? { ...config.shape } : {};

    // Parse meta data (if configured)
    this.shape.meta = this._getMetaData();

    // Parse alignment data (if configured)
    this.shape.align = this._getAlignmentData();

    // Register a sorting callback for shape names
    if (!('sort' in this.shape) || !isFunction(this.shape.sort)) {
      this.shape.sort = (shape1, shape2) => shape1.id === shape2.id ? 0 : (shape1.id > shape2.id ? 1 : -1);
    }

    this._prepareShape();
    this.log.debug('Prepared `shape` options');

    this.svg = this._prepareSVG(config);
    this.log.debug('Prepared `svg` options');

    this.mode = this.filter(config.mode);
    this.log.debug('Prepared `mode` options');

    this.variables = { ...config.variables };
    this.log.debug('Prepared `variables` options');
    this.log.verbose('Initialized spriter configuration');
  }

  /**
   * Pick out the relevant mode options out of a configuration object
   *
   * @param {object} config                 Configuration object
   * @returns {object}                      Mode relevant options
   */
  filter(config = {}) {
    const filtered = {};

    for (const [mode, value] of Object.entries(config)) {
      let configMode = null;

      if (isPlainObject(value)) {
        configMode = value;
      } else if (value === true) {
        configMode = {};
      }

      if (configMode !== null && spriteTypes.has(configMode.mode || mode)) {
        // A copy: the caller's mode object must not be modified
        filtered[mode] = { ...configMode, mode: configMode.mode || mode };

        // A per-mode `svg.transform` accepts the same forms as the global one
        if (isPlainObject(configMode.svg) && 'transform' in configMode.svg) {
          filtered[mode].svg = {
            ...configMode.svg,
            transform: this._prepareAndProcessTransforms(configMode.svg)
          };
        }
      }
    }

    return filtered;
  }

  /**
   * Set up logger
   *
   * @param {object} config                 Configuration object
   * @returns {object} Logger instance
   */
  _setupLogger(config) {
    let log = '';

    if ('log' in config) {
      if (isLoggerLike(config.log)) {
        log = config.log;
      } else if (isString(config.log) && ['info', 'verbose', 'debug'].includes(config.log)) {
        log = config.log;
      } else if (config.log) {
        log = 'info';
      }
    }

    if (isLoggerLike(log)) {
      return log;
    }

    return createLogger({
      level: log || 'info',
      silent: !log.length
    });
  }

  /**
   * Creating meta data
   *
   * @returns {object} updated meta data
   * @private
   */
  _getMetaData() {
    if (!('meta' in this.shape && !isPlainObject(this.shape.meta)) || !isString(this.shape.meta)) {
      return {};
    }

    const meta = this._loadYamlFile('meta');

    if (meta === null) {
      return {};
    }

    const result = {};

    for (const [m, value] of Object.entries(meta)) {
      if (isPlainObject(value)) {
        const { title, description } = value;
        result[normaliseShapeKey(m)] = { title, description };
      }
    }

    this.log.debug('Processed meta data file "%s"', path.basename(path.resolve(String(this.shape.meta))));

    return result;
  }

  /**
   * Read the YAML file a `shape` option (`meta` or `align`) points to
   *
   * A path that is not a file (or a link to one) and an empty file yield `null`.
   *
   * @param {string} option                 Option name within `shape`
   * @returns {object|null}                 Mapping read from the file, or `null`
   * @throws {ArgumentError}                If the file cannot be read or does not hold a mapping
   * @private
   */
  _loadYamlFile(option) {
    const given = String(this.shape[option]);
    const prefix = `shape.${option} "${given}": `;
    let file = path.resolve(given);
    let contents;

    try {
      let stat = fs.lstatSync(file);

      if (!stat) {
        return null;
      }

      if (stat.isSymbolicLink()) {
        file = fs.readlinkSync(file);
        stat = fs.statSync(file);
      }

      contents = stat.isFile() ? fs.readFileSync(file, 'utf8') : null;
    } catch (error) {
      throw new ArgumentError(`${prefix}${error?.message ?? String(error)}`, { cause: error });
    }

    // An empty file, or one holding nothing but blank lines and comments (js-yaml rejects those)
    if (!contents || String(contents).split(/\r?\n/).every(line => !line.trim() || line.trim().startsWith('#'))) {
      return null;
    }

    let data;

    try {
      data = loadYaml(contents);
    } catch (error) {
      throw new ArgumentError(`${prefix}${error?.message ?? String(error)}`, { cause: error });
    }

    // An empty document (`~`, `null`)
    if (data === null || data === undefined) {
      return null;
    }

    if (!isPlainObject(data)) {
      throw new ArgumentError(`${prefix}expected a mapping of shape IDs or paths, got ${describeYamlValue(data)}`);
    }

    return data;
  }

  /**
   * Create alignment data
   *
   * @returns {object} updated align data
   * @private
   */
  _getAlignmentData() {
    const alignmentData = { '*': { '%s': 0 } };

    if (!('align' in this.shape && !isPlainObject(this.shape.align)) || !isString(this.shape.align)) {
      return alignmentData;
    }

    const align = this._loadYamlFile('align');

    if (align === null) {
      return alignmentData;
    }

    const prefix = `shape.align "${String(this.shape.align)}": `;

    for (const [key, value] of Object.entries(align)) {
      // Entries that are no (or an empty) mapping are ignored
      if (!isPlainObject(value) || !Object.keys(value).length) {
        continue;
      }

      // Keyed like the meta data, so that `icon.svg` and `icon` are the same shape
      const file = normaliseShapeKey(key);
      alignmentData[file] = alignmentData[file] || {};

      for (const [tmpl, tmplValue] of Object.entries(value)) {
        // Numeric strings (`"0.5"`) count as numbers
        const number = typeof tmplValue === 'string' && tmplValue.trim() !== '' ? Number(tmplValue) : tmplValue;

        if (typeof number !== 'number' || !Number.isFinite(number)) {
          const hint = tmpl === 'title' || tmpl === 'description' ? ' (this looks like a shape.meta file)' : '';
          throw new ArgumentError(`${prefix}"${key}" > "${tmpl}" must be a number between 0 and 1, got ${describeYamlValue(tmplValue)}${hint}`);
        }

        const template = tmpl.length ? (tmpl.includes('%s') ? tmpl : `%s${tmpl}`) : '%s';
        alignmentData[file][template] = Math.max(0, Math.min(1, number));
      }
    }

    this.log.debug('Processed alignment data file "%s"', path.basename(path.resolve(String(this.shape.align))));

    return alignmentData;
  }

  /**
   * Prepare shape
   *
   * @private
   */
  _prepareShape() {
    // Intermediate SVG destination
    this.shape.dest = 'dest' in this.shape ? String(this.shape.dest).trim() : '';
    this.shape.dest = this.shape.dest.length ? path.resolve(this.dest, this.shape.dest) : null;

    // Expand spacing options to arrays
    this.shape.spacing = this._setupSpacing();

    this.shape.transform = this._prepareShapeTransform();
    this.shape.transformTimeout = this._prepareShapeTransformTimeout();
  }

  /**
   * Prepare the shape transform timeout
   *
   * Whole milliseconds; anything that is not a positive number (`0`, negative, `false`,
   * unparsable) disables the timeout and yields `0`.
   *
   * @returns {number} timeout in milliseconds, or `0` for none
   * @private
   */
  _prepareShapeTransformTimeout() {
    const value = this.shape.transformTimeout;

    if (value === undefined) {
      return defaultShapeTransformTimeout;
    }

    // Numbers and numeric strings only (`true` would otherwise become 1 ms). `Number.parseInt()`
    // would read `1e3` or the number `1e21` (from its string form) as 1.
    const timeout = typeof value === 'number' || isString(value) ? Math.trunc(Number(value)) : 0;

    return timeout > 0 ? Math.min(timeout, maxTimeout) : 0;
  }

  /**
   * Set up spacing
   *
   * @returns {object} updated spacing
   * @private
   */
  _setupSpacing() {
    // A copy: the padding gets expanded below, and the caller's object must not be modified
    this.shape.spacing = 'spacing' in this.shape ? { ...this.shape.spacing } : {};

    // TODO
    ['padding'].forEach(function(property) {
      let spacing;

      if (!Array.isArray(this.spacing[property])) {
        spacing = Math.max(0, Number.parseInt(this.spacing[property] || 0, 10));
        this.spacing[property] = {
          top: spacing, right: spacing, bottom: spacing, left: spacing
        };
      } else {
        spacing = this.spacing[property].map(n => Math.max(0, n));
        switch (spacing.length) {
          case 1: {
            spacing = {
              top: spacing[0], right: spacing[0], bottom: spacing[0], left: spacing[0]
            };
            break;
          }

          case 2: {
            spacing = {
              top: spacing[0], right: spacing[1], bottom: spacing[0], left: spacing[1]
            };
            break;
          }

          case 3: {
            spacing = {
              top: spacing[0], right: spacing[1], bottom: spacing[2], left: spacing[1]
            };
            break;
          }

          default: {
            spacing = {
              top: spacing[0], right: spacing[1], bottom: spacing[2], left: spacing[3]
            };
            break;
          }
        }

        this.spacing[property] = spacing;
      }
    }, this.shape);

    return this.shape.spacing;
  }

  /**
   * Prepare shape transforms
   *
   * @returns {Array<Array>} array of transform configurations
   * @private
   */
  _prepareShapeTransform() {
    let transforms = null;
    // Prepare shape transforms
    if ('transform' in this.shape && Array.isArray(this.shape.transform)) {
      transforms = this.shape.transform;
    }

    // Fallback: Use default transformations
    if (transforms === null) {
      transforms = defaultShapeTransform;
    }

    if (!Array.isArray(transforms)) {
      return [];
    }

    const result = [];

    for (let transform of transforms) {
      if (isString(transform)) {
        transform = {
          [transform]: true
        };
      } else if (isFunction(transform)) {
        transform = {
          custom: transform
        };
      }

      if (!isObject(transform)) {
        continue;
      }

      for (const [transformer, value] of Object.entries(transform)) {
        if (value === true) {
          result.push([transformer, {}]);
          break;
        }

        if (isObject(value) || isFunction(value)) {
          result.push([transformer, value]);
          break;
        }
      }
    }

    return result;
  }

  /**
   * Prepare svg
   *
   * @param {object} config  initial configuration
   * @returns {object}       SVG Object
   * @private
   */
  _prepareSVG(config) {
    let svg = { ...defaultSVGConfig };
    svg = 'svg' in config ? Object.assign(svg, config.svg || {}) : svg;
    svg.xmlDeclaration = svg.xmlDeclaration || false;
    svg.doctypeDeclaration = svg.doctypeDeclaration || false;
    svg.dimensionAttributes = svg.dimensionAttributes || false;
    svg.rootAttributes = svg.rootAttributes || {};
    // Anything negative or unparsable means full precision; `0` (integers) is a valid precision
    const precision = Number.parseInt(svg.precision, 10);
    // (`-0.5` parses to `-0`, which is negative as well)
    svg.precision = precision >= 0 && !Object.is(precision, -0) ? precision : -1;

    // Prepare post-processing transforms
    svg.transform = this._prepareAndProcessTransforms(svg);
    return svg;
  }

  /**
   * Prepare svg transforms
   *
   * @param {object} svg         SVG object
   * @returns {Array<Function>}  Array of svg transform functions
   * @private
   */
  _prepareAndProcessTransforms(svg) {
    if (!('transform' in svg)) {
      return [];
    }

    if (isFunction(svg.transform)) {
      return [svg.transform];
    }

    if (Array.isArray(svg.transform)) {
      return svg.transform.filter(transform => isFunction(transform));
    }

    throw new TypeError('Expected transform property to be a function or array');
  }
};
