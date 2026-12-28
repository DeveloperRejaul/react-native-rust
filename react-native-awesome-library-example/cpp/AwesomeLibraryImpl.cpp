#include "AwesomeLibraryImpl.h"

#include <exception>
#include <string>
#include <thread>
#include <vector>
#include <cstdint>
#include <cstdlib>
#include <dlfcn.h>
#include <fstream>
#include <memory>
#include <mutex>
#include <sys/stat.h>
#include <syslog.h>
namespace facebook::react {

AwesomeLibraryImpl::AwesomeLibraryImpl(
  std::shared_ptr<CallInvoker> jsInvoker
)
  : NativeAwesomeLibraryCxxSpec(std::move(jsInvoker)) {}

// react-native-rust:generated-methods:start

#if !defined(NDEBUG)
  #if defined(__APPLE__)
    #include <TargetConditionals.h>
  #endif
  #if defined(__ANDROID__) || (defined(TARGET_OS_SIMULATOR) && TARGET_OS_SIMULATOR)
    #define RNRS_HOT_RELOAD 1
  #endif
#endif

// Internal linkage: several Rust-backed libraries can be linked into the same app.
namespace {

struct RustApi {
  decltype(&rnrs_react_native_awesome_library_multiply) multiply;
  decltype(&rnrs_react_native_awesome_library_subtract) subtract;
  decltype(&rnrs_react_native_awesome_library_is_positive) isPositive;
  decltype(&rnrs_react_native_awesome_library_greet) greet;
  decltype(&rnrs_react_native_awesome_library_scale_values) scaleValues;
  decltype(&rnrs_react_native_awesome_library_annotate_object) annotateObject;
  decltype(&rnrs_react_native_awesome_library_calculate_async) calculateAsync;
  decltype(&rnrs_react_native_awesome_library_inspect_with_callback) inspectWithCallback;
  decltype(&rnrs_buffer_free_react_native_awesome_library) rnrsFreeBuffer;
};

const RustApi rnrsLinkedApi{
  &rnrs_react_native_awesome_library_multiply,
  &rnrs_react_native_awesome_library_subtract,
  &rnrs_react_native_awesome_library_is_positive,
  &rnrs_react_native_awesome_library_greet,
  &rnrs_react_native_awesome_library_scale_values,
  &rnrs_react_native_awesome_library_annotate_object,
  &rnrs_react_native_awesome_library_calculate_async,
  &rnrs_react_native_awesome_library_inspect_with_callback,
  &rnrs_buffer_free_react_native_awesome_library,
};

#if defined(RNRS_HOT_RELOAD)
constexpr uint64_t rnrsAbi = 0x70a6aa9e2a9aa79cULL;

// Creates this library's hot reload directory and describes the running app to the watcher.
std::string rnrsAnnounceApp() {
#if defined(__ANDROID__)
  std::string process;
  std::ifstream commandLine("/proc/self/cmdline");
  std::getline(commandLine, process, '\0');
  std::string directory = "/data/data/" + process.substr(0, process.find(':')) + "/files";
#else
  const char* home = std::getenv("HOME");
  if (!home) return "";
  std::string directory = std::string(home) + "/Library/Caches";
#endif
  for (const char* part : {"", "/react-native-rust", "/react_native_awesome_library"}) {
    directory += part;
    mkdir(directory.c_str(), 0700);
  }
#if defined(__ANDROID__) && defined(__aarch64__)
  const char* target = "aarch64-linux-android";
#elif defined(__ANDROID__) && defined(__arm__)
  const char* target = "armv7-linux-androideabi";
#elif defined(__ANDROID__) && defined(__x86_64__)
  const char* target = "x86_64-linux-android";
#elif defined(__ANDROID__)
  const char* target = "i686-linux-android";
#elif defined(__aarch64__)
  const char* target = "aarch64-apple-ios-sim";
#else
  const char* target = "x86_64-apple-ios";
#endif
  std::ofstream(directory + "/app", std::ios::trunc)
      << target << "\n0x70a6aa9e2a9aa79c\n" << __FILE__ << "\n";
  return directory;
}

const RustApi* rnrsLoadApi(const std::string& path, uint64_t& activeBuild) {
  void* library = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
  if (!library) {
    syslog(LOG_ERR, "[Rust] Hot reload failed: %s", dlerror());
    return nullptr;
  }
  auto info = reinterpret_cast<decltype(&rnrs_library_info_react_native_awesome_library)>(dlsym(library, "rnrs_library_info_react_native_awesome_library"));
  // Skip a library with other signatures, or one older than the code already in use.
  if (!info || info().abi != rnrsAbi || info().build_time <= activeBuild) return nullptr;
  auto next = std::make_unique<RustApi>();
  next->multiply = reinterpret_cast<decltype(next->multiply)>(dlsym(library, "rnrs_react_native_awesome_library_multiply"));
  if (!next->multiply) return nullptr;
  next->subtract = reinterpret_cast<decltype(next->subtract)>(dlsym(library, "rnrs_react_native_awesome_library_subtract"));
  if (!next->subtract) return nullptr;
  next->isPositive = reinterpret_cast<decltype(next->isPositive)>(dlsym(library, "rnrs_react_native_awesome_library_is_positive"));
  if (!next->isPositive) return nullptr;
  next->greet = reinterpret_cast<decltype(next->greet)>(dlsym(library, "rnrs_react_native_awesome_library_greet"));
  if (!next->greet) return nullptr;
  next->scaleValues = reinterpret_cast<decltype(next->scaleValues)>(dlsym(library, "rnrs_react_native_awesome_library_scale_values"));
  if (!next->scaleValues) return nullptr;
  next->annotateObject = reinterpret_cast<decltype(next->annotateObject)>(dlsym(library, "rnrs_react_native_awesome_library_annotate_object"));
  if (!next->annotateObject) return nullptr;
  next->calculateAsync = reinterpret_cast<decltype(next->calculateAsync)>(dlsym(library, "rnrs_react_native_awesome_library_calculate_async"));
  if (!next->calculateAsync) return nullptr;
  next->inspectWithCallback = reinterpret_cast<decltype(next->inspectWithCallback)>(dlsym(library, "rnrs_react_native_awesome_library_inspect_with_callback"));
  if (!next->inspectWithCallback) return nullptr;
  next->rnrsFreeBuffer = reinterpret_cast<decltype(next->rnrsFreeBuffer)>(dlsym(library, "rnrs_buffer_free_react_native_awesome_library"));
  if (!next->rnrsFreeBuffer) return nullptr;
  activeBuild = info().build_time;
  return next.release();
}

const RustApi& rnrsApi() {
  static std::mutex mutex;
  std::lock_guard<std::mutex> lock(mutex);
  static const std::string directory = rnrsAnnounceApp();
  static const RustApi* active = &rnrsLinkedApi;
  static uint64_t activeBuild = rnrs_library_info_react_native_awesome_library().build_time;
  static std::string lastName;
  std::string name;
  std::ifstream current(directory + "/current");
  if (current >> name && name != lastName) {
    lastName = name;
    if (auto next = rnrsLoadApi(directory + "/" + name, activeBuild)) active = next;
  }
  return *active;
}
#else
const RustApi& rnrsApi() { return rnrsLinkedApi; }
#endif

struct RustBufferOwner {
  RustBuffer value;
  void (*free)(RustBuffer);
  ~RustBufferOwner() { free(value); }
};

static std::string rnrsStringify(jsi::Runtime& runtime, const jsi::Value& value) {
  auto json = runtime.global().getPropertyAsObject(runtime, "JSON");
  auto stringify = json.getPropertyAsFunction(runtime, "stringify");
  auto result = stringify.call(runtime, value);
  if (!result.isString()) throw jsi::JSError(runtime, "Value cannot be serialized as JSON");
  return result.getString(runtime).utf8(runtime);
}

static jsi::Value rnrsParseJson(jsi::Runtime& runtime, const uint8_t* data, size_t length) {
  auto json = runtime.global().getPropertyAsObject(runtime, "JSON");
  auto parse = json.getPropertyAsFunction(runtime, "parse");
  auto text = jsi::String::createFromUtf8(runtime, data, length);
  return parse.call(runtime, std::move(text));
}

static jsi::Value rnrsFromRust(jsi::Runtime& runtime, const RustApi& api, RustBuffer buffer) {
  RustBufferOwner owner{buffer, api.rnrsFreeBuffer};
  if (buffer.is_error) {
    std::string message(reinterpret_cast<const char*>(buffer.data), buffer.len);
    throw jsi::JSError(runtime, message);
  }
  return rnrsParseJson(runtime, buffer.data, buffer.len);
}

struct RustCallbackContext {
  jsi::Runtime* runtime;
  jsi::Function* function;
  std::exception_ptr exception;
};

static void rnrsDispatchCallback(void* context, RustSlice payload) noexcept {
  auto* callback = static_cast<RustCallbackContext*>(context);
  try {
    auto value = rnrsParseJson(*callback->runtime, payload.data, payload.len);
    auto array = value.asObject(*callback->runtime).asArray(*callback->runtime);
    std::vector<jsi::Value> arguments;
    arguments.reserve(array.size(*callback->runtime));
    for (size_t index = 0; index < array.size(*callback->runtime); index++) {
      arguments.push_back(array.getValueAtIndex(*callback->runtime, index));
    }
    callback->function->call(*callback->runtime, static_cast<const jsi::Value*>(arguments.data()), arguments.size());
  } catch (...) {
    callback->exception = std::current_exception();
  }
}

template <typename Work>
static jsi::Value rnrsMakePromise(
    jsi::Runtime& runtime,
    std::shared_ptr<CallInvoker> jsInvoker,
    const RustApi& api,
    Work work) {
  auto promiseConstructor = runtime.global().getPropertyAsFunction(runtime, "Promise");
  auto executor = jsi::Function::createFromHostFunction(
      runtime,
      jsi::PropNameID::forAscii(runtime, "reactNativeRustExecutor"),
      2,
      [jsInvoker = std::move(jsInvoker), &api, work = std::move(work)](
          jsi::Runtime& executorRuntime,
          const jsi::Value&,
          const jsi::Value* arguments,
          size_t count) mutable -> jsi::Value {
        if (count != 2) throw jsi::JSError(executorRuntime, "Promise executor requires resolve and reject");
        auto resolve = std::make_shared<jsi::Function>(arguments[0].asObject(executorRuntime).asFunction(executorRuntime));
        auto reject = std::make_shared<jsi::Function>(arguments[1].asObject(executorRuntime).asFunction(executorRuntime));
        std::thread([
            jsInvoker,
            &api,
            work = std::move(work),
            resolve,
            reject]() mutable {
          RustBuffer result = work();
          jsInvoker->invokeAsync([
              result,
              &api,
              resolve,
              reject](jsi::Runtime& callbackRuntime) mutable {
            if (result.is_error) {
              std::string message(reinterpret_cast<const char*>(result.data), result.len);
              api.rnrsFreeBuffer(result);
              reject->call(callbackRuntime, jsi::String::createFromUtf8(callbackRuntime, message));
              return;
            }
            try {
              auto value = rnrsFromRust(callbackRuntime, api, result);
              resolve->call(callbackRuntime, std::move(value));
            } catch (...) {
              reject->call(callbackRuntime, jsi::String::createFromUtf8(callbackRuntime, "Could not decode Rust Promise result"));
            }
          });
        }).detach();
        return jsi::Value::undefined();
      });
  return promiseConstructor.callAsConstructor(runtime, std::move(executor));
}

} // namespace

double AwesomeLibraryImpl::multiply(
  jsi::Runtime& rnrsRuntime,
  double rnrsArg0,
  double rnrsArg1
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsJson1 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg1)));
  RustSlice rnrsSlice1{reinterpret_cast<const uint8_t*>(rnrsJson1.data()), rnrsJson1.size()};
  auto rnrsResult = rnrsRust.multiply(rnrsSlice0, rnrsSlice1);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asNumber();
}

