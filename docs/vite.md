# jk-svg-sprite

This file is part of the documentation of *jk-svg-sprite* — a free low-level Node.js module that **takes a bunch of SVG files**, optimizes them and creates **SVG sprites** of several types. The package is [hosted on GitHub](https://github.com/sayjin93/jk-svg-sprite).

## Vite plugin

The package ships a plugin for [Vite](https://vite.dev/) as `jk-svg-sprite/vite`. It compiles the sprites when a build or the dev server starts, and again whenever one of the SVG files is added, changed or deleted while the dev server runs. The page is then reloaded.

```js
// vite.config.js
import { defineConfig } from 'vite';
import svgSprite from 'jk-svg-sprite/vite';

export default defineConfig({
  plugins: [
    svgSprite({
      input: 'src/icons/*.svg',
      config: {
        dest: 'public',
        mode: {
          symbol: {
            dest: '.',
            sprite: 'icons.svg',
            render: { ts: { dest: '../src/icons' } }
          }
        }
      }
    })
  ]
});
```

This writes `public/icons.svg` and `src/icons.ts`. The files are ordinary files on disk: reference the sprite as `/icons.svg#<id>` and import the [shape IDs](configuration.md#shape-ids-for-typescript) from `src/icons.ts`. A file is only written when its contents changed, so an unchanged sprite causes no reload. Whether you commit the generated files or ignore them is up to you.

### Options

Option    | Type                      | Description |
--------- | ------------------------- | ----------- |
`input`   | String or Array           | Glob pattern(s) for the SVG files, relative to the Vite `root`. Required. |
`config`  | Object or Function        | The [configuration](configuration.md) of *jk-svg-sprite*, or a function that returns it. `dest` is relative to the Vite `root` and defaults to it. Required. |
`baseDir` | String                    | Directory, relative to the Vite `root`, that the shape names are relative to. By default this is the directory part of each pattern in front of the first wildcard, so `src/icons/**/*.svg` turns `src/icons/nav/home.svg` into the ID `nav--home`. |

### Behaviour

* During `vite build` an error, such as a pattern that matches no file, fails the build. In the dev server it is logged and the server keeps running.
* Files the plugin wrote are never treated as input, also when the sprite is written into a directory the patterns match.
* A file the plugin wrote earlier and no longer produces is deleted after the next successful build, together with directories that become empty. This covers a renamed sprite and the old file of a cache-busted sprite. To recognise its own files across restarts, the plugin keeps a list in Vite's cache directory (`node_modules/.vite/jk-svg-sprite`). Only files on that list are ever deleted, never an input file and never anything outside the Vite `root`. Without the list, for example after the cache directory was cleared, older files stay.
* `vite` is an optional peer dependency (version 5 or later). The plugin itself imports nothing from it.
