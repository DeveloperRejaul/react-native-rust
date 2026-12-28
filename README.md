# @rejaul/react-native-rust

Write Rust functions and call them from React Native. You declare the API as a TypeScript interface in `rust/index.ts`; the CLI generates the Rust function templates and all the native code that connects them to your app.

```ts
// rust/index.ts: you declare the function
export interface RustApi {
  greet(name: string): string;
}
```

```rust
// rust/src/api/greet.rs: the template is generated, you write the body
pub fn greet(name: String) -> String {
    format!("Hello, {name}!")
}
```

- **Hot reload:** save a Rust function and the running debug app updates, without a native rebuild. See [where it works](#how-hot-reload-works).
- **Libraries:** adds Rust to the **C++ TurboModule** template created by [`create-react-native-library`](https://www.npmjs.com/package/create-react-native-library), for Android, iOS, and web. See [Create a library](#create-a-library).
- **Apps:** adds Rust to a React Native Community CLI app, for Android and iOS. See [Use Rust in an app](#use-rust-in-an-app).

Upgrading from 2.0.0 or earlier? See [Upgrade an existing project](#upgrade-an-existing-project).

## Screenshots

The generated [`react-native-awesome-library-example`](react-native-awesome-library-example) app calling every generated method and rendering its live Rust result, on all three platforms:

| Android | iOS | Web |
| --- | --- | --- |
| ![Android screenshot](doc/screenshots/android.png) | ![iOS screenshot](doc/screenshots/ios.png) | ![Web screenshot](doc/screenshots/web.png) |

## Contents

- [Screenshots](#screenshots)
- [Requirements](#requirements)
- [Create a library](#create-a-library)
- [Add Rust functions](#add-rust-functions)
- [Use Rust in an app](#use-rust-in-an-app)
- [Automatic development mode](#automatic-development-mode)
  - [How hot reload works](#how-hot-reload-works)
  - [Upgrade an existing project](#upgrade-an-existing-project)
- [Build and run](#build-and-run)
- [Supported types](#supported-types)
- [Publish](#publish)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Code of conduct](#code-of-conduct)
- [Contact](#contact)
- [License](#license)

## Requirements

- Node.js 18 or newer for the CLI. Use a Node.js version supported by `create-react-native-library` when scaffolding a project.
- Rust stable (`rustup`, `cargo`).
- Android builds: Android SDK/NDK and `cargo-ndk`.
- iOS builds: macOS, Xcode command-line tools, and the Rust Apple targets.
- Web builds (`react-native-web`): [`wasm-pack`](https://rustwasm.github.io/wasm-pack/) and the `wasm32-unknown-unknown` Rust target (`rustup target add wasm32-unknown-unknown`).

## Create a library

Run from the parent folder where you want the library created:

```sh
npx --yes @rejaul/react-native-rust create react-native-awesome-library
```

The command runs `create-react-native-library`. In its prompts, select a **TurboModule using C++**. The CLI then creates `rust/index.ts` from the template's TypeScript `Spec` and configures the C ABI, C++ methods, TypeScript wrappers, iOS CocoaPods linkage, Android CMake linkage, npm scripts, Rust output ignore rules, and hot reload in the `example/` app (`withRust()` in its `metro.config.js`).

Install the generated project's dependencies:

```sh
cd react-native-awesome-library
yarn install
```

To run the CLI from its source checkout before publishing, build it once (`npm run build` from the checkout root), then invoke the compiled output by path from the desired parent folder:

```sh
node /path/to/react-native-rust/dist/react-native-rust.js create react-native-awesome-library
```

To add Rust support to an existing C++ TurboModule library, install the CLI and initialize it from that library's root:

```sh
npm install --save-dev @rejaul/react-native-rust
npx react-native-rust init
```

`init` refuses unsupported templates and existing `rust/` directories rather than overwriting them.

## Add Rust functions

The interface in `rust/index.ts` is the API source of truth. For example, declare a method:

```ts
export interface AwesomeLibraryApi {
  multiply(a: number, b: number): number;
}
```

Generate Rust, native glue, and React Native Codegen output from the library root (or just save the file while the example app's Metro server runs):

```sh
yarn rust:generate
```

The CLI creates a handler in `rust/src/api/multiply.rs`. Add the implementation there:

```rust
pub fn multiply(a: f64, b: f64) -> f64 {
    a * b
}
```

The generated Rust ABI wrapper, C++ TurboModule method, and TypeScript wrapper connect this function to React Native. Do not hand-edit generated C++, wrapper code, or `src/Native<Name>.ts`, which is generated from `rust/index.ts`. After changing the interface, run `yarn rust:generate` again. Existing Rust function bodies are preserved, and signature mismatches are reported.

Run Rust tests with:

```sh
yarn rust:test
```

## Use Rust in an app

For app-specific Rust code, run the CLI from the root of an existing React Native Community CLI app that has both `android/` and `ios/` folders:

```sh
npx react-native-rust init --app
npm install
```

Everything you write is in `rust/`. The TurboModule code that connects it to React Native is generated in `rust/build/`, which git ignores:

```
my-app/
├── rust/
│   ├── index.ts         ← your TypeScript interface
│   ├── src/api/*.rs     ← your Rust functions, one file per method
│   ├── Cargo.toml       ← your Rust dependencies
│   └── build/           ← generated; do not edit or commit
├── android/
├── ios/
├── metro.config.js
├── react-native.config.js   ← links rust/build/native
└── package.json
```

`init --app` also creates `react-native.config.js` and wraps `metro.config.js` in `withRust()`. If you have customized either file, it leaves it alone and prints what to add. Apps need both `android/` and `ios/` projects.

**1. Declare a function** in `rust/index.ts`. The file must export exactly one interface, with any name. Use `object` for JSON objects; see [Supported types](#supported-types).

```ts
export interface RustApi {
  multiply(a: number, b: number): number;
  greet(name: string): string;
}

export * from './build/native/src';
```

**2. Generate the Rust templates.** This happens on save while Metro runs, or run it yourself:

```sh
npm run rust:generate
```

**3. Write the Rust code** in the new file, `rust/src/api/greet.rs`. Generating again never overwrites it. If you change a method's signature in the interface, the command prints the new Rust signature to use.

```rust
pub fn greet(name: String) -> String {
    format!("Hello, {name}!")
}
```

**4. Use it** in your app:

```tsx
import { greet } from './rust';
```

After adding, removing, or changing a method in the interface, rebuild the app once. After that, edits to the Rust code appear in the running app on save.

Build the Rust archive for the target platform, then build and launch the React Native app:

```sh
npm run rust:build:android
npx react-native run-android
```

For iOS, build the XCFramework, install Pods, then launch the app:

```sh
npm run rust:build:ios
cd ios && pod install && cd ..
npx react-native run-ios
```

After cloning an app, run `rust:build:android` or `rust:build:ios` before building it; that recreates `rust/build/`. The root `example/` project in this repository exercises this workflow. To run it, build the CLI first: `npm install && npm run build` in the repository root, then `npm install` in `example/`.

## Automatic development mode

The commands above (`rust:generate`, `rust:build:*`) still work exactly as before and remain fully supported. For day-to-day development, `react-native-rust watch` runs instead, watching `rust/`, including the interface in `rust/index.ts`, and reacting automatically:

```
By hand:          init → generate → build (repeated by hand after every change)
With the watcher: init and build once → npx react-native start (with withRust below) → save a .rs file → the running app updates
```

On every save, the watcher classifies the change and reacts accordingly:

- **A Rust file under `rust/src/`, or `Cargo.toml`/`Cargo.lock`, changes** (an implementation-only edit): it runs an incremental build and hot-reloads your running debug app. Native bindings are not regenerated.
- **The interface in `rust/index.ts` changes** (a new method, or a signature change): it generates code first, exactly like `rust:generate`, keeping your Rust function bodies, and then builds. The app must be rebuilt to pick up the new signatures.
- Rapid successive saves are debounced and coalesced into one build; a build already in progress is never interrupted, and at most one more run is queued behind it.
- A failed build or a failed code generation prints the error and keeps watching; it does not crash the process or leave stale generated files.

Run it directly:

```sh
npx react-native-rust watch
```

Or wire it into Metro so `npx react-native start` runs it automatically:

```js
// metro.config.js
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const { withRust } = require('@rejaul/react-native-rust/metro');

module.exports = withRust(mergeConfig(getDefaultConfig(__dirname), {}));
```

`withRust()` detects your Rust project automatically at `rust/` (or `../rust` from a library's `example/` app) and adds it to `watchFolders`; pass `{ rustDir: './rust' }` only if your Rust project lives somewhere non-standard. It starts the watcher only while Metro's dev server is actually serving requests — never during a production/release bundle — and its `[Rust]`/`[RN Rust]` output streams into the same terminal as Metro's own. If Rust hasn't been initialized yet, it no-ops with a one-line notice instead of erroring, so it's safe to add before running `init`.

If Metro integration isn't wired up (or doesn't fit your setup), run `npx react-native-rust watch` in a separate terminal alongside `npx react-native start` — it hot-reloads the Rust code the same way, but cannot refresh the screen. The new code runs the next time JavaScript calls it.

### How hot reload works

Build and start the app once in debug mode, as described in [Build and run](#build-and-run). After that, saving a Rust file:

1. builds the crate as a debug dynamic library for the simulator or device the app runs on;
2. copies it into the app's private storage, where the generated C++ loads it on the next call;
3. with `withRust()`, triggers Fast Refresh for the components that use the module. Component state is kept, and effects run again.

| Where the app runs | Rust edits | Interface changes |
| --- | --- | --- |
| iOS simulator (debug) | Hot reload | Rebuild the app |
| Android emulator or device (debug) | Hot reload | Rebuild the app |
| Physical iPhone or iPad | Rebuild the app | Rebuild the app |
| Web | Run `rust:build:web` | Run `rust:build:web` |
| Release builds | Hot reload is not compiled in | — |

- The app is discovered after it has called a Rust function at least once.
- Each reload starts with fresh Rust `static` and thread-local values. Promises already running finish on the old code.
- A changed signature is never loaded into an app built with the old one. The watcher tells you to rebuild instead: run `npm run rust:build:ios` or `rust:build:android`, then rebuild the app.
- Hot-reloaded code is separate from the archives in `rust/build/`. Run `rust:build:*` before a release build.

### Upgrade an existing project

Projects generated by version 2.0.0 or earlier need new glue. Run `rust:generate`, then `rust:build:ios` and `rust:build:android`, then rebuild the app. This also renames the exported C symbols (`rnrs_multiply` is now `rnrs_<crate>_multiply`) so several Rust-backed libraries can be used in one app. Your handlers in `rust/src/api/` are not changed.

Libraries without a `rust/index.ts` keep using `src/Native<Name>.ts` as their source. To move one to `rust/index.ts`:

1. Create `rust/index.ts` with the methods from the `Spec`, in one exported interface that does not extend `TurboModule`. Write `object` for `CodegenTypes.UnsafeObject`.
2. In `package.json`, add `"./rust/build/web/pkg/*": "./rust/build/web/pkg/*"` to `exports`, and `"!rust/target/"`, `"!rust/build/hot/"`, and `"!rust/build/ios/simulator/"` to `files`. Without them, the published package cannot load on web and includes build files it does not need.
3. Wrap the config in `example/metro.config.js` with [`withRust()`](#automatic-development-mode).
4. Run `rust:generate`. It replaces `src/Native<Name>.ts`.

Apps with a `.rust-native/` folder keep working. To move one to the layout in [Use Rust in an app](#use-rust-in-an-app):

1. Create `rust/index.ts` with the methods from `.rust-native/src/NativeRustApp.ts`, as shown above.
2. Create `react-native.config.js`:

   ```js
   module.exports = {
     dependencies: {
       'rust-app-native-module': { root: require('path').join(__dirname, 'rust/build/native') },
     },
   };
   ```

3. Remove `rust-app-native-module` from `package.json`, delete `.rust-native/`, and run `npm install`.
4. Import from `./rust` instead of `rust-app-native-module`.
5. Run `rust:build:android` and `rust:build:ios`, then `pod install`, and rebuild the app.

## Build and run

Run these commands from the library root.

### Android

Install the Rust Android targets and `cargo-ndk` once:

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
cargo install cargo-ndk
```

Build the Rust archives and generate native Codegen output:

```sh
yarn rust:build:android
```

With an emulator running, start Metro in one terminal and launch Android from another:

```sh
cd example && yarn start --reset-cache
```

```sh
cd example && yarn android
```

The example command builds only for the connected device's ABI. Rust archives are generated for `arm64-v8a`, `armeabi-v7a`, `x86`, and `x86_64`.

### iOS

Build the Rust XCFramework and generate native Codegen output:

```sh
yarn rust:build:ios
```

Install pods for the example app:

```sh
cd example/ios && pod install
```

Start Metro in one terminal and launch an iOS simulator from another:

```sh
cd example && yarn start --reset-cache
```

```sh
cd example && yarn ios --simulator "iPhone 17 Pro"
```

Rust outputs are written under `rust/build/` and included in the generated library's npm package configuration. Build each platform on a machine with its native toolchain.

The example screen in `example/src/App.tsx` exercises the supported scalar, JSON, Promise, and callback signatures.

### Web

Install `wasm-pack` and the `wasm32-unknown-unknown` target once:

```sh
cargo install wasm-pack
rustup target add wasm32-unknown-unknown
```

Build the WebAssembly package:

```sh
yarn rust:build:web
```

This compiles `rust/` to `rust/build/web/pkg/` with `wasm-pack build --target web`, reusing the same `rust/src/api/<method>.rs` handlers as native — no separate implementation is needed. The generated `src/rust-generated.tsx` module loads that package; web bundlers that don't understand Metro's `.native.` file convention, such as Vite or webpack, use it automatically. Run this build before starting the web app. Call and await its exported `initRustWeb()` once before using any generated function on web, since loading a `.wasm` file is asynchronous:

```ts
import { initRustWeb, multiply } from 'react-native-awesome-library';

await initRustWeb();
multiply(3, 7); // 21
```

## Supported types

The generator supports these TypeScript-to-Rust/C++ mappings:

| TypeScript | Rust | C++ |
| --- | --- | --- |
| `number` | `f64` | `double` |
| `boolean` | `bool` | `bool` |
| `string` | `String` | `jsi::String` |
| `T[]`, `Array<T>`, `ReadonlyArray<T>` | `serde_json::Value` | `jsi::Array` |
| `object` (`CodegenTypes.UnsafeObject` in a `Spec`) | `serde_json::Value` | `jsi::Object` |
| `void` return | `()` | `void` |
| `Promise<T>` return | `Result<T, String>` | `jsi::Value` |
| `(args) => void` parameter | `&mut dyn FnMut(args)` | `jsi::Function` |

Arrays and `object` values cross the native boundary as JSON, so their contents must be JSON-safe. Promise results may use supported payload types, but nested Promises are not supported. Callbacks are invoked synchronously during the Rust handler call and may have up to four explicitly typed parameters; they must not be retained or called later. Promise methods cannot accept callbacks.

Typed object structs, optional or rest parameters, destructured parameters, generic methods, and overloads are not supported. Unsupported signatures fail before generated files are changed.

The same mappings apply on `react-native-web`: values cross as JSON strings via `wasm-bindgen` instead of the JSI C++ bridge, and callback parameters are passed as a JS function. See [Web](#web) for the build step and the async `initRustWeb()` call it requires.

## Publish

Before publishing a generated React Native library, generate its TypeScript/native outputs and build the Rust artifacts for the platforms you intend to ship:

```sh
yarn prepare
yarn rust:build:ios
yarn rust:build:android
yarn rust:build:web
npm pack --dry-run
```

To validate and publish this CLI package:

```sh
npm test
npm pack --dry-run
npm publish --access public
```

Pushing a version tag such as `v1.0.2` runs [`.github/workflows/publish.yml`](.github/workflows/publish.yml), which tests and publishes the matching package version. Configure npm trusted publishing for this repository and workflow before using the action; it publishes with provenance and does not require an `NPM_TOKEN` secret.

## Troubleshooting

- `cargo: command not found`: install Rust with `rustup`, then open a new terminal or run `source "$HOME/.cargo/env"`.
- Android CMake cannot find `android/generated/jni`: run `yarn rust:build:android` from the library root, after `yarn install`.
- Android CMake cannot find a Rust `.a` archive: run `yarn rust:build:android` before launching the example.
- iOS reports a missing Rust XCFramework: run `yarn rust:build:ios`, then `pod install` in `example/ios`.
- `wasm-pack: command not found`: install it with `cargo install wasm-pack`, or run `react-native-rust doctor web` to check both prerequisites.
- The web app throws "Call and await initRustWeb()...": await `initRustWeb()` once before calling any other generated function; loading the `.wasm` file is asynchronous even though the generated calls are not.
- A React Native type is reported as unsupported: check the mappings and signature restrictions in [Supported types](#supported-types).
- `react-native-rust watch` prints "Rust is not initialized": run `react-native-rust init` (or `init --app`) first; the watcher requires `rust/Cargo.toml` to exist.
- Rust edits don't appear in the running app: check the watcher's output. "No running debug app found" means the app has not called a Rust function yet, is a release build, runs on a physical iPhone, or was built before hot reload was added (see [Upgrade an existing project](#upgrade-an-existing-project)). "The Spec changed" means the app must be rebuilt.
- `npx react-native start` doesn't print any `[Rust]` lines: confirm `metro.config.js` calls `withRust(...)` and that `rust/Cargo.toml` exists at the project root; otherwise run `npx react-native-rust watch` in a separate terminal.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, testing, and contribution guidelines. Bug reports, feature requests, and pull requests are welcome. For code changes, run the CLI test suite and package check before submitting:

```sh
npm test
npm pack --dry-run
```

When changing type mappings or generated output, include tests for supported signatures, regeneration behavior, and unsupported signatures.

## Code of conduct

Participation in this project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Please report conduct concerns through the repository's contact options.

## Contact

- Issues and feature requests: [GitHub Issues](https://github.com/DeveloperRejaul/react-native-rust/issues)
- Repository and maintainer: [DeveloperRejaul/react-native-rust](https://github.com/DeveloperRejaul/react-native-rust)

## License

This project is distributed under the [ISC License](LICENSE).
