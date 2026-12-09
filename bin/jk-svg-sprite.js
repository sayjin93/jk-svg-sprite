#!/usr/bin/env node

/**
 * jk-svg-sprite is a Node.js module for creating SVG sprites
 *
 * @see https://github.com/sayjin93/jk-svg-sprite
 * @license MIT https://github.com/sayjin93/jk-svg-sprite/blob/main/LICENSE
 */

/**
 * Module dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { format } from 'node:util';
import File from 'vinyl';
// js-yaml 5 is ESM and exposes no default export
import { load as loadYaml } from 'js-yaml';
// yargs 18 is ESM-only and no longer exports a pre-built singleton, so the
// instance has to be constructed explicitly from argv
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import SVGSpriter from '../lib/index.js';
import { isObject, merge, zipObject } from '../lib/core/utils/index.js';

// `__dirname` does not exist in ESM
const currentDirectory = import.meta.dirname;

// yargs' automatic version detection resolves the nearest package.json from the
// working directory, which is the *consuming* project once installed. Read our
// own manifest explicitly instead.
const { version: packageVersion } = JSON.parse(
  fs.readFileSync(path.resolve(currentDirectory, '../package.json'), 'utf8')
);

let cli = yargs(hideBin(process.argv))
  .usage('Create one or multiple sprites of the given SVG files, optionally along with some stylesheet resources.\nUsage: $0 [options] files')
  .version(packageVersion)
  .help('help', 'Display this help information')
  .wrap(null)
  .example('$0 --css --css-render-css --css-example --dest=out assets/*.svg', 'Create a CSS sprite of the given SVG files including example document to the subdirectory "out"')
  .example('$0 -cD out --ccss --cx assets/*.svg', 'Same as above')
  .example('$0 -cD out --cscss -p 10 assets/*.svg', 'Render Sass instead of CSS and add 10px padding around all shapes (no example document this time)')
  .showHelpOnFail(true)
  .demandCommand(1);

const optionsMap = {};

// Characters that make a path segment a glob pattern
const GLOB_CHARACTERS = /[*?[\]{}]/;

// Time to wait for further file system events before rebuilding (watch mode)
const WATCH_DEBOUNCE = 150;

/**
 * Add a command line option
 *
 * @param {string} name Option name
 * @param {object} option Option configuration
 */
function addOption(name, option) {
  let alias = name;

  // If the this is an option itself
  if ('description' in option) {
    if ('alias' in option) {
      alias = option.alias;
      cli = cli.alias(alias, name);
    }

    cli = cli.describe(alias, option.description);

    if ('default' in option) {
      const template = name.endsWith('-template');
      const def = template ? path.resolve(path.dirname(currentDirectory), option.default) : option.default;
      cli = cli.default(alias, def);

      if (option.default === true || option.default === false) {
        cli = cli.boolean(name);
      }
    } else if (option.required) {
      cli = cli.demandOption(alias);
    }

    if ('map' in option) {
      optionsMap[option.map] = name;
    }
  }

  const { description, alias: optAlias, default: optDefault, map, ...children } = option;
  for (const [key, value] of Object.entries(children)) {
    addOption(`${name}-${key}`, value);
  }
}

/**
 * Add a value to the global configuration
 *
 * @param {object} store Configuration
 * @param {Array<string>} path Path
 * @param {any} value Value
 */
function addConfigMap(store, path, value) {
  const key = path.shift();
  if (path.length) {
    if (!(key in store) || !isObject(store[key])) {
      store[key] = {};
    }

    addConfigMap(store[key], path, value);
  } else {
    store[key] = value;
  }
}

/**
 * Recursively write files to disc
 *
 * @param {object} files          Files
 * @param {Array<string>} [paths]  Collects the paths of the written files
 * @returns {number}              Number of written files
 */
