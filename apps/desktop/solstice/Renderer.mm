#include "Renderer.hpp"
#include "Navigation.hpp"
#include <algorithm>
#include <cmath>

namespace solstice {
namespace {
constexpr auto HDR = MTLPixelFormatRGBA16Float;
constexpr auto DEPTH = MTLPixelFormatDepth32Float;
constexpr auto OUT = MTLPixelFormatBGRA8Unorm;
struct Frame {
    F eyeTime, side, up, forward, sun, lens, anchor, beacon;
    std::array<F, 4> boats = moorings;
};
F pack(V v, float w = 0) { return {v.x, v.y, v.z, w}; }
Frame frameFor(Camera c, float aspect, bool below = false) {
    V view = simd_normalize(c.target - c.eye);
    V side = simd_normalize(simd_cross(view, V{0, 1, 0}));
    V up = simd_cross(side, view);
    if (below) {
        view.y *= -1;
        side.y *= -1;
        up.y *= -1;
        c.eye.y *= -1;
    }
    float scale = 1 / tanf(c.fov * .00872664626f);
    return {pack(c.eye, c.seconds),
            pack(side),
            pack(up),
            pack(view, below ? -1 : 1),
            pack(simd_normalize(sun)),
            F{scale / aspect, scale, c.dusk, 0},
            pack(center),
            pack(lighthouse + V{0, beaconHeight, 0})};
}
template <class T> T checked(T item, NSString* failure) {
    if (!item)
        throw std::runtime_error(failure.UTF8String ?: "Metal resource unavailable");
    return item;
}
void finish(id<MTLCommandBuffer> cmd) {
    [cmd commit];
    [cmd waitUntilCompleted];
    if (cmd.status != MTLCommandBufferStatusCompleted)
        throw std::runtime_error(cmd.error.localizedDescription.UTF8String ?: "Metal rendering failed");
}
struct Buffer {
    id<MTLBuffer> vertices, indices;
    unsigned count = 0;
    void upload(id<MTLDevice> device, const Mesh& geometry) {
        count = unsigned(geometry.indices.size());
        vertices = checked([device newBufferWithBytes:geometry.vertices.data()
                                               length:geometry.vertices.size() * sizeof(Vertex)
                                              options:MTLResourceStorageModeShared],
                           @"vertex buffer");
        indices = checked([device newBufferWithBytes:geometry.indices.data()
                                              length:count * sizeof(uint32_t)
                                             options:MTLResourceStorageModeShared],
                          @"index buffer");
    }
    void draw(id<MTLRenderCommandEncoder> enc) const {
        [enc setVertexBuffer:vertices offset:0 atIndex:0];
        [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                        indexCount:count
                         indexType:MTLIndexTypeUInt32
                       indexBuffer:indices
                 indexBufferOffset:0];
    }
};
struct Targets {
    id<MTLTexture> hdr, depth, mirror, mirrorDepth, sea, highlights, bloom;
};
} // namespace
struct Renderer::Impl {
    id<MTLDevice> gpu;
    id<MTLCommandQueue> queue;
    id<MTLLibrary> lib;
    id<MTLRenderPipelineState> shadowPass, scenery, skyPass, seaPass, brightPass, softPass, gradePass;
    id<MTLDepthStencilState> depthTest;
    id<MTLTexture> shadow, cube, twilight, waves;
    Buffer land, garden, details, moving;
    std::unique_ptr<Navigation> navigation;
    Targets targets, standby;

