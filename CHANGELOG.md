# Changelog

All notable changes to this project are documented in this file.

## 1.7.2 — 2026-12-24

### Maintenance

* Cleared the `npm audit` findings in this repository. `cross-spawn` 7.1.2 and
  `probe-image-size` 7.5.0 are patched releases of development dependencies. `overrides` give
  `stylus` `glob` 15, and `svgo` `css-what` 8.1 and `css-select` 7 (with `domutils` 4.1), because
  the latest `stylus` and `svgo` still depend on the affected versions.
* The overrides do not reach projects that install this package: there, `svgo` 4.1.0 keeps
  resolving its own `css-what` and `domutils` until `svgo` updates them.
* Updated the development lockfile: `vite` 8.4.6.

## 1.7.1 — 2026-12-24

### Maintenance

* Updated dependencies: `js-yaml` 5.6.1.
* Updated development dependencies: `eslint` 10.17.0, `globals` 17.15.1, `typescript` 7.1.2,
  `playwright-chromium` 1.66.1. `sass` stays on 1.x, because Vite 8 only accepts `sass` 1 as a
  peer dependency.
* The tests compile Sass with `sass.compile()` instead of the legacy `renderSync()`, which is
  removed in Sass 2.

## 1.7.0 — 2026-12-09

### Added

* The Vite plugin deletes files it wrote earlier and no longer produces, such as a sprite under
  its old name after a rename, or the previous file of a cache-busted sprite. Directories that
  become empty are removed too. Only files the plugin recorded itself are deleted, never an
  input file and never anything outside the Vite `root`.
* `--watch` reports skipped shapes without `--log`: the reason goes to the error output and the
  build line reads `Built 1 file(s), skipped 1 shape(s)`. An invalid SVG used to be left out of
  the sprite without any message.

## 1.6.0 — 2026-12-09

### Added

* A Vite plugin, imported from `jk-svg-sprite/vite`. It compiles the sprites when a build or the
  dev server starts, rebuilds them when an SVG file is added, changed or deleted, and reloads the
  page. See the [Vite plugin guide](docs/vite.md).
* `--watch` for the command line: build once, then rebuild whenever something changes in the
  directories of the input patterns.
* `--shape-transform-timeout` for the command line, the counterpart of `shape.transformTimeout`.
* Keys in `shape.align` and `shape.meta` files can name a shape by its local path without the
  extension, such as `icons/home`, in addition to the shape ID and the file name.

### Changed

* «css» and «view» sprites with a `"horizontal"` or `"vertical"` layout now have a whole number
  as their second dimension as well, like the first one and like the other layouts. A sprite
  whose widest shape is 166.67 wide is now 167 wide. Shapes that are aligned within that
  dimension move by less than one pixel as a result (a centred shape from `59.33` to `59.5`),
  in the sprite and in the stylesheets alike.
* `tsIdsName` and `tsTypeName` are checked when the `ts` format is rendered. A value that is not
  a valid TypeScript identifier, or is a reserved word, fails the compilation with an error
  instead of producing a broken file.
* Problems with a `shape.align` or `shape.meta` file are reported with an error that starts
  with the option and the path, such as `shape.align "align.yaml": …`. This covers a missing
  file, invalid YAML, a file that holds a list, and positioning values that are not numbers. A
  file with nothing but comments now counts as empty.

### Fixed

* A `shape.align` file with a key that ends in `.svg` or contains a directory no longer crashes
  with `TypeError: Cannot set properties of undefined`. A meta data file passed as `shape.align`
  by mistake is reported as such.
* The configuration object passed to the spriter is no longer modified. Creating two spriters
  from the same object used to give the second one no padding, and `compile(config)` wrote the
  mode name into the caller's objects.
* `position.absolute.xy` in the templating data matches `position.absolute.x` and `.y` for shapes
  that are aligned within the sprite. It used to keep the unaligned position.
* `url()` references are only renamed where they are real URLs. Text inside CSS comments and
  strings, and look-alikes such as `url (#a)` with a space, are left alone.
* A `<![CDATA[ … ]]>` section in a `<style>` element stays a CDATA section when IDs or class
  names are namespaced. It used to be turned into escaped text (`&gt;` for `>`).
* Edits a custom transformation makes on `shape.dom` are no longer undone by a later
  transformation that works on `shape.svg.current`.
* The `Skipping "…"` log line stays on one line when the error message has several. The full
  message follows at the verbose level.