function writeFiles(files, paths) {
  let written = 0;

  for (const file of Object.values(files)) {
    if (!isObject(file)) {
      continue;
    }

    if (file.constructor === File) {
      fs.mkdirSync(path.dirname(file.path), { recursive: true });
      fs.writeFileSync(file.path, file.contents);
      paths?.push(path.resolve(file.path));
      ++written;
    } else {
      written += writeFiles(file, paths);
    }
  }

  return written;
}

/**
 * Create a fresh configuration from the command line arguments and the external JSON config file
 *
 * A spriter must not share its configuration with another one, so every call reads all
 * referenced files again and returns a new object.
 *
 * @param {object} argv Parsed command line arguments
 * @returns {object}    Configuration
 */
function createConfig(argv) {
  const config = {};
  let JSONConfig = { mode: {} };

  // Map all arguments to a global configuration object
  for (const [key, value] of Object.entries(optionsMap)) {
    if (!(value in argv)) {
      continue;
    }

    addConfigMap(config, key.split('.'), argv[value]);
  }

  // Load external JSON config file
  if (argv.config) {
    try {
      const file = argv.config;
      const JSONConfigContent = fs.readFileSync(path.resolve(file));
      const externalConfig = JSON.parse(JSONConfigContent);

      // Make a clone of initial config for options removal checks
      JSONConfig = JSON.parse(JSONConfigContent);
      if (!('mode' in JSONConfig)) {
        JSONConfig.mode = {};
      }

      // Expand shorthand mode definitions
      if ('mode' in externalConfig && isObject(externalConfig.mode)) {
        for (const emode in externalConfig.mode) {
          if (externalConfig.mode[emode] === true) {
            const defaultEmode = {
              render: {
                css: true
              }
            };
            externalConfig.mode[emode] = defaultEmode;
            JSONConfig.mode[emode] = defaultEmode;
          }
        }
      }

      merge(config, externalConfig);
    } catch (error) {
      console.error('[ERROR] Skipping --config file due to errors ("%s")', error.message.trim());
    }
  }

  // Refine particular config options
  config.shape.spacing.padding = String(config.shape.spacing.padding).trim();
  config.shape.spacing.padding = config.shape.spacing.padding.length ?
    config.shape.spacing.padding.split(',').map(dim => Number.parseFloat(dim || 0)) :
    [];

  if (config.svg.rootAttributes && typeof config.svg.rootAttributes === 'string') {
    try {
      const JSONAttributesContent = fs.readFileSync(path.resolve(config.svg.rootAttributes));
      config.svg.rootAttributes = JSON.parse(JSONAttributesContent);
    } catch (error) {
      console.error('[ERROR] Skipping --svg-rootattrs file due to errors ("%s")', error.message.trim());
      config.svg.rootAttributes = {};
    }
  }

  // Expand transformation options
  if (typeof config.shape.transform === 'string') {
    const transform = String(config.shape.transform).trim();
    config.shape.transform = [];
    (transform.length ? transform.split(',').map(trans => String(trans).trim()) : [])
    // TODO
      .forEach(function(transform) {
        if (transform.length) {
          // --shape-transform-timeout is an option of its own, not the config file of a "timeout" transformer
          if (transform !== 'timeout' && `shape-transform-${transform}` in argv) {
            try {
              const transformConfigFile = argv[`shape-transform-${transform}`];
              const transformConfigJSON = fs.readFileSync(path.resolve(transformConfigFile), 'utf8');
              const transformConfig = transformConfigJSON.trim() ? JSON.parse(transformConfigJSON) : {};
              this.push(zipObject([transform], [transformConfig]));
            } catch {}
          } else {
            this.push(transform);
          }
        }
      }, config.shape.transform);
  }

  // Run through all sprite modes
  // TODO
  ['css', 'view', 'defs', 'symbol', 'stack'].forEach(function(mode) {
    if (!argv[mode] && !(mode in JSONConfig.mode)) {
      delete this[mode];
      return;
    }

    // Remove excessive render types
    // TODO
    ['css', 'scss', 'less', 'styl', 'ts'].forEach(function(render) {
      const arg = `${mode}-render-${render}`;
      if (render in this && !argv[arg] && (!(mode in JSONConfig.mode) || !('render' in JSONConfig.mode[mode]) || !(render in JSONConfig.mode[mode].render))) {
        delete this[render];
      }
    }, this[mode].render);

    if (!this[mode].dimensions.length) {
      this[mode].dimensions = true;
    }
  }, config.mode);

  // Remove excessive example options
  for (const mode of Object.keys(config.mode)) {
    const example = `${mode}-example`;
    if (!argv[example] && (!(mode in JSONConfig.mode) || !('example' in JSONConfig.mode[mode])) && 'example' in config.mode[mode]) {
      delete config.mode[mode].example;
    }
  }

  // Read & parse Mustache variable JSON file
  if ('variables' in config) {
    let variables = String(config.variables).trim();
    delete config.variables;
    variables = variables.length ? path.resolve(variables) : null;
    if (variables && fs.existsSync(variables)) {
      try {
        config.variables = JSON.parse(fs.readFileSync(variables));
      } catch (error) {
        console.error('[ERROR] Skipping --variables file due to errors ("%s")', error.message.trim());
      }
    }
  }

  return config;
}

