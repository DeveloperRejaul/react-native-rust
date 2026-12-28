import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { abiFingerprint, parseSpec, renderInterface, renderNativeSpec, renderProjectBindings, resolveOutsideReference, toPosixRelative } from './codegen';
import { CommandResult, PackageManifest, PackageRootInfo, RunOptions } from './types';
import { watchRustProject, ChangeKind, WatchTarget } from './dev/watcher';
import { SingleFlightQueue } from './dev/buildQueue';
import { buildHotLibrary, findHotApps, HotApp } from './dev/hotReload';
import { findHotModule, writeHotModule } from './dev/hotModule';

const rustDirectory = 'rust';
/** The `exports` entry of a library's WebAssembly package. */
const webExport = './rust/build/web/pkg/*';

/**
 * The import of the WebAssembly package by library name, or `undefined` (a relative path) if the
 * library does not export it. A relative path only works from `src/`, not from the compiled
 * `lib/module/` that is published.
 */
function webImport(manifest: PackageManifest, crateName: string): string | undefined {
  return manifest.name && isExportMap(manifest.exports) && manifest.exports[webExport]
    ? `${manifest.name}/rust/build/web/pkg/${crateName}.js`
    : undefined;
}

/** Whether `exports` lists subpaths, so another one can be added. */
function isExportMap(exports: unknown): exports is Record<string, unknown> {
  return typeof exports === 'object' && exports !== null && '.' in exports;
}
const iosTargets = ['aarch64-apple-ios', 'aarch64-apple-ios-sim', 'x86_64-apple-ios'];
const androidTargets: [string, string][] = [
  ['arm64-v8a', 'aarch64-linux-android'],
  ['armeabi-v7a', 'armv7-linux-androideabi'],
  ['x86', 'i686-linux-android'],
  ['x86_64', 'x86_64-linux-android'],
];

/** Runs an external command synchronously, capturing output unless `options.inherit` is set. */
export function run(command: string, args: string[], options: RunOptions = {}): CommandResult {
  const result = spawnSync(command, args, {
    cwd: options.cwd || process.cwd(),
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : 'pipe',
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });
  if (result.error) return { ok: false, message: result.error.message };
  if (result.status !== 0) {
    return {
      ok: false,
      message: (result.stderr || result.stdout || `${command} exited with ${result.status}`).trim(),
    };
  }
  return { ok: true, output: (result.stdout || '').trim() };
}

