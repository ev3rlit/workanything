// Only the packaged island can be rendered. No source strings, pointers, object
// paths or commands are accepted from the canvas. The main process owns slots.
#define NAPI_VERSION 8
#include <node_api.h>
#import <IOSurface/IOSurface.h>
#include <cmath>
#include "Renderer.hpp"

namespace solstice {
namespace {
struct Surface {
    IOSurfaceRef handle = nullptr;
    id<MTLTexture> texture = nil;
    Surface() = default;
    Surface(const Surface&) = delete;
    void clear() {
        texture = nil;
        if (handle)
            CFRelease(handle);
        handle = nullptr;
    }
    ~Surface() { clear(); }
    void resize(id<MTLDevice> gpu, int width, int height) {
        if (int(texture.width) == width && int(texture.height) == height)
            return;
        clear();
        handle = IOSurfaceCreate((__bridge CFDictionaryRef) @{
            (id)kIOSurfaceWidth : @(width),
            (id)kIOSurfaceHeight : @(height),
            (id)kIOSurfacePixelFormat : @(0x42475241u),
            (id)kIOSurfaceBytesPerElement : @4
        });
        if (!handle)
            throw std::runtime_error("IOSurface allocation failed");
        auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                                                                       width:width
                                                                      height:height
                                                                   mipmapped:NO];
        desc.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        desc.storageMode = MTLStorageModeShared;
        texture = [gpu newTextureWithDescriptor:desc iosurface:handle plane:0];
        if (!texture)
            throw std::runtime_error("Invalid Metal output");
    }
};
struct State {
    std::unique_ptr<Renderer> renderer;
    std::array<Surface, 3> pool;
    bool busy = false;
};
struct Job {
    std::shared_ptr<State> state;
    napi_async_work ticket;
    napi_deferred deferred;
    Camera camera;
    int width, slot, mode;
    V start;
    double millis = 0;
    std::string error;
};
void render(napi_env, void* data) {
    @autoreleasepool {
        auto& job = *static_cast<Job*>(data);
        auto& state = *job.state;
        try {
            if (!state.renderer)
                state.renderer = std::make_unique<Renderer>(@(coastSource));
            auto& surface = state.pool[job.slot];
            surface.resize(state.renderer->device(), job.width, job.width * 9 / 16);
            auto& camera = job.camera;
            if (job.mode != -1) {
                auto eye = state.renderer->travel(job.start, camera.eye, job.mode == 1);
                camera.target += eye - camera.eye;
                camera.eye = eye;
            }
            job.millis = state.renderer->render(surface.texture, camera);
        } catch (const std::exception& e) {
            job.error = e.what();
        }
    }
}
void done(napi_env env, napi_status status, void* data) {
    std::unique_ptr<Job> job(static_cast<Job*>(data));
    auto& state = *job->state;
    state.busy = false;
    napi_delete_async_work(env, job->ticket);
    napi_value obj, field;
    if (status != napi_ok || !job->error.empty()) {
        napi_create_string_utf8(env, job->error.empty() ? "Render cancelled" : job->error.c_str(),
                                NAPI_AUTO_LENGTH, &field);
        napi_create_error(env, nullptr, field, &obj);
        napi_reject_deferred(env, job->deferred, obj);
        return;
    }
    napi_create_object(env, &obj);
    auto ref = state.pool[job->slot].handle;
    napi_create_buffer_copy(env, sizeof(ref), &ref, nullptr, &field);
    napi_set_named_property(env, obj, "handle", field);
    napi_create_double(env, job->millis, &field);
    napi_set_named_property(env, obj, "gpuMs", field);
    napi_create_double(env, double(state.renderer->device().currentAllocatedSize), &field);
    napi_set_named_property(env, obj, "allocatedBytes", field);
    napi_value eye;
    napi_create_array_with_length(env, 3, &eye);
    for (int i = 0; i < 3; i++) {
        napi_create_double(env, job->camera.eye[i], &field);
        napi_set_element(env, eye, i, field);
    }
    napi_set_named_property(env, obj, "eye", eye);
    napi_resolve_deferred(env, job->deferred, obj);
}
napi_value draw(napi_env env, napi_callback_info info) {
    size_t n = 16;
    napi_value args[16], name, result;
    void* user = nullptr;
    napi_get_cb_info(env, info, &n, args, nullptr, &user);
    auto state = *static_cast<std::shared_ptr<State>*>(user);
    if (state->busy || n != 15) {
        napi_throw_error(env, nullptr, "Solstice frame rejected");
        return nullptr;
    }
    // slot, width, eye.xyz, direction.xyz, vertical FOV, time, twilight,
    // previous valid eye and mode (-1 scripted shot, 0 flight, 1 walk).
    float p[15];
    for (size_t i = 0; i < n; i++) {
        double v = 0;
        if (napi_get_value_double(env, args[i], &v) != napi_ok || !std::isfinite(v) || std::abs(v) > 86400) {
            napi_throw_error(env, nullptr, "Invalid view");
            return nullptr;
        }
        p[i] = float(v);
    }
    V eye = {p[2], p[3], p[4]}, dir = {p[5], p[6], p[7]};
    V start = {p[11], p[12], p[13]};
    if (p[0] < 0 || p[0] >= 3 || int(p[0]) != p[0] ||
        (p[1] != 3840 && p[1] != 2560 && p[1] != 1920 && p[1] != 1280 && p[1] != 768) ||
        simd_length_squared(eye) > 250 * 250 || eye.y < .5f || simd_length_squared(dir) > 2 ||
        dir.x * dir.x + dir.z * dir.z < .0001f || p[8] < 24 || p[8] > 82 || p[9] < 0 || p[10] < 0 ||
        p[10] > 1 || simd_length_squared(start) > 250 * 250 || start.y < .5f || p[14] < -1 || p[14] > 1 ||
        p[14] != int(p[14])) {
        napi_throw_error(env, nullptr, "Camera outside permitted range");
        return nullptr;
    }
    auto job = std::make_unique<Job>();
    job->state = state;
    job->slot = int(p[0]);
    job->width = int(p[1]);
    job->camera = {eye, eye + dir, p[8], p[9], p[10]};
    job->start = start;
    job->mode = int(p[14]);
    napi_create_string_utf8(env, "Solstice", NAPI_AUTO_LENGTH, &name);
    if (napi_create_promise(env, &job->deferred, &result) != napi_ok ||
        napi_create_async_work(env, nullptr, name, render, done, job.get(), &job->ticket) != napi_ok) {
        napi_throw_error(env, nullptr, "Metal worker unavailable");
        return nullptr;
    }
    if (napi_queue_async_work(env, job->ticket) != napi_ok) {
        napi_delete_async_work(env, job->ticket);
        napi_throw_error(env, nullptr, "Metal queue unavailable");
        return nullptr;
    }
    state->busy = true;
    job.release();
    return result;
}
napi_value close(napi_env env, napi_callback_info info) {
    void* user = nullptr;
    napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &user);
    auto& state = **static_cast<std::shared_ptr<State>*>(user);
    if (state.busy) {
        napi_throw_error(env, nullptr, "Metal worker busy");
        return nullptr;
    }
    for (auto& s : state.pool)
        s.clear();
    state.renderer.reset();
    return nullptr;
}
napi_value init(napi_env env, napi_value exports) {
    auto* state = new std::shared_ptr<State>(std::make_shared<State>());
    napi_add_env_cleanup_hook(env, [](void* p) { delete static_cast<std::shared_ptr<State>*>(p); }, state);
    napi_property_descriptor methods[] = {
        {"draw", nullptr, draw, nullptr, nullptr, nullptr, napi_default, state},
        {"close", nullptr, close, nullptr, nullptr, nullptr, napi_default, state}};
    napi_define_properties(env, exports, 2, methods);
    return exports;
}
} // namespace
} // namespace solstice
NAPI_MODULE(solstice, solstice::init)