/**
 * Create a spriter with a fresh configuration and add all files matching the input patterns
 *
 * @param {object} argv                Parsed command line arguments
 * @param {Function} [onNoMatch]       Called with every pattern that matches no file
 * @param {object} [logging]           Logging options
 * @param {object} [logging.log]       Logger to use instead of the silent one (i.e. unless logging is configured)
 * @param {Function} [logging.onLog]   Called with the arguments of every message passed to the logger, before it is printed
 * @returns {SVGSpriter}               Spriter
 * @throws {Error}                     In case an input file cannot be read
 */
function createSpriter(argv, onNoMatch, { log, onLog } = {}) {
  const config = createConfig(argv);
  if (log && !config.log) {
    config.log = log;
  }

  const spriter = new SVGSpriter(config);

  // Observe the messages without changing what the logger prints. Adding a file may already
  // log (e.g. an invalid SVG), so this has to happen before.
  if (onLog) {
    const logger = spriter.config.log;
    const logMessage = logger.log;
    logger.log = (...args) => {
      onLog(...args);
      return logMessage.apply(logger, args);
    };
  }

  const files = argv._.reduce((f, g) => {
    const matches = fs.globSync(String(g));
    if (!matches.length && onNoMatch) {
      onNoMatch(String(g));
    }

    return [...f, ...matches];
  }, []);

  for (let file of files) {
    let basename = file;
    file = path.resolve(file); // TODO: get rid of variable redefinition
    const stat = fs.lstatSync(file);

    if (stat.isSymbolicLink()) {
      file = fs.readlinkSync(file);
      basename = path.basename(file);
    } else {
      const basepos = basename.lastIndexOf('./');
      basename = basepos !== -1 ? basename.substr(basepos + 2) : path.basename(file);
    }

    spriter.add(file, basename, fs.readFileSync(file));
  }

  return spriter;
}

/**
 * Create a logger for watch mode that prints error messages only
 *
 * Used when no logging is configured, so that the reasons for skipped shapes are not lost.
 * Satisfies the library's duck-typed logger check (`level`, `transports` and `log()`).
 *
 * @returns {object} Logger
 */
function createWatchLogger() {
  const logger = {
    level: 'error',
    transports: [{ level: 'error', silent: false }],
    log(level, message, ...args) {
      if (level === 'error') {
        console.error('[%s] [ERROR] %s', timestamp(), format(message, ...args));
      }

      return logger;
    }
  };

  for (const level of ['error', 'warn', 'info', 'verbose', 'debug']) {
    logger[level] = (...args) => logger.log(level, ...args);
  }

  return logger;
}

