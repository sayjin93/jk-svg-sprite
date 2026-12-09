/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import { Buffer } from 'node:buffer';
import path from 'node:path';
import events from 'node:events';
import os from 'node:os';
import { format } from 'node:util';
import File from 'vinyl';
import { isFunction, isObject, isPlainObject, merge, prettySize as pretty, trimStart, zipObject } from './core/utils/index.js';
import * as async from './core/utils/async.js';
import Config from './core/config.js';
import Queue, { SHAPE_DROPPED } from './core/queue.js';
import Layouter from './core/layouter.js';
import svgo from './core/transform/svgo.js';
import ArgumentError from './core/errors/argument-error.js';

/**
 * SVGSpriter class
 *
 * @param {object} config                Configuration
 */
function SVGSpriter(config) {
  this.config = new Config(config);
  this._queue = new Queue(this);
  this._shapes = [];
  // Instance state, not shared. The prototype also declares _namespacePow,
  // and upstream never re-initialised it per instance — so every spriter in
  // a process mutated the same array via unshift(), and a spriter created
  // after a larger one inherited its namespace width. That made shape ID
  // namespaces depend on unrelated earlier runs.
  this._namespacePow = [];
  // Master shapes in the order they first got a namespace (see _compile())
  this._namespaceOrder = [];
  this._shapeTransformers = { svgo };
  this._compileQueue = [];
  this._shapesDest = [];
  this._limit = Math.max(os.cpus().length * 2, 1);

  this.info('Using %d threads', this._limit);

  events.EventEmitter.call(this);

  this._queue.on('empty', this._compile.bind(this));
  this._queue.on('empty', this._getShapes.bind(this));
  this.on('compiled', this._compile.bind(this));
  this.info('Created spriter instance');
}

/**
 * Prototype
 *
 * @type {object}
 */
SVGSpriter.prototype = Object.create(events.EventEmitter.prototype);

/**
 * SVG shapes making up the sprites
 *
 * @type {Array}
 */
SVGSpriter.prototype._shapes = [];

/**
 * Namespace powers
 *
 * @type {Array}
 */
SVGSpriter.prototype._namespacePow = [];

/**
 * Add an SVG shape to the sprites
 *
 * @param {File | string} [file]             Vinyl file object or absolute file path
 * @param {string} [name]                    Name part of the file path
 * @param {Buffer | string} [svg]            SVG content
 * @returns {SVGSpriter}                     Self reference
 * @throws {Error}                           In case an invalid file is added
 */
SVGSpriter.prototype.add = function(file = '', name = '', svg = '') {
  // If no vinyl file object has been given
  if (!this._isVinylFile(file)) {
    file = file.trim();
    let errorMessage = null;

    // If the name part of the file path is absolute
    if (name && path.isAbsolute(name)) {
      errorMessage = format('SVGSpriter.add: "%s" is not a valid relative file name', name);
    } else {
      if (name) {
        name = trimStart(name.trim(), `${path.sep}.`);
      }

      name = name || path.basename(file);
      // TODO: Avoid Buffer -> String -> Buffer conversion of svg.
      if (Buffer.isBuffer(svg)) {
        svg = svg.toString();
      }

      svg = svg.trim();

      // Argument validation
      if (arguments.length < 3) {
        errorMessage = 'SVGSpriter.add: You must provide 3 arguments';
      } else if (!file.length) {
        errorMessage = format('SVGSpriter.add: "%s" is not a valid absolute file name', file);
      } else if (!name.length) {
        errorMessage = format('SVGSpriter.add: "%s" is not a valid relative file name', name);
      } else if (!svg.length) {
        errorMessage = 'SVGSpriter.add: You must provide SVG contents';
      } else if (!file.endsWith(name)) {
        errorMessage = format('SVGSpriter.add: "%s" is not the local part of "%s"', name, file);
      }
    }

    // In case of an error: Throw it!
    if (errorMessage) {
      const error = new ArgumentError(errorMessage);
      this.error(errorMessage, error);
      throw error;
    }

    // Resolve path before splitting it into base and path
    // so that Shape will properly extract a shape name later on.
    file = path.resolve(file);

    // Instantiate a vinyl file
    file = new File({
      base: file.substring(0, file.length - name.length),
      path: file,
      contents: Buffer.from(svg)
    });
  }

  file.base = path.resolve(file.base);

  // Add the shape to the internal processing queue
  this._queue.add(file);

  return this;
};

