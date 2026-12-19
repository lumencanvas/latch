/* Dawn has these two and webgpu-headers' webgpu.h doesn't. three.c uses them only to reach the
 * instance it processes events on while it waits for a readback (gen_wgpu.c); latch-three's
 * `webgpu` module defines them. */
#include <webgpu/webgpu.h>
WGPUAdapter wgpuDeviceGetAdapter(WGPUDevice device);
WGPUInstance wgpuAdapterGetInstance(WGPUAdapter adapter);