/**
 * Build the sprites: glob the input files, compile them with a new spriter and write the results
 *
 * Unlike the one-off run, every failure (unreadable input, compile or write error) rejects.
 *
 * @param {object} argv              Parsed command line arguments
 * @param {Array<string>} [written]  Collects the absolute paths of the written files
 * @param {Set<string>} [skipped]    Collects the names of the skipped shapes
 * @returns {Promise<number>}        Number of written files
 */
function build(argv, written, skipped) {
  return new Promise((resolve, reject) => {
    const spriter = createSpriter(argv, pattern => {
      console.error('[%s] [WARNING] No files match "%s"', timestamp(), pattern);
    }, {
      log: createWatchLogger(),
      onLog: (level, message, name) => {
        if (level === 'error' && typeof message === 'string' && message.startsWith('Skipping "')) {
          skipped?.add(String(name));
        }
      }
    });

    spriter.compile((error, result) => {
      if (error) {
        reject(error);
        return;
      }

      try {
        resolve(writeFiles(result, written));
      } catch (writeError) {
        reject(writeError);
      }
    });
  });
}

/**
 * Current local time
 *
 * @returns {string} Time as HH:MM:SS
 */
function timestamp() {
  return new Date().toTimeString().slice(0, 8);
}

/**
 * Check whether a path equals or lies inside a directory
 *
 * @param {string} file       Absolute path
 * @param {string} directory  Absolute directory path
 * @returns {boolean}         Path equals or lies inside the directory
 */
function isInside(file, directory) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * Check whether a path lies inside a directory (and is not the directory itself)
 *
 * @param {string} file       Absolute path
 * @param {string} directory  Absolute directory path
 * @returns {boolean}         Path lies inside the directory
 */
function isStrictlyInside(file, directory) {
  return path.relative(directory, file) !== '' && isInside(file, directory);
}

/**
 * Return the directory to watch for an input pattern: its longest leading path without glob characters
 *
 * @param {string} pattern  Input pattern
 * @returns {string}        Absolute directory path
 */
function getWatchDirectory(pattern) {
  const globIndex = pattern.search(GLOB_CHARACTERS);

  // A plain file path
  if (globIndex === -1) {
    return path.resolve(path.dirname(pattern));
  }

  const prefix = pattern.slice(0, globIndex);
  const separatorIndex = path.sep === '/' ?
    prefix.lastIndexOf('/') :
    Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf(path.sep));

  return path.resolve(separatorIndex === -1 ? '.' : prefix.slice(0, separatorIndex + 1));
}

/**
 * Return the existing directories to watch for the input patterns, without nested ones
 *
 * @param {Array} patterns  Input patterns
 * @returns {Array<string>} Absolute directory paths
 */
function getWatchDirectories(patterns) {
  const directories = [...new Set(patterns.map(pattern => getWatchDirectory(String(pattern))))]
    .filter(directory => {
      try {
        if (fs.statSync(directory).isDirectory()) {
          return true;
        }
      } catch {}

      console.error('[ERROR] Not watching "%s" (no such directory)', directory);
      return false;
    })
    .sort((a, b) => a.length - b.length);

  return directories.filter((directory, index) => !directories.slice(0, index).some(parent => isInside(directory, parent)));
}

/**
 * Build once, then rebuild whenever something changes below the input directories
 *
 * @param {object} argv Parsed command line arguments
 */
