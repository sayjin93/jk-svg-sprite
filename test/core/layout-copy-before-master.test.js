/**
 * End-to-end tests of css and view sprites with vertical or horizontal layout whose displaced copies sort
 * before their masters (mode/css.js `_layout()`), run against real spriters:
 *
 * C1. a copy of a state shape (`weather-storm-end~hover` sorts before `weather-storm~hover`)
 * C2. a template that puts the copy before the master (`a-%s`), no states involved
 * C3. a custom `shape.sort` that reverses the order, so that every copy sorts before its master
 *
 * Each runs for css and view, vertical and horizontal, with SVGO on and off. Before the fix, the compile
 * threw `TypeError: Cannot read properties of undefined (reading 'x')` (or `'y'`).
 *
 * The offset of the `<use>` of a copy is its position minus the position of its master on both axes (a `<use>` adds its
 * x/y to those of the nested master SVG), so the offset on the layout axis is pinned for every copy as well. The
 * relation to the positions of the cells is tested in layout-copy-position.test.js.
 */

import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import SVGSpriter from '../../lib/index.js';
import { addFixtureFiles } from '../helpers/add-files.js';
import { paths } from '../helpers/constants.js';

const cwdSingle = path.join(paths.fixtures, 'svg/single');
const alignEnd = path.join(paths.fixtures, 'yaml/align.end.yaml');
const alignPrefix = path.join(paths.fixtures, 'yaml/align.prefix.yaml');

const reverse = (a, b) => a.id === b.id ? 0 : (a.id > b.id ? -1 : 1);

/**
 * Expected `[name, master, x, y]` of `data.<key>.shapes`, in order, by layout
 */
const SCENARIOS = {
  state: {
    files: ['weather-clear.svg', 'weather-storm.svg', 'weather-storm~hover.svg'],
    align: alignEnd,
    sort: undefined,
    shapes: {
      vertical: () => [
        ['weather-clear', null, 0, 0],
        ['weather-clear-end', 'weather-clear', 0, -48],
        ['weather-storm', null, 0, -96],
        ['weather-storm-end', 'weather-storm', 0, -144],
        ['weather-storm-end~hover', 'weather-storm~hover', -4, -192],
        ['weather-storm~hover', null, 0, -241]
      ],
      horizontal: svgo => [
        ['weather-clear', null, 0, 0],
        ['weather-clear-end', 'weather-clear', -48, -1],
        ['weather-storm', null, -96, 0],
        ['weather-storm-end', 'weather-storm', -144, -1],
        ['weather-storm-end~hover', 'weather-storm~hover', -192, 0],
        ['weather-storm~hover', null, svgo ? -236 : -237, 0]
      ]
    },
    // [master id, copy id, attribute of the <use>] for the axis that is not the layout axis
    secondary: {
      vertical: [['weather-clear', 'weather-clear-end', null], ['weather-storm', 'weather-storm-end', null], ['weather-storm~hover', 'weather-storm-end~hover', '4']],
      horizontal: [['weather-clear', 'weather-clear-end', '1'], ['weather-storm', 'weather-storm-end', '1'], ['weather-storm~hover', 'weather-storm-end~hover', null]]
    },
    // [copy id, attribute of the <use> on the layout axis]: master position - copy position (the master sorts after the copy of the state shape)
    primary: {
      vertical: () => [['weather-clear-end', '48'], ['weather-storm-end', '48'], ['weather-storm-end~hover', '-49']],
      horizontal: svgo => [['weather-clear-end', '48'], ['weather-storm-end', '48'], ['weather-storm-end~hover', svgo ? '-44' : '-45']]
    }
  },
  template: {
    files: ['weather-clear.svg', 'weather-storm.svg'],
    align: alignPrefix,
    sort: undefined,
    shapes: {
      vertical: () => [
        ['a-weather-clear', 'weather-clear', 0, 0],
        ['a-weather-storm', 'weather-storm', 0, -48],
        ['weather-clear', null, 0, -96],
        ['weather-storm', null, 0, -144]
      ],
      horizontal: () => [
        ['a-weather-clear', 'weather-clear', 0, 0],
        ['a-weather-storm', 'weather-storm', -48, 0],
        ['weather-clear', null, -96, 0],
        ['weather-storm', null, -144, 0]
      ]
    },
    secondary: {
      vertical: [['weather-clear', 'a-weather-clear', null], ['weather-storm', 'a-weather-storm', null]],
      horizontal: [['weather-clear', 'a-weather-clear', null], ['weather-storm', 'a-weather-storm', null]]
    },
    primary: {
      vertical: () => [['a-weather-clear', '-96'], ['a-weather-storm', '-96']],
      horizontal: () => [['a-weather-clear', '-96'], ['a-weather-storm', '-96']]
    },
    // The first copy is at 0, the master at 96: the zero position is reworked relative to the master
    first: { vertical: ['a-weather-clear', 'y', '-96'], horizontal: ['a-weather-clear', 'x', '-96'] }
  },
  reversed: {
    files: ['weather-clear.svg', 'weather-storm.svg'],
    align: alignEnd,
    sort: reverse,
    shapes: {
      vertical: () => [
        ['weather-storm-end', 'weather-storm', 0, 0],
        ['weather-storm', null, 0, -48],
        ['weather-clear-end', 'weather-clear', 0, -96],
        ['weather-clear', null, 0, -144]
      ],
      horizontal: () => [
        ['weather-storm-end', 'weather-storm', 0, 0],
        ['weather-storm', null, -48, 0],
        ['weather-clear-end', 'weather-clear', -96, 0],
        ['weather-clear', null, -144, 0]
      ]
    },
    secondary: {
      vertical: [['weather-storm', 'weather-storm-end', null], ['weather-clear', 'weather-clear-end', null]],
      horizontal: [['weather-storm', 'weather-storm-end', null], ['weather-clear', 'weather-clear-end', null]]
    },
    primary: {
      vertical: () => [['weather-storm-end', '-48'], ['weather-clear-end', '-48']],
      horizontal: () => [['weather-storm-end', '-48'], ['weather-clear-end', '-48']]
    },
    first: { vertical: ['weather-storm-end', 'y', '-48'], horizontal: ['weather-storm-end', 'x', '-48'] }
  }
};