* The descriptions of `--symbol-example-dest` and `--stack-example-dest` name the right base
  directory. `--svg-namespace-prefix` and `--stack-rootviewbox` are listed in the command line
  guide.
* Two test runs at the same time no longer delete each other's temporary files.

## 1.5.2 — 2026-12-07

### Fixed

* Displaced shape copies in «css» and «view» sprites with a `"vertical"` or `"horizontal"`
  layout are now drawn where the stylesheet says they are. A copy was drawn too far along the
  sprite, by the position of the shape it copies, unless one of the two was the first shape in
  the sprite. Such sprites showed an empty area for the copy and painted it outside its place.
  Only the `x` and `y` attributes of the copies' `<use>` elements change; positions in the
  stylesheets and in the templating data are the same as before.

## 1.5.1 — 2026-12-07

### Fixed

* «css» and «view» sprites with a `"vertical"` or `"horizontal"` layout no longer crash with a
  `TypeError` when a displaced shape copy sorts before the shape it copies. This happened with
  state shapes (`icon~hover` and a copy named `icon-end~hover`), with copy templates such as
  `a-%s`, and with a custom `shape.sort`.
* Selectors in a namespaced `<style>` element keep their meaning. `rect#a` used to become
  `rect #a`, with a space that turns it into a descendant selector, so the rule stopped
  matching. A comment at the start of the `<style>` element is no longer dropped.
* `url()` values that do not point at a renamed ID are left exactly as written. They used to
  lose their quotes and inner whitespace, for example in `@import url("x.css")` and in
  `@font-face` sources. `URL(#id)` in upper case is now updated when the ID is renamed.
* A `url()` or `href` value that happens to be the name of a built-in object property, such as
  `constructor`, is no longer replaced with garbage.

### Changed

* On the command line, the default sprite file name of the «view», «defs», «symbol» and
  «stack» modes is now `svg/sprite.<mode>.svg`, as documented and as in the API. It used to be
  `svg/sprite.css.svg` for every mode. Pass `--<mode>-sprite svg/sprite.css.svg` to keep the old
  name.
* The text of a namespaced `<style>` element is no longer passed through CSSO. Apart from the
  renamed selectors and references it is kept as written, with leading and trailing whitespace
  removed. Shapes optimized by SVGO are unaffected, as SVGO minifies styles itself.

### Maintenance

* Removed the direct `csso` dependency.

## 1.5.0 — 2026-12-07

### Added

* `render: { ts: true }`, a new bundled output format for all five modes. It writes
  `<mode dest>/sprite.ts`, a TypeScript module that exports the shape IDs of the sprite as a
  `const` array (`spriteIds`) and a union type (`SpriteId`), so that icon names are checked by
  the compiler. The templating variables `tsIdsName` and `tsTypeName` rename the two exports.
  On the command line the option is `--<mode>-render-ts`.
* `jsString`, a builtin templating function that returns a string as a double-quoted JavaScript
  string literal.

### Fixed

* Namespacing no longer damages or rejects `<style>` content it used to mishandle. `@keyframes`
  blocks and nested `@media` rules came out with duplicated fragments, and `@import` rules were
  dropped. `@charset`, `@namespace`, `@page`, `@layer`, `@container`, nested style rules and
  invalid CSS made the shape fail. All of these are now kept as written, with the selectors
  inside them renamed.
* ID and class selectors are now renamed token by token. A class `st1` no longer renames part
  of `.st10`, text inside attribute selectors such as `[href="#a"]` is left alone, and selectors
  written with escapes (`.a\:b`) are renamed too.

### Changed

* Whitespace and comments between the rules of a `<style>` element are now kept when a shape is
  namespaced. They used to be removed, so the sprite of a run without SVGO can be a few bytes
  larger.

### Maintenance

* Replaced the unmaintained `cssom` dependency and `css-selector-parser` with `css-tree`, which
  SVGO already installs. The package now has one runtime dependency fewer.

## 1.4.0 — 2026-12-07

### Added

* `shape.transformTimeout`: the time in milliseconds a single shape transform may take to call
  back, `30000` by default. A transform that never calls back used to stall `compile()` forever
  without any message. Now the shape is skipped with an error once the time is up. Set it to `0`
  to turn the timeout off.

### Changed

* A shape that SVGO cannot optimize now produces one error line instead of two. The line reads
  `Skipping "<file>" (SVGO: <message>)`; the detailed line with the stack trace is logged at
  `debug` level. An SVGO `plugins` option that is not an array is reported with a clear message.
