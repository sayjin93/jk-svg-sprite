/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

import { optimize } from 'svgo';
import { merge, prettySize as pretty } from '../utils/index.js';

/**
 * SVGO transformation
 *
 * On failure the callback receives an error whose message starts with `SVGO: `, with the
 * original error as its `cause`; the details (including the stack) are logged at debug level.
 *
 * @param {SVGShape} shape                SVG shape
 * @param {object} config                 Transform configuration
 * @param {SVGSpriter} spriter            Spriter instance
 * @param {Function} cb                   Callback
 */
export default function(shape, config, spriter, cb) {
  const defaultPluginsConfig = ['preset-default'];

  config = merge({}, config);
  // SVGO itself falls back to its default preset for any falsy `plugins`
  config.plugins = config.plugins || defaultPluginsConfig;

  // Checked here because the declaration plugins are pushed onto the list below
  if (!Array.isArray(config.plugins)) {
    cb(new TypeError('SVGO: the "plugins" option must be an array'));
    return;
  }

  if (!spriter.config.svg.xmlDeclaration) {
    // remove xml declaration if config.svg.xmlDeclaration is falsy
    config.plugins.push({
      name: 'removeXMLProcInst'
    });
  }

  if (!spriter.config.svg.doctypeDeclaration) {
    // remove docType if config.svg.doctypeDeclaration is falsy
    config.plugins.push({
      name: 'removeDoctype'
    });
  }

  const svg = shape.getSVG(false);
  const svgLength = svg.length;

  try {
    const result = optimize(svg, config);
    shape.setSVG(result.data);
    let optSVGLength = null;

    for (const transport of spriter.config.log.transports) {
      if (transport.level === 'debug') {
        optSVGLength = optSVGLength || shape.getSVG(false).length;
        const size = svgLength - optSVGLength;
        const percentage = Math.round(100 * size / svgLength);
        spriter.debug('Optimized "%s" with SVGO (saved %s / %s%%)', shape.name, pretty(size), percentage);
      }
    }
  } catch (error) {
    // The queue logs the skipped shape at error level with the message passed on
    spriter.debug('Optimizing "%s" with SVGO failed with error "%s"', shape.name, error);
    cb(new Error(`SVGO: ${error?.message ?? String(error)}`, { cause: error }));
    return;
  }

  // Outside the try: the callback runs the rest of the processing chain, whose
  // exceptions must not be caught and reported as SVGO failures
  cb(null);
}