double AwesomeLibraryImpl::subtract(
  jsi::Runtime& rnrsRuntime,
  double rnrsArg0,
  double rnrsArg1
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsJson1 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg1)));
  RustSlice rnrsSlice1{reinterpret_cast<const uint8_t*>(rnrsJson1.data()), rnrsJson1.size()};
  auto rnrsResult = rnrsRust.subtract(rnrsSlice0, rnrsSlice1);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asNumber();
}

bool AwesomeLibraryImpl::isPositive(
  jsi::Runtime& rnrsRuntime,
  double rnrsArg0
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsResult = rnrsRust.isPositive(rnrsSlice0);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asBool();
}

jsi::String AwesomeLibraryImpl::greet(
  jsi::Runtime& rnrsRuntime,
  jsi::String rnrsArg0
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsResult = rnrsRust.greet(rnrsSlice0);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asString(rnrsRuntime);
}

jsi::Array AwesomeLibraryImpl::scaleValues(
  jsi::Runtime& rnrsRuntime,
  jsi::Array rnrsArg0
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsResult = rnrsRust.scaleValues(rnrsSlice0);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asObject(rnrsRuntime).asArray(rnrsRuntime);
}

jsi::Object AwesomeLibraryImpl::annotateObject(
  jsi::Runtime& rnrsRuntime,
  jsi::Object rnrsArg0
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  auto rnrsResult = rnrsRust.annotateObject(rnrsSlice0);
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  return rnrsValue.asObject(rnrsRuntime);
}

