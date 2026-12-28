# Project Agent Instructions

## Project Goal

This project is a helping tool for developing Rust libraries that can be used from React Native. Improve the developer workflow for writing Rust APIs, exposing them safely across the native boundary, building for mobile targets, and integrating the results into React Native apps. Keep the tooling approachable and make its supported platforms and generated outputs clear.

The repository is an npm CLI for React Native library authors and app developers. It targets C++ TurboModules: it parses methods in a TypeScript `Spec`, scaffolds Rust handler functions, emits matching C ABI and C++/TypeScript glue, and configures iOS/Android linking; it also emits a `wasm-bindgen` bridge and a WASM-backed TypeScript wrapper for `react-native-web`, built separately via `react-native-rust build web`. Library mode initializes an existing C++ TurboModule library, whose interface is then `rust/index.ts`; `src/Native<Name>.ts` is generated from it (libraries without `rust/index.ts` still use the Spec directly). App mode (`init --app`) adds a `rust/` crate, whose interface is `rust/index.ts`, to an existing React Native Community CLI app with both Android and iOS projects (app mode does not currently scaffold a web target). The requested type surface is number/f64, boolean/bool, string, JSON-safe arrays and `CodegenTypes.UnsafeObject`, Promise returns over supported payload types, and synchronous callback parameters with supported payload types. Reject typed object structs, nested promises, callbacks retained past the native call, callbacks in Promise methods, and all other unsupported signatures until their ABI and lifecycle are implemented and tested. Do not claim unsupported type mappings or broader React Native integration are complete.

## Current Structure

- `src/react-native-rust.ts`: npm CLI entry point for initializing Rust and generating/building mobile bindings, including `watch`.
- `src/react-native-rust-lib.ts`: library-mode `init`/`generate`/`doctor`/`build`/`watch` commands.
- `src/app.ts`: app mode. The developer edits only `rust/index.ts` (any single exported interface; `renderNativeSpec` turns it into the Codegen `Spec`) and `rust/src/api/`. The TurboModule package is generated into the git-ignored `rust/build/native/` and linked through the app's `react-native.config.js`. Every command must be able to recreate it, because a fresh clone has none. The 2.0.0 layout (`.rust-native/` as an npm `file:` dependency) is still supported by `findAppModule`.
- `src/codegen/`: TypeScript `Spec` parser and Rust/C++/TypeScript scaffold generator, with shared types in `src/codegen/types.ts`. `project.ts` also resolves generated references to the Rust crate as relative paths (or, when the crate lives outside the generated package in app-local mode, as a real filesystem symlink placed at that package's own root — see `resolveOutsideReference`'s doc comment for why a plain `../` path breaks once the package is reached through an npm `file:` symlink in `node_modules`).
- `src/dev/`: the `watch` command's watcher (`watcher.ts`, chokidar-based), single-flight build queue (`buildQueue.ts`), hot reload into running debug apps (`hotReload.ts`), and the Fast Refresh module (`hotModule.ts`).
- `src/metro.ts` (published at the package root as `metro.js`): `withRust()`, a Metro config wrapper that starts the Rust watcher automatically during `npx react-native start` and refreshes components after a hot reload.
- `src/types.ts`: shared CLI-level types (package manifest shape, command results, etc.).
- `dist/`: build output (`npm run build`, via esbuild); not committed to git. `npm run typecheck` runs `tsc` for type-checking only.
- `example/`: React Native CLI app used to exercise app-local Rust mode. All Rust files are in `example/rust/`.
- `react-native-awesome-library-example/`: generated C++ TurboModule library (library mode output) linked to this checkout with Yarn's `portal:` (build `dist/` first), with its own `example/` app exercising the full supported type surface, including Promise and callback methods.
- `test/cli.test.js`: Node tests for CLI setup behavior. `test/watch.test.js`, `test/metro.test.js`, and `test/hotReload.test.js` cover the watcher/build-queue, `withRust()`, and hot reload. `test/native-abi.test.js` compiles two generated crates and links them into one C++ binary.
- `package.json`: npm package metadata and CLI test command.
- `README.md`: setup, usage, and platform documentation.

## Supported API Surface

Keep generated claims and examples within these tested mappings:

| TypeScript | Rust handler | C++ bridge |
| --- | --- | --- |
| `number` | `f64` | `double` |
| `boolean` | `bool` | `bool` |
| `string` | `String` | `jsi::String` |
| JSON-safe arrays | `serde_json::Value` | `jsi::Array` |
| `CodegenTypes.UnsafeObject` | `serde_json::Value` | `jsi::Object` |
| `void` return | `()` | `void` |
| `Promise<T>` return | `Result<T, String>` | `jsi::Value` Promise |
| Synchronous callback parameter | `&mut dyn FnMut(...)` | `jsi::Function` |

Promise results may contain supported payload types; nested Promises are unsupported. Callbacks must return `void`, have at most four required explicitly typed parameters, and only run during the handler call. Promise methods cannot accept callbacks. Arrays and `UnsafeObject` values use JSON serialization and therefore must contain JSON-safe values. Typed object structs, optional/rest/destructured parameters, generic methods, and overloads are unsupported and must be rejected before generating files.

The web (`react-native-web`) bridge maps the same supported types onto `wasm-bindgen`: values cross as JSON strings (`serde_json`) exactly as they do for the C ABI, and callback parameters are passed as a `js_sys::Function` invoked synchronously. It reuses the same `rust/src/api/<method>.rs` handlers as native — no separate implementation is written per platform. The generated web module (`src/rust-generated.tsx`, resolved by bundlers that don't understand Metro's `.native.` convention) exports an `initRustWeb()` that must be awaited once before use, since loading a `.wasm` file is asynchronous even though the generated calls are not.

## Development Guidance

- Follow the existing Rust, C++, and JavaScript conventions, and keep changes focused on the requested developer workflow.
- Treat Rust-to-native calls as a C ABI contract. Keep Rust declarations and generated C headers in sync; do not hand-edit generated headers. Use length-delimited UTF-8/JSON buffers, document who owns each buffer, and provide a matching Rust deallocator for every Rust allocation returned to C++.
- Exported native symbols must include the crate name (`nativeSymbols`), and generated C++ helpers must stay in the anonymous namespace: several generated libraries can be linked into one app.
- Hot reload is debug-only (`RNRS_HOT_RELOAD`). Never load a library whose `abiFingerprint` differs from the app's, never unload a replaced one, and free each buffer with the library that allocated it. Bump the version in `abiFingerprint` if a shared FFI struct changes.
- Never unwind across the C ABI. Convert Rust panics/errors into explicit result status and reject Promise results on the JS runtime thread through `CallInvoker`.
- C++ must free returned Rust buffers exactly once on success and error paths. Copy/serialize JSI values before moving Promise work off the JS thread; never access a JSI runtime or retain a callback from a Rust worker thread.
- Callback parameters are scoped to the synchronous Rust handler call unless a separately designed, owned async subscription API is introduced. Promise methods must not accept callback parameters.
- Treat `rust/index.ts` as the source of truth (or the TurboModule `Spec` in projects without one). Generate Rust ABI wrappers and C++ methods from its supported method signatures. Preserve Rust handler bodies on regeneration and fail before writing files when a signature is unsupported or inconsistent.
- Test TypeScript-to-Rust/C++ mappings, JSON round trips, Rust buffer deallocation/error handling, Promise resolve/reject lifecycle, synchronous callback lifetime, regeneration idempotency, and unsupported signatures.
- Design exported APIs with React Native/mobile callers in mind. Avoid exposing Rust-specific types, references, or unwinding across the C ABI. Use explicit, ABI-compatible types and define ownership and error behavior for any pointers or allocated data.
- When changing code generation or packaging behavior, update the relevant tests and make generated artifacts, target platforms, and prerequisites explicit in the README.
- Do not introduce a React Native framework or dependency unless the requested feature needs it.
- Do not commit generated binaries or build output. Keep platform-specific commands and assumptions clear, especially for Xcode/iOS and Android NDK builds.

## Validation

Run the narrowest relevant checks for the change. Available project commands include:

- `npm test` for CLI fixture tests (requires Node.js 18+); runs `tsc` type-checking and the esbuild `dist/` build first via `pretest`.
- `npm run typecheck` (`tsc`, no emit) and `npm run lint` (ESLint over `src/`) for source-only checks.
- Rust tests run from the generated React Native library using `npm run rust:test` (requires Rust/Cargo).
- iOS/Android/web builds run from the generated React Native library using the `react-native-rust build` command (requires the respective platform toolchain; web requires `wasm-pack` and the `wasm32-unknown-unknown` Rust target — check both with `react-native-rust doctor web`).

Mention any platform-specific checks that could not be run.