/**
 * Duck-typing check for vinyl file objects
 *
 * This check is necessary as singletons don't work cross-module and `instanceof` fails in these situations.
 *
 * @param {any} file                       Arbitrary parameter
 * @returns {boolean}                      Parameter is a vinyl file object
 */
SVGSpriter.prototype._isVinylFile = function(file) {
  return isObject(file) && (file instanceof File || (file.constructor.name === 'File' && ['path', 'contents', 'relative'].filter(function(property) {
    return property in this;
  }, file).length === 3));
};

/**
 * Transform a single shape
 *
 * A transform calling back with `false` drops the shape: the remaining transforms are not run
 * and `cb` receives {@link SHAPE_DROPPED} as its error.
 *
 * A transform that throws synchronously, or returns a promise that rejects before it has
 * called back, fails just like one calling back with that error. Values passed to the callback
 * after the error are ignored, and so is every call after the first.
 *
 * A transform that returns without having called back, and does not call back within
 * `shape.transformTimeout` milliseconds (unless that is `0`), fails as well; a later call
 * is ignored like a repeated one.
 *
 * @param {SVGShape} shape                Shape
 * @param {Function} cb                   Callback
 */
SVGSpriter.prototype._transformShape = function(shape, cb) {
  // A thrown or rejected falsy value would otherwise read as success (or as a drop)
  const toError = error => error || new Error(`Transform failed with ${String(error)}`);
  const timeout = this.config.shape.transformTimeout;

  /**
   * Run a single transform, guarding the callback contract
   *
   * @param {string} name                 Transform name (for logging)
   * @param {Function} run                Runs the transform with the guarded callback
   * @param {Function} callback           Waterfall callback
   */
  const runTransform = (name, run, callback) => {
    let called = false;
    let timer = null;
    let timedOut = false;

    const done = error => {
      if (called) {
        const reason = error ? ` (${error.message ?? String(error)})` : '';

        if (timedOut) {
          this.verbose('Ignoring late callback from the "%s" transform of "%s" after the %d ms timeout%s', name, shape.name, timeout, reason);
        } else {
          this.verbose('Ignoring repeated callback from the "%s" transform of "%s"%s', name, shape.name, reason);
        }

        return;
      }

      called = true;

      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }

      // Pass the error on only: further values would end up in the next transform's callback
      // slot. The waterfall treats a `false` error as "cancel silently" and would never call
      // back, which left the shape in the queue forever. Pass the truthy drop marker on instead.
      callback(error === false ? SHAPE_DROPPED : error);
    };

    let result;

    try {
      result = run(done);
    } catch (error) {
      // Once the transform has called back, the exception came from further down the
      // processing chain (or from the transform after completing): do not swallow it
      if (called) {
        throw error;
      }

      done(toError(error));
      return;
    }

    // An async transform must still call back; a rejection only counts as a failure
    if (result && isFunction(result.then)) {
      result.then(undefined, error => {
        if (called) {
          if (timedOut) {
            this.verbose('Ignoring rejection from the "%s" transform of "%s" after the %d ms timeout (%s)', name, shape.name, timeout, error?.message ?? String(error));
          } else {
            this.verbose('Ignoring rejection from the "%s" transform of "%s" after it called back (%s)', name, shape.name, error?.message ?? String(error));
          }

          return;
        }

        done(toError(error));
      });
    }

    // A transform that has not called back yet gets `timeout` ms to do so. Synchronous
    // transforms (such as svgo) have called back by now and never create a timer.
    if (!called && timeout > 0) {
      timer = setTimeout(() => {
        timer = null;
        timedOut = true;
        done(new Error(`the "${name}" transform did not call back within ${timeout} ms`));
      }, timeout);

      // Deliberately not unref()'d: a script whose transform never calls back would otherwise
      // exit silently before the timeout could report it. The timer only exists while a
      // transform is pending and is cleared as soon as it calls back.
    }
  };

  const createTransformTask = transform => {
    // If it's a custom transformer
    if (isFunction(transform[1])) {
      return callback => {
        runTransform(transform[0], done => transform[1](shape, this, done), error => {
          // A custom transform may have edited `shape.dom` without calling setSVG(): bring the
          // source string up to date (the form the svgo transform reads and stores as well), so
          // that later transforms working on `shape.svg.current` do not undo those edits
          if (!error) {
            try {
              shape.svg.current = shape.getSVG(false);
            } catch (serializeError) {
              callback(serializeError);
              return;
            }
          }

          callback(error);
        });
      };
    }

    // Else if it's a registered transformer
    if (transform[0] in this._shapeTransformers && isObject(transform[1])) {
      return callback => {
        runTransform(transform[0], done => this._shapeTransformers[transform[0]](shape, transform[1], this, done), callback);
      };
    }

    // Else: Break
    return null;
  };

  const tasks = [];

  // Run through all configured transforms
  for (const transform of this.config.shape.transform) {
    const task = createTransformTask(transform);

    if (task) {
      tasks.push(task);
    }
  }

  async.waterfall(tasks, error => {
    cb(error);
  });
};

