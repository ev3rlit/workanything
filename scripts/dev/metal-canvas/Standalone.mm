#import <AppKit/AppKit.h>
#import <QuartzCore/CAMetalLayer.h>
#import <QuartzCore/CADisplayLink.h>
#include <memory>
#include <mutex>
#include <algorithm>
#include <cstdio>
#include "Scene.hpp"

using namespace tidal;
// The view has the same logical size as the canvas object. A 4K target is
// deliberately downscaled by the compositor on the built-in Retina display.
// Synthetic NSEvents are delivered only to this test window. The timing
// begins in the responder, not at a physical device.
@interface TidalWindow : NSWindow
@property(nonatomic) void (^didInput)(BOOL key);
@end
@implementation TidalWindow
- (void)sendEvent:(NSEvent *)ev {
    if (self.didInput && (ev.type==NSEventTypeLeftMouseDown ||
        (ev.type==NSEventTypeKeyDown && ev.keyCode==124))) {
        self.didInput(ev.type==NSEventTypeKeyDown);
        return;
    }
    [super sendEvent:ev];
}
@end

@interface Bench : NSObject {
@public
    TidalWindow *window;
    CAMetalLayer *layer;
    CADisplayLink *link;
    dispatch_source_t timer;
    std::unique_ptr<Scene> scene;
    std::unique_ptr<SharedFrame> buffers[3];
    bool busy[3], copyPass;
    double start, duration;
    float orbit, lift;
    NSMutableArray *events;
    int frames, dropped, callbacks;
    NSMutableArray *samples, *display;
    NSString *output;
    std::mutex lock;
}
- (void)tick:(CADisplayLink *)sender;
- (void)finish;
- (void)inject:(NSNumber *)sequence;
@end

@implementation Bench
- (void)inject:(NSNumber *)sequence {
    int index=sequence.intValue;
    NSEvent *ev;
    auto pos=NSMakePoint(480,270);
    if(index%2==0)
        ev=[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:pos modifierFlags:0
               timestamp:CACurrentMediaTime() windowNumber:window.windowNumber context:nil
               eventNumber:index clickCount:1 pressure:1];
    else
        ev=[NSEvent keyEventWithType:NSEventTypeKeyDown location:pos modifierFlags:0
               timestamp:CACurrentMediaTime() windowNumber:window.windowNumber context:nil
               characters:@"\uF703" charactersIgnoringModifiers:@"\uF703" isARepeat:NO keyCode:124];
    [window sendEvent:ev];
    if (index<59) [self performSelector:@selector(inject:) withObject:@(index+1)
                            afterDelay:(93+((index+1)*7)%15)*.001];
}
- (void)tick:(CADisplayLink *)sender {
    @autoreleasepool {
        const double t=CACurrentMediaTime();
        if (!start) {
            start=t;
            if (window.didInput) [self performSelector:@selector(inject:) withObject:@0 afterDelay:2.3];
        }
        double dt=t-start;
        if (dt>=duration) {
            [sender invalidate];
            if (timer) dispatch_source_cancel(timer);
            [self performSelector:@selector(finish) withObject:nil afterDelay:.35];
            return;
        }
        callbacks++;
        int slot=-1;
        {
            std::lock_guard guard(lock);
            for(int i=0;i<3;i++) if(!busy[i]) {slot=i;busy[i]=true;break;}
        }
        if(slot<0){dropped++;return;}
        auto drawable=[layer nextDrawable];
        if (!drawable) {
            std::lock_guard guard(lock);
            busy[slot]=false;dropped++;return;
        }
        if (drawable.texture.width!=NSUInteger(scene->width) || drawable.texture.height!=NSUInteger(scene->height)) {
            fprintf(stderr,"Unexpected CAMetalLayer target %lux%lu\n",
                    (unsigned long)drawable.texture.width,(unsigned long)drawable.texture.height);
            exit(6);
        }
        const double origin=start;
        const int token=++frames;
        auto cb=[scene->queue commandBuffer];
        const uint32_t signal=uint32_t(events.count);
        Params p={float(dt),float(scene->width)/scene->height,orbit,lift,signal,0};
        if (copyPass) {
            scene->encode(cb,buffers[slot]->texture,p);
            scene->copy(cb,buffers[slot]->texture,drawable.texture);
        } else {
            scene->encode(cb,drawable.texture,p);
        }
        [drawable addPresentedHandler:^(id<MTLDrawable> d) {
            auto stamp=d.presentedTime;
            std::lock_guard guard(self->lock);
            [self->display addObject:@[@(1000.*(stamp-origin)),@(token),@(1000.*(stamp-t)),@(signal)]];
        }];
        [cb presentDrawable:drawable];
        [cb addCompletedHandler:^(id<MTLCommandBuffer> c){
            const double done=CACurrentMediaTime();
            const double gpu=1000*(c.GPUEndTime-c.GPUStartTime);
            std::lock_guard guard(self->lock);
            self->busy[slot]=false;
            if(c.status!=MTLCommandBufferStatusCompleted){
                fprintf(stderr,"GPU error: %s\n", c.error.localizedDescription.UTF8String);
                exit(3);
            }
            [self->samples addObject:@[@(1000*(done-origin)),@0,@(token),@(gpu),@(1000*(done-t)),
                @0,@0,@(1000*(done-t)),@(signal)]];
        }];
        [cb commit];
    }
}
- (void)finish {
    std::lock_guard guard(lock);
    auto result=@{@"device":scene->device.name,@"elapsed":@(1000*duration),@"copyPass":@(copyPass),
        @"paced":@(timer!=nil),@"thermal":@(NSProcessInfo.processInfo.thermalState),@"width":@(scene->width),@"height":@(scene->height),@"frames":@(callbacks),@"renders":samples,
        @"events":events,@"presentation":display,@"submitted":@(frames),@"dropped":@(dropped),@"bytes":@(scene->device.currentAllocatedSize),
        @"scale":@(window.backingScaleFactor),@"maxHz":@(window.screen.maximumFramesPerSecond)};
    auto bytes=[NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    if(![bytes writeToFile:output atomically:YES] || samples.count==0 || samples.count!=NSUInteger(frames))
        exit(4);
    printf("Metal %s %dx%d: %d submitted, %lu presented callbacks, %d drops\n",
        scene->device.name.UTF8String,scene->width,scene->height,frames,(unsigned long)display.count,dropped);
    [NSApp stop:nil];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint
        modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:NO];
}
@end

