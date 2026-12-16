#pragma once
#include <simd/simd.h>
#include <array>
#include <cstdint>
#include <vector>

namespace solstice {
using V = simd_float3;
using F = simd_float4;
using Color = uint32_t;

// Layout is shared with the Metal vertex functions. The whole island is built
// once. Instances of the level share topology, sky and sun visibility.
struct Vertex {
    float x, y, z, material;
    float nx, ny, nz;
    Color color;
};
static_assert(sizeof(Vertex) == 32);
struct Mesh {
    std::vector<Vertex> vertices;
    std::vector<uint32_t> indices;
    bool solid(uint32_t i) const;
};
struct World {
    Mesh land, garden, details, moving;
    World();
};
struct Camera {
    V eye;
    V target;
    float fov, seconds, dusk = 0;
};
// The color's high byte identifies which rigid boat frame to apply in both
// render passes. The fourth component is the keel's base angle.
inline constexpr std::array<F, 4> moorings{{
    {6, 0, 19, .02},
    {-14.9, 0, -3.74, -.16},
    {-9, 0, -19, .08},
    {24, 0, 22, .24},
}};
inline constexpr V home = {-20.3, 12.72, 39};
inline constexpr V lookout = {-4, 10.4, -4};
inline constexpr V center = {13, 23.8, -8};
inline constexpr V lighthouse = {-20.6, 10.38, 57.2};
inline constexpr float beaconHeight = 12.75f;
inline constexpr V sun = {0.138, 0.135, -1};
} // namespace solstice
