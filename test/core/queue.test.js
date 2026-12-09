import { EventEmitter } from 'node:events';
import path from 'node:path';
import File from 'vinyl';
import SVGSpriterQueue, { SHAPE_DROPPED } from '../../lib/core/queue.js';
import Shape from '../../lib/core/shape.js';

vi.mock('../../lib/core/shape.js');
vi.mock('node:events');

describe('testing Queue', () => {
  describe('testing constructor()', () => {
    it('should be instance of EventEmitter', () => {
      expect.hasAssertions();

      const queue = new SVGSpriterQueue({ debug: vi.fn() });

      expect(queue).toBeInstanceOf(EventEmitter);
    });

    it('should set initial values and debug to console', () => {
      expect.hasAssertions();

      const spriter = { debug: vi.fn() };
      const queue = new SVGSpriterQueue(spriter);

      expect(queue._spriter).toBe(spriter);
      expect(queue._files).toStrictEqual([]);
      expect(queue.active).toBe(0);
      expect(spriter.debug).toHaveBeenCalledWith('Created processing queue instance');
    });

    it('should add events', () => {
      expect.hasAssertions();

      const testFn = vi.fn();

      /**
       * @returns {object} mock result
       */
      const testEventEmitter = function() {
        return {
          on(...args) {
            testFn(...args);
          },
          process: vi.fn()
        };
      };

      EventEmitter.mockImplementation(testEventEmitter);
       
      new SVGSpriterQueue({ debug: vi.fn() });

      expect(testFn).toHaveBeenCalledTimes(2);
      expect(testFn.mock.calls[0][0]).toBe('add');
      expect(testFn.mock.calls[1][0]).toBe('remove');
    });
  });

  describe('testing add()', () => {
    it('should debug info, add file to _files and emit "add" event', () => {
      expect.hasAssertions();

      const spriter = { debug: vi.fn() };
      const TEST_FILE_NAME = '/base/test.svg';
      const TEST_FILE = new File({
        path: TEST_FILE_NAME,
        base: '/base/'
      });
      const queue = new SVGSpriterQueue(spriter);

      vi.spyOn(queue, 'emit');

      queue.add(TEST_FILE);

      expect(spriter.debug).toHaveBeenLastCalledWith('Added "%s" to processing queue', path.basename(TEST_FILE_NAME));
      expect(queue._files).toStrictEqual([TEST_FILE]);
      expect(queue.emit).toHaveBeenCalledWith('add');
    });
  });

  describe('testing remove()', () => {
    let spriter;
    let queue;

    const TEST_DISTRIBUTE = [{ TEST: 'distribute' }];
    const TEST_SHAPE = { distribute: () => ([...TEST_DISTRIBUTE]) };

    beforeEach(() => {
      spriter = { debug: vi.fn(), _shapes: [] };
      queue = new SVGSpriterQueue(spriter);
    });

    it('should add shape to spriter', () => {
      expect.hasAssertions();

      queue.remove(null, TEST_SHAPE);

      expect(spriter._shapes).toStrictEqual(TEST_DISTRIBUTE);
    });

    it('should emit "remove" if active count is more than 1', () => {
      expect.hasAssertions();

      queue.active = 2;
      vi.spyOn(queue, 'emit');
      queue.remove(null, TEST_SHAPE);

      expect(queue.emit).toHaveBeenCalledWith('remove');
    });

    it('should emit "empty" if active count is 1', () => {
      expect.hasAssertions();

      queue.active = 1;
      vi.spyOn(queue, 'emit');
      queue.remove(null, TEST_SHAPE);

      expect(queue.emit).toHaveBeenCalledWith('empty');
    });

    describe('with an error', () => {
      const TEST_FILE = new File({ path: '/base/sub/file.svg', base: '/base/' });
      const RELATIVE_PATH = path.join('sub', 'file.svg');

      beforeEach(() => {
        spriter.error = vi.fn();
      });

      it('should not add the shape to the spriter and not distribute it', () => {
        expect.hasAssertions();

        const shape = { distribute: vi.fn(() => ([...TEST_DISTRIBUTE])) };

        queue.active = 2;
        queue.remove(new Error('boom'), shape, TEST_FILE);

        expect(spriter._shapes).toStrictEqual([]);
        expect(shape.distribute).not.toHaveBeenCalled();
      });

      it('should not add the shape to the spriter if the shape is missing', () => {
        expect.hasAssertions();

        queue.active = 1;

        expect(() => {
          queue.remove(new Error('boom'), undefined, TEST_FILE);
        }).not.toThrow();
        expect(spriter._shapes).toStrictEqual([]);
      });

      it('should log the relative path and the error message', () => {
        expect.hasAssertions();

        queue.active = 2;
        queue.remove(new Error('boom'), TEST_SHAPE, TEST_FILE);

        expect(spriter.error).toHaveBeenCalledTimes(1);
        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', RELATIVE_PATH, 'boom');
      });

      it('should log a string error as it is', () => {
        expect.hasAssertions();

        queue.active = 2;
        queue.remove('plain string failure', TEST_SHAPE, TEST_FILE);

        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', RELATIVE_PATH, 'plain string failure');
      });

      it('should decrement the active count', () => {
        expect.hasAssertions();

        queue.active = 3;
        queue.remove(new Error('boom'), TEST_SHAPE, TEST_FILE);

        expect(queue.active).toBe(2);
      });

      it('should emit "remove" if other shapes are still active', () => {
        expect.hasAssertions();

        queue.active = 2;
        vi.spyOn(queue, 'emit');
        queue.remove(new Error('boom'), TEST_SHAPE, TEST_FILE);

        expect(queue.emit).toHaveBeenCalledTimes(1);
        expect(queue.emit).toHaveBeenCalledWith('remove');
      });

      it('should emit "empty" if it was the last active shape', () => {
        expect.hasAssertions();

        queue.active = 1;
        vi.spyOn(queue, 'emit');
        queue.remove(new Error('boom'), TEST_SHAPE, TEST_FILE);

        expect(queue.active).toBe(0);
        expect(queue.emit).toHaveBeenCalledTimes(1);
        expect(queue.emit).toHaveBeenCalledWith('empty');
      });
    });

    describe('with a multi-line error message', () => {
      const TEST_FILE = new File({ path: '/base/sub/file.svg', base: '/base/' });
      const RELATIVE_PATH = path.join('sub', 'file.svg');

      beforeEach(() => {
        spriter.error = vi.fn();
        spriter.verbose = vi.fn();
      });

      it('should log the first line as the error and the whole message at verbose level', () => {
        expect.hasAssertions();

        const message = 'first line\nsecond line\n  third';

        queue.active = 2;
        queue.remove(new Error(message), TEST_SHAPE, TEST_FILE);

        expect(spriter.error).toHaveBeenCalledTimes(1);
        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', RELATIVE_PATH, 'first line');
        expect(spriter.verbose).toHaveBeenCalledTimes(1);
        expect(spriter.verbose.mock.calls[0]).toContain(message);
      });

      it('should skip leading blank lines and split a CRLF message', () => {
        expect.hasAssertions();

        queue.active = 2;
        queue.remove(new Error('\r\n\r\nreal first\r\nsecond'), TEST_SHAPE, TEST_FILE);

        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', RELATIVE_PATH, 'real first');
      });

      it('should log a single-line message once and without a verbose call', () => {
        expect.hasAssertions();

        queue.active = 2;
        queue.remove(new Error('one line'), TEST_SHAPE, TEST_FILE);

        expect(spriter.error).toHaveBeenCalledTimes(1);
        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', RELATIVE_PATH, 'one line');
        expect(spriter.verbose).not.toHaveBeenCalled();
      });
    });

    describe('with SHAPE_DROPPED', () => {
      const TEST_FILE = new File({ path: '/base/sub/file.svg', base: '/base/' });
      const RELATIVE_PATH = path.join('sub', 'file.svg');

      beforeEach(() => {
        spriter.error = vi.fn();
        spriter.verbose = vi.fn();
      });

      it('should be a symbol, so that it is truthy and cannot clash with an error', () => {
        expect.hasAssertions();

        expect(typeof SHAPE_DROPPED).toBe('symbol');
      });

      it('should log the relative path at verbose level and not as an error', () => {
        expect.hasAssertions();

        queue.active = 2;
        queue.remove(SHAPE_DROPPED, undefined, TEST_FILE);

        expect(spriter.verbose).toHaveBeenCalledTimes(1);
        expect(spriter.verbose).toHaveBeenCalledWith('Skipping "%s" (dropped by a transform)', RELATIVE_PATH);
        expect(spriter.error).not.toHaveBeenCalled();
      });

      it('should not add or distribute a shape', () => {
        expect.hasAssertions();

        const shape = { distribute: vi.fn(() => ([...TEST_DISTRIBUTE])) };

        queue.active = 2;
        queue.remove(SHAPE_DROPPED, undefined, TEST_FILE);
        queue.remove(SHAPE_DROPPED, shape, TEST_FILE);

        expect(spriter._shapes).toStrictEqual([]);
        expect(shape.distribute).not.toHaveBeenCalled();
      });

      it('should decrement the active count', () => {
        expect.hasAssertions();

        queue.active = 3;
        queue.remove(SHAPE_DROPPED, undefined, TEST_FILE);

        expect(queue.active).toBe(2);
      });

      it('should emit "remove" if other shapes are still active', () => {
        expect.hasAssertions();

        queue.active = 2;
        vi.spyOn(queue, 'emit');
        queue.remove(SHAPE_DROPPED, undefined, TEST_FILE);

        expect(queue.emit).toHaveBeenCalledTimes(1);
        expect(queue.emit).toHaveBeenCalledWith('remove');
      });

      it('should emit "empty" if it was the last active shape', () => {
        expect.hasAssertions();

        queue.active = 1;
        vi.spyOn(queue, 'emit');
        queue.remove(SHAPE_DROPPED, undefined, TEST_FILE);

        expect(queue.active).toBe(0);
        expect(queue.emit).toHaveBeenCalledTimes(1);
        expect(queue.emit).toHaveBeenCalledWith('empty');
      });
    });
  });

  describe('testing process()', () => {
    let spriter;
    let queue;

    beforeEach(() => {
      spriter = {
        debug: vi.fn(),
        _limit: 10,
        error: vi.fn(),
        _transformShape: vi.fn().mockImplementation((shape, cb) => {
          return cb(null);
        })
      };
      queue = new SVGSpriterQueue(spriter);
    });

    it('should not do anything if files is empty', () => {
      expect.hasAssertions();

      queue._files = [];
      vi.spyOn(queue._files, 'shift');
      queue.process();

      expect(queue._files.shift).not.toHaveBeenCalled();
    });

    it('should not do anything if active is exceeding limit', () => {
      expect.hasAssertions();

      queue._files = [1];
      queue.active = 11;
      vi.spyOn(queue._files, 'shift');
      queue.process();

      expect(queue._files.shift).not.toHaveBeenCalled();
    });

    describe('testing positive case', () => {
      it('should increase active count call spriter._transformShape and shape.complement and then', async() => {
        expect.hasAssertions();

        const TEST_FILE = 'file';
        const TEST_SHAPE = {
          complement: vi.fn().mockImplementation(fn => {
            fn(null, TEST_SHAPE);
          })
        };
        const testFn = vi.fn();
        queue._files = [1];
        queue.active = 2;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        // plain function, not an arrow: the queue calls `new Shape(...)`
        Shape.mockImplementation(function() {
          return TEST_SHAPE;
        });

        vi.spyOn(queue, 'remove').mockImplementation((...args) => {
          testFn(...args);
        });

        queue.process();
        await new Promise(setImmediate); // await all async code to finish (async.waterfall)

        expect(queue.active).toBe(3);
        expect(spriter._transformShape).toHaveBeenCalledWith(TEST_SHAPE, expect.any(Function));
        expect(TEST_SHAPE.complement).toHaveBeenCalledWith(expect.any(Function));
        // remove(error, shape, file): no error, the processed shape, and the file it came from
        expect(testFn).toHaveBeenCalledWith(null, TEST_SHAPE, TEST_FILE);
      });

      it('should pass the complement error, the shape and the file on to remove()', async() => {
        expect.hasAssertions();

        const TEST_FILE = new File({ path: '/base/file', base: '/base/' });
        const TEST_ERROR = new Error('complement failed');
        const TEST_SHAPE = {
          complement: vi.fn().mockImplementation(fn => {
            fn(TEST_ERROR, TEST_SHAPE);
          })
        };
        queue._files = [1];
        queue.active = 2;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        Shape.mockImplementation(function() {
          return TEST_SHAPE;
        });
        vi.spyOn(queue, 'remove').mockImplementation(() => {});

        queue.process();
        await new Promise(setImmediate);

        expect(queue.remove).toHaveBeenCalledWith(TEST_ERROR, TEST_SHAPE, TEST_FILE);
      });

      it('should pass the transform error on to remove() and skip complementing', async() => {
        expect.hasAssertions();

        const TEST_FILE = new File({ path: '/base/file', base: '/base/' });
        const TEST_ERROR = new Error('transform failed');
        const TEST_SHAPE = { complement: vi.fn() };
        spriter._transformShape.mockImplementation((shape, cb) => cb(TEST_ERROR));
        queue._files = [1];
        queue.active = 2;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        Shape.mockImplementation(function() {
          return TEST_SHAPE;
        });
        vi.spyOn(queue, 'remove').mockImplementation(() => {});

        queue.process();
        await new Promise(setImmediate);

        expect(TEST_SHAPE.complement).not.toHaveBeenCalled();
        expect(queue.remove).toHaveBeenCalledWith(TEST_ERROR, undefined, TEST_FILE);
      });

      it('should pass a dropped shape on to remove() and skip complementing', async() => {
        expect.hasAssertions();

        const TEST_FILE = new File({ path: '/base/file', base: '/base/' });
        const TEST_SHAPE = { complement: vi.fn() };
        spriter._transformShape.mockImplementation((shape, cb) => cb(SHAPE_DROPPED));
        queue._files = [1];
        queue.active = 2;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        Shape.mockImplementation(function() {
          return TEST_SHAPE;
        });
        vi.spyOn(queue, 'remove').mockImplementation(() => {});

        queue.process();
        await new Promise(setImmediate);

        expect(TEST_SHAPE.complement).not.toHaveBeenCalled();
        expect(queue.remove).toHaveBeenCalledWith(SHAPE_DROPPED, undefined, TEST_FILE);
      });

      it('should not increase active call _spriter.error and emit "remove" event if error occured', async() => {
        expect.hasAssertions();

        const TEST_FILE = new File({ path: '/base/file', base: '/base/' });
        const TEST_ERROR_MESSAGE = 'error';
        queue._files = [1];
        queue.active = 2;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        vi.spyOn(queue, 'emit');
        Shape.mockImplementation(function() {
          throw new Error(TEST_ERROR_MESSAGE);
        });

        queue.process();
        await new Promise(setImmediate); // await all async code to finish (async.waterfall)

        expect(queue.active).toBe(2);
        expect(spriter.error).toHaveBeenCalledWith('Skipping "%s" (%s)', 'file', TEST_ERROR_MESSAGE);
        expect(queue.emit).toHaveBeenCalledWith('remove');
      });

      it('should not increase active call _spriter.error and emit "remove" event if error occured and active is zero', async() => {
        expect.hasAssertions();

        const TEST_FILE = new File({ path: '/base/file', base: '/base/' });
        queue._files = [1];
        queue.active = 0;
        vi.spyOn(queue._files, 'shift').mockReturnValueOnce(TEST_FILE);
        vi.spyOn(queue, 'emit');
        Shape.mockImplementation(() => {
          throw new Error('test');
        });

        queue.process();
        await new Promise(setImmediate); // await all async code to finish (async.waterfall)

        expect(queue.active).toBe(0);
        expect(queue.emit).toHaveBeenCalledWith('empty');
      });
    });
  });
});
