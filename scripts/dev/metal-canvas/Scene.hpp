#pragma once
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <IOSurface/IOSurface.h>
#import <QuartzCore/QuartzCore.h>
#include <array>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace tidal {
inline void check(bool ok, NSString *reason) {
    if (!ok) throw std::runtime_error(reason.UTF8String ?: "Metal error");
}
struct Params {
    float time, aspect, orbit, lift;
    uint32_t signal, view;
};
struct SharedFrame {
    IOSurfaceRef surface = nullptr;
    id<MTLTexture> texture;
    SharedFrame(id<MTLDevice> device, int w, int h) {
        surface = IOSurfaceCreate((__bridge CFDictionaryRef)@{
            (id)kIOSurfaceWidth:@(w), (id)kIOSurfaceHeight:@(h),
            (id)kIOSurfaceBytesPerElement:@4, (id)kIOSurfacePixelFormat:@(0x42475241u)
        });
        check(surface != nullptr, @"IOSurfaceCreate");
        auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                      width:w height:h mipmapped:NO];
        desc.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        desc.storageMode = MTLStorageModeShared;
        texture = [device newTextureWithDescriptor:desc iosurface:surface plane:0];
        check(texture != nil, @"IOSurface texture");
    }
    SharedFrame(const SharedFrame&) = delete;
    ~SharedFrame() { if (surface) CFRelease(surface); }
};
class Scene {
    id<MTLLibrary> library;
    id<MTLRenderPipelineState> sky, mesh, present;
    id<MTLDepthStencilState> test;
    id<MTLTexture> depth;
    id<MTLRenderPipelineState> pipeline(NSString *vs, NSString *fs, bool depthTest) {
        auto desc = [MTLRenderPipelineDescriptor new];
        desc.vertexFunction = [library newFunctionWithName:vs];
        desc.fragmentFunction = [library newFunctionWithName:fs];
        desc.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
        if (depthTest) desc.depthAttachmentPixelFormat = MTLPixelFormatDepth32Float;
        NSError *error = nil;
        auto p = [device newRenderPipelineStateWithDescriptor:desc error:&error];
        check(p != nil,error.localizedDescription);
        return p;
    }
public:
    id<MTLDevice> device;
    id<MTLCommandQueue> queue;
    int width, height;
    Scene(const std::string &path, int w, int h): width(w), height(h) {
        device = MTLCreateSystemDefaultDevice();
        check(device != nil, @"No Metal device");
        queue = [device newCommandQueue];
        NSError *error = nil;
        auto src = [NSString stringWithContentsOfFile:@(path.c_str()) encoding:NSUTF8StringEncoding error:&error];
        check(src != nil,error.localizedDescription);
        library = [device newLibraryWithSource:src options:nil error:&error];
        check(library != nil,error.localizedDescription);
        sky = pipeline(@"screen",@"backdrop",true);
        mesh = pipeline(@"mesh",@"shade",true);
        present = pipeline(@"screen",@"copyFrame",false);
        auto depthDesc=[MTLDepthStencilDescriptor new];
        depthDesc.depthCompareFunction=MTLCompareFunctionLess;
        depthDesc.depthWriteEnabled=YES;
        test=[device newDepthStencilStateWithDescriptor:depthDesc];
        auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                       width:w height:h mipmapped:NO];
        desc.storageMode=MTLStorageModeMemoryless;
        desc.usage=MTLTextureUsageRenderTarget;
        depth=[device newTextureWithDescriptor:desc];
        if (!depth) {
            desc.storageMode=MTLStorageModePrivate;
            depth=[device newTextureWithDescriptor:desc];
        }
        check(depth != nil, @"Cannot allocate depth");
    }
    // Both clients use the exact same render pass, including depth and instancing.
    void encode(id<MTLCommandBuffer> cb, id<MTLTexture> out, Params params) {
        auto pass=[MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture=out;
        pass.colorAttachments[0].loadAction=MTLLoadActionDontCare;
        pass.colorAttachments[0].storeAction=MTLStoreActionStore;
        pass.depthAttachment.texture=depth;
        pass.depthAttachment.loadAction=MTLLoadActionClear;
        pass.depthAttachment.storeAction=MTLStoreActionDontCare;
        pass.depthAttachment.clearDepth=1.;
        auto e=[cb renderCommandEncoderWithDescriptor:pass];
        [e setRenderPipelineState:sky];
        [e setFragmentBytes:&params length:sizeof(params) atIndex:0];
        [e drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
        [e setDepthStencilState:test];
        [e setRenderPipelineState:mesh];
        [e setVertexBytes:&params length:sizeof(params) atIndex:0];
        constexpr int counts[] = {360*40*6, 216*10*6, 16*10*6};
        constexpr int instances[] = {1, 3, 288};
        for(uint32_t i=0; i<3; ++i) {
            [e setVertexBytes:&i length:sizeof(i) atIndex:1];
            [e drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:counts[i] instanceCount:instances[i]];
        }
        [e endEncoding];
    }
    void copy(id<MTLCommandBuffer> cb, id<MTLTexture> src, id<MTLTexture> out) {
        auto pass=[MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture=out;
        pass.colorAttachments[0].loadAction=MTLLoadActionDontCare;
        pass.colorAttachments[0].storeAction=MTLStoreActionStore;
        auto e=[cb renderCommandEncoderWithDescriptor:pass];
        [e setRenderPipelineState:present];
        [e setFragmentTexture:src atIndex:0];
        [e drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
        [e endEncoding];
    }
};
}
