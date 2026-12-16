#pragma once
#import <Metal/Metal.h>
#include "World.hpp"
#include <memory>
#include <stdexcept>

namespace solstice {
struct Renderer {
    explicit Renderer(NSString* source);
    ~Renderer();
    id<MTLDevice> device() const;
    double render(id<MTLTexture> target, Camera camera);
    unsigned triangles() const;
    V travel(V start, V end, bool walk) const;

  private:
    struct Impl;
    std::unique_ptr<Impl> renderer;
};
} // namespace solstice