* An exception thrown by your own code while the SVGO transform is running, for example from a
  `compile()` callback, is no longer caught and reported as an SVGO failure. It now surfaces
  like any other exception.

### Fixed

* `data.<mode>.shapes[n].svg` of the «defs», «symbol» and «stack» modes now keeps the value of
  the compile run it belongs to. It used to be computed when read, so reading it after a later
  run returned that run's state. HTML examples of these modes no longer serialize every shape
  twice.
* `shape.title` and `shape.description` point at the elements of the current document again
  after `shape.resetNamespace()`.

## 1.3.1 — 2026-12-07

### Fixed

* A global `svg.precision` of `0` now gives integer positions, as it already did in a mode's own
  `svg` object. It used to be treated as missing and meant full precision. A non-numeric value
  now means full precision instead of producing `NaN`.
* Class names no longer clash after shapes are added to a spriter that has already compiled.
  With `namespaceIDs` off and `namespaceClassnames` on, growing past 26 shapes left the earlier
  shapes with their one-letter prefix while new ones got a two-letter prefix, and the two could
  collide. `shape.resetNamespace()` now undoes the namespacing whatever options were used.
* Compiling the same spriter again now gives the same output when a mode turns namespacing on
  while it is off globally. Shapes used to swap namespaces between runs unless they had been
  added in ID order.

### Changed

* On a second or later compile, shapes keep the namespace they got in the first one, and shapes
  added in between take the next free ones. When the namespaces grow longer (more than 26
  shapes), they are reassigned in the order the shapes were added rather than in ID order. The
  output of a first compile is unchanged.

## 1.3.0 — 2026-12-07

### Fixed

* A custom shape transform that throws, returns a rejecting promise, calls its callback twice or
  passes extra values to it no longer breaks the run. A failing transform now skips the shape
  with an error log, a repeated callback is ignored, and extra values are dropped. Before,
  `add()` could throw, the process could crash on an uncaught exception, and `compile()`
  could hang.
* The namespacing options `namespaceIDs`, `namespaceClassnames` and `namespaceIDPrefix` now
  work in a mode's own `svg` object. They used to be read from the global `svg` options only.
  `shape.setNamespace()` accepts these options as an optional second argument.
* A mode's own `svg.precision` is parsed to an integer like the global option, so values such
  as `'2.5'` no longer produce broken rounding.

### Changed

* When two sprites of one compile run resolve to the same output path, an error is logged for
  that path. This happens with two sprites of the same mode that have no `dest` or `sprite`
  of their own. The compile result is unchanged.

## 1.2.2 — 2026-12-07

### Fixed

* A shape transform that calls `callback(false)` no longer hangs the spriter. The shape is
  dropped without an error, a line is logged at `verbose` level, and compilation carries on.
  `compile()` used to never finish in this case.
* A mode's own `svg.transform` now accepts a function or a list of functions, like the global
  option, and replaces the global list for that mode. A function used to fail with "not
  iterable", and a list was merged into the global one position by position.
* «defs», «symbol» and «stack» sprites under a custom key now keep that key. Two sprites of the
  same mode used to overwrite each other's templating data in the compile result, and the HTML
  example was named after the mode instead of the key.

## 1.2.1 — 2026-12-07

### Fixed

* A shape transform that reports an error no longer crashes the spriter with a `TypeError`. The
  shape is skipped and an error is logged, as already happened for unparsable files. The same
  applies to errors while complementing a shape.
* `fileSize` in the templating data is now filled in for every mode whose `example` option is
  enabled. It used to be `null` in all cases, so the bundled example documents showed no file
  sizes.
* «symbol» sprites no longer keep a redundant `xmlns` declaration on `<svg>` elements nested
  inside a shape. In all modes, a redundant declaration below an element that declares nothing
  itself is now removed as well.
* Displaced shape copies written as standalone files (`shape.dest`, `getShapes()`) now declare
  the `xlink` prefix they use. They were not well-formed before.
* Namespacing IDs in a shape that binds the XLink namespace to a prefix other than `xlink` (for
  example `x:href`) now updates that attribute. It used to leave it pointing at the old ID and
  add a second, undeclared `xlink:href` attribute.

## 1.2.0 — 2026-12-07

### Added

* TypeScript declarations. The package now ships `lib/index.d.ts`, which types the configuration,
  the spriter methods, the compile results, the templating data and the `shape` object passed to
  custom transforms. All types are exported by name, for example `Config`, `Modes`, `SVGShape`
  and `CompileResult`. They describe this package rather than upstream *svg-sprite*, so
  `@types/svg-sprite` is not needed.

