// The exact same renderer presenting to an AppKit window, without Electron.
// Timing stops at the Metal completion boundary, before physical scanout.
#import <AppKit/AppKit.h>
#import <QuartzCore/CAMetalLayer.h>
#include "Renderer.hpp"
#include <cstdio>
#include <cstdlib>

using namespace solstice;

namespace {
void pumpEvents(double until) {
    for (;;) {
        const double remaining = until - CACurrentMediaTime();
        auto deadline = [NSDate dateWithTimeIntervalSinceNow:std::max(0., remaining)];
        auto event = [NSApp nextEventMatchingMask:NSEventMaskAny
                                        untilDate:deadline
                                           inMode:NSDefaultRunLoopMode
                                          dequeue:YES];
        if (!event)
            return;
        [NSApp sendEvent:event];
    }
}
} // namespace

int main(int argc, char** argv) {
    @autoreleasepool {
        if (argc != 4 && argc != 5)
            return 2;
        const int width = atoi(argv[2]), height = width * 9 / 16;
        if (width != 1920 && width != 2560 && width != 3840)
            return 2;
        try {
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            [NSApp finishLaunching];
            NSString* shader = [NSString stringWithContentsOfFile:@(argv[1])
                                                         encoding:NSUTF8StringEncoding
                                                            error:nil];
            if (!shader)
                return 3;
            Renderer renderer(shader);
            auto win =
                [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 960, 540)
                                            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                              backing:NSBackingStoreBuffered
                                                defer:NO];
            win.releasedWhenClosed = NO;
            win.title = @"천문항 · Metal";
            auto layer = [CAMetalLayer layer];
            layer.device = renderer.device();
            layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
            layer.framebufferOnly = YES;
            layer.contentsScale = win.backingScaleFactor;
            auto colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            layer.colorspace = colorSpace;
            CGColorSpaceRelease(colorSpace);
            win.contentView.wantsLayer = YES;
            win.contentView.layer = layer;
            [win center];
            [win orderFrontRegardless];
            layer.drawableSize = CGSizeMake(width, height);
            NSMutableArray* samples = [NSMutableArray new];
            // Only collect drawable feedback on the separate trace run.
            // Keep its handlers out of the throughput and input trials.
            NSMutableArray* feedback = argc == 5 ? [NSMutableArray new] : nil;
            constexpr double frameInterval = 1. / 60, warm = 1.8, duration = 10.;
            const double start = CACurrentMediaTime();
            double due = start;
            while (due < start + warm + duration)
                @autoreleasepool {
                    pumpEvents(due);
                    if (!win.visible)
                        return 4;
                    const double at = CACurrentMediaTime();
                    if (at >= start + warm + duration)
                        break;
                    auto drawable = [layer nextDrawable];
                    if (!drawable || drawable.texture.width != unsigned(width) ||
                        drawable.texture.height != unsigned(height))
                        throw std::runtime_error("CAMetalLayer target unavailable");
                    Camera c{home, lookout, 50, float(at - start), 0};
                    double gpu = renderer.render(drawable.texture, c);
                    if (feedback) {
                        const double request = (at - start) * 1000;
                        const bool visible = win.occlusionState & NSWindowOcclusionStateVisible;
                        [drawable addPresentedHandler:^(id<MTLDrawable> item) {
                            const double t = item.presentedTime;
                            @synchronized(feedback) {
                                [feedback addObject:@[@(request), @(t > 0 ? (t - start) * 1000 : 0),
                                                      @(visible)]];
                            }
                        }];
                    }
                    [drawable present];
                    const double end = CACurrentMediaTime();
                    if (at >= start + warm)
                        [samples addObject:@{
                            @"at" : @((end - start) * 1000),
                            @"gpuMs" : @(gpu),
                            @"elapsed" : @((end - at) * 1000),
                            @"allocatedBytes" : @(renderer.device().currentAllocatedSize)
                        }];
                    due = std::max(due + frameInterval, end);
                }
            if (feedback) {
                pumpEvents(CACurrentMediaTime() + .45);
                @synchronized(feedback) {
                    auto records = [NSJSONSerialization dataWithJSONObject:feedback options:0 error:nil];
                    if (![records writeToFile:@(argv[4]) atomically:YES])
                        return 6;
                }
            }
            [win close];
            if (samples.count < 30)
                return 5;
            auto data = [NSJSONSerialization dataWithJSONObject:samples options:0 error:nil];
            if (![data writeToFile:@(argv[3]) atomically:YES])
                return 6;
            printf("%s %d x %d (%u triangles) %lu frames\n", renderer.device().name.UTF8String, width, height,
                   renderer.triangles(), static_cast<unsigned long>(samples.count));
            return 0;
        } catch (const std::exception& e) {
            fprintf(stderr, "%s\n", e.what());
            return 7;
        }
    }
}
