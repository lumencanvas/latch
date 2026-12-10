/* Dawn has these two; wgpu-native's webgpu.h doesn't. three.c uses them only to reach the instance
 * while waiting for a readback (gen_wgpu.c), so the host supplies them (host.c). */
#include <webgpu/webgpu.h>
WGPUAdapter wgpuDeviceGetAdapter(WGPUDevice device);
WGPUInstance wgpuAdapterGetInstance(WGPUAdapter adapter);
