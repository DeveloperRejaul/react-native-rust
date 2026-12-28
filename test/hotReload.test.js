const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, test } = require('node:test');
const { installLocally, parseAnnouncement } = require('../dist/dev/hotReload.js');
const { findHotModule, writeHotModule } = require('../dist/dev/hotModule.js');
const { findRustDir, withRust, stopRustWatcher } = require('../dist/metro.js');

const temporaryDirectories = [];
afterEach(async () => {
  await stopRustWatcher();
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function temporaryDirectory() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'react-native-rust-hot-')));
  temporaryDirectories.push(directory);
  return directory;
}

/** Creates the few files `withRust` reads from an app-local project. */
function createApp() {
  const root = temporaryDirectory();
  fs.mkdirSync(path.join(root, 'rust'), { recursive: true });
  fs.mkdirSync(path.join(root, '.rust-native/src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'rust/Cargo.toml'), '[package]\nname = "fixture"\n');
  fs.writeFileSync(path.join(root, '.rust-native/src/rust-generated.native.tsx'), "import RustApp from './NativeRustApp';\n");
  return root;
}

test('parseAnnouncement accepts only apps built from this project, including through a symlink', () => {
  const root = temporaryDirectory();
  const source = path.join(root, 'Impl.cpp');
  const link = path.join(root, 'linked.cpp');
  const other = path.join(root, 'Other.cpp');
  fs.writeFileSync(source, '');
  fs.writeFileSync(other, '');
  fs.symlinkSync(source, link);
  const abi = '0x0123456789abcdef';
  assert.deepEqual(parseAnnouncement(`aarch64-apple-ios-sim\n${abi}\n${link}\n`, source), { target: 'aarch64-apple-ios-sim', abi });
  assert.deepEqual(parseAnnouncement(`aarch64-linux-android\r\n${abi}\r\n${source}\r\n`, source), { target: 'aarch64-linux-android', abi });
  assert.equal(parseAnnouncement(`aarch64-apple-ios-sim\n${abi}\n${other}\n`, source), null);
  assert.equal(parseAnnouncement(`aarch64-apple-ios-sim\n${abi}\n/missing.cpp\n`, source), null);
  assert.equal(parseAnnouncement(`unknown-target\n${abi}\n${source}\n`, source), null);
  assert.equal(parseAnnouncement('', source), null);
});

test('installLocally switches to the new library and removes only superseded ones', () => {
  const root = temporaryDirectory();
  const library = path.join(root, 'built.dylib');
  const directory = path.join(root, 'app');
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, 'app'), 'announcement');
  fs.writeFileSync(library, 'one');
  installLocally(directory, library, 'lib-1.dylib');
  fs.writeFileSync(library, 'two');
  installLocally(directory, library, 'lib-2.dylib');
  assert.deepEqual(fs.readdirSync(directory).sort(), ['app', 'current', 'lib-2.dylib']);
  assert.equal(fs.readFileSync(path.join(directory, 'current'), 'utf8').trim(), 'lib-2.dylib');
  assert.equal(fs.readFileSync(path.join(directory, 'lib-2.dylib'), 'utf8'), 'two');
});

test('the Fast Refresh module re-exports the real one and changes with every build', () => {
  const root = createApp();
  const hotModule = findHotModule(path.join(root, 'rust'));
  writeHotModule(hotModule, 1);
  const first = fs.readFileSync(hotModule.proxyPath, 'utf8');
  writeHotModule(hotModule, 2);
  assert.notEqual(fs.readFileSync(hotModule.proxyPath, 'utf8'), first);
  assert.ok(first.includes(JSON.stringify(path.join(root, '.rust-native/src/NativeRustApp'))));
});

test('withRust redirects the native module import only while the dev server is running', () => {
  const root = createApp();
  const config = withRust({ projectRoot: root });
  const context = {
    originModulePath: path.join(root, '.rust-native/src/rust-generated.native.tsx'),
    resolveRequest: () => 'default',
  };
  const resolve = (name, platform = 'ios', origin = context) => config.resolver.resolveRequest(origin, name, platform);
  assert.equal(resolve('./NativeRustApp'), 'default', 'a release bundle must import the real module');

  config.server.enhanceMiddleware(null, null);
  assert.deepEqual(resolve('./NativeRustApp'), { type: 'sourceFile', filePath: path.join(root, 'rust/build/hot/native-module.js') });
  assert.equal(resolve('./NativeRustApp', 'web'), 'default');
  assert.equal(resolve('./other'), 'default');
  assert.equal(resolve('./NativeRustApp', 'ios', { ...context, originModulePath: '/elsewhere.tsx' }), 'default');
});

test('withRust keeps an existing resolveRequest', () => {
  const config = withRust({ projectRoot: createApp(), resolver: { resolveRequest: () => 'custom', sourceExts: ['ts'] } });
  assert.equal(config.resolver.resolveRequest({ originModulePath: '/a.js' }, './b', 'ios'), 'custom');
  assert.deepEqual(config.resolver.sourceExts, ['ts']);
});

test('findRustDir finds the parent library from its example app, but ignores unrelated parents', () => {
  const root = createApp();
  const example = path.join(root, 'example');
  fs.mkdirSync(example);
  assert.equal(findRustDir(example), null);
  fs.writeFileSync(path.join(root, 'react-native.config.js'), '');
  assert.equal(findRustDir(example), path.join(root, 'rust'));
});

test('findHotModule finds the package generated under rust/build', () => {
  const root = temporaryDirectory();
  const wrapper = path.join(root, 'rust/build/native/src/rust-generated.native.tsx');
  fs.mkdirSync(path.dirname(wrapper), { recursive: true });
  fs.writeFileSync(wrapper, "import RustApp from './NativeRustApp';\n");
  assert.equal(findHotModule(path.join(root, 'rust')).wrapperPath, wrapper);
});
