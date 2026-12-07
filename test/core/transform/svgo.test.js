import * as svgo from 'svgo';
import svgoTransform from '../../../lib/core/transform/svgo.js';

const TEST_SVG = '<svg></svg>';

vi.mock('svgo');

describe('testing transforms.svgo', () => {
  let noop;

  beforeEach(() => {
    noop = vi.fn();
  });

  it('should set default config with expected params if not provided 1', () => {
    expect.hasAssertions();

    const spriter = {
      config: {
        svg: {
          xmlDeclaration: false,
          doctypeDeclaration: false
        },
        log: {
          transports: []
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };
    const TEST_RESULT = 'test result';

    vi.mocked(svgo.optimize).mockReturnValueOnce(TEST_RESULT);
    svgoTransform(shape, {}, spriter, noop);

    expect(svgo.optimize).toHaveBeenCalledWith(TEST_SVG, {
      plugins: ['preset-default', {
        name: 'removeXMLProcInst'
      }, {
        name: 'removeDoctype'
      }]
    });
  });

  it('should set default config with expected params if not provided 2', () => {
    expect.hasAssertions();

    const spriter = {
      config: {
        svg: {
          xmlDeclaration: true,
          doctypeDeclaration: true
        },
        log: {
          transports: []
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };
    const TEST_RESULT = 'test result';

    vi.mocked(svgo.optimize).mockReturnValueOnce(TEST_RESULT);
    svgoTransform(shape, {}, spriter, noop);

    expect(svgo.optimize).toHaveBeenCalledWith(TEST_SVG, { plugins: ['preset-default'] });
  });

  it('should add provided config', () => {
    expect.hasAssertions();

    const TEST_PLUGINS = [{
      name: 'preset-default',
      params: {
        overrides: {
          removeTitle: false,
          removeDesc: false
        }
      }
    }];
    const spriter = {
      config: {
        svg: {
          xmlDeclaration: true,
          doctypeDeclaration: true
        },
        log: {
          transports: []
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };
    const TEST_RESULT = 'test result';

    vi.mocked(svgo.optimize).mockReturnValueOnce(TEST_RESULT);
    svgoTransform(shape, { plugins: TEST_PLUGINS }, spriter, noop);

    expect(svgo.optimize).toHaveBeenCalledWith(TEST_SVG, { plugins: expect.arrayContaining(TEST_PLUGINS) });
  });

  it('should log about optimizations', () => {
    expect.hasAssertions();

    const MOCKED_ORIGINAL_SVG = 'svgsvg';
    const MOCKED_OPTIMIZED_SVG = 'svg';
    const spriter = {
      config: {
        svg: {},
        log: {
          transports: [{
            level: 'debug'
          }, {
            level: 'debug'
          }]
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      name: 'name',
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValueOnce(MOCKED_ORIGINAL_SVG).mockReturnValueOnce(MOCKED_OPTIMIZED_SVG)
    };

    vi.mocked(svgo.optimize).mockReturnValueOnce({});
    svgoTransform(shape, {}, spriter, noop);

    expect(spriter.debug).toHaveBeenCalledTimes(2);
    expect(spriter.debug).toHaveBeenCalledWith('Optimized "%s" with SVGO (saved %s / %s%%)', 'name', '3 Bytes', 50);
  });

  it('should not log about optimizations', () => {
    expect.hasAssertions();

    const spriter = {
      config: {
        svg: {},
        log: {
          transports: [{
            level: 'info'
          }]
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      name: 'name',
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };

    vi.mocked(svgo.optimize).mockReturnValueOnce({});
    svgoTransform(shape, {}, spriter, noop);

    expect(spriter.debug).not.toHaveBeenCalled();
  });

  it('should call callback', () => {
    expect.hasAssertions();

    const spriter = {
      config: {
        svg: {},
        log: {
          transports: []
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      name: 'name',
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };

    vi.mocked(svgo.optimize).mockReturnValueOnce({});
    svgoTransform(shape, {}, spriter, noop);

    expect(noop).toHaveBeenCalledWith(null);
  });

  it('should call callback with a wrapped error and log the details at debug level if error raised', () => {
    expect.hasAssertions();

    const TEST_ERROR = new Error('test');

    const spriter = {
      config: {
        svg: {}
      },
      error: vi.fn(),
      debug: vi.fn()
    };
    const shape = {
      name: 'name',
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    };

    vi.mocked(svgo.optimize).mockImplementationOnce(() => {
      throw TEST_ERROR;
    });
    svgoTransform(shape, {}, spriter, noop);

    expect(noop).toHaveBeenCalledTimes(1);

    const error = noop.mock.calls[0][0];

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('SVGO: test');
    expect(error.cause).toBe(TEST_ERROR);
    expect(spriter.debug).toHaveBeenCalledWith('Optimizing "%s" with SVGO failed with error "%s"', 'name', TEST_ERROR);
    expect(spriter.error).not.toHaveBeenCalled();
  });

  describe('plugins option', () => {
    /**
     * @param {boolean} declarations    Value of `svg.xmlDeclaration` and `svg.doctypeDeclaration`
     * @returns {object}                Spriter mock
     */
    const createSpriter = declarations => ({
      config: {
        svg: {
          xmlDeclaration: declarations,
          doctypeDeclaration: declarations
        },
        log: {
          transports: []
        }
      },
      error: vi.fn(),
      debug: vi.fn()
    });
    const createShape = () => ({
      name: 'name',
      setSVG: vi.fn(),
      getSVG: vi.fn().mockReturnValue(TEST_SVG)
    });

    describe.each([true, false])('with xmlDeclaration %s', declarations => {
      it.each([
        ['an empty object', {}],
        ['a non-empty object', { name: 'preset-default' }],
        ['a string', 'preset-default'],
        ['a number', 5],
        ['true', true]
      ])('should call callback with a TypeError if plugins is %s', (name, plugins) => {
        expect.hasAssertions();

        svgoTransform(createShape(), { plugins }, createSpriter(declarations), noop);

        expect(noop).toHaveBeenCalledTimes(1);

        const error = noop.mock.calls[0][0];

        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toBe('SVGO: the "plugins" option must be an array');
        expect(svgo.optimize).not.toHaveBeenCalled();
      });
    });

    it.each([
      ['null', { plugins: null }],
      ['undefined', { plugins: undefined }],
      ['missing', {}]
    ])('should fall back to the default preset if plugins is %s', (name, config) => {
      expect.hasAssertions();

      vi.mocked(svgo.optimize).mockReturnValueOnce({});
      svgoTransform(createShape(), config, createSpriter(true), noop);

      expect(svgo.optimize).toHaveBeenCalledWith(TEST_SVG, { plugins: ['preset-default'] });
      expect(noop).toHaveBeenCalledTimes(1);
      expect(noop).toHaveBeenCalledWith(null);
    });

    it('should call callback exactly once with null on success', () => {
      expect.hasAssertions();

      vi.mocked(svgo.optimize).mockReturnValueOnce({});
      svgoTransform(createShape(), {}, createSpriter(true), noop);

      expect(noop).toHaveBeenCalledTimes(1);
      expect(noop).toHaveBeenCalledWith(null);
    });

    it('should not catch an exception thrown by the callback itself', () => {
      expect.hasAssertions();

      const spriter = createSpriter(true);
      const callback = vi.fn(() => {
        throw new Error('from the callback');
      });

      vi.mocked(svgo.optimize).mockReturnValueOnce({});

      expect(() => svgoTransform(createShape(), {}, spriter, callback)).toThrow('from the callback');
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith(null);
      expect(spriter.debug).not.toHaveBeenCalled();
      expect(spriter.error).not.toHaveBeenCalled();
    });
  });
});
