/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import * as async from '../utils/async.js';
import { merge } from '../utils/index.js';
import mustache from 'mustache';
import File from 'vinyl';
import { isObject } from '../utils/index.js';
import ArgumentError from '../errors/argument-error.js';

/**
 * Absolute path to the package root, used to resolve the bundled `tmpl`
 * templates. Replaces `__dirname`, which does not exist in ESM.
 *
 * @type {string}
 */
const PACKAGE_ROOT = path.dirname(path.dirname(path.dirname(import.meta.dirname)));

/**
 * ECMAScript identifier (the `ts` templates insert the export names unescaped)
 *
 * @type {RegExp}
 */
const TS_IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

/**
 * Reserved words that cannot name an exported const or type
 *
 * @type {Set<string>}
 */
const TS_RESERVED_WORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'let', 'static', 'yield', 'await', 'implements', 'interface', 'package', 'private',
  'protected', 'public'
]);

/**
 * Check the export names of the `ts` format (the `tsIdsName` and `tsTypeName` variables)
 *
 * `undefined`, `null` and `''` select the template's default name.
 *
 * @param {object} data             Template data
 * @throws {ArgumentError}          If a name is not a valid TypeScript identifier
 */
const validateTsNames = data => {
  for (const name of ['tsIdsName', 'tsTypeName']) {
    const value = data[name];

    if (value === undefined || value === null || value === '') {
      continue;
    }

    if (typeof value === 'string' && TS_IDENTIFIER.test(value) && !TS_RESERVED_WORDS.has(value)) {
      continue;
    }

    let description;

    if (typeof value === 'string') {
      description = JSON.stringify(value);
    } else if (typeof value === 'function') {
      description = 'a function';
    } else if (Array.isArray(value)) {
      description = 'an array';
    } else if (isObject(value)) {
      description = 'an object';
    } else {
      description = String(value);
    }

    throw new ArgumentError(`variables.${name} must be a valid TypeScript identifier, got ${description}`);
  }
};

/**
 * Sprite base class
 *
 * @param {SVGSpriter} spriter      SVG spriter
 * @param {object} config           Configuration
 * @param {object} data             Base data
 * @param {string} key              Mode key
 */
function SVGSpriteBase(spriter, config, data, key) {
  this._spriter = spriter;
  this.config = config;
  this.key = key || this.mode;
  this.data = data;
  this.data.mode = this.mode;
  this.data.key = this.key;

  // Resolve file paths
  this.config.dest = path.resolve(this._spriter.config.dest, this.config.dest);

  if ('sprite' in this.config) {
    const spritePath = path.dirname(this.config.sprite);
    let spriteName = path.basename(this.config.sprite) || 'sprite';

    if (!spriteName.includes('.')) {
      spriteName += '.svg';
    }

    this.config.sprite = path.resolve(this.config.dest, path.join(spritePath, spriteName));
  }

  // Prepare the rendering configurations
  if ('render' in this.config && isObject(this.config.render)) {
    for (const [extension, value] of Object.entries(this.config.render)) {
      const folder = PACKAGE_ROOT;
      const file = path.join('tmpl', this.tmpl, `sprite.${extension}`);
      const renderConfig = {
        template: path.resolve(folder, file),
        dest: path.join(this.config.dest, `sprite.${extension}`)
      };

      if (isObject(value)) {
        if ('template' in value) {
          renderConfig.template = path.resolve(process.cwd(), value.template);
        }

        if ('dest' in value) {
          renderConfig.dest = path.resolve(this.config.dest, value.dest);
          if (!new RegExp(`\\.${extension}$`, 'i').test(renderConfig.dest)) {
            renderConfig.dest += `.${extension}`;
          }
        }
      } else if (value !== true) {
        delete this.config.render[extension];
        continue;
      }

      this.config.render[extension] = renderConfig;
    }

    // The `ts` templates use these variables as the names of the exports
    if ('ts' in this.config.render) {
      validateTsNames(this.data);
    }

    this._cssDest = 'css' in this.config.render ? path.dirname(this.config.render.css.dest) : this.config.dest;
  } else {
    this._cssDest = this.config.dest;
  }

  // Cache busting
  this.config.bust = Boolean(this.config.bust);

  // Prepare the CSS prefix
  this.config.prefix = this.config.prefix.trim();
  if (!/%s/g.test(this.config.prefix.split('%%').join(''))) {
    this.config.prefix += '%s';
  }

  // Refine the base data
  this.data = merge(this.data, this._initData({
    padding: this._spriter.config.shape.spacing.padding,
    sprite: path.relative(this._cssDest, this.config.sprite).split(path.sep).join('/')
  }));

  this._init();
}

/**
 * Prototype
 *
 * @type {object}
 */