int main(int argc,const char** argv) {
    if(argc!=7) return 1;
    @autoreleasepool {
        try { // Independent of Electron and Node.
            [NSApplication sharedApplication];
            [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            auto b=[Bench new];
            const int w=atoi(argv[2]),h=w*9/16;
            b->output=@(argv[6]);
            b->duration=atof(argv[3]);
            b->copyPass=atoi(argv[4])!=0;
            b->events=[NSMutableArray new];
            b->scene=std::make_unique<Scene>(argv[1],w,h);
            if (b->duration == 0) {
                // Untimed reference only. No CPU frame readback in the benchmarks.
                SharedFrame reference(b->scene->device,w,h);
                auto cb=[b->scene->queue commandBuffer];
                b->scene->encode(cb,reference.texture,{1.5f,float(w)/h,0,0,0,0});
                [cb commit]; [cb waitUntilCompleted];
                if (cb.status!=MTLCommandBufferStatusCompleted) return 3;
                NSMutableData *img=[NSMutableData dataWithLength:size_t(w)*h*4];
                [reference.texture getBytes:img.mutableBytes bytesPerRow:w*4
                    fromRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0];
                return [img writeToFile:b->output atomically:YES] ? 0 : 4;
            }
            if (b->copyPass) for(auto &a:b->buffers)
                a=std::make_unique<SharedFrame>(b->scene->device,w,h);
            b->samples=[NSMutableArray new];
            b->display=[NSMutableArray new];
            NSScreen *screen=NSScreen.screens.firstObject;
            NSRect r=screen.visibleFrame;
            r=NSMakeRect(r.origin.x+251,NSMaxY(r)-780,960,540);
            auto win=[[TidalWindow alloc] initWithContentRect:r styleMask:NSWindowStyleMaskTitled
                backing:NSBackingStoreBuffered defer:NO screen:screen];
            win.title=@"Tidal   ·   Metal Standalone";
            win.releasedWhenClosed=NO;
            b->window=win;
            if (atoi(argv[5])) {
                __weak Bench *weak=b;
                win.didInput=^(BOOL key) {
                    Bench *host=weak;
                    if(!host)return;
                    double at=1000*(CACurrentMediaTime()-host->start);
                    if(key)host->lift=host->lift>0 ? -.29f : .29f;
                    else host->orbit+=.48f;
                    [host->events addObject:@{@"id":@(host->events.count+1),
                          @"at":@(at),@"type":key?@"keydown":@"pointerdown"}];
                };
            }
            auto layer=[CAMetalLayer layer];
            layer.device=b->scene->device;
            layer.pixelFormat=MTLPixelFormatBGRA8Unorm;
            layer.displaySyncEnabled=YES;
            layer.maximumDrawableCount=3;
            layer.framebufferOnly=YES;
            auto cs=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            layer.colorspace=cs;CGColorSpaceRelease(cs);
            win.contentView.wantsLayer=YES;
            win.contentView.layer=layer;
            b->layer=layer;
            [win orderFrontRegardless];
            layer.drawableSize=CGSizeMake(w,h);
            const float maximum=screen.maximumFramesPerSecond;
            if (getenv("TIDAL_PACED")) {
                // GPU-only comparison for sessions where the window server pauses
                // display callbacks. Still draw into real CAMetalLayer drawables.
                b->timer=dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,
                    DISPATCH_TIMER_STRICT,dispatch_get_main_queue());
                dispatch_source_set_timer(b->timer,DISPATCH_TIME_NOW,
                    uint64_t(NSEC_PER_SEC/double(maximum)),0);
                __weak Bench *weak=b;
                dispatch_source_set_event_handler(b->timer, ^{ [weak tick:nil]; });
                dispatch_resume(b->timer);
            } else {
                b->link=[win.contentView displayLinkWithTarget:b selector:@selector(tick:)];
                b->link.preferredFrameRateRange=CAFrameRateRangeMake(maximum,maximum,maximum);
                [b->link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
            }
            [NSApp run];
            [win orderOut:nil];
            b->link=nil;
            return 0;
        }catch (const std::exception& e){
            fprintf(stderr,"%s\n",e.what());return 2;
        }
    }
}
