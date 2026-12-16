#include "Navigation.hpp"
#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstdlib>
using namespace solstice;

int main(int argc, char** argv) {
    World level;
    for (auto mesh : {&level.land, &level.garden, &level.details, &level.moving}) {
        assert(mesh->indices.size() % 3 == 0);
        for (auto i : mesh->indices)
            assert(i < mesh->vertices.size());
        for (const auto& v : mesh->vertices) {
            assert(std::isfinite(v.x + v.y + v.z + v.nx + v.ny + v.nz + v.material));
            assert((v.color >> 24) <= moorings.size());
        }
    }
    Navigation nav(level.land);
    assert(argc == 2);
    const int count = atoi(argv[1]);
    assert(count > 0);
    V last = home;
    int blocked = 0;
    for (int i = 0; i < count; i++) {
        float x, y, z;
        assert(scanf("%f %f %f", &x, &y, &z) == 3);
        V next = {x, y, z};
        if (simd_distance(nav.travel(last, next, false), next) > .001f) {
            if (blocked++ < 3)
                fprintf(stderr, "Tour near masonry at %.2f s (%.2f %.2f %.2f)\n", i / 60.f, x, y, z);
        }
        last = next;
    }
    printf("Tour, %d positions, %d obstructed\n", count, blocked);
    fflush(stdout);
    assert(!blocked);
    V bridge = {-9.9, 9.97, 33};
    auto go = [&](V eye, V dir, int frames, bool walk = true) {
        for (int i = 0; i < frames; i++)
            eye = nav.travel(eye, eye + dir, walk);
        return eye;
    };
    V along = simd_normalize(V{15.9, 0, -32});
    V halfway = go(bridge, along * .075f, 240);
    V gate = go(bridge, along * .075f, 650);
    V hill = go(bridge, simd_normalize(V{-9.5, 0, 22}) * .075f, 450);
    auto print = [](const char* name, V p) { printf("%s (%.2f %.2f %.2f)\n", name, p.x, p.y, p.z); };
    print("Bridge", halfway);
    print("Gate", gate);
    print("Lighthouse", hill);
    fflush(stdout);
    assert(fabsf(halfway.y - 9.97f) < .1f && fabsf(halfway.z - 16.88f) < .6f);
    assert(gate.z < 1.4f && gate.y > 10.45f && gate.y < 11.55f);
    assert(simd_distance(gate, V{13, gate.y, -8}) > 7.4f);
    assert(hill.z > 51.f && hill.y > 11.9f);
    auto parapet = go(bridge, V{.89f, 0, .44f} * .12f, 48);
    assert(simd_distance(parapet, bridge) < 2.3f);
    auto flight = go(bridge, V{0, -.78f, 0}, 18, false);
    assert(flight.y >= 8.53 && flight.y < 8.67);
    auto passage = go(V{-8.4, 1.32, 30.7}, V{.9, 0, .44} * .11f, 56, false);
    assert(passage.x > -3.3f);
    puts("Mesh integrity, bridge, parapet, stairs, solid floor and underside OK");
}
