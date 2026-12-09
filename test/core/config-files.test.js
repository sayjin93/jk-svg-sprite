/**
 * Tests of the `shape.align` and `shape.meta` files (config.js `_loadYamlFile()`, `_getAlignmentData()`,
 * `_getMetaData()`), with real files written to a temporary directory:
 *
 * C4. an align file that is a meta file is rejected, naming the key, the template and the likely mistake
 * C5. keys `weather-storm.svg` and `dir/icon` apply to the shapes added under these names (align and meta)
 * C6. a missing file, invalid YAML, a list or a scalar throw an error with the option's prefix
 * C7. align values: clamped, numeric strings, everything else throws, non-mapping entries are ignored
 * C8. an empty file, comments only, a `~` document and a directory yield the defaults
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { DOMParser } from '@xmldom/xmldom';
import { YAMLException } from 'js-yaml';
import SVGSpriter from '../../lib/index.js';
import SVGSpriterConfig from '../../lib/core/config.js';
import { paths } from '../helpers/constants.js';

const metaYaml = path.join(paths.fixtures, 'yaml/meta.yaml');
const alignMixed = path.join(paths.fixtures, 'yaml/align.mixed.yaml');
const DEFAULT_ALIGN = { '*': { '%s': 0 } };

let scratch;

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jk-svg-sprite-config-files-'));
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

/**
 * Write a file into the scratch directory
 *
 * @param {string} name         File name
 * @param {string} contents     File contents
 * @returns {string}            Absolute path of the file
 */
const write = (name, contents) => {
  const file = path.join(scratch, name);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);

  return file;
};

/**
 * Build a config and return the error it throws
 *
 * @param {'align'|'meta'} option   Option of `shape`
 * @param {string} file             Path to the file
 * @returns {Error}                 The error
 */
const configError = (option, file) => {
  try {
    new SVGSpriterConfig({ log: false, shape: { [option]: file } });
  } catch (error) {
    return error;
  }

  throw new Error(`shape.${option} "${file}" did not throw`);
};

/**
 * @param {string} width    Width of the shape
 * @returns {string}        SVG source
 */
const svgOfWidth = width => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 10" width="${width}" height="10"><rect width="${width}" height="10"/></svg>`;

/**
 * Compile three shapes of different widths: `weather-storm.svg` (10), `dir/icon.svg` (20) and `other.svg` (40)
 *
 * @param {object} shape        `shape` options
 * @param {string} key          Mode
 * @returns {Promise<Document>} The sprite
 */
const compileShapes = async(shape, key) => {
  const spriter = new SVGSpriter({
    log: false,
    dest: path.join(scratch, 'out'),
    shape: { transform: [], ...shape },
    mode: { [key]: key === 'css' ? { layout: 'vertical' } : true }
  });

  // The local name has the platform's separators, like the path it is the end of
  for (const [name, width] of [['weather-storm.svg', 10], [path.join('dir', 'icon.svg'), 20], ['other.svg', 40]]) {
    spriter.add(path.join(scratch, 'shapes', name), name, svgOfWidth(width));
  }

  const { result } = await spriter.compileAsync();

  return new DOMParser().parseFromString(String(result[key].sprite.contents), 'image/svg+xml');
};

/**
 * @param {Document} sprite     Sprite
 * @param {string} id           Shape ID
 * @returns {Element}           The element of the shape
 */
const byId = (sprite, id) => {
  const element = Array.from(sprite.getElementsByTagName('*')).find(candidate => candidate.getAttribute('id') === id);

  if (!element) {
    throw new Error(`no element with the ID "${id}"`);
  }

  return element;
};

