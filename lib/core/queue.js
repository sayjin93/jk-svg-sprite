/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import { EventEmitter } from 'node:events';
import path from 'node:path';
import * as async from './utils/async.js';
import Shape from './shape.js';

/**
 * Marker passed on as the error when a shape transform drops the shape by calling back with `false`
 *
 * It is truthy so that it stops the processing waterfall (which treats a plain `false` as "cancel
 * silently" and would never call back), and {@link SVGSpriterQueue#remove} recognises it.
 *
 * @type {symbol}
 */
export const SHAPE_DROPPED = Symbol('shape dropped');

/**
 * SVGSpriter queue
 *
 * @param {SVGSpriter} spriter          SVGSpriter instance
 */
export default class SVGSpriterQueue extends EventEmitter {
  constructor(spriter) {
    super();

    this._spriter = spriter;
    this._files = [];
    this.active = 0;

    this.on('add', this.process.bind(this));
    this.on('remove', this.process.bind(this));

    this._spriter.debug('Created processing queue instance');
  }

  /**
   * Add a shape to the processing queue
   *
   * @param {File} file                   Shape file
   */
  add(file) {
    this._spriter.debug('Added "%s" to processing queue', file.path.substr(file.base.length + path.sep.length));
    this._files.push(file);
    this.emit('add');
  }

  /**
   * Try to process an item in the queue
   */
  process() {
    if (this._files.length && this.active < this._spriter._limit) {
      ++this.active;
      const file = this._files.shift();
      let shape;
      let spriter;

      // Instantiate the shape
      try {
        shape = new Shape(file, this._spriter);
        spriter = this._spriter;

        // In case of errors: Skip the file
      } catch (error) {
        this._logSkipped(file.path.substr(file.base.length + path.sep.length), error.message);
        this.emit(--this.active ? 'remove' : 'empty');
        return;
      }

      // Subsequently run through all optimization and compilation tasks
      async.waterfall([
        // Transform the shape
        _cb => {
          spriter._transformShape(shape, _cb);
        },

        // Complement the shape
        _cb => {
          shape.complement(_cb);
        }
      ], (error, processedShape) => {
        this.remove(error, processedShape, file);
      });
    }
  }

  /**
   * Remove a shape from the queue
   *
   * In case of a transformation or complement error the shape is skipped, as it is when a
   * transformation drops it ({@link SHAPE_DROPPED}).
   *
   * @param {Error|symbol} error          Error, or {@link SHAPE_DROPPED}
   * @param {SVGShape} shape              Processed shape
   * @param {File} file                   Shape file
   */
  remove(error, shape, file) {
    if (error === SHAPE_DROPPED) {
      this._spriter.verbose('Skipping "%s" (dropped by a transform)', file.path.substr(file.base.length + path.sep.length));
    } else if (error) {
      this._logSkipped(file.path.substr(file.base.length + path.sep.length), error.message ?? String(error));
    } else {
      this._spriter._shapes.push(...shape.distribute());
    }

    this.emit(--this.active ? 'remove' : 'empty');
  }

  /**
   * Log a skipped shape at error level
   *
   * The log line gets only the first non-empty line of a multi-line message; the full message
   * then follows at verbose level.
   *
   * @param {string} name                 Shape file name
   * @param {any} message                 Reason (error message)
   */
  _logSkipped(name, message) {
    if (typeof message !== 'string' || !/[\n\r]/.test(message)) {
      this._spriter.error('Skipping "%s" (%s)', name, message);
      return;
    }

    const lines = message.split(/\r\n|[\n\r]/).map(line => line.trim()).filter(Boolean);

    this._spriter.error('Skipping "%s" (%s)', name, lines[0] ?? '');

    if (lines.length > 1 && typeof this._spriter.verbose === 'function') {
      this._spriter.verbose('Details for "%s":\n%s', name, message);
    }
  }
};
