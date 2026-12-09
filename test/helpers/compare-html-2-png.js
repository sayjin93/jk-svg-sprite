import { launchBrowser } from './capture-browser.js';
import comparePng2Png from './compare-png-2-png.js';
import * as constants from './constants.js';

/**
 * Capture a screenshot of a URL using browser
 *
 * @param {string} HTMLPath                Input HTML file path
 * @param {string} expectedImagePath       Expected screenshot file
 */
export default async(HTMLPath, expectedImagePath) => {
  let page;

  try {
    const browser = await launchBrowser();
    const context = await browser.newContext();
    page = await context.newPage();
    const { width, height } = constants.browser;
    const previewImagePath = `${HTMLPath}.png`;

    await page.setViewportSize({ width, height });

    await page.goto(`file://${HTMLPath}`);

    // The `load` event does not guarantee that the sprite is decoded and
    // painted. Under load the screenshot was sometimes taken too early, so
    // wait for every image the page uses and for the next two frames.
    await page.evaluate(async() => {
      /* eslint-disable no-undef */
      const urls = new Set();

      for (const element of document.querySelectorAll('*')) {
        const background = getComputedStyle(element).backgroundImage;
        for (const match of background.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
          urls.add(match[1]);
        }

        if (element instanceof HTMLImageElement && element.src) {
          urls.add(element.src);
        }
      }

      await Promise.all([...urls].map(url => {
        const image = new Image();
        image.src = url;
        // A broken image must show up in the comparison, not as an error here
        return image.decode().catch(() => {});
      }));
      await document.fonts.ready;
      await new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      /* eslint-enable no-undef */
    });

    await page.screenshot({
      omitBackground: true,
      path: previewImagePath,
      type: 'png',
      clip: {
        x: 0, y: 0, width, height
      }
    });

    return comparePng2Png(previewImagePath, expectedImagePath);
  } finally {
    if (page) {
      await page.close();
    }
  }
};
