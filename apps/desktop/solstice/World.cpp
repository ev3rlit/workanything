#include "World.hpp"
#include <algorithm>
#include <cmath>
#include <random>

namespace solstice {
namespace {
using std::max;
using std::min;
constexpr float pi = 3.14159265f, tau = pi * 2;
constexpr V up{0, 1, 0}, X{1, 0, 0}, Z{0, 0, 1};
constexpr Color chalk = 0xfde3bb, stone = 0xd1ac84, sand = 0xeac394, trim = 0xffecc8, copper = 0x369290,
                tile = 0x37677c, gold = 0xefab44, umber = 0x633c32, ink = 0x243945, red = 0xd74829,
                bronze = 0x886038;
enum Material {
    Plain,
    Rock,
    Earth,
    Stucco,
    Brass,
    Roof,
    Leaf,
    Grass,
    Pennant,
    Lamp,
    Ring,
    Heart,
    Bird,
    Timber,
    Paving,
    Sail,
    Flower,
    Glass,
    Mote
};
float sat(float x) { return std::clamp(x, 0.f, 1.f); }
float smooth(float a, float b, float x) {
    float t = sat((x - a) / (b - a));
    return t * t * (3 - 2 * t);
}
V unit(V a) { return a / sqrtf(max(1e-10f, simd_dot(a, a))); }
V circle(float angle) { return {cosf(angle), 0, sinf(angle)}; }
V perp(V a) { return {-a.z, 0, a.x}; }
Color dye(Color key, float t) {
    auto byte = [&](int shift) {
        return unsigned(min(255.f, ((key >> shift) & 255) * max(t, 0.f))) << shift;
    };
    return byte(16) | byte(8) | byte(0);
}
Color mix(Color a, Color b, float f) {
    auto byte = [&](int shift) {
        return unsigned(((a >> shift) & 255) * (1 - f) + ((b >> shift) & 255) * f + .5f) << shift;
    };
    return byte(16) | byte(8) | byte(0);
}
float hash(int x, int y) {
    uint32_t n = uint32_t(x) * 0xa511e9b3u + uint32_t(y) * 0x63d83595u;
    n ^= n >> 16;
    n *= 0x7feb352du;
    n ^= n >> 15;
    n *= 0x846ca68bu;
    n ^= n >> 16;
    return (n >> 8) / 16777216.f;
}
float noise(float x, float y) {
    int i = floorf(x), j = floorf(y);
    float a = smooth(0, 1, x - i), b = smooth(0, 1, y - j);
    return (1 - b) * ((1 - a) * hash(i, j) + a * hash(i + 1, j)) +
           b * ((1 - a) * hash(i, j + 1) + a * hash(i + 1, j + 1));
}
float fbm(float x, float z) {
    float sum = 0, amp = .54;
    for (int i = 0; i < 5; i++) {
        sum += amp * noise(x, z);
        float nx = x * 1.69f + z * 1.21f;
        z = z * 1.69f - x * 1.21f + 40;
        x = nx;
        amp *= .49f;
    }
    return sum;
}
struct Builder {
    Mesh* mesh;
    std::mt19937 random{2305};
    explicit Builder(Mesh& m) : mesh(&m) {}
    float roll(float a = 0, float b = 1) { return a + (b - a) * float(random() >> 8) / 16777216.f; }
    int count(int n) { return int(random() % n); }
    Color pick(std::initializer_list<Color> set) { return set.begin()[count(int(set.size()))]; }
    uint32_t vertex(V p, V n, Color col, float m) {
        auto id = uint32_t(mesh->vertices.size());
        mesh->vertices.push_back({p.x, p.y, p.z, m, n.x, n.y, n.z, col});
        return id;
    }
    void face(uint32_t a, uint32_t b, uint32_t c) { mesh->indices.insert(mesh->indices.end(), {a, b, c}); }
    void tri(V a, V b, V c, Color col, float m = Plain, V n = {}) {
        if (simd_length_squared(n) < .001f)
            n = unit(simd_cross(b - a, c - a));
        uint32_t i = vertex(a, n, col, m);
        vertex(b, n, col, m);
        vertex(c, n, col, m);
        face(i, i + 1, i + 2);
    }
    void quad(V a, V b, V c, V d, Color col, float m = Plain, V n = {}) {
        if (simd_length_squared(n) < .001f)
            n = unit(simd_cross(b - a, d - a));
        uint32_t i = vertex(a, n, col, m);
        vertex(b, n, col, m);
        vertex(c, n, col, m);
        vertex(d, n, col, m);
        face(i, i + 1, i + 2);
        face(i, i + 2, i + 3);
    }
    void box(V p, V size, Color col, float m = Plain, V axis = X) {
        V x = axis * (size.x * .5f), y = up * (size.y * .5f), z = perp(axis) * (size.z * .5f);
        quad(p - x + y - z, p - x + y + z, p + x + y + z, p + x + y - z, col, m, up);
        quad(p - x - y - z, p + x - y - z, p + x - y + z, p - x - y + z, col, m, -up);
        for (float side : {-1.f, 1.f}) {
            V a = p + z * side, b = p + x * side;
            quad(a - x - y, a + x - y, a + x + y, a - x + y, col, m, perp(axis) * side);
            quad(b - z - y, b + z - y, b + z + y, b - z + y, col, m, axis * side);
        }
    }
    void tube(V a, V b, float r, float t, Color col, float m = Plain, int sides = 8, bool cap = true) {
        V v = unit(b - a), e = unit(simd_cross(fabsf(v.y) > .95f ? Z : up, v)), f = simd_cross(v, e);
        for (int i = 0; i < sides; i++) {
            auto dir = [&](int j) {
                float l = tau * j / sides;
                return e * cosf(l) + f * sinf(l);
            };
            V h = dir(i), k = dir(i + 1), n = unit(unit(h + k) * simd_length(b - a) + v * (r - t));
            quad(a + h * r, a + k * r, b + k * t, b + h * t, col, m, n);
            if (cap && t > .001f)
                tri(b, b + h * t, b + k * t, col, m, v);
        }
    }
    void cylinder(V p, float r, float h, Color c, float m = Plain, int sides = 20) {
        tube(p, p + up * h, r, r, c, m, sides);
    }
    void ellipsoid(V p, V scale, Color col, float m = Plain, int sides = 10, int rings = 6, float rough = 0) {
        uint32_t start = uint32_t(mesh->vertices.size());
        for (int j = 0; j <= rings; j++) {
            float h = pi * (float(j) / rings - .5f);
            for (int i = 0; i < sides; i++) {
                V n = circle(tau * (i + .5f * (j % 2)) / sides) * cosf(h) + up * sinf(h);
                float f = (j && j != rings) ? roll(-rough, rough) : 0;
                vertex(p + n * scale * (1 + f), unit(n / scale),
                       dye(col, (1 + f * .52f) * (.88f + .12f * n.y)), m);
                if (j) {
                    uint32_t a = start + (j - 1) * sides + i, b = start + (j - 1) * sides + (i + 1) % sides;
                    face(a, a + sides, b);
                    face(b, a + sides, b + sides);
                }
            }
        }
    }
    void hoop(V p, V e, V f, float radius, float r, Color col, float m, int segments = 64, int sides = 6) {
        V g = unit(simd_cross(e, f));
        uint32_t start = uint32_t(mesh->vertices.size());
        for (int i = 0; i < segments; i++) {
            float l = tau * i / segments;
            V h = e * cosf(l) + f * sinf(l);
            for (int j = 0; j < sides; j++) {
                float t = tau * j / sides;
                V n = h * cosf(t) + g * sinf(t);
                vertex(p + h * radius + n * r, n, col, m);
                uint32_t a = start + i * sides + j, b = start + i * sides + (j + 1) % sides;
                int delta = (((i + 1) % segments) - i) * sides;
                face(a, b, b + delta);
                face(a, b + delta, a + delta);
            }
        }
    }
    // Basalt columns with a broken outline, ledges, a mossy crown and a darker foot.
    void crag(V base, V size, float twist = 0, Color col = 0x716564, bool turf = true, int sides = 7) {
        float lean = roll(-.26, .26), skew = roll(-.18, .18);
        float a = roll(.55, .88);
        float heights[5] = {0, .32f, a, .94f, 1};
        float radius[5] = {1.2f, 1.05f, .93f, .83f, .62f};
        V row[5][12];
        for (int i = 0; i < sides; i++) {
            float az = tau * (i + roll(-.13, .13)) / sides + twist;
            V rim = circle(az) * roll(.8f, 1.15f);
            float slope = roll(-.09f, .02f);
            for (int j = 0; j < 5; j++) {
                float h = heights[j];
                V v = rim * radius[j] * roll(.95, 1.05) + V{lean, h > 0 ? 1 + slope : 0, skew} * h;
                row[j][i] = base + v * size;
            }
        }
        Color green = pick({0x718536, 0x466b45, 0x4d7140, 0x83853a});
        for (int j = 0; j < 4; j++)
            for (int i = 0; i < sides; i++) {
                auto k = (i + 1) % sides;
                V b = row[j][i], c = row[j][k], d = row[j + 1][i], e = row[j + 1][k];
                Color tint = dye(j == 3 && turf ? green : col, (.68f + .11f * j) * roll(.86f, 1.18f));
                tri(b, d, e, tint, Rock);
                tri(b, e, c, dye(tint, roll(.90f, 1.06f)), Rock);
                if (j == 3)
                    tri(base + up * size.y, e, d, turf ? green : col, Earth);
            }
    }
    void island(V p, float rx, float rz, float height, int sections, bool turf = true) {
        crag(p - up * 2, {rx * .99f, height + 1.9f, rz * .99f}, 0, 0x736868, turf, 11);
        for (int i = 0; i < sections; i++) {
            float t = tau * i / sections;
            V pos = p + circle(t) * V{rx, 0, rz} * roll(.69f, .95f);
            float r = roll(.13f, .35f);
            float h = height * roll(.63f, 1.02f);
            crag(pos - up * 1.8f, {rx * r, h + 1.8f, rz * r}, t, pick({0x786860, 0x897160, 0x5c5660}), turf);
            for (int j = 0; j < 3; j++) {
                V s = pos + circle(t + roll(-.5, .5)) * V{rx, 0, rz} * roll(.19, .62);
                float f = roll(.03f, .16f);
                crag(s - up * .8f, {rx * f, .8f + h * roll(.04, .46), rz * f}, t, 0x75665c, false, 5);
            }
        }
    }
    void mountain(V p, float radius, float height, int resolution) {
        // Radial erosion produces valleys that stay legible through layers of haze.
        const auto start = uint32_t(mesh->vertices.size());
        const int n = resolution;
        for (int i = 0; i <= n; i++)
            for (int j = 0; j <= n; j++) {
                float x = float(i) * 2 / n - 1, z = float(j) * 2 / n - 1;
                float d = sqrtf(x * x + z * z);
                float s = fbm(x * 4.5f + p.x, z * 4.5f + p.z);
                float h = powf(sat(1 - d + .47f * (s - .4f)), 1.45f);
                float ridges = fabsf(fbm(x * 6 + p.z, z * 6 + p.x) - .5f);
                h = h * (.86f + ridges * 1.34f);
                V v = p + V{x * radius + h * radius * .12f, h * height - 2, z * radius};
                Color c = mix(0x34484f, 0x819385, sat(1 - 2 * ridges));
                if (h > .65f + .4f * ridges && height > 54)
                    c = mix(c, 0xc9caca, sat(4 * (h - .65f)));
                auto idx = vertex(v, up, c, Rock);
                if (i && j) {
                    face(idx - n - 2, idx - n - 1, idx);
                    face(idx - n - 2, idx, idx - 1);
                }
            }
        for (int i = 1; i < n; i++)
            for (int j = 1; j < n; j++) {
                int k = start + i * (n + 1) + j;
                auto get = [&](int off) {
                    auto v = mesh->vertices[k + off];
                    return V{v.x, v.y, v.z};
                };
                V normal = unit(simd_cross(get(1) - get(-1), get(n + 1) - get(-n - 1)));
                auto& a = mesh->vertices[k];
                a.nx = normal.x;
                a.ny = normal.y;
                a.nz = normal.z;
            }
    }