/** Reads and parses a JSON file, wrapping any read/parse failure with the file path. */
export function readJson(filePath: string): PackageManifest {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${filePath}: ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Resolves the current working directory as a C++ TurboModule library root: validates it
 * declares `react-native`, has a `react-native.config.js` configured for the C++ module
 * template, and extracts the module's C++ class name prefix from it.
 */
export function packageRoot(): PackageRootInfo {
  const root = process.cwd();
  const manifestPath = path.join(root, 'package.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Run this command from the root of a React Native library.');
  }
  const manifest = readJson(manifestPath);
  const dependencies = { ...manifest.dependencies, ...manifest.peerDependencies };
  if (!dependencies['react-native']) {
    throw new Error('This package does not declare react-native as a dependency or peer dependency.');
  }

  const configPath = path.join(root, 'react-native.config.js');
  if (!fs.existsSync(configPath)) {
    throw new Error('Missing react-native.config.js. Create the library with the C++ module template.');
  }
  const config = fs.readFileSync(configPath, 'utf8');
  const moduleMatch = config.match(/cxxModuleHeaderName\s*:\s*['"]([a-zA-Z0-9_]+)Impl['"]/);
  if (!moduleMatch || !config.includes('cxxModuleCMakeListsPath')) {
    throw new Error('The library is not configured as a C++ TurboModule. Choose the C++ module template.');
  }
  return { root, manifest, manifestPath, moduleName: moduleMatch[1] };
}

/**
 * Resolves where the Rust crate lives: `manifest.reactNativeRust.rustDir` if set, else
 * `<root>/rust`. App-local mode points this at the app's own root (outside `root`, which is the
 * private local module package), so every generated reference to it is computed as a relative
 * path rather than assumed to be a child of `root`.
 */
function resolveRustRoot(root: string, manifest: PackageManifest): string {
  return path.resolve(root, manifest.reactNativeRust?.rustDir || rustDirectory);
}

/**
 * The library's `rust/index.ts`, or `null` for a library whose `src/Native<Name>.ts` is edited
 * directly. Also `null` for an app's generated package, whose Spec `syncAppModule` writes.
 */
function libraryInterfacePath(root: string, rustRoot: string): string | null {
  const interfacePath = path.join(rustRoot, 'index.ts');
  return path.dirname(rustRoot) === root && fs.existsSync(interfacePath) ? interfacePath : null;
}

/** Reads the Rust crate's package name from its `Cargo.toml` `[package] name` field. */
function readCrateName(rustRoot: string): string {
  const manifestPath = path.join(rustRoot, 'Cargo.toml');
  const cargoManifest = fs.readFileSync(manifestPath, 'utf8');
  const crateMatch = cargoManifest.match(/^name\s*=\s*"([a-zA-Z0-9_-]+)"/m);
  if (!crateMatch) throw new Error('Could not read the Rust crate name from rust/Cargo.toml.');
  return crateMatch[1];
}

/** The hand-editable files of a new Rust crate, by path relative to the crate. `specPath` is only mentioned in its README. */
export function rustCrateFiles(crateName: string, specPath: string): Record<string, string> {
  return {
    'Cargo.toml': `[package]\nname = "${crateName}"\nversion = "0.1.0"\nedition = "2021"\n\n[lib]\ncrate-type = ["staticlib", "cdylib"]\n\n[dependencies]\nserde = { version = "1", features = ["derive"] }\nserde_json = "1"\n\n[target.'cfg(target_arch = "wasm32")'.dependencies]\nwasm-bindgen = "0.2"\njs-sys = "0.3"\n\n[build-dependencies]\ncbindgen = "0.26"\n`,
    'build.rs': `use std::path::PathBuf;\n\nfn main() {\n    let crate_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();\n    let output = PathBuf::from(&crate_dir).join("include/rust_api.h");\n    std::fs::create_dir_all(output.parent().unwrap()).unwrap();\n    cbindgen::generate(&crate_dir)\n        .expect("failed to generate the Rust C header")\n        .write_to_file(output);\n}\n`,
    'cbindgen.toml': `language = "C++"\n`,
    'README.md': `# Rust core\n\nRust handlers are generated from the TurboModule Spec interface in ${specPath}. Edit the generated functions under rust/src/api/ and regenerate native glue with npx react-native-rust generate.\n\nRun cargo test --manifest-path rust/Cargo.toml for Rust tests. Build iOS and Android artifacts with npx react-native-rust build ios and npx react-native-rust build android before native app builds. Build the react-native-web WebAssembly package with npx react-native-rust build web (requires wasm-pack and the wasm32-unknown-unknown Rust target).\n`,
  };
}

/** Writes a file unless it already has these contents, so the watcher, Cargo, and native builds don't redo work for nothing. */
export function writeIfChanged(filePath: string, contents: string): void {
  if (fs.existsSync(filePath) && fs.readFileSync(filePath, 'utf8') === contents) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

/** Wraps the scaffolded `example/metro.config.js` in `withRust`. Returns false if the file is missing or customized. */
function enableExampleMetro(root: string): boolean {
  const metroPath = path.join(root, 'example', 'metro.config.js');
  if (!fs.existsSync(metroPath)) return false;
  const source = fs.readFileSync(metroPath, 'utf8');
  if (source.includes('withRust')) return true;
  const defaultExport = /^module\.exports = config;$/m;
  const metroImport = /^const .* = require\('react-native-monorepo-config'\);$/m;
  if (!defaultExport.test(source) || !metroImport.test(source)) return false;
  fs.writeFileSync(metroPath, source
    .replace(metroImport, (line) => `${line}\nconst { withRust } = require('@rejaul/react-native-rust/metro');`)
    .replace(defaultExport, 'module.exports = withRust(config);'));
  return true;
}

/**
 * Initializes Rust support in a freshly scaffolded C++ TurboModule library: generates the
 * Rust crate, C ABI, and native/TypeScript bindings from the template's demo `Spec`, and
 * rewires the Android CMake and iOS podspec to link the (not-yet-built) Rust archive.
 * Refuses to run if `rust/` already exists or the template was customized.
 */
export function init(): void {
  const { root, manifest, manifestPath, moduleName } = packageRoot();
  const rustPath = resolveRustRoot(root, manifest);
  if (fs.existsSync(rustPath)) {
    throw new Error(`${path.relative(root, rustPath) || 'rust'}/ already exists; no files were changed.`);
  }
  const scripts = manifest.scripts || {};
  if (scripts['rust:test'] || scripts['rust:generate']) {
    throw new Error('package.json already defines a rust:test or rust:generate script; no files were changed.');
  }

  const projectFiles: Record<string, string> = {
    cppHeader: path.join(root, 'cpp', `${moduleName}Impl.h`),
    cppSource: path.join(root, 'cpp', `${moduleName}Impl.cpp`),
    nativeSpec: path.join(root, 'src', `Native${moduleName}.ts`),
    libraryIndex: path.join(root, 'src', 'index.tsx'),
    androidCmake: path.join(root, 'android', 'CMakeLists.txt'),
  };
  const podspecs = fs.readdirSync(root).filter((fileName) => fileName.endsWith('.podspec'));
  if (podspecs.length !== 1) throw new Error('Expected exactly one CocoaPods spec file. No files were changed.');
  projectFiles.podspec = path.join(root, podspecs[0]);
  if (Object.values(projectFiles).some((filePath) => !fs.existsSync(filePath))) {
    throw new Error('Expected C++ library template files were not found. No files were changed.');
  }

  const contents = Object.fromEntries(Object.entries(projectFiles).map(([key, filePath]) => [
    key,
    fs.readFileSync(filePath, 'utf8'),
  ]));
  const targetMatch = contents.androidCmake.match(/add_library\(\s*([a-zA-Z0-9_-]+)\s+STATIC/);
  if (!targetMatch || !contents.cppHeader.includes('#pragma once')) {
    throw new Error('The native files do not match the supported C++ TurboModule template. No files were changed.');
  }
  const methods = parseSpec(contents.nativeSpec, path.relative(root, projectFiles.nativeSpec));

  const crateName = (manifest.name || 'react-native-rust')
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-zA-Z0-9_]+/g, '_');
  const crateDirName = /^\d/.test(crateName) ? `rust_${crateName.toLowerCase()}` : crateName.toLowerCase();
  const targetName = targetMatch[1];
  const linkMatch = contents.androidCmake.match(/target_link_libraries\(\s*([a-zA-Z0-9_-]+)([\s\S]*?)\n\)/);
  if (!linkMatch || linkMatch[1] !== targetName) {
    throw new Error('Could not locate the C++ target link block in android/CMakeLists.txt.');
  }
  const androidLink = `${linkMatch[0].slice(0, -2)}\n    rust_core\n    log\n    dl\n    m\n)`;
  const androidRustBuildTarget = resolveOutsideReference(root, path.join(rustPath, 'build', 'android'), 'rust-build-android');
  const androidRustBuildPath = toPosixRelative(path.join(root, 'android'), androidRustBuildTarget);
  const rustImport = `add_library(rust_core STATIC IMPORTED)\nset_target_properties(rust_core PROPERTIES\n    IMPORTED_LOCATION "\${CMAKE_CURRENT_LIST_DIR}/${androidRustBuildPath}/\${ANDROID_ABI}/lib${crateDirName}.a"\n)\n\n`;
  const androidCmake = contents.androidCmake
    .replace(linkMatch[0], androidLink)
    .replace(/add_library\(/, `${rustImport}add_library(`);

  const podspecSource = contents.podspec.match(/^\s*s\.source_files\s*=.*$/m);
  if (!podspecSource) throw new Error('Could not locate source_files in the CocoaPods spec.');
  // Unlike the CMake reference above, this can't point through a symlink: CocoaPods resolves
  // `vendored_frameworks` in a way that silently drops it when reached through one (confirmed by
  // a real build failing with unresolved Rust symbols), even though clang/CMake handle the same
  // symlink correctly. So in app-local mode this instead names a plain subdirectory of this
  // package, which `build ios` populates with a real copy of the built xcframework.
  const iosRustBuildPath = toPosixRelative(root, path.join(rustPath, 'build', 'ios')).startsWith('..')
    ? 'rust-build-ios'
    : toPosixRelative(root, path.join(rustPath, 'build', 'ios'));
  const podspec = contents.podspec.replace(
    podspecSource[0],
    `${podspecSource[0]}\n  s.vendored_frameworks = "${iosRustBuildPath}/${moduleName}Rust.xcframework"`,
  );

  const rustFiles = rustCrateFiles(crateDirName, 'rust/index.ts');
  // From here on the Spec is generated from this file.
  const interfaceSource = renderInterface(contents.nativeSpec, path.relative(root, projectFiles.nativeSpec), moduleName);
  rustFiles['index.ts'] = interfaceSource;

  const exportMap = isExportMap(manifest.exports) ? { ...manifest.exports, [webExport]: webExport } : manifest.exports;
  const updates = renderProjectBindings(root, moduleName, methods, true, crateDirName, rustPath, webImport({ ...manifest, exports: exportMap }, crateDirName));
  updates.set(projectFiles.androidCmake, androidCmake);
  updates.set(projectFiles.podspec, podspec);
  updates.set(projectFiles.nativeSpec, renderNativeSpec(interfaceSource, 'rust/index.ts', moduleName));
  const cliManifest = readJson(path.join(__dirname, '..', 'package.json'));
  const cliRoot = path.resolve(__dirname, '..');
  const cliIsInstalled = cliRoot.split(path.sep).includes('node_modules');
  const cliDependency = cliIsInstalled
    ? `^${cliManifest.version}`
    : `file:${path.relative(root, cliRoot).split(path.sep).join('/') || '.'}`;
  const updatedManifest: PackageManifest = {
    ...manifest,
    ...(exportMap ? { exports: exportMap } : {}),
    devDependencies: {
      ...manifest.devDependencies,
      [cliManifest.name as string]: manifest.devDependencies?.[cliManifest.name as string] || cliDependency,
    },
    scripts: {
      ...scripts,
      'rust:test': `cargo test --manifest-path ${toPosixRelative(root, rustPath)}/Cargo.toml`,
      'rust:generate': 'react-native-rust generate',
      'rust:build:ios': 'react-native-rust build ios',
      'rust:build:android': 'react-native-rust build android',
      'rust:build:web': 'react-native-rust build web',
    },
  };
  // `files`/`.gitignore` entries only make sense when rust/ is inside this package (library
  // mode); app-local mode points rustPath outside root, and the app itself owns its .gitignore.
  const rustIsInsideRoot = !toPosixRelative(root, rustPath).startsWith('..');
  if (rustIsInsideRoot) {
    const packageFiles = Array.isArray(updatedManifest.files) ? [...updatedManifest.files] : [];
    for (const filePath of ['rust/', 'rust/build/', 'rust/include/', '!rust/target/', '!rust/build/hot/', '!rust/build/ios/simulator/']) {
      if (!packageFiles.includes(filePath)) packageFiles.push(filePath);
    }
    updatedManifest.files = packageFiles;
  }
  updates.set(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`);

  if (rustIsInsideRoot) {
    const gitignorePath = path.join(root, '.gitignore');
    const gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
    const ignoredRustOutputs = ['rust/target/', 'rust/build/']
      .filter((entry) => !gitignore.split(/\r?\n/).includes(entry));
    if (ignoredRustOutputs.length > 0) {
      const separator = gitignore.length > 0 && !gitignore.endsWith('\n') ? '\n' : '';
      updates.set(gitignorePath, `${gitignore}${separator}${ignoredRustOutputs.join('\n')}\n`);
    }
  }

  // Keeps the template's `yarn lint` from checking compiled output.
  const eslintPath = path.join(root, 'eslint.config.mjs');
  if (rustIsInsideRoot && fs.existsSync(eslintPath)) {
    updates.set(eslintPath, fs.readFileSync(eslintPath, 'utf8')
      .replace("ignores: ['node_modules/', 'lib/']", "ignores: ['node_modules/', 'lib/', 'rust/build/', 'rust/target/']"));
  }

  for (const [relativePath, fileContents] of Object.entries(rustFiles)) {
    const outputPath = path.join(rustPath, relativePath);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, fileContents);
  }
  for (const [filePath, fileContents] of updates) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, fileContents);
  }

  console.log(`Generated ${methods.length} Rust handler(s) and native bindings from Spec.`);
  console.log('Declare functions in rust/index.ts and implement them in rust/src/api/.');
  if (!enableExampleMetro(root)) {
    console.log('ACTION NEEDED: wrap the config exported by the example app\'s metro.config.js in withRust() from \'@rejaul/react-native-rust/metro\' to apply Rust changes while the app runs.');
  }
  console.log('Run `npx react-native-rust build ios` or `npx react-native-rust build android` before building the React Native app.');
}

/** Regenerates the Rust ABI, C++ methods, and TypeScript wrappers from the current Spec, preserving Rust handler bodies. */
export function generate(): void {
  const { root, manifest, moduleName } = packageRoot();
  const rustPath = resolveRustRoot(root, manifest);
  if (!fs.existsSync(path.join(rustPath, 'Cargo.toml'))) {
    throw new Error('Rust is not initialized. Run `npx react-native-rust init` first.');
  }
  const nativeSpecPath = path.join(root, 'src', `Native${moduleName}.ts`);
  const interfacePath = libraryInterfacePath(root, rustPath);
  const spec = interfacePath
    ? renderNativeSpec(fs.readFileSync(interfacePath, 'utf8'), 'rust/index.ts', moduleName)
    : fs.readFileSync(nativeSpecPath, 'utf8');
  const methods = parseSpec(spec, interfacePath ? 'rust/index.ts' : path.relative(root, nativeSpecPath));
  const updates = renderProjectBindings(root, moduleName, methods, false, readCrateName(rustPath), rustPath, webImport(manifest, readCrateName(rustPath)));
  if (interfacePath) updates.set(nativeSpecPath, spec);
  for (const [filePath, fileContents] of updates) writeIfChanged(filePath, fileContents);
  console.log(`Regenerated Rust, C++, and TypeScript glue for ${methods.length} Spec method(s).`);
}

/** Checks that the Rust toolchain, and optionally the iOS, Android, or web toolchain, are available. Sets `process.exitCode` on failure. */
export function doctor(target: 'ios' | 'android' | 'web' | undefined): void {
  const { root, manifest } = packageRoot();
  if (!fs.existsSync(path.join(resolveRustRoot(root, manifest), 'Cargo.toml'))) {
    throw new Error('Rust is not initialized. Run `npx react-native-rust init` first.');
  }
  let failed = false;
  for (const command of ['rustc', 'cargo']) {
    const result = run(command, ['--version']);
    console.log(`${result.ok ? 'OK' : 'MISSING'} ${command}${result.output ? `: ${result.output}` : ''}`);
    failed ||= !result.ok;
  }

  if (target === 'ios') {
    const xcode = run('xcodebuild', ['-version']);
    const lipo = run('lipo', ['-version']);
    console.log(`${xcode.ok ? 'OK' : 'MISSING'} Xcode`);
    console.log(`${lipo.ok ? 'OK' : 'MISSING'} lipo`);
    failed ||= process.platform !== 'darwin' || !xcode.ok || !lipo.ok;
  }
  if (target === 'android') {
    const ndkPath = process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT;
    const cargoNdk = run('cargo', ['ndk', '--version']);
    console.log(`${ndkPath ? 'OK' : 'CHECK'} Android NDK path (cargo-ndk can auto-detect Android Studio installs)`);
    console.log(`${cargoNdk.ok ? 'OK' : 'MISSING'} cargo-ndk`);
    failed ||= !cargoNdk.ok;
  }
  if (target === 'web') {
    const wasmPack = run('wasm-pack', ['--version']);
    const installedTargets = run('rustup', ['target', 'list', '--installed']);
    const hasWasmTarget = installedTargets.ok && (installedTargets.output || '').includes('wasm32-unknown-unknown');
    console.log(`${wasmPack.ok ? 'OK' : 'MISSING'} wasm-pack`);
    console.log(`${hasWasmTarget ? 'OK' : 'MISSING'} wasm32-unknown-unknown Rust target (rustup target add wasm32-unknown-unknown)`);
    failed ||= !wasmPack.ok || !hasWasmTarget;
  }
  if (failed) process.exitCode = 1;
}

/** Builds the Rust archive(s) for `ios` (an XCFramework) or `android` (per-ABI static archives). */
export function build(platform: string | undefined): void {
  const { root, manifest, moduleName } = packageRoot();
  const rustRoot = resolveRustRoot(root, manifest);
  const manifestPath = path.join(rustRoot, 'Cargo.toml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Rust is not initialized. Run `npx react-native-rust init` first.');
  }
  const crateName = readCrateName(rustRoot);
  // Lets a debug app tell whether a hot-reloaded library is newer than the one linked into it.
  const env = { RNRS_BUILD_TIME: String(Date.now()) };
  const releasePath = (target: string) => path.join(rustRoot, 'target', target, 'release', `lib${crateName}.a`);
  // Keeps the generated CMakeLists.txt's IMPORTED_LOCATION and the C++ header's `rust_api.h`
  // include resolvable even if the symlinks `init` created (see resolveOutsideReference) are
  // missing: they are git-ignored, so a fresh clone never has them. A no-op in library mode, where rustRoot is inside root and no symlink is
  // used. CMake/clang correctly follow this real symlink even when reached through the
  // node_modules `file:` symlink app-local mode's generated package is installed as.
  resolveOutsideReference(root, path.join(rustRoot, 'build', 'android'), 'rust-build-android');
  resolveOutsideReference(root, path.join(rustRoot, 'include'), 'rust-include');

  if (platform === 'ios') {
    for (const target of iosTargets) {
      const result = run('cargo', ['build', '--release', '--target', target, '--manifest-path', manifestPath], { inherit: true, env });
      if (!result.ok) throw new Error(`iOS build failed for ${target}: ${result.message}`);
    }
    const buildPath = path.join(rustRoot, 'build', 'ios');
    fs.mkdirSync(buildPath, { recursive: true });
    const simulatorDirectory = path.join(buildPath, 'simulator');
    fs.mkdirSync(simulatorDirectory, { recursive: true });
    const simulatorArchive = path.join(simulatorDirectory, `lib${crateName}.a`);
    const lipo = run('lipo', [
      '-create',
      releasePath('aarch64-apple-ios-sim'),
      releasePath('x86_64-apple-ios'),
      '-output', simulatorArchive,
    ], { inherit: true });
    if (!lipo.ok) throw new Error(`Could not combine iOS simulator archives: ${lipo.message}`);

    const frameworkPath = path.join(buildPath, `${moduleName}Rust.xcframework`);
    fs.rmSync(frameworkPath, { recursive: true, force: true });
    const xcframework = run('xcodebuild', [
      '-create-xcframework',
      '-library', releasePath('aarch64-apple-ios'),
      '-headers', path.join(rustRoot, 'include'),
      '-library', simulatorArchive,
      '-headers', path.join(rustRoot, 'include'),
      '-output', frameworkPath,
    ], { inherit: true });
    if (!xcframework.ok) throw new Error(`Could not create the iOS XCFramework: ${xcframework.message}`);

    // CocoaPods resolves `vendored_frameworks` at `pod install` time in a way that silently
    // drops it if reached through a symlink (unlike CMake/clang, which follow the real symlink
    // above just fine) — confirmed by a real Xcode build failing with unresolved Rust symbols.
    // So in app-local mode, where the xcframework lives outside this generated package, `init`
    // points the podspec at a plain subdirectory of the package instead of a symlink, and this
    // copies the freshly built xcframework there (replacing whatever was there before) so it's a
    // real, non-symlinked file CocoaPods can see correctly.
    if (toPosixRelative(root, frameworkPath).startsWith('..')) {
      const podFrameworkPath = path.join(root, 'rust-build-ios', `${moduleName}Rust.xcframework`);
      fs.rmSync(path.dirname(podFrameworkPath), { recursive: true, force: true });
      fs.mkdirSync(path.dirname(podFrameworkPath), { recursive: true });
      fs.cpSync(frameworkPath, podFrameworkPath, { recursive: true });
    }
    console.log(`Built ${path.relative(path.dirname(rustRoot), frameworkPath)} for ${manifest.name}.`);
    return;
  }

  if (platform === 'android') {
    const result = run('cargo', ['ndk',
      '-t', 'arm64-v8a',
      '-t', 'armeabi-v7a',
      '-t', 'x86',
      '-t', 'x86_64',
      'build', '--release',
    ], { inherit: true, cwd: rustRoot, env });
    if (!result.ok) throw new Error(`Android build failed: ${result.message}`);
    for (const [abi, target] of androidTargets) {
      const outputDirectory = path.join(rustRoot, 'build', 'android', abi);
      fs.mkdirSync(outputDirectory, { recursive: true });
      fs.copyFileSync(releasePath(target), path.join(outputDirectory, `lib${crateName}.a`));
    }
    console.log(`Built Android static archives for ${manifest.name}.`);
    return;
  }

  if (platform === 'web') {
    const result = run('wasm-pack', ['build', '--target', 'web', '--out-dir', path.join('build', 'web', 'pkg')], { inherit: true, cwd: rustRoot });
    if (!result.ok) throw new Error(`Web build failed: ${result.message}`);
    console.log(`Built ${toPosixRelative(root, path.join(rustRoot, 'build', 'web', 'pkg'))} for ${manifest.name}.`);
    return;
  }
  throw new Error('Choose a build target: ios, android, or web.');
}

/** A running dev watcher; call `stop()` to close its file watches before the process exits. */
export interface WatchHandle {
  stop: () => Promise<void>;
}

export interface WatchOptions {
  /** The file whose changes regenerate the bindings. Defaults to the module's own Spec. */
  specPath?: string;
  /** Called before `generate()`. App mode uses it to rewrite the module's Spec from `rust/index.ts`. */
  beforeGenerate?: () => void;
  /**
   * Called after a Spec change triggers a successful `generate()`. App-local mode uses this to
   * also re-run React Native's own Codegen, matching what the `generate` command already does.
   */
  onGenerated?: () => void;
  log?: (message: string) => void;
}

/**
 * Watches the Spec file and `rust/` sources for changes and reacts automatically: a Spec change
 * re-runs `generate()` (preserving hand-written Rust handler bodies, as it always has). Any
 * change then rebuilds the crate for each debug app that is using it and hot-reloads the result
 * there (see `dev/hotReload.ts`). With no such app, it runs a host `cargo build` for compiler
 * feedback. An app whose C++ glue predates a Spec change cannot be hot-reloaded and is reported.
 */
export function watch(options: WatchOptions = {}): WatchHandle {
  const { root, manifest, moduleName } = packageRoot();
  const rustRoot = resolveRustRoot(root, manifest);
  const cargoManifest = path.join(rustRoot, 'Cargo.toml');
  if (!fs.existsSync(cargoManifest)) {
    throw new Error('Rust is not initialized. Run `npx react-native-rust init` first.');
  }
  const log = options.log || console.log;
  const nativeSpecPath = path.join(root, 'src', `Native${moduleName}.ts`);
  const target: WatchTarget = { rustRoot, specPath: options.specPath || libraryInterfacePath(root, rustRoot) || nativeSpecPath };
  const projectRoot = path.dirname(rustRoot);

  const cppSourcePath = path.join(root, 'cpp', `${moduleName}Impl.cpp`);
  let pendingKinds = new Set<ChangeKind>();
  // A failed generation is retried on the next change: the fix is often in a .rs file.
  let specIsStale = false;

  /** Builds once per target, then updates each app. Returns false if any build failed. */
  function hotReload(apps: HotApp[]): boolean {
    const buildTime = Date.now();
    let updated = 0;
    for (const rustTarget of new Set(apps.map((app) => app.target))) {
      const libraryPath = buildHotLibrary(rustRoot, readCrateName(rustRoot), rustTarget, buildTime);
      if (!libraryPath) return false;
      for (const app of apps.filter((candidate) => candidate.target === rustTarget)) {
        try {
          app.install(libraryPath, `lib-${buildTime}${path.extname(libraryPath)}`);
          updated += 1;
          log(`[Rust] Hot-reloaded ${app.label}.`);
        } catch (error) {
          log(`[Rust] Could not hot-reload ${app.label}: ${(error as Error).message}`);
        }
      }
    }
    const hotModule = updated > 0 ? findHotModule(rustRoot) : null;
    if (hotModule) writeHotModule(hotModule, buildTime);
    return true;
  }

  async function runWatchCycle(kinds: Set<ChangeKind>): Promise<void> {
    if (kinds.has('spec') || specIsStale) {
      specIsStale = true;
      log('[RN Rust] Spec changed. Regenerating native bindings...');
      try {
        options.beforeGenerate?.();
        generate();
        options.onGenerated?.();
        specIsStale = false;
      } catch (error) {
        log('[RN Rust] Code generation failed.');
        log('Possible causes:');
        log('  - invalid Rust API');
        log('  - unsupported parameter type');
        log('  - unsupported return type');
        log('  - invalid annotation/spec');
        log(`  ${(error as Error).message}`);
        log('[Rust] Waiting for changes...');
        return;
      }
      log('[RN Rust] Native bindings updated.');
    }

    log('[Rust] Building...');
    const start = Date.now();
    const abi = abiFingerprint(parseSpec(fs.readFileSync(nativeSpecPath, 'utf8'), path.relative(root, nativeSpecPath)));
    const apps = findHotApps(readCrateName(rustRoot), cppSourcePath);
    const compatible = apps.filter((app) => app.abi === abi);
    const ok = compatible.length > 0
      ? hotReload(compatible)
      : run('cargo', ['build', '--manifest-path', cargoManifest], { inherit: true }).ok;
    if (!ok) {
      log('[Rust] Build failed.');
      log('[Rust] Waiting for changes...');
      return;
    }
    log(`[Rust] Build completed in ${((Date.now() - start) / 1000).toFixed(1)}s`);
    for (const app of apps.filter((candidate) => candidate.abi !== abi)) {
      log(`[RN Rust] The Spec changed since ${app.label} was built. Run \`npm run rust:build:${app.platform}\`, then rebuild the app.`);
    }
    if (apps.length === 0) {
      log('[RN Rust] No running debug app found to hot-reload. Run `npm run rust:build:ios` / `rust:build:android` and start the app on a simulator, emulator, or Android device.');
    }
    log('[Rust] Waiting for changes...');
  }

  const queue = new SingleFlightQueue(() => {
    const kinds = pendingKinds;
    pendingKinds = new Set();
    return runWatchCycle(kinds);
  });

  const watcher = watchRustProject({
    target,
    log,
    onChange: (kinds) => {
      for (const kind of kinds) pendingKinds.add(kind);
      queue.request();
    },
  });

  // A save made before the watcher is ready is missed, so do not invite one until then.
  watcher.once('ready', () => {
    log(`[Rust] Watching ${path.relative(projectRoot, rustRoot)}/ and ${path.relative(projectRoot, target.specPath)}`);
    log('[Rust] Waiting for changes...');
  });

  return { stop: () => watcher.close() };
}
