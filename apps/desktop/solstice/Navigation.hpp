#pragma once
#include "World.hpp"

namespace solstice {
// Only static masonry and terrain block a visit. This structure is shared by
// all views, with no per-visitor state. A grid narrows both sweeps and floor
// queries to a handful of local faces.
class Navigation {
    struct Face {
        V a, b, c, normal;
    };
    static constexpr int span = 184;
    std::vector<std::vector<uint32_t>> cells;
    std::vector<Face> faces;

    const std::vector<uint32_t>& nearby(V p) const;
    bool floor(V& position) const;
    void push(V& position, float offset, bool walk) const;

  public:
    explicit Navigation(const Mesh& land);
    V travel(V start, V destination, bool walk) const;
};
} // namespace solstice
