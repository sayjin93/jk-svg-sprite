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
        this._spriter.error('Skipping "%s" (%s)', file.path.substr(file.base.length + path.sep.length), error.message);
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
   * In case of a transformation or complement error the shape is skipped.
   *
   * @param {Error} error                 Error
   * @param {SVGShape} shape              Processed shape
   * @param {File} file                   Shape file
   */
  remove(error, shape, file) {
    if (error) {
      this._spriter.error('Skipping "%s" (%s)', file.path.substr(file.base.length + path.sep.length), error.message ?? String(error));
    } else {
      this._spriter._shapes.push(...shape.distribute());
    }

    this.emit(--this.active ? 'remove' : 'empty');
  }
};
