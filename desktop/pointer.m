// Keeps the real pointer out of screen recordings on a Mac, so only the one Cuelight draws is seen.
// Chromium ignores the page's request for this, so the system recorder is told directly as each recording starts.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <objc/runtime.h>

extern int napi_throw_error(void *env, const char *code, const char *message);

static id (*start)(id, SEL, SCContentFilter *, SCStreamConfiguration *, id);
static void (*update)(id, SEL, SCStreamConfiguration *, id);

static id startWithout(id self, SEL cmd, SCContentFilter *filter, SCStreamConfiguration *config, id delegate) {
  config.showsCursor = NO;
  return start(self, cmd, filter, config, delegate);
}
static void updateWithout(id self, SEL cmd, SCStreamConfiguration *config, id done) {
  config.showsCursor = NO;
  update(self, cmd, config, done);
}

__attribute__((visibility("default"))) void *napi_register_module_v1(void *env, void *exports) {
  Method a = class_getInstanceMethod([SCStream class], @selector(initWithFilter:configuration:delegate:));
  Method b = class_getInstanceMethod([SCStream class], @selector(updateConfiguration:completionHandler:));
  if (!a || !b) { napi_throw_error(env, NULL, "The system recorder has changed."); return exports; }
  if (!start) {
    start = (void *)method_setImplementation(a, (IMP)startWithout);
    update = (void *)method_setImplementation(b, (IMP)updateWithout);
  }
  return exports;
}
