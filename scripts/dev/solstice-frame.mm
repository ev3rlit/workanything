// Offscreen inspection of the same scene and shader used by the desktop app.
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include "Renderer.hpp"
using namespace solstice;
int main(int argc, char** argv) {
    @autoreleasepool {
        if (argc != 15)
            return 2;
        try {
            NSString* source = [NSString stringWithContentsOfFile:@(argv[1])
                                                         encoding:NSUTF8StringEncoding
                                                            error:nil];
            Renderer scene(source);
            int w = atoi(argv[3]), h = atoi(argv[4]), frames = atoi(argv[5]);
            auto num = [&](int i) { return float(atof(argv[i])); };
            Camera camera = {{num(6), num(7), num(8)}, {num(9), num(10), num(11)}, num(12), num(13), num(14)};
            auto desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                                                                           width:w
                                                                          height:h
                                                                       mipmapped:NO];
            desc.storageMode = MTLStorageModeShared;
            desc.usage = MTLTextureUsageRenderTarget;
            auto target = [scene.device() newTextureWithDescriptor:desc];
            if (!target)
                return 4;
            std::vector<double> ms;
            for (int i = 0; i < frames; i++)
                @autoreleasepool {
                    ms.push_back(scene.render(target, camera));
                    camera.seconds += 1 / 60.f;
                }
            std::sort(ms.begin(), ms.end());
            auto pixels = [NSMutableData dataWithLength:size_t(w) * h * 4];
            [target getBytes:pixels.mutableBytes
                 bytesPerRow:w * 4
                  fromRegion:MTLRegionMake2D(0, 0, w, h)
                 mipmapLevel:0];
            auto space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            auto provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)pixels);
            auto image =
                CGImageCreate(w, h, 8, 32, w * 4, space,
                              uint32_t(kCGBitmapByteOrder32Little) | uint32_t(kCGImageAlphaNoneSkipFirst),
                              provider, nullptr, false, kCGRenderingIntentDefault);
            NSURL* url = [NSURL fileURLWithPath:@(argv[2])];
            bool jpg = [url.pathExtension isEqualToString:@"jpg"];
            auto out = CGImageDestinationCreateWithURL(
                (__bridge CFURLRef)url, jpg ? CFSTR("public.jpeg") : CFSTR("public.png"), 1, nullptr);
            if (!out)
                return 5;
            CGImageDestinationAddImage(
                out, image,
                (__bridge CFDictionaryRef)
                    @{(id)kCGImageDestinationLossyCompressionQuality : @.93});
            bool ok = CGImageDestinationFinalize(out);
            CFRelease(out);
            CGImageRelease(image);
            CGDataProviderRelease(provider);
            CGColorSpaceRelease(space);
            printf("%s  %dx%d  %u triangles  %.1f MiB  %d frames  GPU median %.2f ms\n",
                   scene.device().name.UTF8String, w, h, scene.triangles(),
                   scene.device().currentAllocatedSize / 1048576., frames, ms[ms.size() / 2]);
            return ok ? 0 : 6;
        } catch (const std::exception& e) {
            fprintf(stderr, "%s\n", e.what());
            return 3;
        }
    }
}
