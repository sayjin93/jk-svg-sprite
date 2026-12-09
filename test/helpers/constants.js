import path from 'node:path';

export const tmpRoot = path.resolve(path.join(import.meta.dirname, '../../tmp'));

// Set by test/vitest/setup.global.js, one value per test run.
export const tmpRunVariable = 'JK_SVG_SPRITE_TEST_RUN';

export const paths = {
  tmp: path.join(tmpRoot, process.env[tmpRunVariable] ?? 'default'),
  fixtures: path.resolve(path.join(import.meta.dirname, '../fixture')),
  expectations: path.resolve(path.join(import.meta.dirname, '../expected'))
};

export const browser = {
  width: 1280,
  height: 1024
};