SVGSpriteBase.prototype = {
  MODE_CSS: 'css',
  MODE_DEFS: 'defs',
  MODE_SYMBOL: 'symbol',
  MODE_STACK: 'stack',
  MODE_VIEW: 'view',

  tmpl: 'common'
};

/**
 * Extended data initialization
 *
 * @param {object} data             Data
 * @returns {object}                Extended data
 */
SVGSpriteBase.prototype._initData = function(data) {
  // If the HTML example should be rendered
  if (this.config.example) {
    const folder = PACKAGE_ROOT;
    const file = path.join('tmpl', this.mode, 'sprite.html');
    let renderConfig = {
      template: path.resolve(folder, file),
      dest: path.join(this.config.dest, `sprite.${this.key}.html`)
    };

    if (isObject(this.config.example)) {
      if ('template' in this.config.example) {
        renderConfig.template = path.resolve(process.cwd(), this.config.example.template);
      }

      if ('dest' in this.config.example) {
        renderConfig.dest = path.resolve(this.config.dest, this.config.example.dest);
      }
    } else if (this.config.example !== true) {
      renderConfig = false; // todo: fix bug with this branch on line 142 (boolean has no "dest" property)
    }

    this.config.example = renderConfig;
    data.example = path.relative(path.dirname(renderConfig.dest), this.config.sprite).split(path.sep).join('/');
  }

  this._spriter.debug('Created «%s» sprite instance («%s» mode)', this.key, this.mode);

  return data;
};

/**
 * Layout the sprite
 *
 * @param {Array} files             Files
 * @param {Function} cb             Callback
 * @returns {void}
 */
SVGSpriteBase.prototype.layout = function(files, cb) {
  cb(null);
};

/**
 * Build the configured CSS resources
 *
 * @param {Array} files             Files
 * @param {Function} cb             Callback
 * @returns {void}
 */
SVGSpriteBase.prototype._buildCSSResources = function(files, cb) {
  const createResourceTask = (renderConfig, data, spriter, ext) => {
    return _cb => {
      const out = mustache.render(fs.readFileSync(renderConfig.template, 'utf8'), data);
      if (out.length) {
        files[ext] = new File({
          base: spriter.config.dest,
          path: renderConfig.dest,
          contents: Buffer.from(out)
        });
        spriter.verbose('Created «%s» stylesheet resource', ext);
      }

      _cb(null);
    };
  };

  const tasks = [];

  if (this.config.render) {
    for (const [extension, value] of Object.entries(this.config.render)) {
      tasks.push(createResourceTask(value, this.data, this._spriter, extension));
    }
  }

  async.parallelLimit(tasks, this._spriter._limit, cb);
};

/**
 * Build the HTML example (non-CSS modes)
 *
 * @param {Array} files             Files
 * @param {Function} cb             Callback
 * @returns {void}
 */
SVGSpriteBase.prototype._buildHTMLExample = function(files, cb) {
  if (this.config.example) {
    const out = mustache.render(fs.readFileSync(this.config.example.template, 'utf8'), this.data);
    if (out.length) {
      files.example = new File({
        base: this._spriter.config.dest,
        path: this.config.example.dest,
        contents: Buffer.from(out)
      });
      this._spriter.verbose('Created «%s» HTML example file', this.key);
    }
  }

  cb(null, this.data);
};

/**
 * Return a coordinate (number) with 'px' appended if non-zero
 *
 * @param {number} number           Coordinate (number)
 * @param {string} unit             Unit
 * @returns {string}                Coordinate (number) with unit appended
 */
SVGSpriteBase.prototype._addUnit = function(number, unit) {
  return number + (number !== 0 ? unit : '');
};

/**
 * Evaluate and return a declaration value
 *
 * @param {any} global              Global declaration setting
 * @param {string} local            Local declaration value
 * @returns {string}                Evaluated declaration value
 */
SVGSpriteBase.prototype.declaration = function(global, local) {
  if (global === true) {
    return local || '';
  }

  return String(global || '').trim();
};

/**
 * Add cache busting
 *
 * @param {SVGSprite} svg           SVG sprite
 * @returns {string}                Sprite path
 */
SVGSpriteBase.prototype._addCacheBusting = function(svg) {
  if (!this.config.bust) {
    return this.config.sprite;
  }

  const hash = crypto.createHash('md5')
    .update(svg.toString(), 'utf8')
    .digest('hex')
    .substr(0, 8);
  const extension = path.extname(this.config.sprite);
  const filename = `${path.basename(this.config.sprite, extension)}-${hash}${extension}`;
  const spriteFullPath = path.join(path.dirname(this.config.sprite), filename);

  this.data.sprite = path.relative(this._cssDest, spriteFullPath).split(path.sep).join('/');

  if (this.config.example) {
    this.data.example = path.relative(path.dirname(this.config.example.dest), spriteFullPath).split(path.sep).join('/');
  }

  return spriteFullPath;
};

/**
 * Module export
 */
export default SVGSpriteBase;
