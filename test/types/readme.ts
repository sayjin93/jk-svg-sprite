// The TypeScript example from README.md; keep the two in sync.
import SVGSpriter, { type Config, type ShapeTransformCallback } from 'jk-svg-sprite';

const logSize: ShapeTransformCallback = (shape, spriter, callback) => {
  spriter.info(`${shape.id}: ${shape.getSVG(false).length} bytes`);
  callback();
};

const config: Config = {
  shape: { transform: ['svgo', logSize] },
  mode: {
    css: { render: { css: true } },
    symbol: { inline: true }
  }
};

const spriter = new SVGSpriter(config);
const { result } = await spriter.compileAsync();
const sprite = result.css.sprite;

export { sprite };