/**
 * @param {string} key              Mode
 * @param {string} layout           Layout
 * @param {boolean} svgo            Whether to run SVGO
 * @param {object} scenario         Scenario
 * @returns {Promise<{sprite: string, data: object}>}   Sprite and mode data
 */
const compile = async(key, layout, svgo, scenario) => {
  const spriter = new SVGSpriter({
    log: false,
    shape: {
      align: scenario.align,
      transform: svgo ? ['svgo'] : [],
      ...(scenario.sort ? { sort: scenario.sort } : {})
    },
    mode: { [key]: { layout } }
  });

  addFixtureFiles(spriter, scenario.files, cwdSingle);

  const { result, data } = await spriter.compileAsync();

  return { sprite: String(result[key].sprite.contents), data: data[key] };
};

/**
 * @param {string} sprite       Sprite
 * @returns {Array<object>}     Attributes of the `<use>` elements
 */
const useElements = sprite => [...new DOMParser().parseFromString(sprite, 'text/xml').getElementsByTagName('use')].map(use => ({
  href: use.getAttribute('xlink:href'),
  id: use.hasAttribute('id') ? use.getAttribute('id') : null,
  x: use.hasAttribute('x') ? use.getAttribute('x') : null,
  y: use.hasAttribute('y') ? use.getAttribute('y') : null
}));

const COMBINATIONS = [];
for (const key of ['css', 'view']) {
  for (const layout of ['vertical', 'horizontal']) {
    for (const svgo of [true, false]) {
      for (const name of Object.keys(SCENARIOS)) {
        COMBINATIONS.push([key, layout, svgo, name]);
      }
    }
  }
}