jsi::Value AwesomeLibraryImpl::calculateAsync(
  jsi::Runtime& rnrsRuntime,
  double rnrsArg0
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  return rnrsMakePromise(rnrsRuntime, jsInvoker_, rnrsRust, [&rnrsRust, rnrsJson0 = std::move(rnrsJson0)]() mutable {
    RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
    return rnrsRust.calculateAsync(rnrsSlice0);
  });
}

void AwesomeLibraryImpl::inspectWithCallback(
  jsi::Runtime& rnrsRuntime,
  jsi::Object rnrsArg0,
  jsi::Function rnrsArg1
) {
  const RustApi& rnrsRust = rnrsApi();
  auto rnrsJson0 = rnrsStringify(rnrsRuntime, jsi::Value(rnrsRuntime, std::move(rnrsArg0)));
  RustSlice rnrsSlice0{reinterpret_cast<const uint8_t*>(rnrsJson0.data()), rnrsJson0.size()};
  RustCallbackContext rnrsCallbackContext1{&rnrsRuntime, &rnrsArg1, nullptr};
  RustCallback rnrsCallbackBridge1{&rnrsCallbackContext1, &rnrsDispatchCallback};
  auto rnrsResult = rnrsRust.inspectWithCallback(rnrsSlice0, rnrsCallbackBridge1);
  if (rnrsCallbackContext1.exception) { rnrsRust.rnrsFreeBuffer(rnrsResult); std::rethrow_exception(rnrsCallbackContext1.exception); }
  auto rnrsValue = rnrsFromRust(rnrsRuntime, rnrsRust, rnrsResult);
  (void)rnrsValue;
  return;
}
// react-native-rust:generated-methods:end

}
