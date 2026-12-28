const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { after, test } = require('node:test');
const { parseSpec } = require('../dist/codegen/spec.js');
const { abiFingerprint, renderCppMethods, renderRustExports, renderRustFfiModule, renderRustModuleList } = require('../dist/codegen/renderers.js');

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'react-native-rust-abi-'));
after(() => fs.rmSync(workspace, { recursive: true, force: true }));

const spec = (body) => parseSpec(`export interface Spec extends TurboModule { ${body} }`, 'NativeDemo.ts');
const methods = spec('multiply(a: number, b: number): number; run(done: () => void): void;');

/** Compiles one generated crate to a static library whose `multiply` scales its result by `factor`. */
function writeCrate(name, factor) {
  const root = path.join(workspace, name);
  fs.mkdirSync(path.join(root, 'src/api'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[lib]\ncrate-type = ["staticlib"]\n\n[dependencies]\nserde = { version = "1", features = ["derive"] }\nserde_json = "1"\n`);
  fs.writeFileSync(path.join(root, 'src/lib.rs'), renderRustExports(methods, name));
  fs.writeFileSync(path.join(root, 'src/ffi.rs'), renderRustFfiModule(name));
  fs.writeFileSync(path.join(root, 'src/api/mod.rs'), renderRustModuleList(methods));
  fs.writeFileSync(path.join(root, 'src/api/multiply.rs'), `pub fn multiply(a: f64, b: f64) -> f64 { a * b * ${factor}.0 }\n`);
  fs.writeFileSync(path.join(root, 'src/api/run.rs'), 'pub fn run(done: &mut dyn FnMut()) -> () { done(); }\n');
}

test('two generated libraries link into one binary, and an argument-free callback receives an empty JSON array', () => {
  writeCrate('demo_one', 1);
  writeCrate('demo_two', 10);
  fs.writeFileSync(path.join(workspace, 'Cargo.toml'), '[workspace]\nresolver = "2"\nmembers = ["demo_one", "demo_two"]\n');
  const cargo = spawnSync('cargo', ['build', '--release'], { cwd: workspace, encoding: 'utf8' });
  assert.equal(cargo.status, 0, cargo.stderr);

  fs.writeFileSync(path.join(workspace, 'main.cpp'), `
#include <cstdint>
#include <cstdio>
#include <string>
struct RustSlice { const uint8_t* data; size_t len; };
struct RustBuffer { uint8_t* data; size_t len; size_t capacity; bool is_error; };
struct RustCallback { void* context; void (*invoke)(void*, RustSlice); };
#define DECLARE(crate) extern "C" { \\
  RustBuffer rnrs_##crate##_multiply(RustSlice, RustSlice); \\
  RustBuffer rnrs_##crate##_run(RustCallback); \\
  void rnrs_buffer_free_##crate(RustBuffer); }
DECLARE(demo_one)
DECLARE(demo_two)
static RustSlice slice(const std::string& text) { return {reinterpret_cast<const uint8_t*>(text.data()), text.size()}; }
static void print(RustBuffer value, void (*free)(RustBuffer)) {
  printf("%.*s\\n", static_cast<int>(value.len), reinterpret_cast<char*>(value.data));
  free(value);
}
static void done(void*, RustSlice payload) { printf("callback %.*s\\n", static_cast<int>(payload.len), reinterpret_cast<const char*>(payload.data)); }
int main() {
  std::string a = "3", b = "7";
  print(rnrs_demo_one_multiply(slice(a), slice(b)), rnrs_buffer_free_demo_one);
  print(rnrs_demo_two_multiply(slice(a), slice(b)), rnrs_buffer_free_demo_two);
  print(rnrs_demo_one_run({nullptr, done}), rnrs_buffer_free_demo_one);
}
`);
  const binary = path.join(workspace, 'main');
  const link = spawnSync('c++', [
    '-std=c++17', 'main.cpp', 'target/release/libdemo_one.a', 'target/release/libdemo_two.a',
    ...(process.platform === 'darwin' ? [] : ['-lpthread', '-ldl', '-lm']), '-o', binary,
  ], { cwd: workspace, encoding: 'utf8' });
  assert.equal(link.status, 0, link.stderr);
  const result = spawnSync(binary, [], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['21.0', '210.0', 'callback []', 'null']);
});

test('generated C++ keeps its helpers and Rust symbols private to one library', () => {
  const { source } = renderCppMethods(methods, 'Demo', 'demo-one');
  assert.match(source, /namespace \{/);
  assert.match(source, /rnrs_demo_one_multiply/);
  assert.doesNotMatch(source, /extern "C"/);
  assert.doesNotMatch(source, /\brnrs_(multiply|run|buffer_free)\b/);
  // Release builds must not contain the hot reload loader.
  assert.match(source, /#if !defined\(NDEBUG\)[\s\S]*#define RNRS_HOT_RELOAD 1/);
});

test('the ABI fingerprint follows signatures, not parameter names', () => {
  const base = abiFingerprint(spec('add(a: number, b: number): number;'));
  assert.match(base, /^0x[0-9a-f]{16}$/);
  assert.equal(abiFingerprint(spec('add(x: number, y: number): number;')), base);
  for (const changed of [
    'add(a: number, b: string): number;',
    'add(a: number, b: number): Promise<number>;',
    'add(a: number): number;',
    'plus(a: number, b: number): number;',
  ]) assert.notEqual(abiFingerprint(spec(changed)), base, changed);
});
