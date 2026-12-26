// Read the AppKit sheet queue, including sheets waiting behind the active one.
#import <Cocoa/Cocoa.h>
#include <node_api.h>

static napi_value count(napi_env env, napi_callback_info info) {
  size_t argc = 1, size = 0;
  napi_value arg, result;
  void *ptr = NULL;
  if (napi_get_cb_info(env, info, &argc, &arg, NULL, NULL) != napi_ok || argc != 1 ||
      napi_get_buffer_info(env, arg, &ptr, &size) != napi_ok || size != sizeof(NSView *)) {
    napi_throw_type_error(env, NULL, "Expected Electron native window handle");
    return NULL;
  }
  NSView *view = *(__unsafe_unretained NSView **)ptr;
  NSWindow *window = view.window;
  napi_create_int32(env, window ? (int)window.sheets.count : -1, &result);
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "sheets", NAPI_AUTO_LENGTH, count, NULL, &fn);
  napi_set_named_property(env, exports, "sheets", fn);
  return exports;
}
NAPI_MODULE(sheets, init)