    void lantern(V p, float s = 1) {
        auto y = [&](float height) { return p + up * height * s; };
        cylinder(p, .219f * s, .115f * s, bronze, Brass, 8);
        tube(y(.1f), y(.83f), .151f * s, .089f * s, ink, Roof, 8);
        for (float h : {.14f, .73f})
            cylinder(y(h), .158f * s, .041f * s, gold, Brass, 8);
        tube(y(.8f), y(.96f), .111f * s, .241f * s, bronze, Brass, 6);
        cylinder(y(.94f), .242f * s, .071f * s, gold, Brass, 6);
        tube(y(1), y(1.48f), .17f * s, .25f * s, 0xffc266, Lamp, 6);
        // Six ribs hold the glass panes under the flared brass roof.
        for (int i = 0; i < 6; i++) {
            V rib = circle(tau * i / 6.f) * s;
            tube(y(1.f) + rib * .175f, y(1.49f) + rib * .257f, .019f * s, .016f * s, ink, Brass, 4, false);
        }
        cylinder(y(1.443f), .293f * s, .055f * s, gold, Brass, 6);
        tube(y(1.48f), y(1.76f), .37f * s, .06f * s, bronze, Brass, 6);
        ellipsoid(p + up * 1.79f * s, V{.08, .14, .08} * s, gold, Brass, 6, 4);
    }
    void flag(V p, V dir, float h, Color col) {
        tube(p, p + up * h, .054f, .034f, bronze, Timber, 6);
        ellipsoid(p + up * h, {.08, .16, .08}, gold, Brass, 6, 4);
        const int nx = 16, ny = 8;
        uint32_t start = uint32_t(mesh->vertices.size());
        for (int i = 0; i <= nx; i++)
            for (int j = 0; j <= ny; j++) {
                float u = float(i) / nx, v = float(j) / ny;
                float w = u * (1 - .3f * v);
                V vtx = p + up * h * (.96f - .35f * v * (1 - .38f * u) - .08f * u) + dir * (w * h * .58f);
                vtx += perp(dir) * (.09f * sinf(u * 7) * u);
                // The vertical coordinate fits in the unused normal Y of the
                // hanging cloth, its horizontal coordinate controls wind strain.
                vertex(vtx, perp(dir) + up * v, col, float(Pennant) + .95f * u);
                if (i && j) {
                    uint32_t a = start + i * (ny + 1) + j;
                    face(a - ny - 2, a - ny - 1, a);
                    face(a - ny - 2, a, a - 1);
                }
            }
    }
    // A voussoir is a separate wedge, including its visible face and soffit.
    void arch(V p, V axis, float r, float rim, float depth, Color c, bool fill = false) {
        int steps = r > 1.5f ? 22 : 12;
        V z = perp(axis) * (.5f * depth);
        for (int i = 0; i < steps; i++) {
            float t = pi * i / steps, t2 = pi * (i + 1) / steps;
            V a = axis * cosf(t) + up * sinf(t), b = axis * cosf(t2) + up * sinf(t2);
            float outer = r + rim * (i == steps / 2 ? 1.28f : 1);
            Color k = dye(c, roll(.88, 1.04));
            for (float sign : {-1.f, 1.f}) {
                V o = p + sign * z;
                quad(o + a * r, o + a * outer, o + b * outer, o + b * r, k, Stucco, perp(axis) * sign);
                if (fill)
                    quad(o + a * outer, o + b * outer, o + axis * cosf(t2) * outer + up * (r + rim * 1.45f),
                         o + axis * cosf(t) * outer + up * (r + rim * 1.45f), stone, Stucco,
                         perp(axis) * sign);
            }
            quad(p - z + a * r, p + z + a * r, p + z + b * r, p - z + b * r, dye(k, .68), Stucco,
                 -unit(a + b));
            if (!fill)
                quad(p - z + a * outer, p + z + a * outer, p + z + b * outer, p - z + b * outer, k, Stucco,
                     unit(a + b));
        }
    }
    void compass(V p, V axis, float r) {
        // A low inlay laid between the parapets. Avoid coplanar overlays
        // by fitting the rays into a single tessellated lapis disk.
        V side = perp(axis);
        auto arm = [&](float i) { return axis * cosf(i * tau / 16.f) + side * sinf(i * tau / 16.f); };
        for (int i = 0; i < 16; i++) {
            V a = p + arm(i) * r, b = p + arm(i + 1) * r;
            V a0 = p + arm(i) * r * (i % 2 ? .24f : i % 4 ? .57f : .81f);
            V b0 = p + arm(i + 1) * r * ((i + 1) % 2 ? .24f : (i + 1) % 4 ? .57f : .81f);
            tri(p, a0, b0, i % 2 ? 0xbc7937 : 0xffdb7b, Brass, up);
            quad(a0, a, b, b0, i % 2 ? 0x22646c : 0x154751, Glass, up);
            quad(a, b, p + (b - p) * 1.064f, p + (a - p) * 1.064f, gold, Brass, up);
        }
    }
    void causeway(V from, V to, float width, int spans, bool mainRoad) {
        V axis = unit(to - from), side = perp(axis);
        float length = simd_length(to - from), step = length / spans;
        float r = .40f * step, y = r + .88f;
        V c = (from + to) * .5f;
        box(c - up * .51f, {length, 1.02f, width}, stone, Stucco, axis);
        box(c - up * .52f, {length, .14f, width + .35f}, trim, Stucco, axis);
        box(c - up * .94f, {length, .14f, width + .21f}, sand, Stucco, axis);
        for (int i = 0; i <= spans; i++) {
            V p = from + axis * (i * step);
            float h = from.y + 1;
            box(p - up * (h * .5f), {step - 2 * r, h, width - .25f}, stone, Stucco, axis);
            box(p - up * (h - .9f), {step - 2 * r + .6f, 2, width + .4f}, 0x84685b, Rock, axis);
            for (float sign : {-1.f, 1.f}) {
                V o = p + side * sign * (width * .5f - .15f);
                box(o - up * (h * .5f), {.77f, h, .8f}, sand, Stucco, axis);
                for (float d : {.2f, .9f, y, h - 1.45f})
                    box(o - up * d, {1.05f, .24f, 1.08f}, trim, Stucco, axis);
                if (mainRoad) {
                    box(o + up * .43f, {.72f, .86f, .76f}, stone, Stucco, axis);
                    box(o + up * .91f, {.87f, .13f, .9f}, trim, Stucco, axis);
                    if (i % 2 == 0)
                        lantern(o + up * .98f, .89f);
                    else
                        flag(o + up * .98f, unit(X + .28f * Z), 3.1f, red);
                }
            }
            if (i == spans)
                continue;
            arch(p + axis * (step * .5f) - up * y, axis, r, .14f * r, width - .18f, sand, true);
        }
        for (float s : {-1.f, 1.f}) {
            V o = c + side * s * (width * .5f - .16f);
            box(o + up * .26f, {length, .52f, .31f}, sand, Stucco, axis);
            box(o + up * .55f, {length, .11f, .44f}, trim, Stucco, axis);
            box(o - up * .05f, {length, .19f, .59f}, chalk, Stucco, axis);
            if (mainRoad) {
                box(o - side * s * .44f + up * .015f, {length, .03f, .126f}, gold, Brass, axis);
                box(o - side * s * .66f + up * .012f, {length, .026f, .06f}, bronze, Brass, axis);
            }
        }
        if (mainRoad) {
            for (int i = 1; i < spans; i++)
                compass(from + axis * (i * step) + up * .023f, axis, i % 2 ? .67f : .91f);
            for (int i = 0; i < spans * 6; i++) {
                V a = from + axis * ((i + .5f) * step / 6.f);
                for (int j = -2; j <= 2; j++)
                    box(a + side * (j * width * .19f), {step / 6 - .018f, .02f, width * .19f - .012f},
                        dye(chalk, roll(.79, .99)), Paving, axis);
            }
        }
    }
    void colonnade(V p, float r, float height, int columns, bool large = false) {
        float step = tau / columns;
        for (int i = 0; i < columns; i++) {
            V a = circle(i * step), b = circle((i + 1) * step), f = p + a * r;
            float t = r * sinf(step * .5f), rad = t * .22f;
            tube(f, f + up * height, rad, rad * .78f, chalk, Stucco, 10);
            for (float offset : {0.f, height - .26f}) {
                cylinder(f + up * offset, rad * 1.45f, .25f, trim, Stucco, 10);
                cylinder(f + up * (offset + .09f), rad * 1.51f, .06f, gold, Brass, 10);
            }
            cylinder(f + up * .34f, rad * 1.12f, .09f, stone, Stucco, 10);
            arch(p + (a + b) * (.5f * r) + up * height, unit(b - a), t * .85f, t * .20f, rad * 1.9f, trim,
                 true);
            if (large && i % 4 == 0)
                flag(f + up * .23f, a, 3.8f, red);
        }
        cylinder(p + up * (height + r * sinf(step * .5f)), r + .41f, .37f, sand, Stucco, columns * 2);
        cylinder(p + up * (height + r * sinf(step * .5f) + .29f), r + .49f, .14f, trim, Stucco, columns * 2);
    }
    void roundwall(V p, float r, float h, int segments, bool windows) {
        cylinder(p, r, h, chalk, Stucco, segments * 2);
        for (float a : {.02f, .16f, .86f, .99f}) {
            cylinder(p + up * (a * h), r * 1.045f, .075f * h, sand, Stucco, segments * 2);
            cylinder(p + up * (a * h + .035f * h), r * 1.068f, .023f * h, trim, Stucco, segments * 2);
        }
        if (!windows)
            return;
        for (int i = 0; i < segments; i++) {
            V n = circle(tau * i / segments), axis = perp(n);
            V at = p + n * r + up * h * .5f;
            float width = r * tau * .44f / segments;
            box(at, {width, .48f * h, .075f}, ink, Glass, axis);
            box(at + up * .21f * h, {width * .66f, .19f * h, .06f}, ink, Glass, axis);
            box(at + n * .04f - up * .033f * h, {width * .51f, .32f * h, .028f},
                count(3) == 0 ? 0xffae47 : 0x42757b, count(4) == 0 ? Lamp : Glass, axis);
            box(at + n * .056f, {.04f, .49f * h, .055f}, bronze, Brass, axis);
            box(at - up * .24f * h, {width * 1.4f, .067f * h, .26f}, trim, Stucco, axis);
        }
    }
    void dome(V p, float radius, float height, Color color) {
        const int lobes = 32, steps = 12;
        cylinder(p - up * .1f, radius * 1.065f, .21, gold, Brass, 32);
        for (int j = 0; j < steps; j++) {
            auto pt = [&](int i, int k) {
                float a = k * pi * .5f / steps;
                return p + circle(tau * i / lobes) * (radius * cosf(a) * (1 - .22f * powf(sinf(a), 3))) +
                       up * height * (sinf(a) + .09f * powf(sinf(a), 14));
            };
            for (int i = 0; i < lobes; i++) {
                V a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
                quad(a, d, c, b, dye(color, .81f + .19f * j / steps), Roof);
                if (i % 4 == 0)
                    tube(a, d, .03f * radius, .029f * radius, gold, Brass, 5, false);
            }
        }
        tube(p + up * height, p + up * (height + radius * .9f), radius * .12f, .008f, bronze, Brass, 8);
        ellipsoid(p + up * (height + radius * .34f), V{.125, .165, .125} * radius, gold, Brass);
    }
    void tower(V p, float r, float height, bool cap = true, Color roof = copper) {
        roundwall(p, r, height, 12, true);
        V a = p + up * height;
        cylinder(a, r * 1.11f, .24f, trim, Stucco);
        if (cap) {
            V top = a + up * .22f;
            colonnade(top, r * .78f, r * .89f, 8);
            dome(top + up * (r * 1.19f + .41f), r * 1.13f, r * 1.15f, roof);
        } else {
            tube(a, a + up * 2.3f * r, r * 1.21f, .048f, roof, Roof, 16);
            cylinder(a, r * 1.23f, .12f, gold, Brass);
            tube(a + up * 2.14f * r, a + up * 3.02f * r, .095f, .005f, gold, Brass, 8);
        }
    }
    void cottage(V p, float w, float h, float d, V axis, Color c) {
        V n = perp(axis), a = axis * (w * .5f + .13f), b = n * (d * .5f + .13f);
        V top = p + up * h, peak = top + up * (d * .36f);
        box(p + up * (h * .5f), {w, h, d}, pick({chalk, sand, 0xffe1a4, 0xe6b37a, 0xeeceae}), Stucco, axis);
        box(top, {w + .28f, .24f, d + .28f}, umber, Timber, axis);
        for (float s : {-1.f, 1.f}) {
            quad(top - a + b * s, top + a + b * s, peak + a, peak - a, c, Roof, unit(up + n * s * .72f));
            tri(top + s * a - b, top + s * a + b, peak + s * a, stone, Stucco, axis * s);
            V f = p + up * (h * .57f) + n * s * d * .5f;
            for (int i = -1; i <= 1; i++) {
                V k = f + axis * (i * w * .27f);
                box(k, {.16f * w, .32f * h, .13f}, ink, Glass, axis);
                if (count(4) == 0)
                    box(k + n * s * .08f, {.086f * w, .245f * h, .02f}, 0xffbd65, Lamp, axis);
                box(k - up * .17f * h, {.206f * w, .12f, .26f}, sand, Stucco, axis);
                if (h > 3.8f) {
                    V o = k + n * s * .092f;
                    box(o, {.043f, .325f * h, .035f}, umber, Timber, axis);
                    box(o, {.17f * w, .045f, .047f}, umber, Timber, axis);
                    for (float e : {-1.f, 1.f}) {
                        V hinge = o + axis * e * w * .113f;
                        box(hinge, {.056f * w, .342f * h, .061f}, 0x236462, Timber, axis);
                        for (float level : {-.114f, .114f})
                            box(hinge + up * h * level + n * s * .037f, {.06f * w, .068f, .042f}, copper,
                                Timber, axis);
                    }
                }
            }
        }
        tube(peak - a, peak + a, .11f, .11f, c, Roof, 6);
        box(top + axis * .29f * w + n * .18f * d + up * .39f * d, {.44f, .74f * d, .51f}, stone, Stucco,
            axis);
        // The hill cottages have a round gable window and shaded doorway.
        if (h > 3.8f) {
            V face = -n, outward = -axis;
            float reach = w * .5f;
            V wall = p + outward * (reach + .025f);
            V o = wall + up * 2.f;
            box(wall + up * 1.08f, {1.28f, 2.16f, .135f}, 0x213f45, Timber, face);
            for (float sign : {-1.f, 1.f}) {
                box(wall + face * .701f * sign + up * 1.14f, {.16f, 2.3f, .237f}, sand, Stucco, face);
                for (float y : {.44f, 1.77f})
                    box(wall + up * y + outward * .076f + face * .449f * sign, {.365f, .09f, .06f}, gold,
                        Brass, face);
            }
            box(wall + up * .13f + outward * .36f, {1.91f, .26f, .6f}, chalk, Paving, face);
            box(o + up * .4f + outward * .34f, {2.16f, .22f, .89f}, red, Roof, face);
            V rose = wall + up * (h - .31f) + outward * .165f;
            tube(rose, rose + outward * .032f, .432f, .432f, 0xffad4d, Lamp, 12);
            hoop(rose + outward * .058f, face, up, .421f, .078f, umber, Timber, 16);
            for (V axis : {face, up})
                tube(rose + outward * .1f - axis * .412f, rose + outward * .1f + axis * .412f, .039f, .039f,
                     bronze, Brass, 6, false);
        }
    }
    void orrery() {
        V p = center;
        // Two independent bronze armillae and a rotating zodiac rail.
        V e = unit(X + .38f * Z), n = unit(simd_cross(e, up));
        hoop(p, e, up, 5.46f, .21f, bronze, Brass, 108);
        for (float r : {5.26f, 5.67f, 4.87f})
            hoop(p, e, up, r, .058f, 0xffc875, Brass, 108);
        for (int i = 0; i < 72; i++) {
            float angle = tau * i / 72;
            V u = e * cosf(angle) + up * sinf(angle);
            tube(p + u * (i % 6 == 0 ? 4.51f : 4.87f), p + u * 5.41f, .063, .046, gold, Brass, 5);
            if (i % 6 == 0)
                ellipsoid(p + u * 5.46f, V{.22, .22, .22}, gold, Brass, 8, 5);
            if (i % 18 == 0) {
                tube(p + u * 5.41f, p + u * 6.67f, .38f, .015f, gold, Brass, 6);
                ellipsoid(p + u * 5.43f + n * .22f, {.19, .19, .19}, 0xffc452, Lamp, 8, 5);
            }
        }
        hoop(p, unit(e + .2f * up), unit(n - .3f * e + 1.4f * up), 4.17f, .128f, gold, Ring, 84);
        hoop(p, unit(e - .49f * up), unit(.4f * up + n + .20f * e), 4.69f, .10f, 0xffc453, float(Ring) + .3f,
             84);
        hoop(p, e, up, 2.05f, .085f, 0xffd178, float(Ring) + .6f);
        for (int i = 0; i < 10; i++) {
            float t = i * tau / 10;
            V q = p + (unit(e + .2f * up) * cosf(t) + unit(n - .3f * e + 1.4f * up) * sinf(t)) * 4.17f;
            ellipsoid(q, V{1, 1, 1} * roll(.11f, .30f), gold, Ring);
        }
        ellipsoid(p, {1.38, 1.38, 1.38}, 0xff982e, Heart, 32, 20);
    }
    void sanctuary() {
        V a = {13, 0, -8};
        island(a, 15, 14, 7.9f, 34);
        cylinder(a, 12.5f, 7.7f, stone, Stucco, 40);
        for (float y : {3.f, 6.9f, 7.78f})
            cylinder(a + up * y, 12.79f, .32f, trim, Stucco, 40);
        for (int j = 0; j < 7; j++)
            cylinder(a + up * (8.06f + j * .21f), 9.4f - j * .37f, .215f, chalk, Paving, 40);
        V p = a + up * 9.53f;
        roundwall(p, 6.94f, 2.24f, 28, false);
        V q = p + up * 2.41f;
        colonnade(q, 6.03f, 3.58f, 20, true);
        cylinder(q, 3.1f, 4.8f, tile, Roof, 24);
        for (float y : {4.87f, 5.08f, 5.29f})
            cylinder(q + up * y, 6.8f - (y - 4.87f) * 5, .19f, trim, Stucco, 36);
        cylinder(q + up * 5.42f, 4.41f, .38f, copper, Roof, 36);
        cylinder(q + up * 5.79f, 4.55f, .12f, gold, Brass, 36);
        for (float s : {-1.f, 1.f}) {
            V d = unit(X + .38f * Z) * s;
            tube(q + d * 4.19f + up * 5.6f, center + d * 5.46f, .42f, .16f, bronze, Brass, 10);
            tube(q + d * 3.1f + up * 5.9f, center + d * 4.6f - up * 3.f, .47f, .15f, gold, Brass, 10);
        }
        orrery();
        tower({3.8, 6.1, -8}, 1.66f, 6.34f, true, 0x2f797e);
        tower({21.9, 6.5, -6.1}, 1.78f, 7.7f, true, 0x387986);
        tower({19.7, 7.6, -16.6}, 1.45f, 9.8f, false, tile);
        tower({7, 7, -16}, 1.14f, 7.9f, false, tile);
        tower({14.5, 7.9, 2.1}, 1.28f, 3.56f, true, copper);
        for (int i = 0; i < 10; i++) {
            float t = tau * i / 10;
            V d = circle(t);
            if (d.z > .31f && d.x < 0)
                continue;
            cottage(a + up * 7.98f + d * 10.2f, 3.7f, roll(2.1f, 3.3f), 2.6f, perp(d),
                    pick({tile, copper, red}));
        }
    }
    void cypress(V p, float h) {
        float r = roll(.065, .12) * h;
        Color c = pick({0x314e35, 0x456332, 0x255745, 0x294537, 0x476033});
        tube(p, p + up * .28f * h, .24f * r, .11f * r, umber, Timber, 5, false);
        for (int i = 0; i < 3; i++) {
            float scale = 1 - i * .21f;
            V crown = p + up * ((.39f + i * .19f) * h) + X * roll(-.17, .17) * r;
            ellipsoid(crown, V{r * scale, .28f * h, r * scale}, dye(c, .8f + i * .17f), Leaf, 7, 5, .21f);
            if (p.z < 25)
                continue;
            // Clusters of upward needles along the near path.
            for (int j = 0; j < 155; j++) {
                float y = hash(i, j) * 1.85f - .91f;
                V dir = circle(j * 2.413f + i * 1.52f);
                V a = crown + up * y * h * .28f +
                      dir * r * scale * sqrtf(1 - y * y) * (.79f + .27f * hash(j, i));
                V e = perp(dir) * r * .173f;
                V tip = a + up * (.164f + .231f * hash(j + 40, i + 7)) + dir * r * scale * .25f;
                tri(a - e, a + e, tip, dye(c, .91f + .6f * hash(j + 23, i)), Leaf, unit(dir + up * .48f));
            }
        }
    }
    void pine(V p, float h, bool fiery = false, bool near = false) {
        Color color = fiery ? pick({0xed5421, 0xe24925, 0xe88623, 0xff9d27})
                            : pick({0x457031, 0x71892f, 0x4b7534, 0x2e6944});
        V lean = circle(roll(0, tau)) * h * roll(.06f, .22f);
        V a = p + up * (h * .37f) + lean * .27f, b = p + up * (h * .65f) + lean * .36f - X * .06f * h,
          top = p + up * h + lean;
        tube(p, a, .09f * h, .052f * h, 0x593c36, Timber, 7, false);
        tube(a, b, .057f * h, .033f * h, umber, Timber, 7, false);
        tube(b, top, .036f * h, .012f * h, umber, Timber, 6, false);
        int clumps = near ? 14 : 7;
        for (int i = 0; i < clumps; i++) {
            float t = float(i) / (clumps - 1);
            V d = circle(float(i) * 2.4f);
            V branch = p + up * h * (.5f + .45f * t) + lean * (.35f + .65f * t) + d * h * (.41f - .26f * t);
            V origin = i < clumps / 2 ? a : b;
            V elbow = origin + (branch - origin) * .64f - up * .072f * h;
            tube(origin, elbow, .03f * h, .018f * h, umber, Timber, 5, false);
            tube(elbow, branch, .018f * h, .009f * h, umber, Timber, 4, false);
            float r = h * roll(.17f, .31f) * (1 - t * .3f);
            for (int j = 0; j < (near ? 7 : 2); j++) {
                V at = branch + circle(j * 2.4f) * (r * roll(.18, .84)) + up * roll(-.15f, .21f) * r;
                float s = r * (j == 0 ? 1.f : roll(.36f, .89f));
                Color c = dye(color, roll(.72f, 1.12f) * (.8f + t * .36f));
                ellipsoid(at, V{1, fiery ? .69f : .48f, .92f} * s, c, Leaf, near ? 9 : 6, near ? 5 : 4, .27f);
                if (!near)
                    continue;
                for (int k = 0; k < 35; k++) {
                    V m = circle(roll(0, tau));
                    float y = roll(-.75, 1);
                    V dir = m * sqrtf(1 - y * y) + up * y;
                    V v = at + dir * V{1, fiery ? .69f : .48f, .92f} * s * roll(.88, 1.14);
                    float sz = roll(.036, .14) * s;
                    V e = circle(roll(0, tau)) * sz, f = up * sz;
                    tri(v - e, v + e, v + f, dye(c, roll(.92f, 1.46f)), Leaf, dir);
                }
            }
        }
    }
    float terrace(float x, float z) {
        float path = smooth(1.82f, 3.6f, fabsf(x + 9.8f + (z - 34) * .45f));
        float slope = smooth(34, 47, z) * 2.05f;
        float overlook = 2.84f * smooth(-15, -23, x) * smooth(29, 35.9f, z);
        return 8.03f + slope +
               path * (overlook + .47f * sinf(x * .7f + z * .27f) + (fbm(x * .44f, z * .44f) - .44f) * 1.14f);
    }
    float terraceEdge(float x, float z) {
        return z - 34.f + 1.6f * sinf(x * .54f) - 2.8f * noise(.34f * x, .34f * z) +
               4.f * smooth(-11, -24, x);
    }
    void promontory() {
        for (int i = 0; i < 35; i++) {
            float x = -33 + i * 1.05f;
            float z = 34.f - 1.6f * sinf(x * .54f) + .8f - 4.f * smooth(-11, -24, x);
            if (x > -15.f && x < -4.6f)
                continue;
            if (x < -15.f && x > -29.f)
                z += .8f;
            crag(V{x, -1, z}, {roll(1.6f, 4.3f), roll(7.2f, 10.2f), roll(1.8f, 3.3f)}, roll(0, tau), 0x6e5544,
                 true);
        }
        const int n = 144;
        for (int j = 0; j <= n; j++)
            for (int i = 0; i <= n; i++) {
                float x = -34 + i * .27f, z = 26 + j * .27f;
                float edge = terraceEdge(x, z);
                float bank = min(min(x + 32, 2.9f - x), 62.f - z) + 1.6f * sinf(z * .44f + x * .66f) +
                             .87f * noise(z * .31f, x * .27f);
                V v = {x, terrace(x, z) - 15 * (1 - smooth(-.72f, 1.3f, min(edge, bank))), z};
                V normal = unit(V{terrace(x - .2f, z) - terrace(x + .2f, z), .4f,
                                  terrace(x, z - .2f) - terrace(x, z + .2f)});
                Color c = mix(0x557326, 0xc4a942, noise(x * .64f, z * .64f));
                auto k = vertex(v, normal, c, Earth);
                if (j && i) {
                    face(k - n - 2, k - n - 1, k);
                    face(k - n - 2, k, k - 1);
                }
            }
        V trail = unit(V{-.45, 0, 1});
        for (int i = 0; i < 32; i++) {
            float z = 33.96f + i * .67f;
            float x = -9.8f - (z - 34) * .45f;
            V p = {x, 8.04f + min(2.15f, .12f * i), z};
            box(p - up * 1.7f, {4.71f, 3.63f, .755f}, sand, Stucco, perp(trail));
            for (int j = -3; j <= 3; j++) {
                box(p + perp(trail) * (.67f * j), {.665f, .39f, .73f}, dye(stone, roll(.90, 1.11)), Paving,
                    perp(trail));
            }
        }
    }
    void meadow() {
        for (int i = 0; i < 18500; i++) {
            float x = roll(-32, 1), z = roll(28.5, 48);
            float edge = terraceEdge(x, z);
            if (edge < 1.1f || fabsf(x + 9.8f + (z - 34) * .45f) < 2.22f)
                continue;
            V pos = {x, terrace(x, z) - .05f, z};
            float cluster = noise(x * 1.13f, z * 1.13f);
            float sz = roll(.16f, .48f) * (.72f + cluster * .83f);
            Color c = mix(0x719534, 0xf2c773, powf(cluster, 2));
            c = dye(c, roll(.78f, 1.24f));
            for (int j = 0; j < 5; j++) {
                V dir = circle(roll(0, tau)), a = pos + dir * roll(0, .12);
                V b = a + dir * sz * .64f + up * sz * roll(.49f, 1.35f);
                V h = perp(dir) * sz * .067f;
                V normal = unit(up * .76f + dir);
                auto k = vertex(a - h, normal, dye(c, .53), Grass);
                vertex(a + h, normal, dye(c, .53), Grass);
                vertex(b, normal, dye(c, 1.16f), float(Grass) + .95f);
                face(k, k + 1, k + 2);
            }
            if (count(9) != 0)
                continue;
            Color petal = cluster < .44f ? 0xff5a1f : cluster < .63f ? 0xffdf82 : 0xfff4ea;
            V tip = pos + up * (sz + roll(.07f, .26f));
            float r = roll(.032, .08);
            tri(pos - X * .012f, pos + X * .012f, tip, 0x7d8737, Grass, up);
            for (int j = 0; j < 5; j++) {
                V e = circle(j * tau / 5), a = tip + e * r + up * .46f * r;
                tri(tip, a + perp(e) * r * .6f, a - perp(e) * r * .6f, dye(petal, roll(.88, 1.14)),
                    float(Flower) + .98f, unit(up + e * .46f));
            }
        }
    }
    void ship(unsigned index, float s, bool crimson) {
        F keel = moorings[index];
        float angle = keel.w;
        V origin = {keel.x, keel.y, keel.z};
        const size_t start = mesh->vertices.size();
        V d = circle(angle), n = perp(d);
        auto at = [&](float x, float y, float z) { return origin + s * (x * d + y * up + z * n); };
        V a = at(.27, .59, 0), b = at(.27, 6.1, 0);
        tube(a, b, .064f * s, .045f * s, umber, Timber, 6);
        tube(at(-2.32, 1.1, 0), at(.37, 1.3, 0), .052f * s, .04f * s, bronze, Timber, 6);
        for (float sign : {1.f, -1.f}) {
            for (int i = 0; i < 16; i++) {
                auto hull = [&](float u, float y) {
                    return at(u * 3, -.31f + y * (1.04f + .42f * u * u),
                              .84f * sign * (1 - u * u) * (.49f + .51f * y));
                };
                float u = -1 + i / 8.f;
                for (int j = 0; j < 7; j++) {
                    float y = j / 7.f, top = (j + 1) / 7.f;
                    Color paint = j == 5 ? gold : j == 6 ? 0x76381f : j % 2 ? 0x632e27 : umber;
                    quad(hull(u, y), hull(u + .125f, y), hull(u + .125f, top), hull(u, top), paint, Timber,
                         unit(sign * n + d * u * .6f));
                }
                V p = hull(u, 1), q = hull(u + .125f, 1);
                quad(p, q, at((u + .125f) * 3, .71, 0), at(u * 3, .71, 0), 0x975734, Timber, up);
                tube(p, q, s * .041f, s * .041f, stone, Timber, 4, false);
                if (i % 2 == 1) {
                    tube(p, p + up * s * .23f, s * .027f, s * .027f, bronze, Timber, 5);
                    V k = p - sign * n * s * .125f;
                    if (i % 4 == 1)
                        ellipsoid(k + up * .107f * s, V{.092, .123, .092} * s, 0xffb146, Lamp, 5, 2);
                }
                tube(p + up * s * .185f, q + up * s * .185f, s * .013f, s * .013f, gold, Timber, 4, false);
            }
            tube(at(.27, 5.81, 0), at(sign * 2.93f, 1.1, 0), .012f * s, .009f * s, stone, Timber, 4, false);
            auto sail = [&](float u, float v) {
                float slope = sign > 0 ? .85f : 1.f;
                return at(.27f + sign * (.10f + (1 - v) * u * 2.55f),
                          1.28f + .13f * u + v * slope * 4.45f - .06f * u,
                          (.36f * sinf(pi * u) + .10f * u) * (1 - v));
            };
            for (int j = 0; j < 10; j++)
                for (int i = 0; i < 9; i++) {
                    float u = i / 9.f, v = j / 10.f;
                    Color c = sign > 0 ? chalk : (crimson ? 0xd94123 : 0xf3c991);
                    if (j == 1 && sign < 0)
                        c = 0xffc96e;
                    quad(sail(u, v), sail(u + .1112f, v), sail(u + .1112f, v + .10f), sail(u, v + .10f),
                         dye(c, roll(.96f, 1.04f)), Sail, unit(n + d * (sign * (.5f - u) * .76f)));
                }
        }
        tri(b, b - up * .34f * s, b + X * 1.12f * s - up * .25f * s, red, float(Pennant) + .4f, Z);
        for (int i = 0; i < 8; i++) {
            V t = at(-1.65 + .48 * i, .83, 0);
            box(t, V{.31, .075, 1.24f - .075f * abs(i - 4)} * s, 0xb26c37, Timber, d);
        }
        for (size_t i = start; i < mesh->vertices.size(); i++)
            mesh->vertices[i].color |= (index + 1) << 24;
    }
    void shrub(V p, float radius, Color c, bool full = false) {
        int count = full ? 14 : 5;
        for (int j = 0; j < count; j++) {
            V d = circle(roll(0, tau));
            V q = p + (d * roll(.1f, .86f) + up * roll(.07f, .36f)) * radius;
            float r = radius * roll(.22f, .53f);
            ellipsoid(q, V{1, .86, 1} * r, dye(c, roll(.81f, 1.17f)), Leaf, 5, 3, .31f);
            for (int k = 0; k < (full ? 26 : 7); k++) {
                V dir = circle(roll(0, tau));
                V n = unit(dir + up * roll(-.16f, 1.46f));
                V a = q + n * r * .67f;
                float w = roll(.09f, .26f) * r;
                tri(a + perp(dir) * w, a - perp(dir) * w, a + n * r * roll(.31f, .93f),
                    dye(c, roll(.93f, 1.45f)), Leaf, n);
            }
        }
    }
    void vine(V start, float h, float spread, V outward) {
        V side = perp(outward);
        int stems = 3 + count(4);
        for (int i = 0; i < stems; i++) {
            float length = roll(.37f, 1.21f) * h;
            float shift = roll(-1, 1) * spread;
            V a = start + side * shift + outward * roll(.03f, .16f);
            Color leaf = pick({0x456533, 0x617035, 0x55732c, 0x9c8627, 0x377253});
            for (float d = 0; d < length; d += .12f) {
                float sz = roll(.08f, .26f) * (1 - .6f * d / length);
                V p = a - up * d + side * .067f * sinf(d * 7);
                V b = p + side * roll(-.11f, .11f) + outward * roll(-.06f, .08f);
                for (float s : {-1.f, 1.f}) {
                    V k = b + side * s * sz - up * sz * .64f;
                    V n = unit(outward + side * s * roll(.1f, .62f) + up * roll(.28f, 1.1f));
                    quad(p, b - up * sz, k - up * sz, k + up * sz * .6f, dye(leaf, roll(.63f, 1.3f)), Leaf,
                         n);
                    if (count(18) == 0)
                        tri(k - side * .06f, k + side * .066f, k + up * .11f, 0xe95335, Flower, up);
                }
            }
        }
    }
    // Scatter on the finished rock faces instead of floating above an estimated height.
    void colonize(const Mesh& terrain) {
        auto point = [&](size_t i) {
            const auto& v = terrain.vertices[terrain.indices[i]];
            return V{v.x, v.y, v.z};
        };
        for (size_t i = 0; i < terrain.indices.size(); i += 3) {
            auto a = point(i), b = point(i + 1), c = point(i + 2);
            auto vertex = terrain.vertices[terrain.indices[i]];
            if (vertex.material != float(Rock))
                continue;
            V p = (a + b + c) / 3.f;
            if (p.y < .1f || p.y > 18 || p.z > 32 || p.z < -42 || fabsf(p.x) > 49 ||
                p.x * p.x + p.z * p.z > 2350)
                continue;
            V n = {vertex.nx, vertex.ny, vertex.nz};
            float area = .5f * simd_length(simd_cross(a - b, b - c));
            if (area < .075f || area > 54)
                continue;
            if (n.y > .42f && roll() < min(.49f, area * .28f)) {
                float r = roll(.31, 1.26);
                shrub(p, r, pick({0x717c24, 0x2e674b, 0x526d26, 0x718831, 0x95592e}));
                if (r > .76f && p.y > 1.3f && n.y < .87)
                    vine(p, roll(.7f, 3.27f), r * .77f, unit(n - up * n.y));
            } else if (n.y < .28f && area > .43f && roll() < .48f) {
                Color hue = pick({0x827375, 0x6b6469, 0x585062, 0x996f54, 0x51454f});
                float r = roll(.22f, .58f) * sqrtf(area);
                float h = min(p.y + 1, r * roll(1.11f, 2.07f));
                crag(p - up * h * .81f, {r * .7f, h, r * .87f}, roll(0, tau), hue, count(5) == 0, 5);
            }
        }
    }
    void pier(V p, float length, V axis) {
        V n = perp(axis);
        for (float a = 0; a < length; a += .34f) {
            box(p + axis * a, {.332f, .13f, 1.9f}, dye(0xa56437, roll(.78f, 1.1f)), Timber, axis);
        }
        for (float j : {-1.f, 1.f}) {
            V q = p + n * .78f * j;
            box(q + axis * length * .5f - up * .15f, {length, .24f, .24f}, umber, Timber, axis);
            for (float a = 0; a <= length; a += 1.7f) {
                V c = q + axis * a;
                tube(c - up * 1.74f, c + up * .42f, .14f, .105f, 0x87523a, Timber, 8);
                for (int i = 0; i < 3; i++)
                    cylinder(c + up * (.22f + i * .042f), .125f, .039f, stone, Timber, 8);
            }
        }
    }
    void harbor() {
        pier({-25, .68, 2.3}, 9, unit(V{.14, 0, 1}));
        pier({-29, .68, 7.42}, 5.31f, X);
        pier({2, .68, 2.3}, 11.3f, unit(V{.94, 0, .39}));
        for (int i = 0; i < 11; i++) {
            float x = roll(-27, -23), y = roll(6.72f, 8.4f), z = roll(-7, .5f);
            if (i % 3 == 0)
                cypress({x, y, z}, roll(2.7f, 5.4f));
            else
                shrub({x, y, z}, roll(.76f, 1.72f), i % 2 ? 0x6b7d1d : 0xb2411e);
        }
    }
    void decorations() {
        V origin = {13, 0, -8};
        for (int i = 0; i < 20; i++) {
            float a = tau * (i + .5f) / 20;
            V n = circle(a), p = origin + n * 3.09f + up * 11.95f;
            V left = perp(n);
            box(p + up * 1.82f, {.078f, 3.83f, .23f}, gold, Brass, left);
            V m = p + up * 2.06f + n * .07f;
            hoop(m, left, up, .295f, .042f, 0xe38e42, Brass, 12, 4);
            ellipsoid(m + n * .05f, {.135f, .57f, .135f}, 0xff9a39, Lamp, 8, 6);
            V r = origin + n * 6.82f + up * 10.92f;
            box(r, {.35f, 2.2f, .34f}, stone, Stucco, left);
            if (i % 2 == 0)
                hoop(r + n * .22f, left, up, .26f, .047f, gold, Brass, 14, 4);
            if (i % 2 != 0) {
                lantern(origin + n * 6.4f + up * 17.10f, 1.1f);
                cylinder(origin + n * 6.4f + up * 16.71f, .28f, .54f, copper, Roof, 8);
            }
        }
        for (int i = 0; i < 36; i++) {
            float t = tau * i / 36;
            V n = circle(t), p = origin + n * 12.35f;
            if (n.z > .29f && n.x < -.04f)
                continue;
            V a = p + up * 7.98f;
            if (i % 2 == 0)
                lantern(a, .62f);
            if (i % 4 == 1) {
                shrub(a, .89f, pick({0x67842e, 0xc34d27, 0x527332}));
                vine(a + n * .42f, 2.28f, .81f, n);
            }
            box(p + up * 5.85f, {.52f, 4.31f, .59f}, sand, Stucco, perp(n));
        }
        for (int j = 0; j < 5; j++) {
            V a = V{-10, 8.23, 34}, axis = unit(V{16, 0, -33}), n = perp(axis);
            float step = simd_length(V{16, 0, -33}) / 5;
            for (float sign : {-1.f, 1.f}) {
                V post = a + axis * (j * step) + n * sign * 2.45f;
                V medallion = post - up * 2.09f + n * sign * .421f;
                hoop(medallion, axis, up, .29f, .052f, gold, Brass, 16, 4);
                ellipsoid(medallion, {.135f, .26f, .135f}, bronze, Brass, 8, 6);
                for (int k = 0; k < 4; k++) {
                    float v = (.5f + k) * step / 4;
                    box(post + axis * v + up * .243f + n * sign * .16f, {1.28f, .25f, .047f}, 0xc28856,
                        Stucco, axis);
                    box(post + axis * v + up * .243f + n * sign * .189f, {1.21f, .17f, .041f}, sand, Stucco,
                        axis);
                }
                if ((j + int(sign)) % 2 == 0)
                    vine(post + axis * .5f + n * sign * .24f, .96f, .38f, sign * n);
            }
        }
    }
    void celestialGate() {
        // Gold and lapis on a limestone portal at the top of the causeway.
        V n = unit(V{-5.17, 0, 5.49}), e = perp(n);
        V p = V{13, 9.53, -8} + n * 7.45f;
        box(p - up * .13f + n * .27f, {4.21f, .28f, 1.1f}, stone, Paving, e);
        for (int i = 0; i < 6; i++) {
            V step = p + n * (.94f + i * .303f) - up * (.41f + i * .206f);
            box(step, {2.88f, .416f, .332f}, sand, Stucco, e);
            box(step + up * .184f, {2.92f, .055f, .348f}, chalk, Paving, e);
        }
        V q = p + up * 1.61f;
        box(p + up * .81f, {3.04f, 1.62f, .59f}, 0x123544, Roof, e);
        for (float s : {-1.f, 1.f}) {
            V foot = p + e * (s * 1.61f) + n * .18f;
            box(foot + up * .86f, {.54f, 1.72f, .64f}, sand, Stucco, e);
            cylinder(foot + n * .31f, .128f, 1.7f, 0x398c84, Roof, 10);
            for (float y : {0.f, 1.47f}) {
                box(foot + up * (y + .1f), {.68f, .21f, .88f}, chalk, Stucco, e);
                box(foot + up * (y + .145f), {.69f, .038f, .89f}, gold, Brass, e);
            }
            V a = foot + n * .99f - up * .62f;
            box(a, {.52f, .82f, .64f}, sand, Stucco, e);
            lantern(a + up * .4f, .92f);
        }
        tube(q - n * .27f, q + n * .3f, 1.48f, 1.48f, 0x124350, Roof, 36);
        arch(q + n * .18f, e, 1.39f, .36f, .57f, chalk);
        q += n * .34f;
        for (float r : {.69f, 1.1f, 1.25f, 1.38f})
            hoop(q, e, up, r, .033f, gold, Brass, 48);
        for (int i = 0; i < 32; i++) {
            V u = e * cosf(i * tau / 32) + up * sinf(i * tau / 32);
            tube(q + u * 1.11f, q + u * 1.26f, .021f, .033f, bronze, Brass, 4);
            if (i % 4 == 0) {
                V side = unit(simd_cross(u, n));
                V a = q + n * .02f, b = a + u * (i % 8 == 0 ? 1.07f : .76f);
                for (float s : {-1.f, 1.f})
                    tri(a, b, a + u * .41f + s * side * .15f, s > 0 ? gold : stone, Brass,
                        unit(n + side * .64f * s));
            }
        }
        ellipsoid(q + n * .17f, {.25, .25, .25}, 0x7bcfff, Lamp, 12, 8);
        for (float s : {-1.f, 1.f}) {
            V k = p + e * (s * 2.74f) - n * .89f + up * 2.55f;
            vine(k, 2.47f, .74f, n);
            shrub(k, .62f, 0xb52437);
        }
    }
    void headland() {
        // The hill continues behind the initial camera. The winding flagstone
        // path arrives at a small lighthouse and houses on the return coast.
        V p = lighthouse;
        cylinder(p - up * 1.35f, 4.9f, 1.35f, sand, Stucco, 32);
        cylinder(p, 5.01f, .117f, trim, Paving, 32);
        tower(p, 2.56f, 11.4f, true, red);
        cylinder(p + up * (beaconHeight - .83f), 1.34f, 1.66f, 0xffcb62, Lamp);
        V n = unit(V{.45, 0, -1}), side = perp(n);
        V entry = p + n * 2.79f + up * .12f;
        box(entry + up * 1.05f, {1.46f, 2.1f, .18f}, ink, Roof, side);
        tube(entry + up * 2, entry + up * 2 + n * .13f, .74f, .74f, ink, Roof, 18);
        arch(entry + up * 2, side, .72f, .22f, .36f, sand);
        // Oak slats, brass strapping and the lit porthole sit proud of
        // the circular plinth, even across the full width of the door.
        for (int i = -3; i <= 3; i++) {
            float u = i * .197f, h = 2.0f + sqrtf(.67f * .67f - u * u);
            box(entry + n * .137f + side * u + up * h * .5f, {.19f, h, .05f}, i % 2 ? 0x205257 : 0x245861,
                Timber, side);
        }
        for (float y : {.18f, 1.37f})
            box(entry + up * y + n * .174f, {1.39f, .069f, .044f}, bronze, Brass, side);
        V window = entry + up * 2.01f + n * .18f;
        tube(window, window + n * .05f, .36f, .36f, 0xffad51, Lamp, 24);
        hoop(window + n * .063f, side, up, .374f, .054f, gold, Brass, 24, 6);
        for (V v : {side, up})
            tube(window + n * .07f - v * .39f, window + n * .07f + v * .39f, .022f, .022f, umber, Brass, 6,
                 false);
        hoop(entry + up * .95f + side * .45f + n * .204f, side, up, .073f, .021f, gold, Brass, 12, 5);
        for (float s : {-1.f, 1.f}) {
            cylinder(entry + side * .84f * s, .145f, 2, sand, Stucco, 10);
            lantern(entry + side * 1.25f * s, .91f);
        }
        for (int i = 0; i < 20; i++) {
            V d = circle(tau * i / 20);
            if (simd_dot(n, d) > .86f)
                continue;
            cylinder(p + d * 4.83f, .115f, .99f, stone, Stucco, 6);
            if (i % 3 == 0)
                lantern(p + d * 4.83f + up, .54f);
        }
        cottage({-9, 8.69, 51}, 4.93f, 4.55f, 4.8f, n, red);
        cottage({-3.3, 8.88, 48}, 4.81f, 4.23f, 4.6f, n, tile);
        cottage({-25.4, 10.42, 48.7}, 3.88f, 4.f, 4.44f, side, red);
        for (int i = 0; i < 22; i++) {
            float x = roll(-28, -.6f), z = roll(42.9, 58.6);
            if (fabsf(x + 9.8f + (z - 34) * .45f) < 3.44f)
                continue;
            V a = {x, terrace(x, z) - .57f, z};
            if (i % 4 == 0)
                pine(a, roll(4, 7), i % 8 != 0, true);
            else
                cypress(a, roll(3, 7));
        }
        for (int i = 1; i < 8; i++)
            for (float s : {-1.f, 1.f}) {
                V q = V{-9.8f, 8.22f + min(2.15f, .12f * i * 4), 33.96f} - n * (i * 2.94f) + s * side * 2.31f;
                cylinder(q - up * 1.72f, .29f, 1.72f, stone, Stucco, 8);
                if (i % 2)
                    lantern(q, .77f);
                shrub(q + side * s * .72f, .79f, i % 3 ? 0x577629 : 0xdf3628);
            }
        for (int i = 0; i < 40; i++) {
            float z = roll(31, 60), x = i % 2 ? 2.f : -31.f;
            if (i >= 30) {
                x = roll(-29, 1);
                z = 61;
            }
            crag({x, -2, z}, {roll(1.6, 3.8), roll(6.5, 11.7), roll(1.7, 3.9)}, roll(0, tau), 0x78645f, true);
        }
    }
    void villageLights() {
        // Catenary strings across the harbormaster's stair. Add these last
        // so their details do not change the terrain's deterministic layout.
        auto lights = [&](V a, V b, float sag, int count) {
            V past = a;
            for (int i = 1; i <= count; i++) {
                float u = float(i) / count;
                V at = a + u * (b - a) - up * sag * (1.f - coshf((u - .5f) * 2.f) / coshf(1.f));
                tube(past, at, .012f, .012f, ink, Timber, 4, false);
                if (i < count && i % 2 == 0) {
                    V base = at - up * .207f;
                    tube(base, at, .016f, .013f, bronze, Brass, 4, false);
                    cylinder(base, .081f, .064f, bronze, Brass, 6);
                    ellipsoid(base - up * .102f, {.089f, .15f, .089f}, 0xffba61, Lamp, 6, 4);
                }
                past = at;
            }
        };
        lights(V{-23.92, 15.13, 47.64}, V{-10.42, 14.25, 49.38}, 4.35f, 28);
        lights(V{-10.42, 14.25, 49.38}, lighthouse + up * 8.14f, 5.2f, 26);
        V n = unit(V{.45, 0, -1}), side = perp(n);
        for (float sign : {-1.f, 1.f}) {
            V p = V{-25.4, 10.42, 48.7} + n * 2.03f + side * sign * 1.34f;
            vine(p + up * 3.9f, 2.5f, .48f, n);
            shrub(p, .79f, 0xc33928, true);
            V t = V{-9, 8.69, 51} - side * 2.45f + n * sign * 1.31f;
            vine(t + up * 4.51f, 2.78f, .61f, -side);
            shrub(t, .91f, 0x7c8f2d, true);
        }
        for (int k = 0; k < 8; k++) {
            V q = lighthouse + circle(-2.64f + k * .39f) * 2.7f;
            if (simd_dot(n, q - lighthouse) < 2.26f)
                vine(q + up * 10.52f, 2.7f, .47f, unit(q - lighthouse));
        }
    }
    void fireflies() {
        // Small camera-facing lights. Seed, phase and base position stay
        // coherent between the view and the mirrored camera.
        for (int j = 0; j < 440; j++) {
            V a;
            if (j < 94)
                a = V{-18, 12, 36} + V{roll(-5, 5), roll(-.88f, .68f), roll(-5, 1)};
            else if (j < 257)
                a = V{-10, 10.1f, 34} + unit(V{16, 0, -33}) * roll(0, 39) +
                    V{roll(-3.8, 3.8), roll(-1.3, 3.1), 0};
            else if (j < 360)
                a = V{13, 14, -8} + circle(roll(0, tau)) * roll(4, 11) + up * roll(-4, 11);
            else
                a = V{roll(-22, -5), roll(.15, 2.6), roll(-14, 19)};
            float phase = float(Mote) + roll(.13, .96);
            Color c = pick({0xffc354, 0xfeab3b, 0x79facc});
            auto start = vertex(a, {-1, 0, 0}, c, phase);
            vertex(a, {0, 1, 0}, c, phase);
            vertex(a, {1, 0, 0}, c, phase);
            vertex(a, {0, -1, 0}, c, phase);
            face(start, start + 1, start + 2);
            face(start, start + 2, start + 3);
        }
    }
    void flock() {
        for (int i = 0; i < 32; i++) {
            float size = roll(.18, .46);
            V a = {roll(-29, 7), roll(10, 21), roll(-26, 19)};
            // The same phase at every shared edge keeps the wing connected.
            auto wing = [&](V pos, float bend, Color color) {
                return vertex(a + pos * size, up, color, float(Bird) + (float(i) + .76f * bend) / 50.f);
            };
            for (float sign : {-1.f, 1.f}) {
                uint32_t inner = wing(V{-.22, 0, 0}, 0, 0xfffaea);
                wing(V{.37, 0, 0}, 0, 0xfff5de);
                wing(V{-.17, .31f, sign * .58f}, .45f, 0xfff4dc);
                wing(V{.21, .33f, sign * .69f}, .49f, 0xf7e1be);
                wing(V{.54, .23f, sign * 1.23f}, 1, 0x31324c);
                face(inner, inner + 1, inner + 2);
                face(inner + 2, inner + 1, inner + 3);
                face(inner + 2, inner + 3, inner + 4);
                tri(a - X * size * .42f, a + Z * sign * .141f * size, a + size * V{.58f, .04f, .15f * sign},
                    0xf9e7ce, float(Bird) + float(i) / 50, up);
            }
        }
    }
};
} // namespace
bool Mesh::solid(uint32_t i) const {
    switch (int(vertices[i].material)) {
    case Rock:
    case Earth:
    case Stucco:
    case Roof:
    case Timber:
    case Paving:
    case Glass:
        return true;
    default:
        return false;
    }
}
World::World() {
    Builder b(land);
    for (int row = 0; row < 3; row++) {
        int num = 18 + row * 8;
        for (int i = 0; i < num; i++) {
            float angle = tau * (i + .23f * row) / num;
            V c = circle(angle);
            float r = 220 - row * 53;
            float h = b.roll(26, 68) * (1 - .29f * row);
            if (c.z < -.60f && c.x < .15f && c.x > -.6f)
                h *= .31f;
            if (c.z < -.55f && c.x > .15f && c.x < .77f)
                h *= .56f;
            b.mountain(c * r, b.roll(26, 60), h, 43 - row * 5);
        }
    }
    for (int i = 0; i < 26; i++) {
        V c = circle(i * tau / 26);
        if (c.z < -.4f && c.x > -.48f && c.x < .04f)
            continue;
        float s = b.roll(4, 12);
        V p = c * b.roll(60, 83);
        b.island(p, s, s * .86f, b.roll(3, 17), 8);
    }
    b.promontory();
    b.island({-32, 0, -4}, 10, 10, 10, 24);
    b.island({-43, 0, 14}, 8, 12, 14, 20);
    b.island({43, 0, -4}, 11, 13, 14, 26);
    b.island({37, 0, 29}, 7, 8, 6, 16);
    b.island({-17, 0, -31}, 6, 5, 3, 11);
    b.island({-13, 0, 3}, 2.7, 2.9, 1.4, 10);
    b.island({25, 0, 12}, 3.7, 3, 2.5, 10);
    b.sanctuary();
    b.causeway({-10, 8.23, 34}, {6, 8.23, 1}, 5.2f, 5, true);
    b.causeway({23, 10, -11}, {45, 10, -11}, 3, 3, false);
    b.causeway({-56, 9, -19}, {-32, 9, -7}, 2.7f, 4, false);
    b.tower({-33, 8, -6}, 1.4f, 6.3f, false, tile);
    b.tower({43, 12, -5}, 2.22f, 6, true, copper);
    b.tower({-40, 10, 16}, 1.42f, 7, false, red);
    for (int i = 0; i < 6; i++)
        b.cottage(V{-31, 8, -5} + circle(tau * i / 6) * 4, 3.2f, b.roll(1.7f, 3.2f), 2.6f,
                  circle(i * tau / 6), b.pick({0x924135, red, 0x7f3c31}));
    b.mesh = &garden;
    for (int i = 0; i < 46; i++) {
        float t = tau * i / 46;
        V pos = V{13, 7.6, -8} + circle(t) * b.roll(10.7, 12.3);
        if (pos.x < 9 && pos.z > -.3f)
            continue;
        if (i % 4 == 0)
            b.pine(pos, b.roll(2.f, 4.4f), i % 8 == 0);
        else
            b.cypress(pos, b.roll(2.2, 5.6));
    }
    for (int i = 0; i < 32; i++) {
        V p = V{-32, 8, -4} + circle(i * 2.4f) * b.roll(4.8, 7.2);
        if (i % 5)
            b.cypress(p, b.roll(1.4, 3.8));
        else
            b.pine(p, b.roll(2, 4.6), i % 3 == 0);
    }
    for (int i = 0; i < 12; i++) {
        float u = b.roll(-8, 0), v = b.roll(36, 43);
        b.cypress({u, b.terrace(u, v) - .5f, v}, b.roll(3, 6));
    }
    b.mesh = &details;
    b.pine({-28.4, 10, 34.5}, 6.9f, true, true);
    b.pine({-.7, 8.6, 38.1}, 6.4f, false, true);
    b.meadow();
    b.mesh = &garden;
    b.colonize(land);
    b.decorations();
    b.harbor();
    b.mesh = &moving;
    b.ship(0, 1.03f, true);
    b.ship(1, .99f, true);
    b.ship(2, .51f, true);
    b.ship(3, .7f, false);
    b.flock();
    b.fireflies();
    b.mesh = &land;
    b.headland();
    b.celestialGate();
    b.mesh = &garden;
    b.villageLights();
}
} // namespace solstice
