/**
 * End-to-end tests of the log lines of a shape that is skipped because of an error (queue.js `_logSkipped()`),
 * run against real spriters with a logger passed as `config.log` that records its calls:
 *
 * E12. a multi-line error message gets its first non-empty line in the error line, and the whole message goes
 *      to the log at verbose level
 * E13. a single-line message is logged once, without a verbose "details" call
 * E14. a CRLF message is split the same way
 */

import os from 'node:os';
import path from 'node:path';
import SVGSpriter from '../../lib/index.js';

const SKIPPING = 'Skipping "%s" (%s)';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10"/></svg>';

/**
 * A logger as the spriter accepts it (`level`, `transports` and `log`), recording every call by level
 *
 * @returns {{logger: object, calls: Array<{level: string, args: Array}>}}   Logger and its calls
 */
const createRecorder = () => {
  const calls = [];
  const logger = {
    level: 'debug',
    transports: [],
    log: (level, ...args) => calls.push({ level, args })
  };

  for (const level of ['error', 'warn', 'info', 'verbose', 'debug']) {
    logger[level] = (...args) => calls.push({ level, args });
  }

  return { logger, calls };
};

/**
 * Compile two shapes, `bad.svg` failing in a custom transform with the given error message
 *
 * @param {string|Error} failure    Error message (or error) of the transform for `bad.svg`
 * @returns {Promise<{calls: Array, result: object}>}   Recorded log calls and compile result
 */
const compileWithFailure = async failure => {
  const { logger, calls } = createRecorder();
  const error = failure instanceof Error ? failure : new Error(failure);
  const spriter = new SVGSpriter({
    log: logger,
    dest: path.join(os.tmpdir(), 'jk-svg-sprite-skipping-log'),
    shape: {
      transform: [(shape, _spriter, done) => done(shape.name === 'bad.svg' ? error : null)]
    },
    mode: { symbol: true }
  });

  for (const name of ['good.svg', 'bad.svg']) {
    spriter.add(path.join(os.tmpdir(), 'jk-svg-sprite-skipping-log-shapes', name), name, SVG);
  }

  const { result } = await spriter.compileAsync();

  return { calls, result };
};

/**
 * @param {Array} calls         Recorded calls
 * @param {string} level        Level
 * @returns {Array<Array>}      Arguments of the calls of that level
 */
const argsAt = (calls, level) => calls.filter(call => call.level === level).map(call => call.args);

describe('E12: multi-line error messages', () => {
  it('logs the first line at error level, and the whole message at verbose level', async() => {
    expect.hasAssertions();

    const message = 'first line\nsecond line\n  third';
    const { calls, result } = await compileWithFailure(new Error(message));

    expect(argsAt(calls, 'error')).toStrictEqual([[SKIPPING, 'bad.svg', 'first line']]);

    const details = argsAt(calls, 'verbose').filter(args => args.includes(message));

    expect(details).toHaveLength(1);
    expect(details[0]).toContain('bad.svg');
    expect(String(result.symbol.sprite.contents)).toContain('id="good"');
    expect(String(result.symbol.sprite.contents)).not.toContain('id="bad"');
  });

  it('skips a leading blank line', async() => {
    expect.hasAssertions();

    const message = '\n\nreal first\nsecond';
    const { calls } = await compileWithFailure(message);

    expect(argsAt(calls, 'error')).toStrictEqual([[SKIPPING, 'bad.svg', 'real first']]);
    expect(argsAt(calls, 'verbose').filter(args => args.includes(message))).toHaveLength(1);
  });
});

describe('E13: single-line error messages', () => {
  it('logs exactly one error call, and no verbose call with the message', async() => {
    expect.hasAssertions();

    const { calls } = await compileWithFailure('only line');

    expect(argsAt(calls, 'error')).toStrictEqual([[SKIPPING, 'bad.svg', 'only line']]);
    expect(argsAt(calls, 'verbose').filter(args => args.includes('only line'))).toHaveLength(0);
    expect(argsAt(calls, 'verbose').filter(args => String(args[0]).includes('Details'))).toHaveLength(0);
  });
});

describe('E14: CRLF messages', () => {
  it('splits the message at the line break, without a trailing carriage return', async() => {
    expect.hasAssertions();

    const message = 'first line\r\nsecond line\r\n  third';
    const { calls } = await compileWithFailure(message);

    expect(argsAt(calls, 'error')).toStrictEqual([[SKIPPING, 'bad.svg', 'first line']]);
    expect(argsAt(calls, 'verbose').filter(args => args.includes(message))).toHaveLength(1);
  });

  it('skips leading blank CRLF lines', async() => {
    expect.hasAssertions();

    const { calls } = await compileWithFailure('\r\n\r\nreal first\r\nsecond');

    expect(argsAt(calls, 'error')).toStrictEqual([[SKIPPING, 'bad.svg', 'real first']]);
  });
});