/**
 * Compile the sprite & additional resources
 *
 * @param {object} config                 Configuration
 * @param {Function} cb                   Callback
 */
SVGSpriter.prototype.compile = function(config, cb) {
  const _config = isPlainObject(config) ?
    this.config.filter(config) :
    merge({}, this.config.mode);
  let _cb;

  if (isFunction(cb)) {
    _cb = cb;
  } else if (isFunction(config)) {
    _cb = config;
  } else {
    _cb = error => {
      if (error) {
        throw error;
      }
    };
  }

  // Schedule a compilation run
  this._compileQueue.push([_config, _cb]);
  this._compile();
};

/**
 *
 * @param {object} config                                   Configuration
 * @returns {Promise<{result:{object}, data:{object}}>}     Results
 */
SVGSpriter.prototype.compileAsync = function(config) {
  return new Promise((resolve, reject) => {
    this.compile(config, (error, result, data) => {
      if (error) {
        return reject(error);
      }

      resolve({ result, data });
    });
  });
};

/**
 * Run the next compile task
 */
SVGSpriter.prototype._compile = function() {
  // If the shape queue is currently active return early
  if (this._queue.active || this._compileQueue.length === 0) {
    return;
  }

  const [config, cb] = this._compileQueue.shift();

  // If this is a modeless run
  if (Object.keys(config).length === 0) {
    const files = {};

    // Add intermediate SVG files
    if (this.config.shape.dest) {
      files.shapes = this._getShapeFiles(this.config.shape.dest);
      this.verbose('Returning %d intermediate SVG files', files.shapes.length);
    }

    this._logStats(files);
    cb(null, files, {});
  } else {
    // Master shapes in a stable order: those of earlier runs keep their position, shapes added
    // since then follow in the order they entered the shape list (as all shapes do in the first
    // run). Taking the shape list as sorted by the previous run instead would move the earlier
    // shapes to other positions, and thus other namespaces, unless they were added in sorted order.
    const shapes = new Set(this._shapes);
    const known = new Set(this._namespaceOrder);
    const masterShapes = [
      ...this._namespaceOrder.filter(shape => shapes.has(shape) && !shape.master),
      ...this._shapes.filter(shape => !shape.master && !known.has(shape))
    ];
    this._namespaceOrder = masterShapes;
    this.info('Compiling %d shapes...', masterShapes.length);

    // Initialize the namespace powers
    while (!this._namespacePow.length || (26 ** this._namespacePow.length < masterShapes.length)) {
      this._namespacePow.unshift(26 ** this._namespacePow.length);

      for (const shape of this._shapes) {
        shape.resetNamespace();
      }
    }

    // Sort shapes by ID
    this._shapes = this._shapes.sort(this.config.shape.sort);

    // Set the shape namespaces on all master shapes. setNamespace() leaves a namespaced shape
    // alone, so a shape that has another namespace than the one of its index gets reset first;
    // one that already has it is neither re-parsed nor namespaced again.
    for (const [index, shape] of masterShapes.entries()) {
      const namespace = this._indexNamespace(index);

      if (shape._namespace !== null && shape._namespace !== namespace) {
        shape.resetNamespace();
      }

      shape.setNamespace(namespace);
    }

    this._layout(config, (error, files, data) => {
      // Add intermediate SVG files
      if (this.config.shape.dest) {
        files.shapes = this._getShapeFiles(this.config.shape.dest);
        this.verbose('Returning %d intermediate SVG files', files.shapes.length);
      }

      this.info('Finished %s sprite compilation', Object.keys(data).map(mode => `«${mode}»`).join(' + '));

      this._logCollisions(files);
      this._logStats(files);

      cb(error, files, data);
      this.emit('compiled');
    });
  }
};