### Fixed

* `compile()` called without a callback no longer throws `null` after a successful run. It used
  to throw on every call, which also kept the `compiled` event from being emitted.

### Maintenance

* Added `@types/vinyl` as a dependency, so that the vinyl `File` type in the declarations
  resolves for consumers.
* The declarations are type-checked in CI and before publishing (`npm run test:types`).

## 1.1.0 — 2026-12-07

### Changed

* ID and class name namespacing now walks each shape's DOM once instead of running XPath
  queries. Sprites built from large, unoptimized SVGs compile about five times faster; the
  output is unchanged.
* Serializing a shape no longer deep-clones its DOM. Each sprite mode now clones only the shape's
  root element, which makes builds several times faster again, with or without SVGO. The output
  is unchanged. `shape.getSVG()` accepts a third argument, `rootTransform`, which a caller sets
  to `true` when its transform callback only modifies the root element.
* Attribute names are matched case-sensitively while namespacing. An attribute such as `ID="a"`
  was previously treated as an `id` and rewritten to a broken value; it is now left alone.

### Fixed

* Shapes inside a sprite no longer carry redundant namespace declarations. Every shape used to
  repeat `xmlns="http://www.w3.org/2000/svg"`, and every element with an `xlink:` attribute
  repeated `xmlns:xlink`, although the sprite root already declares both. Sprites are smaller as
  a result, and inline sprites (`mode.<mode>.inline`) now contain no SVG namespace declarations,
  as documented. Declarations a shape really needs, such as those below a `<foreignObject>`, are
  kept. Standalone shape files are unchanged.

### Maintenance

* Removed the `xpath` dependency.

## 1.0.3 — 2026-12-07

### Maintenance

* Updated dependencies: `xpath` 0.1.0, `js-yaml` 5.5.1. `xpath` 0.1.0 has breaking changes
  (single-node selection returns `null` instead of `undefined`), none of which affect this
  package.
* Updated development dependencies: `eslint` 10.16.0, `globals` 17.15.0, `vitest` and
  `@vitest/coverage-v8` 5.1.2, `sass` 1.108.2, `playwright-chromium` 1.65.2.

## 1.0.2 — 2026-10-17

### Changed

* The bundled HTML example templates now identify the sprite as *jk-svg-sprite* and link to this
  repository, rather than the upstream project.

### Fixed

* Corrected leftover *svg-sprite* naming in the documentation, including stale command line
  examples and a broken `lib/svg-sprite/shape.js` path reference.
* The README now credits [svg-sprite](https://github.com/svg-sprite/svg-sprite) as the project
  this one was forked from.

### Maintenance

* Updated dependencies: `js-yaml` 5.5.0, `xpath` 0.0.35.
* Updated development dependencies: `eslint` 10.13.0, `globals` 17.13.0, `vitest` and
  `@vitest/coverage-v8` 5.0.5, `sass` 1.105.2, `playwright-chromium` 1.64.1, `pixelmatch` 8.0.0.

## 1.0.1 — 2026-09-24

### Maintenance

* This changelog is now included in the published package.
* Updated dependencies: `js-yaml` 5.4.2, `yargs` 18.2.0.
* Updated development dependencies: `eslint` 10.11.0, `vitest` and `@vitest/coverage-v8` 5.0.1,
  `sass` 1.105.0.

## 1.0.0 — 2026-09-10

Initial release.

### Features

* Five sprite modes: `css`, `view`, `defs`, `symbol` and `stack`.
* Stylesheet rendering via [Mustache](https://mustache.github.io/) templates, in CSS, Sass, LESS
  and Stylus, plus optional HTML example documents.
* Shape alignment and duplication driven by a YAML descriptor.
* Meta data injection (`title` / `description`) from a YAML descriptor.
* SVG optimisation through [SVGO](https://github.com/svg/svgo), with custom transforms supported.
* Shape ID and CSS class namespacing to prevent collisions between sprited shapes.
* Command line interface (`jk-svg-sprite`) alongside the programmatic API.

### Technical

* ESM-only (`"type": "module"` with an `exports` map). Requires Node.js 22 or newer;
  Node 22.12+ can also `require()` the package.
* 11 runtime dependencies.
* Test suite runs on [Vitest](https://vitest.dev/), including visual regression coverage that
  rasterises generated sprites in Chromium and compares them against reference images.