describe('C4: an align file that is a meta file', () => {
  it('throws an error that names the key, the template and the likely mistake', () => {
    expect.hasAssertions();

    const error = configError('align', metaYaml);

    expect(error.message.startsWith(`shape.align "${metaYaml}": `)).toBe(true);
    expect(error.message).toContain('"weather-clear-night"');
    expect(error.message).toContain('"title"');
    expect(error.message).toContain('(this looks like a shape.meta file)');
  });

  it('quotes the path as it was given if that is a relative one', () => {
    expect.hasAssertions();

    const given = path.relative(process.cwd(), metaYaml);
    const error = configError('align', given);

    expect(error.message.startsWith(`shape.align "${given}": `)).toBe(true);
    expect(error.message).toContain('(this looks like a shape.meta file)');
  });

  it('is thrown by the spriter as well', () => {
    expect.hasAssertions();

    expect(() => new SVGSpriter({ log: false, shape: { align: metaYaml } })).toThrow('(this looks like a shape.meta file)');
  });

  it('does not add the hint if the template is not title or description', () => {
    expect.hasAssertions();

    const file = write('c4-other.yaml', 'icon:\n  "%s": left\n');
    const error = configError('align', file);

    expect(error.message).not.toContain('shape.meta');
  });

  it('still accepts the align fixtures', () => {
    expect.hasAssertions();

    const config = new SVGSpriterConfig({ log: false, shape: { align: alignMixed } });

    expect(config.shape.align['*']).toStrictEqual({ '%s': 0.5 });
    expect(config.shape.align['weather-storm']).toStrictEqual({ '%s': 0 });
  });
});

describe('C5: key forms of align and meta files', () => {
  describe('shape.align', () => {
    let align;

    beforeAll(() => {
      align = write('c5-align.yaml', [
        '"*":',
        '  "%s": 0',
        'weather-storm.svg:',
        '  "%s": 1',
        'dir/icon:',
        '  "%s": 1',
        ''
      ].join('\n'));
    });

    it('is accepted and keyed without the extension', () => {
      expect.hasAssertions();

      const config = new SVGSpriterConfig({ log: false, shape: { align } });

      expect(config.shape.align).toStrictEqual({
        '*': { '%s': 0 },
        'weather-storm': { '%s': 1 },
        [path.join('dir', 'icon')]: { '%s': 1 }
      });
    });

    it('aligns the shapes added as "weather-storm.svg" and "dir/icon.svg" in a vertical css layout', async() => {
      expect.hasAssertions();

      const sprite = await compileShapes({ align }, 'css');

      expect(byId(sprite, 'weather-storm').getAttribute('x')).toBe('30');
      expect(byId(sprite, 'dir--icon').getAttribute('x')).toBe('20');
    });

    it('leaves the other shapes at x 0', async() => {
      expect.hasAssertions();

      const sprite = await compileShapes({ align }, 'css');
      const other = byId(sprite, 'other');

      expect(other.hasAttribute('x') ? Number(other.getAttribute('x')) : 0).toBe(0);
    });
  });

  describe('shape.meta', () => {
    let meta;

    beforeAll(() => {
      meta = write('c5-meta.yaml', [
        'dir/icon:',
        '  title: Directory icon',
        '  description: An icon in a directory',
        'weather-storm.svg:',
        '  title: Storm',
        '  description: A storm',
        ''
      ].join('\n'));
    });

    it('is keyed without the extension', () => {
      expect.hasAssertions();

      const config = new SVGSpriterConfig({ log: false, shape: { meta } });

      expect(config.shape.meta).toStrictEqual({
        'weather-storm': { title: 'Storm', description: 'A storm' },
        [path.join('dir', 'icon')]: { title: 'Directory icon', description: 'An icon in a directory' }
      });
    });

    it('puts title and description into the shapes added as "weather-storm.svg" and "dir/icon.svg"', async() => {
      expect.hasAssertions();

      const sprite = await compileShapes({ meta }, 'symbol');
      const storm = byId(sprite, 'weather-storm');
      const icon = byId(sprite, 'dir--icon');

      expect(storm.getElementsByTagName('title')[0].textContent).toBe('Storm');
      expect(storm.getElementsByTagName('desc')[0].textContent).toBe('A storm');
      expect(icon.getElementsByTagName('title')[0].textContent).toBe('Directory icon');
      expect(icon.getElementsByTagName('desc')[0].textContent).toBe('An icon in a directory');
    });

    it('adds nothing to the shape without an entry', async() => {
      expect.hasAssertions();

      const sprite = await compileShapes({ meta }, 'symbol');
      const other = byId(sprite, 'other');

      expect(other.getElementsByTagName('title')).toHaveLength(0);
      expect(other.getElementsByTagName('desc')).toHaveLength(0);
    });
  });
});

