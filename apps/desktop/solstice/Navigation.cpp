#include "Navigation.hpp"
#include <algorithm>
#include <cmath>

namespace solstice {
namespace {
constexpr float eyeHeight = 1.73f;
constexpr float radius = .32f;
V closestOnEdge(V p, V a, V b) {
    V dir = b - a;
    return a + dir * std::clamp(simd_dot(p - a, dir) / simd_length_squared(dir), 0.f, 1.f);
}
bool inside(V p, V a, V b, V c, V n) {
    return simd_dot(simd_cross(b - a, p - a), n) >= -1.e-6f &&
           simd_dot(simd_cross(c - b, p - b), n) >= -1.e-6f &&
           simd_dot(simd_cross(a - c, p - c), n) >= -1.e-6f;
}
V closest(V p, V a, V b, V c, V n, float planeDistance) {
    if (inside(p, a, b, c, n))
        return p - planeDistance * n;
    V u = closestOnEdge(p, a, b), v = closestOnEdge(p, b, c), w = closestOnEdge(p, c, a);
    if (simd_distance_squared(p, v) < simd_distance_squared(p, u))
        u = v;
    return simd_distance_squared(p, w) < simd_distance_squared(p, u) ? w : u;
}
} // namespace

Navigation::Navigation(const Mesh& land) : cells(span * span) {
    auto point = [&](uint32_t i) {
        auto v = land.vertices[i];
        return V{v.x, v.y, v.z};
    };
    for (size_t i = 0; i < land.indices.size(); i += 3) {
        if (!land.solid(land.indices[i]))
            continue;
        V a = point(land.indices[i]), b = point(land.indices[i + 1]), c = point(land.indices[i + 2]);
        V lo = simd_min(a, simd_min(b, c)) - radius, hi = simd_max(a, simd_max(b, c)) + radius;
        if (hi.x < -span / 2 || hi.z < -span / 2 || lo.x >= span / 2 || lo.z >= span / 2 || hi.y < 0)
            continue;
        V n = simd_cross(b - a, c - a);
        if (simd_length_squared(n) < 1.e-10f)
            continue;
        auto id = uint32_t(faces.size());
        faces.push_back({a, b, c, simd_normalize(n)});
        for (int z = std::max(0, int(floorf(lo.z)) + span / 2);
             z <= std::min(span - 1, int(floorf(hi.z)) + span / 2); z++)
            for (int x = std::max(0, int(floorf(lo.x)) + span / 2);
                 x <= std::min(span - 1, int(floorf(hi.x)) + span / 2); x++)
                cells[z * span + x].push_back(id);
    }
}
const std::vector<uint32_t>& Navigation::nearby(V p) const {
    auto cell = [](float v) { return std::clamp(int(floorf(v)) + span / 2, 0, span - 1); };
    return cells[cell(p.z) * span + cell(p.x)];
}
// Walk up low steps. A gap, a drop into water, or a tall wall blocks the step.
bool Navigation::floor(V& position) const {
    float foot = position.y - eyeHeight, top = -100;
    for (auto id : nearby(position)) {
        auto& f = faces[id];
        if (fabsf(f.normal.y) < .65f)
            continue;
        float h = position.y + simd_dot(f.a - position, f.normal) / f.normal.y;
        if (h < foot - .54f || h > foot + .36f || h <= top)
            continue;
        V hit = {position.x, h, position.z};
        if (inside(hit, f.a, f.b, f.c, f.normal))
            top = h;
    }
    if (top < .05f)
        return false;
    position.y = top + eyeHeight;
    return true;
}
void Navigation::push(V& position, float offset, bool walk) const {
    V center = position;
    center.y -= offset;
    for (auto id : nearby(center)) {
        auto& f = faces[id];
        float distance = simd_dot(center - f.a, f.normal);
        if (fabsf(distance) > radius)
            continue;
        V diff = center - closest(center, f.a, f.b, f.c, f.normal, distance);
        float length = simd_length(diff);
        if (length >= radius || length < 1.e-7f)
            continue;
        auto shift = diff * ((radius - length) / length);
        if (walk)
            shift.y = 0;
        position += shift;
        center += shift;
    }
}
V Navigation::travel(V start, V destination, bool walk) const {
    V delta = destination - start;
    float length = simd_length(delta);
    if (length > 1.21f)
        return start;
    int steps = std::max(1, int(ceilf(length / .125f)));
    V p = start;
    for (int i = 0; i < steps; i++) {
        V next = p + delta / float(steps);
        if (walk) {
            if (!floor(next))
                break;
            push(next, 1.19f, true);
            push(next, .61f, true);
        }
        push(next, 0, walk);
        if (walk && !floor(next))
            break;
        next.y = std::max(.84f, next.y);
        p = next;
    }
    if (walk) {
        // Ease the last part of a riser, keeping the next step within reach.
        float difference = p.y - start.y;
        p.y -= std::clamp(.6f * difference, -.11f, .11f);
    }
    return p;
}
} // namespace solstice
