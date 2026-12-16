// Benchmark only. Source pixels never enter a JS buffer. Only the local
// IOSurfaceRef (pointer-sized), GPU timing and frame metadata cross N-API.
#define NAPI_VERSION 8
#include <node_api.h>
#include <memory>
#include "Scene.hpp"
using namespace tidal;
namespace {
struct Pool {
    Scene scene;
    std::vector<std::unique_ptr<SharedFrame>> frame;
    Pool(const std::string& path,int w,int h,int count):scene(path,w,h) {
        for (int i=0;i<count;i++)
            frame.emplace_back(std::make_unique<SharedFrame>(scene.device,w,h));
    }
};
std::unique_ptr<Pool> pool;
napi_threadsafe_function finished;
struct Result {int token; double gpu, elapsed; bool ok;};
void notify(napi_env env,napi_value cb,void*,void* data) {
    std::unique_ptr<Result> result(static_cast<Result*>(data));
    if (!env || !cb) return;
    napi_value args[4], global;
    napi_get_global(env,&global);
    napi_create_int32(env,result->token,&args[0]);
    napi_create_double(env,result->gpu,&args[1]);
    napi_create_double(env,result->elapsed,&args[2]);
    napi_get_boolean(env,result->ok,&args[3]);
    napi_call_function(env,global,cb,4,args,nullptr);
}
napi_value setup(napi_env env,napi_callback_info info) {
    @autoreleasepool {
        try {
            size_t count=5; napi_value args[5];
            napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
            char path[4096]={}; size_t n=0;
            int w=0,h=0,size=0;
            if (count!=5) throw std::runtime_error("setup(shader, width, height, count, callback)");
            napi_get_value_string_utf8(env,args[0],path,sizeof(path),&n);
            napi_get_value_int32(env,args[1],&w);
            napi_get_value_int32(env,args[2],&h);
            napi_get_value_int32(env,args[3],&size);
            if (w<1 || w>3840 || h<1 || h>2160 || size<1 || size>12 || pool)
                throw std::runtime_error("Invalid texture pool");
            pool=std::make_unique<Pool>(path,w,h,size);
            napi_value name,buffers;
            napi_create_string_utf8(env,"Metal-frame",NAPI_AUTO_LENGTH,&name);
            if(napi_create_threadsafe_function(env,args[4],nullptr,name,0,1,nullptr,nullptr,nullptr,notify,&finished)!=napi_ok)
                throw std::runtime_error("No completion callback");
            napi_unref_threadsafe_function(env,finished);
            napi_create_array_with_length(env,size,&buffers);
            for (int i=0;i<size;i++) {
                napi_value b;
                auto ref=pool->frame[i]->surface;
                napi_create_buffer_copy(env,sizeof(ref),&ref,nullptr,&b);
                napi_set_element(env,buffers,i,b);
            }
            return buffers;
        } catch(const std::exception& e) {napi_throw_error(env,nullptr,e.what());return nullptr;}
    }
}
napi_value draw(napi_env env,napi_callback_info info) {
    @autoreleasepool {
        size_t count=7; napi_value args[7];
        napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
        double p[7]={};
        if (!pool || count!=7) {napi_throw_error(env,nullptr,"invalid draw");return nullptr;}
        for(int i=0;i<7;i++) napi_get_value_double(env,args[i],&p[i]);
        if (p[0]<0 || p[0]>=pool->frame.size()) {napi_throw_error(env,nullptr,"invalid slot");return nullptr;}
        auto& scene=pool->scene;
        double start=CACurrentMediaTime();
        auto cb=[scene.queue commandBuffer];
        scene.encode(cb,pool->frame[int(p[0])]->texture,
            {float(p[2]),float(scene.width)/scene.height,float(p[3]),float(p[4]),uint32_t(p[5]),uint32_t(p[6])});
        int token=int(p[1]);
        auto callback=finished;
        [cb addCompletedHandler:^(id<MTLCommandBuffer> cmd){
            auto r=new Result{token,1000.*(cmd.GPUEndTime-cmd.GPUStartTime),
                1000.*(CACurrentMediaTime()-start),cmd.status==MTLCommandBufferStatusCompleted};
            if(napi_call_threadsafe_function(callback,r,napi_tsfn_nonblocking)!=napi_ok) delete r;
        }];
        [cb commit];
        return nullptr;
    }
}
napi_value bytes(napi_env env,napi_callback_info) {
    napi_value result;
    napi_create_double(env,pool ? pool->scene.device.currentAllocatedSize : 0,&result);
    return result;
}
napi_value close(napi_env,napi_callback_info) {
    if(pool){
        pool.reset();
        napi_release_threadsafe_function(finished,napi_tsfn_release);
    }
    return nullptr;
}
napi_value init(napi_env env,napi_value exports) {
    napi_property_descriptor props[]={
        {"setup",nullptr,setup}, {"draw",nullptr,draw}, {"bytes",nullptr,bytes}, {"close",nullptr,close}};
    napi_define_properties(env,exports,4,props);
    return exports;
}
}
NAPI_MODULE(metal_canvas,init)