function watch(argv) {
  const watchers = [];
  let ownFiles = [];
  let timer = null;
  let building = false;
  let pending = false;

  /**
   * Check whether a file system event was caused by writing the results of the last build
   *
   * @param {string} directory  Watched directory
   * @param {string} filename   File name reported by the event
   * @returns {boolean}         Event is to be ignored
   */
  const isOwnOutput = (directory, filename) => {
    if (!filename) {
      return false;
    }

    const file = path.resolve(directory, String(filename));

    return ownFiles.some(ownFile => {
      if (path.relative(ownFile, file) === '') {
        return true;
      }

      // Output directories inside the watched directory, their contents and their parents up to it
      const outputDirectory = path.dirname(ownFile);
      return isStrictlyInside(outputDirectory, directory) &&
        (isInside(file, outputDirectory) || (isStrictlyInside(file, directory) && isInside(outputDirectory, file)));
    });
  };

  /**
   * Build and report the result
   *
   * @returns {Promise} Settles once the build has finished, successfully or not
   */
  const runBuild = () => {
    const written = [];
    const skipped = new Set();
    building = true;

    return build(argv, written, skipped)
      .then(count => {
        if (skipped.size) {
          console.log('[%s] Built %d file(s), skipped %d shape(s)', timestamp(), count, skipped.size);
        } else {
          console.log('[%s] Built %d file(s)', timestamp(), count);
        }
      }, error => {
        console.error('[%s] [ERROR] Build failed ("%s")', timestamp(), String(error?.message ?? error).trim());
      })
      .finally(() => {
        if (written.length) {
          ownFiles = written;
        }

        building = false;
      });
  };

  // Never run two builds at once: changes during a build lead to exactly one more build after it
  const run = () => {
    timer = null;
    if (building) {
      pending = true;
      return;
    }

    runBuild().then(() => {
      if (pending) {
        pending = false;
        run();
      }
    });
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(run, WATCH_DEBOUNCE);
  };

  /**
   * Close a watcher for good
   *
   * @param {fs.FSWatcher} watcher  Watcher
   * @param {string} directory      Watched directory
   * @param {string} reason         Reason
   */
  const stopWatching = (watcher, directory, reason) => {
    const index = watchers.indexOf(watcher);
    if (index === -1) {
      return;
    }

    watchers.splice(index, 1);
    watcher.close();
    console.error('[%s] [ERROR] Stopped watching "%s" ("%s")', timestamp(), directory, reason);

    if (!watchers.length) {
      console.error('[ERROR] No directory left to watch');
      process.exitCode = 1;
    }
  };

  const startWatching = () => {
    const watched = [];

    for (const directory of getWatchDirectories(argv._)) {
      try {
        const watcher = fs.watch(directory, { recursive: true }, (_event, filename) => {
          // Removing the watched directory itself is not reported as an error everywhere (on
          // Windows it causes an endless stream of events), so stop watching it and rebuild once
          if (!fs.existsSync(directory)) {
            stopWatching(watcher, directory, 'directory removed');
            schedule();
          } else if (!isOwnOutput(directory, filename)) {
            schedule();
          }
        });

        watcher.on('error', error => {
          stopWatching(watcher, directory, error.message);
        });
        watchers.push(watcher);
        watched.push(directory);
      } catch (error) {
        console.error('[ERROR] Not watching "%s" ("%s")', directory, error.message);
      }
    }

    if (watched.length) {
      console.log('Watching %s for changes (Ctrl+C to stop)', watched.join(', '));
    } else {
      console.error('[ERROR] No directory to watch');
      process.exitCode = 1;
    }
  };

  process.on('SIGINT', () => {
    clearTimeout(timer);
    for (const watcher of watchers) {
      watcher.close();
    }

    process.exit(0);
  });

  // Build once before watching, so that writing its results cannot trigger a rebuild
  runBuild().then(startWatching);
}

// Get document, or throw exception on error
try {
  const options = loadYaml(fs.readFileSync(path.resolve(currentDirectory, 'config.yaml'), 'utf8'));
  for (const [key, value] of Object.entries(options)) {
    addOption(key, value);
  }
} catch (error) {
  console.log(error);
}

const argv = cli.parseSync();

if (argv.watch) {
  watch(argv);
} else {
  // A one-off run reports compile errors but lets every other error end the process
  createSpriter(argv).compile((error, result) => {
    if (error) {
      console.error(error);
    } else {
      writeFiles(result);
    }
  });
}
