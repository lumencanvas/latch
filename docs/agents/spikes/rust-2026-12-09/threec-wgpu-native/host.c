/* SPIKE: three.c's bench scenes on wgpu-native (built from source) instead of Dawn, headless.
 *   host <scene|list> <out.rgba> [frames]   writes 1280x720 RGBA8, top row first */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "compat.h"
#include "scenes.h"

extern void *bench_wgpu_device, *bench_wgpu_queue;
static WGPUInstance wg_inst;
static WGPUAdapter wg_adapter;
WGPUAdapter wgpuDeviceGetAdapter(WGPUDevice d) { (void)d; return wg_adapter; }
WGPUInstance wgpuAdapterGetInstance(WGPUAdapter a) { (void)a; return wg_inst; }

bool bench_pointer(int *x, int *y) { (void)x; (void)y; return false; }
char *bench_read_asset(const char *name, size_t *len) {
  char path[1024];
  snprintf(path, sizeof path, "%s/test/assets/%s", getenv("THREEC") ? getenv("THREEC") : ".", name);
  FILE *f = fopen(path, "rb");
  if (!f) { fprintf(stderr, "host: cannot open %s\n", path); return NULL; }
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  char *buf = malloc((size_t)n + 1);
  if (buf && fread(buf, 1, (size_t)n, f) != (size_t)n) { free(buf); buf = NULL; }
  fclose(f);
  if (buf) buf[n] = 0;
  *len = (size_t)n;
  return buf;
}

static void adapter_cb(WGPURequestAdapterStatus st, WGPUAdapter a, WGPUStringView m, void *u1, void *u2) {
  if (st != WGPURequestAdapterStatus_Success) fprintf(stderr, "requestAdapter: %.*s\n", (int)m.length, m.data);
  *(WGPUAdapter *)u1 = st == WGPURequestAdapterStatus_Success ? a : NULL; *(int *)u2 = 1;
}
static void device_cb(WGPURequestDeviceStatus st, WGPUDevice d, WGPUStringView m, void *u1, void *u2) {
  if (st != WGPURequestDeviceStatus_Success) fprintf(stderr, "requestDevice: %.*s\n", (int)m.length, m.data);
  *(WGPUDevice *)u1 = st == WGPURequestDeviceStatus_Success ? d : NULL; *(int *)u2 = 1;
}
static int errors;
static void error_cb(WGPUDevice const *d, WGPUErrorType t, WGPUStringView m, void *u1, void *u2) {
  (void)d; (void)u1; (void)u2;
  if (errors++ < 8) fprintf(stderr, "webgpu error %d: %.*s\n", (int)t, (int)m.length, m.data);
}
static void done_cb(WGPUQueueWorkDoneStatus st, WGPUStringView m, void *u1, void *u2) { (void)st; (void)m; (void)u2; *(int *)u1 = 1; }

static int wgpu_up(void) {
  wg_inst = wgpuCreateInstance(NULL);
  WGPURequestAdapterOptions ao = { .powerPreference = WGPUPowerPreference_HighPerformance };
  int done = 0;
  WGPURequestAdapterCallbackInfo ac = { .mode = WGPUCallbackMode_AllowProcessEvents, .callback = adapter_cb, .userdata1 = &wg_adapter, .userdata2 = &done };
  wgpuInstanceRequestAdapter(wg_inst, &ao, ac);
  while (!done) wgpuInstanceProcessEvents(wg_inst);
  if (!wg_adapter) return 0;
  WGPUFeatureName feats[] = { WGPUFeatureName_Float32Filterable };
  WGPUDeviceDescriptor dd = { .uncapturedErrorCallbackInfo = { .callback = error_cb }, .requiredFeatureCount = 1, .requiredFeatures = feats };
  WGPUDevice dev = NULL; done = 0;
  WGPURequestDeviceCallbackInfo dc = { .mode = WGPUCallbackMode_AllowProcessEvents, .callback = device_cb, .userdata1 = &dev, .userdata2 = &done };
  wgpuAdapterRequestDevice(wg_adapter, &dd, dc);
  while (!done) wgpuInstanceProcessEvents(wg_inst);
  if (!dev) return 0;
  bench_wgpu_device = dev;
  bench_wgpu_queue = wgpuDeviceGetQueue(dev);
  return 1;
}

int main(int argc, char **argv) {
  if (argc < 2 || !strcmp(argv[1], "list")) { for (const bench_scene *s = bench_scenes; s->name; s++) printf("%s\n", s->name); return 0; }
  const bench_scene *sc = NULL;
  for (const bench_scene *s = bench_scenes; s->name; s++) if (!strcmp(s->name, argv[1])) sc = s;
  if (!sc) { fprintf(stderr, "no scene %s\n", argv[1]); return 2; }
  int frames = argc > 3 ? atoi(argv[3]) : 100;
  if (!wgpu_up()) return 1;
  sc->setup();
  for (int i = 0; i < frames; i++) { sc->frame(); t3_renderer_wgpu_submit(bench_renderer()); }
  int done = 0;
  WGPUQueueWorkDoneCallbackInfo ci = { .mode = WGPUCallbackMode_AllowProcessEvents, .callback = done_cb, .userdata1 = &done };
  wgpuQueueOnSubmittedWorkDone((WGPUQueue)bench_wgpu_queue, ci);
  while (!done) wgpuInstanceProcessEvents(wg_inst);
  const int W = 1280, H = 720;
  unsigned char *px = malloc((size_t)W * H * 4);
  if (!t3_renderer_wgpu_read(bench_renderer(), px)) { fprintf(stderr, "readback failed\n"); return 1; }
  FILE *f = fopen(argv[2], "wb"); fwrite(px, 1, (size_t)W * H * 4, f); fclose(f);
  const char *err = t3_renderer_last_error(bench_renderer());
  printf("{\"scene\":\"%s\",\"webgpuErrors\":%d,\"error\":\"%s\",\"missing\":\"%s\"}\n", sc->name, errors, err ? err : "", t3_renderer_generated_missing(bench_renderer()));
  return 0;
}