describe.each(['align', 'meta'])('C6: errors in shape.%s', option => {
  const prefix = file => `shape.${option} "${file}": `;

  it('throws with the prefix if the file is missing, and keeps the ENOENT error as the cause', () => {
    expect.hasAssertions();

    const file = path.join(scratch, `c6-missing-${option}.yaml`);
    const error = configError(option, file);

    expect(error.message.startsWith(prefix(file))).toBe(true);
    expect(error.cause).toBeInstanceOf(Error);
    expect(error.cause.code).toBe('ENOENT');
  });

  it('throws with the prefix for invalid YAML, and keeps the YAMLException as the cause', () => {
    expect.hasAssertions();

    const file = write(`c6-invalid-${option}.yaml`, 'key: [unclosed\n  other: : value\n');
    const error = configError(option, file);

    expect(error.message.startsWith(prefix(file))).toBe(true);
    expect(error.cause).toBeInstanceOf(YAMLException);
  });

  it('throws "expected a mapping" if the root is a list', () => {
    expect.hasAssertions();

    const file = write(`c6-list-${option}.yaml`, '- one\n- two\n');
    const error = configError(option, file);

    expect(error.message.startsWith(prefix(file))).toBe(true);
    expect(error.message).toContain('expected a mapping');
  });

  it('throws "expected a mapping" if the root is a scalar', () => {
    expect.hasAssertions();

    const file = write(`c6-scalar-${option}.yaml`, 'just some text\n');
    const error = configError(option, file);

    expect(error.message.startsWith(prefix(file))).toBe(true);
    expect(error.message).toContain('expected a mapping');
  });
});

describe('C7: values of an align file', () => {
  let counter = 0;

  /**
   * @param {string} yaml     Contents of the align file
   * @returns {object}        Alignment data
   */
  const alignOf = yaml => new SVGSpriterConfig({ log: false, shape: { align: write(`c7-${counter++}.yaml`, yaml) } }).shape.align;

  it('clamps numbers outside of 0..1', () => {
    expect.hasAssertions();

    const align = alignOf('icon:\n  "%s-over": 2\n  "%s-under": -1\n  "%s-inside": 0.25\n');

    expect(align.icon).toStrictEqual({ '%s-over': 1, '%s-under': 0, '%s-inside': 0.25 });
  });

  it('accepts a numeric string', () => {
    expect.hasAssertions();

    const align = alignOf('icon:\n  "%s": "0.5"\n');

    expect(align.icon).toStrictEqual({ '%s': 0.5 });
  });

  it.each([
    ['a non-numeric string', 'abc'],
    ['a boolean', 'true'],
    ['a list', '[1, 2]'],
    ['null', 'null']
  ])('throws for %s as a template value, naming the key and the template', (_description, value) => {
    expect.hasAssertions();

    const file = write(`c7-invalid-${_description.replaceAll(' ', '-')}.yaml`, `my-icon:\n  "%s-tmpl": ${value}\n`);
    const error = configError('align', file);

    expect(error.message.startsWith(`shape.align "${file}": `)).toBe(true);
    expect(error.message).toContain('"my-icon"');
    expect(error.message).toContain('"%s-tmpl"');
  });

  it('ignores entries whose value is not a mapping', () => {
    expect.hasAssertions();

    const align = alignOf('SOME: true\nOTHER: text\nLIST: [1]\nicon:\n  "%s": 1\n');

    expect(align).toStrictEqual({ ...DEFAULT_ALIGN, icon: { '%s': 1 } });
  });
});

describe.each([
  ['align', DEFAULT_ALIGN],
  ['meta', {}]
])('C8: shape.%s files without content', (option, defaults) => {
  const read = file => new SVGSpriterConfig({ log: false, shape: { [option]: file } }).shape[option];

  it('yields the defaults for an empty file', () => {
    expect.hasAssertions();

    expect(read(write(`c8-empty-${option}.yaml`, ''))).toStrictEqual(defaults);
  });

  it('yields the defaults for a file with comments only', () => {
    expect.hasAssertions();

    expect(read(write(`c8-comments-${option}.yaml`, '# nothing to see\n\n   # here\n'))).toStrictEqual(defaults);
  });

  it('yields the defaults for a `~` document', () => {
    expect.hasAssertions();

    expect(read(write(`c8-null-${option}.yaml`, '~\n'))).toStrictEqual(defaults);
  });

  it('yields the defaults if the path is a directory', () => {
    expect.hasAssertions();

    expect(read(scratch)).toStrictEqual(defaults);
  });
});