/**
 * Return a unique namespace prefix for a shape index
 *
 * @param {number} index             Shape index
 * @returns {string}                 Namespace prefix
 */
SVGSpriter.prototype._indexNamespace = function(index) {
  let namespace = '';

  for (const namespacePow of this._namespacePow) {
    const charCode = Math.floor(index / namespacePow);
    namespace += String.fromCharCode(97 + charCode);
    index -= charCode * namespacePow;
  }

  return namespace;
};

/**
 * Layout the sprites
 *
 * @param {object} config           Layout configuration
 * @param {Function} cb             Callback
 */
SVGSpriter.prototype._layout = function(config, cb) {
  const files = {};
  const layout = new Layouter(this, config);
  const createLayoutTask = (k, m) => _cb => {
    let called = false;

    try {
      layout.layout(files, k, m, (...args) => {
        called = true;
        _cb(...args);
      });
    } catch (error) {
      // An exception after the layout has called back came from further down the processing
      // chain (e.g. the compile callback): do not swallow it
      if (called) {
        throw error;
      }

      // A sprite that cannot be set up (such as for an invalid option) fails the compilation
      _cb(error);
    }
  };

  const tasks = [];

  for (const [mode, value] of Object.entries(config)) {
    tasks.push(createLayoutTask(mode, value.mode));
  }

  async.parallelLimit(tasks, this._limit, (error, data) => {
    // After an error, the failed sprite (and any not laid out yet) has no data
    const results = data.filter(result => isObject(result));
    cb(error, files, zipObject(results.map(result => result.key), results));
  });
};

/**
 * Return all current shapes
 *
 * @param {string} dest            Destination directory
 * @param {Function} cb            Callback
 */
SVGSpriter.prototype.getShapes = function(dest, cb) {
  this._shapesDest.push([dest, cb]);
  this._getShapes();
};

/**
 * Return all current shapes
 */
SVGSpriter.prototype._getShapes = function() {
  // If the shape queue is not currently active
  if (!this._queue.active) {
    while (this._shapesDest.length) {
      const [dest, cb] = this._shapesDest.shift();
      cb(null, this._getShapeFiles(dest));
    }
  }
};

/**
 * Return the shapes as a list of vinyl files
 *
 * @param {string} dest             Destination directory
 * @returns {Array}                 Shape file list
 */
SVGSpriter.prototype._getShapeFiles = function(dest) {
  return this._shapes.map(shape => {
    return new File({
      base: this.config.dest,
      path: path.join(dest, `${shape.id}.svg`),
      contents: Buffer.from(shape.getSVG(false))
    });
  });
};

