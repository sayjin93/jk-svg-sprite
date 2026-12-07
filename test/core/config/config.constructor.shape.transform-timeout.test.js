import SVGSpriterConfig from '../../../lib/core/config.js';
import SVGSpriter from '../../../lib/index.js';

describe('testing SVGSpriterConfig shape.transformTimeout', () => {
  const DEFAULT_TIMEOUT = 30000;
  const MAX_TIMEOUT = 2147483647;

  it('should be 30000 if shape is not passed', () => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({});

    expect(config.shape.transformTimeout).toBe(DEFAULT_TIMEOUT);
  });

  it('should be 30000 if not provided', () => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({ shape: {} });

    expect(config.shape.transformTimeout).toBe(DEFAULT_TIMEOUT);
  });

  it('should be 30000 if undefined', () => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({ shape: { transformTimeout: undefined } });

    expect(config.shape.transformTimeout).toBe(DEFAULT_TIMEOUT);
  });

  it('should be 30000 on the config of a default spriter', () => {
    expect.hasAssertions();

    const spriter = new SVGSpriter({ log: false });

    expect(spriter.config.shape.transformTimeout).toBe(DEFAULT_TIMEOUT);
  });

  it.each([
    ['a number', 250, 250],
    ['a numeric string', '250', 250],
    ['a fractional number (truncated)', 1.9, 1],
    ['a string in exponent notation', '1e3', 1000],
    ['a number beyond the largest delay of setTimeout()', 1e12, MAX_TIMEOUT],
    ['Infinity', Infinity, MAX_TIMEOUT],
    ['exactly the largest delay of setTimeout()', MAX_TIMEOUT, MAX_TIMEOUT]
  ])('should take %s', (name, value, expected) => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({ shape: { transformTimeout: value } });

    expect(config.shape.transformTimeout).toBe(expected);
  });

  it.each([
    ['0', 0],
    ['a negative number', -5],
    ['false', false],
    ['true', true],
    ['null', null],
    ['an unparsable string', 'abc']
  ])('should be 0 (no timeout) if %s', (name, value) => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({ shape: { transformTimeout: value } });

    expect(config.shape.transformTimeout).toBe(0);
  });
});
