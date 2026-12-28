#include <cstdarg>
#include <cstdint>
#include <cstdlib>
#include <ostream>
#include <new>

/// Identifies a compiled library so debug builds can hot-reload it safely.
struct RustLibraryInfo {
  uint64_t abi;
  uint64_t build_time;
};

struct RustBuffer {
  uint8_t *data;
  uintptr_t len;
  uintptr_t capacity;
  bool is_error;
};

struct RustSlice {
  const uint8_t *data;
  uintptr_t len;
};

struct RustCallback {
  void *context;
  void (*invoke)(void*, RustSlice);
};

extern "C" {

RustLibraryInfo rnrs_library_info_rust_app_native_module();

RustBuffer rnrs_rust_app_native_module_multiply(RustSlice a, RustSlice b);

RustBuffer rnrs_rust_app_native_module_is_positive(RustSlice value);

RustBuffer rnrs_rust_app_native_module_greet(RustSlice name);

RustBuffer rnrs_rust_app_native_module_scale_values(RustSlice values);

RustBuffer rnrs_rust_app_native_module_annotate_object(RustSlice value);

RustBuffer rnrs_rust_app_native_module_calculate_async(RustSlice value);

RustBuffer rnrs_rust_app_native_module_inspect_with_callback(RustSlice value,
                                                             RustCallback callback);

void rnrs_buffer_free_rust_app_native_module(RustBuffer buffer);

} // extern "C"
