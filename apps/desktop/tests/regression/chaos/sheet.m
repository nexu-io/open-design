#import <Cocoa/Cocoa.h>
#include <node_api.h>
static NSButton *keep(NSView *v) {
  if ([v isKindOfClass:NSButton.class] && ([((NSButton *)v).title isEqual:@"Keep editing"] || [((NSButton *)v).title isEqual:@"继续编辑"])) return (NSButton *)v;
  for (NSView *child in v.subviews) {
    NSButton *b=keep(child);
    if (b) return b;
  }
  return nil;
}
static napi_value observe(napi_env env,napi_callback_info info) {
  size_t n=1; napi_value arg,ret; void *ptr; size_t size;
  napi_get_cb_info(env, info, &n, &arg, NULL, NULL);
  napi_get_buffer_info(env,arg,&ptr,&size);
  NSView *v=*(__unsafe_unretained NSView **)ptr;
  NSWindow *w=v.window;
  napi_create_int32(env,w ? (int)w.sheets.count : -1,&ret);
  return ret;
}
static napi_value arm(napi_env env,napi_callback_info info) {
  __block int count=0;
  NSTimer *timer=[NSTimer timerWithTimeInterval:0.15 repeats:YES block:^(NSTimer *t){
    for(NSWindow *w in NSApp.windows) {
      if (!w.visible) continue;
      NSButton *b=keep(w.contentView);
      if(b && b.enabled) { [t invalidate]; [b performClick:nil]; return; }
    }
    if(++count>60) [t invalidate];
  }];
  [[NSRunLoop mainRunLoop] addTimer:timer forMode:NSRunLoopCommonModes];
  [[NSRunLoop mainRunLoop] addTimer:timer forMode:NSModalPanelRunLoopMode];
  return NULL;
}
static napi_value init(napi_env env,napi_value exports) {
  napi_value fn;
  napi_create_function(env,"sheets",NAPI_AUTO_LENGTH,observe,NULL,&fn);
  napi_set_named_property(env,exports,"sheets",fn);
  napi_create_function(env,"arm",NAPI_AUTO_LENGTH,arm,NULL,&fn);
  napi_set_named_property(env,exports,"arm",fn);
  return exports;
}
NAPI_MODULE(sheet,init)