/**
 * Log an error for every path that more than one result file resolves to
 *
 * Sprites of the same mode default to the same paths, so a writer would silently overwrite
 * one with the other. The intermediate shape files (`files.shapes`) are not checked.
 *
 * @param {object} files        Files, keyed by mode key and resource type
 */
SVGSpriter.prototype._logCollisions = function(files) {
  const producers = new Map();

  for (const [key, resources] of Object.entries(files)) {
    if (key === 'shapes') {
      continue;
    }

    for (const [type, resource] of Object.entries(resources)) {
      const resolved = path.resolve(resource.path);
      // Windows file systems are case-insensitive
      const id = process.platform === 'win32' ? resolved.toLowerCase() : resolved;

      if (!producers.has(id)) {
        producers.set(id, { path: resolved, entries: [] });
      }

      producers.get(id).entries.push({ key, type });
    }
  }

  const list = (items, conjunction = 'and') => (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${conjunction} ${items.at(-1)}` : items[0]);
  const optionName = type => {
    if (type === 'sprite') {
      return '"sprite"';
    }

    return type === 'example' ? '"example.dest"' : `"render.${type}.dest"`;
  };

  for (const { path: filePath, entries } of producers.values()) {
    if (entries.length < 2) {
      continue;
    }

    const relative = path.relative(this.config.dest, filePath);
    const display = relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : filePath;
    const keys = [...new Set(entries.map(({ key }) => `«${key}»`))];
    const options = [...new Set(entries.map(({ type }) => optionName(type)))];

    if (keys.length > 1) {
      this.error('Sprites %s %s "%s"; set a different %s for one of them', list(keys), keys.length > 2 ? 'all produce' : 'both produce', display, list(['"dest"', ...options], 'or'));
    } else {
      this.error('Sprite %s produces "%s" more than once (%s); set a different %s for one of them', keys[0], display, entries.map(({ type }) => type).join(', '), list(options, 'or'));
    }
  }
};

/**
 * Log file statistics
 *
 * @param {object} files        Files
 */
SVGSpriter.prototype._logStats = function(files) {
  const sizes = {};
  const extensions = {};

  for (const mode of Object.values(files)) {
    for (const resource of Object.values(mode)) {
      const file = resource.relative;
      const ext = path.extname(resource.path).toUpperCase();
      extensions[ext] = (extensions[ext] || 0) + 1;
      sizes[file] = pretty(resource.contents.length);
    }
  }

  this.info('Created %s', Object.entries(extensions).map(ext => `${ext[1]} x ${ext[0].substr(1)}`).join(', '));

  const sortedSizes = Object.entries(sizes).sort(([a], [b]) => String(a) > String(b) ? 1 : -1);

  for (const [file, size] of sortedSizes) {
    this.verbose('Created %s: %s', file, size);
  }
};

/**
 * Pass info messages on to the logger
 *
 * @param {...any} args arguments
 */
SVGSpriter.prototype.info = function(...args) {
  this.config.log.info(...args);
};

/**
 * Pass verbose messages on to the logger
 *
 * @param {...any} args arguments
 */
SVGSpriter.prototype.verbose = function(...args) {
  this.config.log.verbose(...args);
};

/**
 * Pass debug messages on to the logger
 *
 * @param {...any} args arguments
 */
SVGSpriter.prototype.debug = function(...args) {
  this.config.log.debug(...args);
};

/**
 * Pass error messages on to the logger
 *
 * @param {...any} args arguments
 */
SVGSpriter.prototype.error = function(...args) {
  this.config.log.error(...args);
};

/**
 * Module export (constructor wrapper)
 *
 * @param {object} config           Configuration
 * @returns {SVGSpriter}            SVGSpriter instance
 */
export default function(config = {}) {
  return new SVGSpriter(config);
};
