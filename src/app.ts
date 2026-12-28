import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HEADER_END, HEADER_START, parseSpec, renderNativeSpec, SOURCE_END, SOURCE_START } from './codegen';
import { generate, readJson, run, rustCrateFiles, writeIfChanged } from './react-native-rust-lib';

// Everything an app developer edits is in `rust/`: the interface in `index.ts` and the handlers
// in `src/api/`. The TurboModule package React Native links is generated into the git-ignored
// build directory, and `react-native.config.js` points autolinking at it.
const moduleDirectory = 'rust/build/native';
const interfacePath = 'rust/index.ts';
/** Where version 2.0.0 and earlier kept the package. Such apps keep working unchanged. */
const legacyModuleDirectory = '.rust-native';
const crateName = 'rust_app_native_module';
const moduleName = 'RustApp';
const packageName = 'rust-app-native-module';

/** The parts of the generated TurboModule package that do not depend on the interface. */
function packageFiles(appName: string): Record<string, string> {
  const javaPackageName = appName
    .replace(/([a-z0-9])([A-Z])/g, '$1.$2')
    .replace(/[^a-zA-Z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase() || 'com.rustapp';

  return {
    'package.json': `${JSON.stringify({
      name: packageName,
      version: '0.0.1',
      description: 'App-local Rust TurboModule',
      main: 'src/index.tsx',
      'react-native': 'src/index.tsx',
      types: 'src/index.tsx',
      files: ['src/', 'cpp/', 'android/', 'ios/', '*.podspec', 'react-native.config.js'],
      peerDependencies: { react: '*', 'react-native': '>=0.76' },
      codegenConfig: {
        name: `${moduleName}Spec`,
        type: 'modules',
        jsSrcsDir: 'src',
        outputDir: { ios: 'ios/generated', android: 'android/generated' },
        android: { javaPackageName },
        includesGeneratedCode: true,
      },
      reactNativeRust: { rustDir: '../..' },
    }, null, 2)}\n`,
    'react-native.config.js': `module.exports = {
  dependency: {
    platforms: {
      android: {
        cmakeListsPath: 'generated/jni/CMakeLists.txt',
        cxxModuleCMakeListsModuleName: '${packageName}',
        cxxModuleCMakeListsPath: 'CMakeLists.txt',
        cxxModuleHeaderName: '${moduleName}Impl',
      },
    },
  },
};
`,
    [`${moduleName}.podspec`]: `Pod::Spec.new do |s|
  s.name = "${moduleName}"
  s.version = "0.0.1"
  s.summary = "App-local Rust TurboModule"
  s.homepage = "https://example.invalid"
  s.license = "MIT"
  s.author = "Local app"
  s.source = { :git => "https://example.invalid" }
  s.platforms = { :ios => min_ios_version_supported }
  s.vendored_frameworks = "rust-build-ios/${moduleName}Rust.xcframework"
  s.source_files = "cpp/**/*.{hpp,cpp,c,h}", "ios/**/*.{h,m,mm}", "ios/generated/*.{h,cpp,mm}"
  install_modules_dependencies(s)
end
`,
    'src/index.tsx': "export * from './rust-generated';\n",
    'cpp/RustAppImpl.h': `#pragma once

#include <${moduleName}SpecJSI.h>

#include <memory>

namespace facebook::react {

class ${moduleName}Impl : public Native${moduleName}CxxSpec<${moduleName}Impl> {
public:
  ${moduleName}Impl(std::shared_ptr<CallInvoker> jsInvoker);
  ${HEADER_START}
${HEADER_END}
};

}
`,
    'cpp/RustAppImpl.cpp': `#include "RustAppImpl.h"

namespace facebook::react {

${moduleName}Impl::${moduleName}Impl(std::shared_ptr<CallInvoker> jsInvoker)
  : Native${moduleName}CxxSpec(std::move(jsInvoker)) {}

${SOURCE_START}
${SOURCE_END}

}
`,
    'android/CMakeLists.txt': `cmake_minimum_required(VERSION 3.13)
set(CMAKE_VERBOSE_MAKEFILE ON)

add_library(rust_core STATIC IMPORTED)
set_target_properties(rust_core PROPERTIES
  IMPORTED_LOCATION "\${CMAKE_CURRENT_LIST_DIR}/../rust-build-android/\${ANDROID_ABI}/lib${crateName}.a"
)

add_library(
  ${packageName}
  STATIC
  ../cpp/${moduleName}Impl.cpp
)

set_target_properties(
  ${packageName} PROPERTIES
  CXX_STANDARD 20
  CXX_STANDARD_REQUIRED ON
  CXX_EXTENSIONS OFF
)

target_include_directories(${packageName} PUBLIC ../cpp)

target_link_libraries(
  ${packageName}
  jsi
  reactnative
  react_codegen_${moduleName}Spec
  rust_core
  log
  dl
  m
)
`,
    'ios/OnLoad.mm': `#import <Foundation/Foundation.h>
#import "${moduleName}Impl.h"
#import <ReactCommon/CxxTurboModuleUtils.h>

@interface ${moduleName}OnLoad : NSObject
@end

@implementation ${moduleName}OnLoad

using namespace facebook::react;

+ (void)load
{
  registerCxxModuleToGlobalModuleMap(
    std::string(${moduleName}Impl::kModuleName),
    [](std::shared_ptr<CallInvoker> jsInvoker) {
      return std::make_shared<${moduleName}Impl>(jsInvoker);
    }
  );
}

@end
`,
  };
}

/** An app's generated TurboModule package. */
export interface AppModule {
  root: string;
  /** The interface the package is generated from; absent in the older `.rust-native/` layout. */
  specPath?: string;
}

/** Finds the app-local Rust module of the app at `appRoot`, or `null` if it has none. */
export function findAppModule(appRoot: string): AppModule | null {
  if (!fs.existsSync(path.join(appRoot, 'rust', 'Cargo.toml'))) return null;
  // A library also has rust/index.ts, but is itself the TurboModule package.
  const configPath = path.join(appRoot, 'react-native.config.js');
  if (fs.existsSync(configPath) && fs.readFileSync(configPath, 'utf8').includes('cxxModuleHeaderName')) return null;
  const legacyRoot = path.join(appRoot, legacyModuleDirectory);
  if (fs.existsSync(path.join(legacyRoot, 'package.json'))) return { root: legacyRoot };
  const specPath = path.join(appRoot, interfacePath);
  return fs.existsSync(specPath) ? { root: path.join(appRoot, moduleDirectory), specPath } : null;
}

/**
 * Creates or refreshes the generated package from `rust/index.ts`. The bindings themselves are
 * then written by `generate()`. A no-op in the older layout, whose Spec is edited directly.
 */
export function syncAppModule(appRoot: string, appModule: AppModule): void {
  if (!appModule.specPath) return;
  const spec = renderNativeSpec(fs.readFileSync(appModule.specPath, 'utf8'), interfacePath, moduleName);
  // Reject unsupported signatures before writing anything.
  parseSpec(spec, interfacePath);
  const appName = readJson(path.join(appRoot, 'package.json')).name || 'rust-app';
  for (const [relativePath, contents] of Object.entries(packageFiles(appName))) {
    const outputPath = path.join(appModule.root, relativePath);
    // `generate()` fills in these files between their markers.
    if (relativePath.startsWith('cpp/') && fs.existsSync(outputPath)) continue;
    writeIfChanged(outputPath, contents);
  }
  writeIfChanged(path.join(appModule.root, 'src', `Native${moduleName}.ts`), spec);
}

/** Runs `callback` with the process's working directory temporarily changed to `directory`. */
export function inDirectory<T>(directory: string, callback: () => T): T {
  const previousDirectory = process.cwd();
  process.chdir(directory);
  try {
    return callback();
  } finally {
    process.chdir(previousDirectory);
  }
}

function codegenScript(projectRoot: string): string {
  return path.join(projectRoot, 'node_modules', 'react-native', 'scripts', 'generate-codegen-artifacts.js');
}

/** Regenerates a library's bindings, plus React Native's native code for them once its dependencies are installed. */
export function generateLibrary(): void {
  generate();
  runLibraryCodegen();
}

/** Runs Codegen for the library in the current directory, or says how to when React Native is not installed. */
export function runLibraryCodegen(): void {
  const root = process.cwd();
  const bobBin = path.join(root, 'node_modules', '.bin', 'bob');
  const bobTargets = (readJson(path.join(root, 'package.json'))['react-native-builder-bob'] as { targets?: unknown[] } | undefined)?.targets;
  if (fs.existsSync(bobBin) && bobTargets?.flat().includes('codegen')) {
    // The same step `yarn prepare` runs. It also moves the Java Spec into the library's own package.
    const result = run(bobBin, ['build', '--target', 'codegen'], { cwd: root });
    if (!result.ok) throw new Error(`React Native Codegen failed: ${result.message}`);
  } else if (fs.existsSync(codegenScript(root))) runCodegen(root, root);
  else console.log('Install the library\'s dependencies, then run `yarn prepare` to generate the React Native Codegen output.');
}

/** Invokes React Native's own Codegen script so the app-local module's generated native code stays current. */
export function runCodegen(appRoot: string, moduleRoot: string): void {
  const script = codegenScript(appRoot);
  if (!fs.existsSync(script)) {
    throw new Error('React Native dependencies are missing. Install the app dependencies, then run `react-native-rust generate`.');
  }
  const result = spawnSync(process.execPath, [script, '-p', moduleRoot, '-t', 'all', '-s', 'library'], {
    cwd: appRoot,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (result.error || result.status !== 0) {
    throw new Error(`React Native Codegen failed: ${(result.stderr || result.stdout || result.error?.message || '').trim()}`);
  }
}

/** Regenerates everything the native build needs from the app's interface. */
export function generateApp(appRoot: string, appModule: AppModule): void {
  syncAppModule(appRoot, appModule);
  inDirectory(appModule.root, generate);
  runCodegen(appRoot, appModule.root);
}

const interfaceTemplate = `// Declare your Rust functions here, then run \`npm run rust:generate\`.
// Implement them in rust/src/api/ and import them with: import { multiply } from './rust';
export interface RustApi {
  multiply(a: number, b: number): number;
}

export * from './build/native/src';
`;

const linkConfig = `    '${packageName}': { root: require('path').join(__dirname, '${moduleDirectory}') },`;

/** Wraps React Native's default `metro.config.js` in `withRust`. Returns false if the file was customized. */
function enableMetro(appRoot: string): boolean {
  const metroPath = path.join(appRoot, 'metro.config.js');
  if (!fs.existsSync(metroPath)) return false;
  const source = fs.readFileSync(metroPath, 'utf8');
  if (source.includes('withRust')) return true;
  const defaultExport = /^module\.exports = (mergeConfig\(getDefaultConfig\(__dirname\), config\));$/m;
  const metroImport = /^const .* = require\('@react-native\/metro-config'\);$/m;
  if (!defaultExport.test(source) || !metroImport.test(source)) return false;
  fs.writeFileSync(metroPath, source
    .replace(metroImport, (line) => `${line}\nconst { withRust } = require('@rejaul/react-native-rust/metro');`)
    .replace(defaultExport, 'module.exports = withRust($1);'));
  return true;
}

/**
 * Adds Rust to an existing React Native Community CLI app: creates the crate and its interface
 * file in `rust/`, generates the TurboModule package under `rust/build/native/`, links it through
 * `react-native.config.js`, and adds `rust:*` npm scripts. Rolls `rust/` back if generation fails.
 */
export function initApp(): void {
  const appRoot = process.cwd();
  const appManifestPath = path.join(appRoot, 'package.json');
  if (!fs.existsSync(appManifestPath)) throw new Error('Run `react-native-rust init --app` from a React Native app root.');
  const appManifest = readJson(appManifestPath);
  if (!(appManifest.dependencies || {})['react-native']) throw new Error('This project does not declare react-native as a dependency.');
  if (!fs.existsSync(path.join(appRoot, 'android')) || !fs.existsSync(path.join(appRoot, 'ios'))) {
    throw new Error('App-local Rust currently requires both Android and iOS native project folders.');
  }
  for (const directory of ['rust', legacyModuleDirectory]) {
    if (fs.existsSync(path.join(appRoot, directory))) throw new Error(`${directory} already exists; no files were changed.`);
  }

  const rustRoot = path.join(appRoot, 'rust');
  try {
    for (const [relativePath, contents] of Object.entries(rustCrateFiles(crateName, interfacePath))) {
      writeIfChanged(path.join(rustRoot, relativePath), contents);
    }
    writeIfChanged(path.join(appRoot, interfacePath), interfaceTemplate);
    generateApp(appRoot, findAppModule(appRoot) as AppModule);
  } catch (error) {
    fs.rmSync(rustRoot, { recursive: true, force: true });
    throw error;
  }

  const cliManifest = readJson(path.join(__dirname, '..', 'package.json'));
  const cliRoot = path.resolve(__dirname, '..');
  const cliIsInstalled = cliRoot.split(path.sep).includes('node_modules');
  const cliDependency = cliIsInstalled
    ? `^${cliManifest.version}`
    : `file:${path.relative(appRoot, cliRoot).split(path.sep).join('/') || '.'}`;
  appManifest.devDependencies = {
    ...appManifest.devDependencies,
    [cliManifest.name as string]: appManifest.devDependencies?.[cliManifest.name as string] || cliDependency,
  };
  appManifest.scripts = {
    ...appManifest.scripts,
    'rust:generate': 'react-native-rust generate',
    'rust:build:ios': 'react-native-rust build ios',
    'rust:build:android': 'react-native-rust build android',
    'rust:test': 'cargo test --manifest-path rust/Cargo.toml',
  };
  fs.writeFileSync(appManifestPath, `${JSON.stringify(appManifest, null, 2)}\n`);

  const gitignorePath = path.join(appRoot, '.gitignore');
  const gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const ignoredRustOutputs = ['rust/target/', 'rust/build/']
    .filter((entry) => !gitignore.split(/\r?\n/).includes(entry));
  if (ignoredRustOutputs.length > 0) {
    const separator = gitignore.length > 0 && !gitignore.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(gitignorePath, `${gitignore}${separator}${ignoredRustOutputs.join('\n')}\n`);
  }

  console.log('Added Rust to this app. Declare functions in rust/index.ts and implement them in rust/src/api/.');
  const configPath = path.join(appRoot, 'react-native.config.js');
  if (fs.existsSync(configPath)) {
    console.log(`ACTION NEEDED: react-native.config.js already exists. Add this line to its \`dependencies\` object:\n${linkConfig}`);
  } else {
    fs.writeFileSync(configPath, `module.exports = {\n  dependencies: {\n    // The native code react-native-rust generates from rust/index.ts.\n${linkConfig}\n  },\n};\n`);
  }
  if (!enableMetro(appRoot)) {
    console.log('ACTION NEEDED: wrap the config exported by metro.config.js in withRust() from \'@rejaul/react-native-rust/metro\' to apply Rust changes while the app runs.');
  }
  console.log('Install app dependencies, then run `npm run rust:build:android` or `npm run rust:build:ios` and start the app.');
}