describe('css and view sprites with displaced copies that sort before their masters', () => {
  it.each(COMBINATIONS)('%s, %s layout, svgo %s, scenario %s: compiles and positions copies relative to masters', async(key, layout, svgo, name) => {
    expect.hasAssertions();

    const scenario = SCENARIOS[name];
    const { sprite, data } = await compile(key, layout, svgo, scenario);

    // Every shape, in sorted order, with the master of each copy and the (normalised) position
    expect(data.shapes.map(shape => [shape.name, shape.master, shape.position.absolute.x + 0, shape.position.absolute.y + 0])).toStrictEqual(scenario.shapes[layout](svgo));

    // Every copy has a master that is a shape of the sprite
    const names = new Set(data.shapes.map(shape => shape.name));
    const copies = data.shapes.filter(shape => shape.master);
    expect(copies.length).toBeGreaterThan(0);
    for (const copy of copies) {
      expect(names.has(copy.master)).toBe(true);
    }

    // The sprite has one <use> per copy, referencing the master's ID (the view mode appends "-" to the IDs of the nested SVGs)
    const suffix = key === 'view' ? '-' : '';
    const uses = useElements(sprite);
    expect(uses).toHaveLength(copies.length);
    expect(uses.map(use => use.href).toSorted()).toStrictEqual(copies.map(copy => `#${copy.master}${suffix}`).toSorted());
    if (key === 'css') {
      expect(uses.map(use => use.id).toSorted()).toStrictEqual(copies.map(copy => copy.name).toSorted());
    } else {
      expect(uses.every(use => use.id === null)).toBe(true);
    }

    // Displacement on the axis the layout does not use
    for (const [master, copy, offset] of scenario.secondary[layout]) {
      const use = uses.find(candidate => candidate.href === `#${master}${suffix}` && (key === 'view' || candidate.id === copy));
      expect(use[layout === 'vertical' ? 'x' : 'y']).toBe(offset);
    }

    // The offset on the layout axis of every copy: master position - copy position
    const layoutAxis = layout === 'vertical' ? 'y' : 'x';
    expect(scenario.primary[layout](svgo)).toHaveLength(copies.length);
    for (const [copy, offset] of scenario.primary[layout](svgo)) {
      const master = data.shapes.find(shape => shape.name === copy).master;
      const use = uses.find(candidate => candidate.href === `#${master}${suffix}` && (key === 'view' || candidate.id === copy));
      expect(use[layoutAxis], `${copy}: ${layoutAxis} of the <use>`).toBe(offset);
    }

    // A copy at position 0 is reworked relative to a master that sorts after it
    if (scenario.first) {
      const [copy, axis, value] = scenario.first[layout];
      const master = data.shapes.find(shape => shape.name === copy).master;
      const use = uses.find(candidate => candidate.href === `#${master}${suffix}` && (key === 'view' || candidate.id === copy));
      expect(use[axis]).toBe(value);
    }
  }, 60_000);

  it('css vertical with SVGO on: the copy of a state shape has the use element of the report', async() => {
    expect.hasAssertions();

    const { sprite, data } = await compile('css', 'vertical', true, SCENARIOS.state);

    expect(sprite).toContain('<use xlink:href="#weather-storm~hover" id="weather-storm-end~hover" x="4" y="-49"/>');
    expect(data.shapes.find(shape => shape.name === 'weather-storm-end~hover').master).toBe('weather-storm~hover');
  }, 60_000);

  it('the copy of a state shape is displaced like the copy of the plain shape: to the far edge of the secondary axis', async() => {
    expect.hasAssertions();

    for (const [layout, axis, extent, size] of [['vertical', 'x', 'spriteWidth', 'width'], ['horizontal', 'y', 'spriteHeight', 'height']]) {
      const { data } = await compile('css', layout, true, SCENARIOS.state);
      const byName = Object.fromEntries(data.shapes.map(shape => [shape.name, shape]));

      // align 1: the copy sits at the far edge (-(sprite extent - own extent)), the master at align 0
      for (const name of ['weather-storm-end', 'weather-storm-end~hover']) {
        expect(byName[name].position.absolute[axis]).toBeCloseTo(-(data[extent] - byName[name][size].outer), 0);
      }

      expect(byName['weather-storm'].position.absolute[axis] + 0).toBe(0);
      expect(byName['weather-storm~hover'].position.absolute[axis] + 0).toBe(0);
    }
  }, 60_000);
});