    id<MTLRenderPipelineState> pipeline(NSString* vertex, NSString* fragment, bool depth,
                                        MTLPixelFormat format = HDR) {
        auto desc = [MTLRenderPipelineDescriptor new];
        desc.vertexFunction = checked([lib newFunctionWithName:vertex], vertex);
        if (fragment) {
            desc.fragmentFunction = checked([lib newFunctionWithName:fragment], fragment);
            desc.colorAttachments[0].pixelFormat = format;
        }
        if (depth)
            desc.depthAttachmentPixelFormat = DEPTH;
        NSError* err = nil;
        auto p = [gpu newRenderPipelineStateWithDescriptor:desc error:&err];
        return checked(p, err.localizedDescription);
    }
    id<MTLTexture> tex(int w, int h, MTLPixelFormat format, bool noise = false) {
        auto d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:format
                                                                    width:w
                                                                   height:h
                                                                mipmapped:noise];
        d.usage =
            MTLTextureUsageShaderRead | (noise ? MTLTextureUsageShaderWrite : MTLTextureUsageRenderTarget);
        d.storageMode = MTLStorageModePrivate;
        return checked([gpu newTextureWithDescriptor:d], @"render target allocation");
    }
    void resize(int w, int h) {
        if (int(targets.hdr.width) == w && int(targets.hdr.height) == h)
            return;
        // A small preview and an interactive viewport can alternate every
        // frame. Keep exactly two target sets while sharing the whole world.
        if (int(standby.hdr.width) == w && int(standby.hdr.height) == h) {
            std::swap(targets, standby);
            return;
        }
        standby = std::move(targets);
        Targets t;
        t.hdr = tex(w, h, HDR);
        t.depth = tex(w, h, DEPTH);
        t.mirror = tex(w / 2, h / 2, HDR);
        t.mirrorDepth = tex(w / 2, h / 2, DEPTH);
        t.sea = tex(w, h, HDR);
        t.highlights = tex(w / 4, h / 4, HDR);
        t.bloom = tex(w / 8, h / 8, HDR);
        targets = std::move(t);
    }
    explicit Impl(NSString* source) {
        gpu = checked(MTLCreateSystemDefaultDevice(), @"A Metal device is required");
        queue = checked([gpu newCommandQueue], @"Metal queue");
        NSError* error = nil;
        auto opts = [MTLCompileOptions new];
        opts.languageVersion = MTLLanguageVersion3_0;
        lib = [gpu newLibraryWithSource:source options:opts error:&error];
        checked(lib, error.localizedDescription);
        shadowPass = pipeline(@"cast", nil, true);
        skyPass = pipeline(@"fullscreen", @"horizon", true);
        scenery = pipeline(@"meshVertex", @"shade", true);
        seaPass = pipeline(@"fullscreen", @"strait", false);
        brightPass = pipeline(@"fullscreen", @"glow", false);
        softPass = pipeline(@"fullscreen", @"diffuseGlow", false);
        gradePass = pipeline(@"fullscreen", @"grade", false, OUT);
        auto d = [MTLDepthStencilDescriptor new];
        d.depthWriteEnabled = YES;
        d.depthCompareFunction = MTLCompareFunctionLess;
        depthTest = checked([gpu newDepthStencilStateWithDescriptor:d], @"depth state");
        auto sky = [MTLTextureDescriptor textureCubeDescriptorWithPixelFormat:HDR size:640 mipmapped:NO];
        sky.storageMode = MTLStorageModePrivate;
        sky.usage = MTLTextureUsageShaderRead | MTLTextureUsageShaderWrite;
        cube = checked([gpu newTextureWithDescriptor:sky], @"sky cube");
        twilight = checked([gpu newTextureWithDescriptor:sky], @"twilight sky");
        waves = tex(1024, 1024, MTLPixelFormatRGBA8Unorm, true);
        shadow = tex(3584, 3584, DEPTH);

        Frame f = frameFor({home, lookout, 48, 0}, 16.f / 9);
        auto cmd = checked([queue commandBuffer], @"sky generation");
        auto kernel = [&](NSString* name, id<MTLTexture> out, int slices) {
            NSError* err = nil;
            auto function = checked([lib newFunctionWithName:name], name);
            auto compute = [gpu newComputePipelineStateWithFunction:function error:&err];
            checked(compute, err.localizedDescription);
            auto encoder = checked([cmd computeCommandEncoder], name);
            [encoder setComputePipelineState:compute];
            if (slices == 6)
                [encoder setBytes:&f length:sizeof(f) atIndex:0];
            [encoder setTexture:out atIndex:0];
            [encoder dispatchThreadgroups:MTLSizeMake(out.width / 8, out.height / 8, slices)
                    threadsPerThreadgroup:MTLSizeMake(8, 8, 1)];
            [encoder endEncoding];
        };
        kernel(@"skyCube", cube, 6);
        f.lens.z = 1;
        kernel(@"skyCube", twilight, 6);
        f.lens.z = 0;
        kernel(@"surfNoise", waves, 1);
        auto blit = [cmd blitCommandEncoder];
        [blit generateMipmapsForTexture:waves];
        [blit endEncoding];
        [cmd commit];
        World world;
        navigation = std::make_unique<Navigation>(world.land);
        land.upload(gpu, world.land);
        garden.upload(gpu, world.garden);
        details.upload(gpu, world.details);
        moving.upload(gpu, world.moving);
        auto visibility = checked([queue commandBuffer], @"shadow buffer");
        auto enc = begin(visibility, nil, shadow);
        [enc setDepthStencilState:depthTest];
        [enc setRenderPipelineState:shadowPass];
        [enc setVertexBytes:&f length:sizeof(f) atIndex:1];
        [enc setDepthBias:.8 slopeScale:1.12 clamp:.0075];
        land.draw(enc);
        garden.draw(enc);
        details.draw(enc);
        [enc endEncoding];
        finish(visibility);
        if (cmd.status != MTLCommandBufferStatusCompleted)
            throw std::runtime_error(cmd.error.localizedDescription.UTF8String ?: "sky generation failed");
    }
    id<MTLRenderCommandEncoder> begin(id<MTLCommandBuffer> cmd, id<MTLTexture> color,
                                      id<MTLTexture> depth = nil) {
        auto pass = [MTLRenderPassDescriptor renderPassDescriptor];
        if (color) {
            auto a = pass.colorAttachments[0];
            a.texture = color;
            a.loadAction = MTLLoadActionDontCare;
            a.storeAction = MTLStoreActionStore;
        }
        if (depth) {
            auto d = pass.depthAttachment;
            d.texture = depth;
            d.clearDepth = 1;
            d.loadAction = MTLLoadActionClear;
            d.storeAction = depth == targets.mirrorDepth ? MTLStoreActionDontCare : MTLStoreActionStore;
        }
        return checked([cmd renderCommandEncoderWithDescriptor:pass], @"render pass");
    }
    void scene(id<MTLCommandBuffer> cmd, const Frame& f, bool reflected) {
        auto enc = begin(cmd, reflected ? targets.mirror : targets.hdr,
                         reflected ? targets.mirrorDepth : targets.depth);
        [enc setRenderPipelineState:skyPass];
        [enc setFragmentBytes:&f length:sizeof(f) atIndex:0];
        [enc setFragmentTexture:cube atIndex:0];
        [enc setFragmentTexture:twilight atIndex:1];
        [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
        [enc setDepthStencilState:depthTest];
        [enc setRenderPipelineState:scenery];
        [enc setVertexBytes:&f length:sizeof(f) atIndex:1];
        [enc setFragmentTexture:shadow atIndex:0];
        [enc setFragmentTexture:cube atIndex:1];
        [enc setFragmentTexture:waves atIndex:2];
        [enc setFragmentTexture:twilight atIndex:3];
        land.draw(enc);
        garden.draw(enc);
        moving.draw(enc);
        if (!reflected)
            details.draw(enc);
        [enc endEncoding];
    }
    double render(id<MTLTexture> output, Camera c) {
        resize(int(output.width), int(output.height));
        auto cmd = checked([queue commandBuffer], @"frame buffer");
        float aspect = float(output.width) / float(output.height);
        Frame f = frameFor(c, aspect);
        scene(cmd, frameFor(c, aspect, true), true);
        scene(cmd, f, false);
        auto run = [&](id<MTLRenderPipelineState> pipe, id<MTLTexture> dst,
                       std::initializer_list<id<MTLTexture>> inputs) {
            auto enc = begin(cmd, dst);
            [enc setRenderPipelineState:pipe];
            [enc setFragmentBytes:&f length:sizeof(f) atIndex:0];
            int i = 0;
            for (auto input : inputs)
                [enc setFragmentTexture:input atIndex:i++];
            [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
            [enc endEncoding];
        };
        run(seaPass, targets.sea, {targets.hdr, targets.depth, targets.mirror, waves, shadow});
        run(brightPass, targets.highlights, {targets.sea});
        run(softPass, targets.bloom, {targets.highlights});
        run(gradePass, output, {targets.sea, targets.bloom});
        finish(cmd);
        return (cmd.GPUEndTime - cmd.GPUStartTime) * 1000.;
    }
};
Renderer::Renderer(NSString* source) : renderer(std::make_unique<Impl>(source)) {}
Renderer::~Renderer() = default;
id<MTLDevice> Renderer::device() const { return renderer->gpu; }
double Renderer::render(id<MTLTexture> target, Camera c) { return renderer->render(target, c); }
V Renderer::travel(V start, V end, bool walk) const { return renderer->navigation->travel(start, end, walk); }
unsigned Renderer::triangles() const {
    auto& r = *renderer;
    return (r.land.count + r.garden.count + r.details.count + r.moving.count) / 3;
}
} // namespace solstice
