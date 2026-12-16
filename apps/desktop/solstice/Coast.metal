#include <metal_stdlib>
using namespace metal;

// All lighting, fog, reflections and bloom use scene-linear HDR. Only the final
// pass maps to the SDR color space shared with the canvas.
struct Frame {
    float4 eyeTime, side, up, forward, sun, lens, anchor, beacon;
    float4 boats[4];
};
struct Vertex {
    packed_float3 position;
    float material;
    packed_float3 normal;
    uint tint;
};
struct Varying {
    float4 position [[position]];
    float3 world;
    half3 normal;
    half3 albedo;
    uint kind [[flat]];
    half2 fabric;
};
struct Screen {
    float4 position [[position]];
    float2 uv;
};
constexpr sampler filterLinear(coord::normalized, address::clamp_to_edge, filter::linear);
constexpr sampler repeatLinear(coord::normalized, address::repeat, filter::linear, mip_filter::linear);
constexpr sampler shadowSampler(coord::normalized, address::clamp_to_edge, filter::linear,
                                compare_func::less_equal);
constant float3 noon = float3(1, .684, .324);
constant float3 skyLight = float3(.46, .69, 1.04);
constant float3 haze = float3(.292, .495, .75);

float seed(float3 p) {
    p = fract(p * .1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}
float noise3(float3 p) {
    float3 a = floor(p), f = fract(p);
    f = f * f * (3 - 2 * f);
    float u = mix(mix(seed(a), seed(a + float3(1, 0, 0)), f.x),
                  mix(seed(a + float3(0, 1, 0)), seed(a + float3(1, 1, 0)), f.x), f.y);
    float v = mix(mix(seed(a + float3(0, 0, 1)), seed(a + float3(1, 0, 1)), f.x),
                  mix(seed(a + float3(0, 1, 1)), seed(a + 1), f.x), f.y);
    return mix(u, v, f.z);
}
float billows(float3 x) {
    return noise3(x) * .55 + noise3(x * 2.07 + 13) * .26 + noise3(x * 4.2 + 24) * .122 +
           noise3(x * 8.43 + 61) * .061 + noise3(x * 16.93 + 31) * .031;
}
float weather(float3 p) {
    float h = (p.y - 1.1) * .78;
    float shape = smoothstep(0., .19, h) * (1 - smoothstep(.25, 1., h));
    float body = billows(p * float3(1.35, 1.55, 1.35));
    return saturate((body - .654) * 6.45 + (shape - 1) * 1.13);
}
float3 cloudLayer(float3 rd, float3 sun, float3 sky, float night) {
    if (rd.y < .018)
        return sky;
    float3 cumulus = 0;
    float remaining = 1;
    float stepSize = min(.096, 1.31 / (rd.y * 52));
    float t = 1.10 / rd.y;
    float mu = saturate(dot(rd, sun));
    float3 distTint = mix(float3(.75, .53, .51), float3(1.85, 1.13, .56), pow(mu, 7.f));
    for (int i = 0; i < 52; i++) {
        float3 p = rd * t + float3(2.7, 0, -9.6);
        if (p.y > 2.4 || remaining < .008)
            break;
        float den = weather(p);
        if (den > .002) {
            float light = exp(-3.63 * weather(p + .22 * sun) - 1.71 * weather(p + .54 * sun));
            float3 col = mix(float3(.135, .102, .231), float3(.48, .40, .54), saturate(p.y - 1.12)) +
                         noon * (light * (1.15 + .67 * pow(mu, 9.f)) + .19);
            col = mix(col, distTint, saturate((t - 3) * .058));
            col = mix(col, col * float3(.039, .048, .161) + float3(.111, .027, .077) * light, night);
            float alpha = 1 - exp(-den * stepSize * 6.4);
            cumulus += col * alpha * remaining;
            remaining *= 1 - alpha;
        }
        t += stepSize;
    }
    return mix(sky, sky * remaining + cumulus, .92 * smoothstep(.018, .14, rd.y));
}
// Integrate single Rayleigh and aerosol scattering with spherical atmosphere
// boundaries. Lengths are km. This is paid once for the six skybox faces.
float through(float3 origin, float3 d) {
    float b = dot(origin, d);
    return sqrt(max(0.f, b * b + 6460.f * 6460.f - dot(origin, origin))) - b;
}
float2 air(float3 p) { return exp(-max(0.f, length(p) - 6360.f) / float2(8., 1.25)); }
float3 atmosphere(float3 d, float3 sun) {
    float3 origin = float3(0, 6360.48, 0);
    float3 kr = float3(.0058, .0135, .0331), km = float3(.018);
    float2 view = 0;
    float3 ray = 0, mie = 0;
    float ds = through(origin, d) / 18;
    for (int i = 0; i < 18; i++) {
        float t0 = float(i) / 18, t1 = float(i + 1) / 18;
        float3 p = origin + d * (ds * 9 * (t0 * t0 + t1 * t1));
        float2 den = air(p) * (ds * (t0 + t1));
        view += den * .5;
        float ss = through(p, sun) / 7;
        float2 toward = 0;
        for (int j = 0; j < 7; j++) {
            float a = float(j) / 7, b = float(j + 1) / 7;
            toward += air(p + sun * (ss * 3.5 * (a * a + b * b))) * ss * (a + b);
        }
        float2 depth = view + toward;
        float3 attenuation = exp(-depth.x * kr - depth.y * km * 1.08);
        ray += den.x * attenuation;
        mie += den.y * attenuation;
        view += den * .5;
    }
    float u = dot(d, sun), g = .82;
    float rayPhase = .05968 * (1 + u * u);
    float miePhase = .07958 * (1 - g * g) / pow(1 + g * g - 2 * g * u, 1.5f);
    float3 result = (ray * kr * rayPhase + mie * km * miePhase) * 13.8;
    result = result * float3(.22, .63, 1.02) + float3(.003, .034, .091);
    return result;
}
kernel void skyCube(texturecube<half, access::write> out [[texture(0)]], constant Frame& f [[buffer(0)]],
                    uint3 tid [[thread_position_in_grid]]) {
    if (tid.x >= out.get_width() || tid.y >= out.get_height())
        return;
    float2 uv = (float2(tid.xy) + .5) / float(out.get_width()) * 2 - 1;
    float u = uv.x, v = uv.y;
    float3 r = tid.z == 0   ? float3(1, -v, -u)
               : tid.z == 1 ? float3(-1, -v, u)
               : tid.z == 2 ? float3(u, 1, v)
               : tid.z == 3 ? float3(u, -1, -v)
               : tid.z == 4 ? float3(u, -v, 1)
                            : float3(-u, -v, -1);
    float3 d = normalize(r), l = f.sun.xyz;
    if (f.lens.z > .5) {
        float3 moon = normalize(float3(.103, .303, -1.));
        float y = max(.0f, d.y);
        float dist = length(d - moon);
        float3 night = mix(float3(.013, .086, .267), float3(.004, .006, .055), smoothstep(.084, .59, y));
        night += float3(.8, .154, .18) * exp(-y * 15.2) * (.12 + .88 * pow(saturate(dot(d, l)), 8.f));
        night += float3(.058, .222, .32) * exp(-dist * 8.);
        float3 cell = d * 258;
        float rand = seed(floor(cell));
        float star = smoothstep(.908, .985, rand) * (1 - smoothstep(.045, .39, length(fract(cell) - .5)));
        night += star * smoothstep(.038, .26, d.y) *
                 mix(float3(1.31, .92, .55), float3(.72, .98, 1.6), seed(floor(cell) + 1));
        float cut = length(d - normalize(moon + float3(.017, .009, 0)));
        night += (1 - smoothstep(.027, .029, dist)) * smoothstep(.022, .024, cut) * float3(3, 3.4, 4.);
        night = cloudLayer(d, moon, night, 1.);
        out.write(half4(half3(night), 1), tid.xy, tid.z);
        return;
    }
    float3 sky = atmosphere(normalize(float3(d.x, max(.01f, d.y), d.z)), l);
    float mu = saturate(dot(d, l));
    sky = mix(sky, float3(1.24, .58, .24) + float3(1.46, .48, .071) * pow(mu, 6.f),
              .97 * exp(-max(0.f, d.y) * 12.8));
    if (d.y > .02) {
        float3 cirrus = float3(d.x / max(.04f, d.y) * 2.6, 10, d.z / max(.04f, d.y) * 7.);
        float wisps = smoothstep(.45, .75, billows(cirrus)) * .22 * smoothstep(.02, .16, d.y);
        sky = mix(sky, float3(1.8, 1.35, .98), wisps);
    }
    sky *= mix(float3(1., .83, .81), float3(.54, .82, 1.), smoothstep(.05, .48, d.y));
    sky = cloudLayer(d, l, sky, 0);
    float radius = length(l - d);
    sky += float3(1, .64, .24) * .84 * exp(-radius * 11);
    out.write(half4(half3(sky), 1), tid.xy, tid.z);
}
float wrapNoise(float2 uv, float size, float salt) {
    float2 c = floor(uv * size), a = fract(uv * size);
    a = a * a * (3 - 2 * a);
    float2 b = fmod(c + 1, size);
    return mix(mix(seed(float3(c, salt)), seed(float3(b.x, c.y, salt)), a.x),
               mix(seed(float3(c.x, b.y, salt)), seed(float3(b, salt)), a.x), a.y);
}
float heightField(float2 uv) {
    return wrapNoise(uv, 8, 2) * .37 + wrapNoise(uv, 16, 3) * .29 + wrapNoise(uv, 32, 5) * .18 +
           wrapNoise(uv, 64, 6) * .094 + wrapNoise(uv, 128, 19) * .045 + wrapNoise(uv, 256, 35) * .021;
}
kernel void surfNoise(texture2d<half, access::write> out [[texture(0)]],
                      uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + .5) / float(out.get_width()), d = float2(1.f / out.get_width(), 0);
    float h = heightField(uv);
    float2 grad = float2(heightField(fract(uv + d)), heightField(fract(uv + d.yx))) - h;
    out.write(half4(half2(grad * 19 + .5), half(h), half(wrapNoise(uv, 64, 13))), id);
}
float3 turn(float3 p, float a) {
    float c = cos(a), s = sin(a);
    return float3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
}
float4 project(float3 p, constant Frame& f) {
    float3 offset = p - f.eyeTime.xyz;
    float z = dot(offset, f.forward.xyz);
    return float4(dot(offset, f.side.xyz) * f.lens.x, dot(offset, f.up.xyz) * f.lens.y, (z - .12f) * 1.00030f,
                  z);
}
float3 direction(float2 uv, constant Frame& f) {
    float2 xy = (uv * 2 - 1) * float2(1, -1) / f.lens.xy;
    return f.forward.xyz + xy.x * f.side.xyz + xy.y * f.up.xyz;
}
float4 lightSpace(float3 p, float3 l) {
    float3 x = normalize(cross(float3(0, 1, 0), l)), y = cross(l, x);
    p -= float3(1, 8, 6);
    return float4(dot(p, x) / 61, dot(p, y) / 43, .5 - dot(p, l) / 204, 1);
}
vertex float4 cast(uint id [[vertex_id]], const device Vertex* vs [[buffer(0)]],
                   constant Frame& f [[buffer(1)]]) {
    Vertex v = vs[id];
    return lightSpace(v.position, f.sun.xyz);
}
vertex Varying meshVertex(uint id [[vertex_id]], const device Vertex* vs [[buffer(0)]],
                          constant Frame& f [[buffer(1)]]) {
    Vertex v = vs[id];
    float3 p = v.position, n = v.normal;
    uint m = uint(v.material);
    half2 cloth = half2(-1);
    float time = f.eyeTime.w, a = fract(v.material);
    if (m == 6 || m == 7 || m == 16) {
        float wave = sin(time * 1.93 + p.x * .81 + p.z * .52) + .44 * sin(time * 4.8 + p.x * 2.3 + p.z * 1.8);
        p.x += wave * (m == 6 ? .037 : .12 * a);
        p.z += .032 * cos(time * 2.7 + p.x * .35) * (m == 6 ? 1 : a);
    } else if (m == 8) {
        if (v.tint >> 24 == 0)
            cloth = half2(a / .95, n.y);
        n.y = 0;
        float w = time * 4.8 - a * 9 + p.y * 1.4;
        p += n * (sin(w) * .247 * a);
        p.y += cos(w * .7) * .15 * a;
        float3 tangent = float3(n.z, 0, -n.x);
        n = normalize(n + tangent * (.91 * a * cos(w) - .15 * sin(w)));
    } else if (m == 10) {
        float phase = time * (a < .2 ? .19 : a < .5 ? -.27 : .36);
        p = f.anchor.xyz + turn(p - f.anchor.xyz, phase);
        n = turn(n, phase);
    } else if (m == 12) {
        float k = floor(a * 50 + .02), phase = time * (.082 + .007 * fmod(k, 7.f)) + k * .71;
        float3 pivot = float3(-7, 0, 8);
        p = pivot + turn(p - pivot, phase) + float3(0, sin(phase * 3) * 1.16, 0);
        float bend = saturate((fract(a * 50 + .02) - .02) / .76);
        p.y += sin(time * 4. + k * 19 - bend * .47) * (.034 + bend * .26);
        n = turn(n, phase);
    } else if (m == 15) {
        p.z += .047 * sin(time * 2.05 + p.y * 2.16 + p.x * .59);
    } else if (m == 18) {
        float phase = time * (.47 + a * .51) + a * 92.;
        p += float3(.68 * sin(phase * 1.17), .26 * sin(phase * 1.49), .58 * cos(phase));
        float radius = (.006 + a * .021) * (.67 + .33 * sin(phase * 4)) * smoothstep(.06, .61, f.lens.z);
        p += (f.side.xyz * n.x + f.up.xyz * n.y) * radius;
        n = -f.forward.xyz;
    }
    uint vessel = v.tint >> 24;
    if (vessel > 0 && vessel <= 4) {
        // The rig, lines, lanterns and hull share the same pitching and
        // rolling reference frame, including when drawn from below the sea.
        float4 keel = f.boats[vessel - 1];
        float wave = time * 1.74 + keel.x * .59;
        float3 axis = float3(cos(keel.w), 0, sin(keel.w));
        float3 omega = axis * (.046 * sin(wave * .74)) + cross(axis, float3(0, 1, 0)) * (.023 * cos(wave));
        p += cross(omega, p - keel.xyz) +
             float3(.045 * cos(wave * .43), .069 * sin(wave), .048 * sin(wave * .5));
        n = normalize(n + cross(omega, n));
    }
    float3 albedo = float3((v.tint >> 16) & 255, (v.tint >> 8) & 255, v.tint & 255) / 255;
    return {project(p, f), p, half3(n), half3(albedo * albedo), m, cloth};
}
float lit(float3 p, float3 l, depth2d<float> shadow) {
    float3 v = lightSpace(p, l).xyz;
    float2 uv = v.xy * float2(.5, -.5) + .5;
    if (any(uv < 0.f) || any(uv > 1.f))
        return 1;
    float sum = 0;
    for (int i = 0; i < 4; i++) {
        const float2 dir[4] = {{.32, .91}, {-.91, .32}, {.91, -.32}, {-.32, -.91}};
        sum += shadow.sample_compare(shadowSampler, uv + dir[i] * .00029, v.z - .00023f);
    }
    float edge = max(abs(v.x), abs(v.y));
    return mix(sum * .25, 1.f, smoothstep(.82f, .995f, edge));
}
float3 fog(float3 rgb, float3 p, float3 ray, constant Frame& f) {
    float d = length(f.eyeTime.xyz - p);
    float h = max(0.f, (p.y + abs(f.eyeTime.y)) * .5f);
    float mu = saturate(dot(ray, f.sun.xyz));
    float3 fogColor = haze * .65 + float3(.53, .206, .063) * pow(mu, 12.f);
    fogColor = mix(fogColor, float3(.031, .061, .176) + float3(.112, .018, .064) * pow(mu, 12.f), f.lens.z);
    float thickness = max(0.f, d - 12) * (.00114 + .003 * exp(-h * .18));
    thickness += smoothstep(64.f, 215.f, d) * 1.61;
    thickness += exp(-max(0.f, p.y) * .19) * smoothstep(21.f, 96.f, d) * .65;
    return mix(rgb, fogColor, 1 - exp(-thickness));
}
fragment half4 shade(Varying v [[stage_in]], constant Frame& f [[buffer(0)]],
                     depth2d<float> shadow [[texture(0)]], texturecube<half> sky [[texture(1)]],
                     texture2d<half> detail [[texture(2)]], texturecube<half> night [[texture(3)]]) {
    float3 p = v.world;
    if (f.forward.w < 0 && p.y < -.01)
        discard_fragment();
    float3 n = normalize(float3(v.normal)), view = normalize(f.eyeTime.xyz - p), l = f.sun.xyz;
    uint m = v.kind;
    float3 base = float3(v.albedo);
    float3 h = normalize(view + l);
    float ao = 1;
    float dusk = f.lens.z;
    if (m == 6) {
        float3 leaf = float3(detail.sample(repeatLinear, p.xy * .58 + p.z * .36).xyz);
        base *= .49 + leaf.z * .84 + step(.32, leaf.y) * .13;
        n = normalize(n + (leaf - .5) * 1.63);
    }
    if (m == 1 || m == 2 || m == 3 || m == 5 || m == 14 || m == 13) {
        float2 uv = abs(n.y) > .66f ? p.xz : float2(abs(n.x) > abs(n.z) ? p.z : p.x, p.y);
        float4 grain = float4(detail.sample(repeatLinear, uv * .071f));
        float4 grit = float4(detail.sample(repeatLinear, uv * .63f));
        base *= .77 + .28 * grain.z + .14 * grit.w;
        if (m == 1) {
            float strata = sin(6.7 * p.y + 2.3 * grain.z + .63 * p.z + .23 * p.x);
            float2 wall = uv * float2(.106, .17) + .83 * grain.z;
            float4 vein = float4(detail.sample(repeatLinear, wall + float2(.13 * p.y, .15 * grain.z)));
            float chips = smoothstep(.41, .57, vein.z);
            float cracks = 1 - smoothstep(.013, .041, abs(vein.z - .49));
            base *= .62 + .57 * grain.z + .11 * strata + .34 * chips - .24 * cracks;
            base = mix(base, base * float3(1.3, .79, .61), smoothstep(.46, .61, grain.z) * .68);
            n = normalize(n + .33 * (vein.xyy - .5));
            base = mix(base, base * float3(.53, .73, .37), smoothstep(.52, .79, grain.z + .22 * n.y));
            n = normalize(n + .19 * (grain.xyy + grit.yxy - 1));
            ao *= .55 + .45 * smoothstep(-.4, 2.2, p.y);
        }
        if (m == 3 || m == 14 || m == 5) {
            float2 tile = uv * (m == 5 ? float2(4.3, 6.5) : m == 14 ? float2(.86, 1.37) : float2(1.18, 2.55));
            tile.x += .5 * fmod(floor(tile.y), 2.f);
            float2 s = abs(fract(tile) - .5);
            float seam =
                smoothstep(.46, .498, max(s.x, s.y)) * (1 - smoothstep(.14, .46, length(fwidth(uv))));
            base *= 1 - (m == 5 ? .36 : .18) * seam;
            base *= .91 + .14 * seed(float3(floor(tile), 7));
            n = normalize(n + (grain.xzy + grit.zyx - 1) * .095);
        }
    }
    float ndl = dot(n, l);
    float sun = lit(p + n * .037, l, shadow);
    if (m == 15 || m == 8)
        sun = .56 + .44 * sun;
    float diffuse = saturate(ndl);
    float3 bounce = mix(float3(.43, .255, .205), skyLight, saturate(.43 + n.y * .57));
    if (m == 6 || m == 7 || m == 16) {
        diffuse = .23 + .72 * saturate(ndl);
        if (m == 7)
            base *= float3(.35, .56, .61);
        float sss = pow(saturate(dot(-view, l)), 4.f);
        base *= 1 + float3(.91, .59, .15) * sss;
        bounce *= 1.17;
    }
    if (m == 8 || m == 12 || m == 15)
        diffuse = .44 + .54 * abs(ndl);
    float3 light = bounce * .39 * ao + noon * sun * diffuse * 3.22;
    // Warm indirect light from the west-facing walls.
    light += float3(.31, .175, .082) * saturate(dot(n, normalize(float3(-1, .48, .31))));
    float3 evening = float3(.087, .183, .472) * (.31 + .69 * saturate(.75 + n.y * .49)) +
                     float3(.133, .16, .42) * diffuse * sun;
    float glow = 0;
    if (dusk > .001) {
        // Pools of warm light around the bridge lanterns, matched to the piers.
        float2 way = normalize(float2(16, -33)), ortho = float2(-way.y, way.x);
        float2 offset = p.xz - float2(-10, 34);
        float forward = dot(offset, way);
        float lateral = abs(dot(offset, ortho)) - 2.45;
        float dt = forward - clamp(round(forward / 14.67), 0.f, 2.f) * 14.67;
        float dist2 = dt * dt + lateral * lateral + (p.y - 10.14) * (p.y - 10.14);
        glow = 3.7 / (.7 + dist2 * 1.06) + 1.3 * exp(-.11 * dist2);
        float ring = length(p.xz - f.anchor.xz);
        glow += exp(-.52 * abs(p.y - 14.f) - .45 * abs(ring - 4.7)) * 1.36;
        glow += exp(-.068 * dot(f.anchor.xyz - p, f.anchor.xyz - p)) * 2.5;
        float3 foot = p - f.beacon.xyz + float3(0, 11.1, 0);
        glow += exp(-.13 * dot(foot, foot)) * 1.46;
        float3 stair = p - float3(-15.9, 12.36, 48.5);
        glow += .72 * exp(-.021 * dot(stair, stair)) * exp(-.32 * abs(stair.y));
    }
    float3 col = base * mix(light, evening + float3(1.1, .455, .102) * glow, dusk);
    if (m == 4 || m == 10 || m == 17 || m == 5) {
        float3 refl = reflect(-view, n);
        float3 env = mix(float3(sky.sample(filterLinear, refl).rgb),
                         float3(night.sample(filterLinear, refl).rgb), dusk);
        float shine = m == 17 ? .45 : m == 5 ? .10 : .54;
        float rim = pow(1 - saturate(dot(view, n)), 4.f);
        col += env * (.14 + rim) * shine * (m == 4 || m == 10 ? float3(1, .67, .21) : float3(.59, .85, 1.));
        col += noon * pow(saturate(dot(n, h)), m == 5 ? 32.f : 94.f) * 20 * shine * sun * (1 - .91 * dusk);
    }
    if (m == 8) {
        col *= .66;
        if (v.fabric.x >= 0) {
            float2 uv = float2(v.fabric);
            float2 q = (uv - .5) * float2(1.64, 1);
            // Gold embroidered sun, narrow welt, and a darker trailing edge.
            float2 axis = abs(q);
            float diamond = max(axis.x, axis.y) * .67 + min(axis.x, axis.y) * 1.64;
            float edge = min(min(uv.x, 1 - uv.x) * 1.42, min(uv.y, 1 - uv.y));
            float mask = min(abs(edge - .085) - .022, min(abs(length(q) - .235) - .018, diamond - .134));
            float aa = clamp(.39 * length(fwidth(q)), .003f, .071f);
            float weave = 1 - smoothstep(-aa, aa, mask);
            float3 yarn = float3(.99, .648, .235) * mix(light, evening + float3(.23, .139, .05), dusk);
            col = mix(col * (.73 + .27 * smoothstep(0.f, .15f, edge)), yarn, weave);
        }
    }
    if (m == 18)
        col = base * float3(11, 7.2, 3.4) * dusk;
    if (m == 9)
        col = base * float3(4.35, 3.3, 2.4) * (1 + dusk * .64);
    if (m == 10)
        col += dusk * float3(1.14, .48, .085);
    if (m == 11)
        col = float3(16, 7, 1.31) * (1.24 - .56 * dot(n, view) + .1 * sin(f.eyeTime.w * 2));
    if (p.y < .28)
        col *= .6 + .4 * smoothstep(0.f, .28f, p.y);
    return half4(half3(fog(col, p, -view, f)), 1);
}
vertex Screen fullscreen(uint id [[vertex_id]]) {
    float2 uv = float2((id << 1u) & 2u, id & 2u);
    return {float4(uv * float2(2, -2) + float2(-1, 1), 1, 1), uv};
}
fragment half4 horizon(Screen s [[stage_in]], constant Frame& f [[buffer(0)]],
                       texturecube<half> sky [[texture(0)]], texturecube<half> night [[texture(1)]]) {
    float3 d = normalize(direction(s.uv, f));
    // Slowly advect the upper sky, keeping the sun and moon fixed.
    float3 rd = normalize(d + float3(.025, 0, .013) * sin(.038 * f.eyeTime.w) * smoothstep(.19, .78, d.y));
    float3 day = float3(sky.sample(filterLinear, rd).rgb);
    float dusk = f.lens.z;
    float3 dark = float3(night.sample(filterLinear, d).rgb);
    // Let the sun fall out of the exposure before the moon comes up.
    float radius = length(d - f.sun.xyz);
    float sunset = 1 - smoothstep(.12, .57, dusk);
    day += sunset * (float3(1, .64, .24) * 6 * exp(-radius * 63) +
                     float3(24, 17, 8) * (1 - smoothstep(.021, .023, radius)));
    float afterglow = 4 * dusk * (1 - dusk);
    day *= mix(float3(1), float3(1.45, .58, .46), afterglow);
    float3 radiance = day * pow(1 - dusk, 1.45f) + dark * smoothstep(.37, .98, dusk);
    // Match sea mist on both sides of the horizon, including the mirror view.
    float3 distant =
        mix(haze * .71 + noon * pow(saturate(dot(d, f.sun.xyz)), 6.f) * .68, float3(.049, .079, .184), dusk);
    return half4(half3(mix(distant, radiance, smoothstep(-.116, .033, d.y))), 1);
}

float linearDepth(float depth) { return .12f / max(1.e-6f, 1 - depth / 1.00030f); }
// Small world-space contact shadows keep masonry, plants and props grounded.
// Reject discontinuities instead of letting distant hills darken near edges.
float contact(uint2 xy, float3 ray, float z, depth2d<float, access::read> depth, float3 normal,
              constant Frame& f) {
    float2 size = float2(depth.get_width(), depth.get_height());
    float2 pxToRay = float2(2, -2) / (f.lens.xy * size);
    float px = clamp(.6f / (z * pxToRay.x), 3.f, 38.f);
    float blocked = 0;
    const float2 spiral[8] = {{.19, .06},   {-.24, .15}, {.02, -.35}, {.35, .33},
                              {-.57, -.05}, {.52, -.48}, {-.12, .81}, {-.61, -.78}};
    for (int i = 0; i < 8; i++) {
        float2 shift = round(spiral[i] * px);
        uint2 q = uint2(clamp(float2(xy) + shift, 0.f, size - 1));
        float neighbor = linearDepth(depth.read(q));
        float2 slope = shift * pxToRay;
        float3 v = ray * (neighbor - z) + (f.side.xyz * slope.x + f.up.xyz * slope.y) * neighbor;
        float r2 = dot(v, v);
        blocked += saturate((dot(normal, v) - .013) * rsqrt(.0001 + r2)) * (1 - smoothstep(.08, .64, r2));
    }
    return 1. - .173 * blocked;
}
// Closest points on the visible camera segment and the rotating light axis.
// The smooth beam widens through the sea mist and stops at the scene depth.
float3 beaconMist(float3 ray, float z, constant Frame& f) {
    float power = smoothstep(.41f, .94f, f.lens.z);
    if (power <= 0)
        return 0;
    float3 from = f.eyeTime.xyz - f.beacon.xyz;
    float t = .49 * f.eyeTime.w;
    float3 aim = float3(cos(t), 0, sin(t));
    float along = dot(aim, from);
    float k = dot(aim, ray);
    float at = clamp((k * along - dot(from, ray)) / max(.0001f, dot(ray, ray) - k * k), 0.f, z);
    float3 closest = from + ray * at;
    float d = dot(closest, aim);
    float3 radius = closest - aim * d;
    float r = .59 + .108 * abs(d);
    float v = dot(radius, radius) / (r * r);
    if (v > 2 || abs(d) > 68)
        return 0;
    float falloff = (1 - smoothstep(34.f, 68.f, abs(d))) / (.57 + .087 * abs(d));
    float source = (d > 0 ? .68 : .38) * (1 - smoothstep(.25f, 1.7f, v));
    return float3(1, .671, .327) * source * power * falloff * (.24 + .76 * exp(-2 * v));
}
fragment half4 strait(Screen s [[stage_in]], constant Frame& f [[buffer(0)]],
                      texture2d<half> scene [[texture(0)]], depth2d<float, access::read> depth [[texture(1)]],
                      texture2d<half> mirror [[texture(2)]], texture2d<half> waves [[texture(3)]],
                      depth2d<float> shadow [[texture(4)]]) {
    uint2 xy = uint2(s.position.xy);
    float3 ray = direction(s.uv, f);
    float z = -f.eyeTime.y / min(-1.e-6f, ray.y);
    float bottom = linearDepth(depth.read(xy));
    float3 orig = float3(scene.read(xy).rgb);
    float3 surface = ray * bottom;
    float3 tangent = cross(dfdx(surface), dfdy(surface));
    if (ray.y >= 0 || z >= bottom || z >= 400) {
        if (bottom < 62 && dot(tangent, tangent) > 1.e-16f) {
            float3 normal = normalize(tangent);
            if (dot(normal, ray) > 0)
                normal = -normal;
            float ao = contact(xy, ray, bottom, depth, normal, f);
            orig *= mix(ao, 1.f, smoothstep(37.f, 62.f, bottom));
        }
        return half4(half3(orig + beaconMist(ray, bottom, f)), 1);
    }
    float3 p = ray * z + f.eyeTime.xyz, view = normalize(-ray);
    float t = f.eyeTime.w;
    float2 uv = p.xz * .059;
    float4 a = float4(waves.sample(repeatLinear, uv * float2(.7, 2.2) + t * float2(.022, .009)));
    float4 b = float4(waves.sample(repeatLinear, uv.yx * float2(3.6, 1.5) - t * float2(.026, .011)));
    float4 c = float4(waves.sample(repeatLinear, uv * float2(3.8, 11.5) + t * float2(.062, -.034)));
    float2 dxz = (a.xy + b.yx + c.xy - 1.5) * float2(.189, .222);
    dxz.y += .025 * sin(p.z * 1.71 + sin(.48 * p.x) + 1.92 * t) + .019 * sin(p.z * .71 - 1.49 * t);
    float3 n = normalize(float3(dxz.x, 1, dxz.y));
    float facing = saturate(dot(n, view));
    float fresnel = .048 + .94 * pow(1 - facing, 4.2f);
    float2 jitter = dxz * float2(.26, .36) * min(1.f, 28.f / max(1.f, z));
    float3 reflection = float3(mirror.sample(filterLinear, s.uv + jitter).rgb);
    float depthM = (bottom - z) * -ray.y;
    float shallow = exp(-depthM * .84);
    float vis = lit(p, f.sun.xyz, shadow);
    float deep = clamp(1.38f - (a.z + b.z) * .7f + .2f * sin(.07f * p.x + .12f * p.z), 0.f, 1.f);
    float3 sea = mix(float3(.014, .55, .44), float3(.005, .165, .24), deep);
    float caustic = pow(saturate(1 - abs(a.z + .40 * b.z + .18 * c.z - .79) * 13), 3.f);
    sea += float3(.05, .17, .09) * caustic * (.36 + shallow);
    sea = mix(sea, float3(.004, .038, .114) * (.73 + caustic), f.lens.z);
    float3 refractColor = mix(sea, orig * float3(.61, .92, .85) + float3(.048, .30, .23), shallow);
    refractColor *= .58 + .42 * vis;
    float3 h = normalize(f.sun.xyz + view);
    float nh = saturate(dot(n, h));
    float glitter = pow(nh, 920.f) * 13 + pow(nh, 138.f) * .78 + pow(nh, 5500.f) * 26;
    float3 col = mix(refractColor, reflection, fresnel);
    col += noon * glitter * vis * (1 - smoothstep(.12, .57, f.lens.z));
    float sparkle = pow(saturate(dot(n, normalize(view + normalize(float3(.103, .303, -1.))))), 712.f);
    col += float3(.72, 1., 1.32) * sparkle * smoothstep(.37, .98, f.lens.z);
    float tideline = depthM * 2.64 + .29 * sin(t * 2.41 - p.z * 2.8) + a.z * .51 + c.z * .46 + .13 * b.w;
    float foam = (1 - smoothstep(.6, 1.54, tideline)) * (.21 + .74 * c.w);
    foam += .59 * (1 - smoothstep(.02, .17, abs(tideline - 1.48)));
    foam += .61 * smoothstep(.68, .91, c.z * .5 + b.z * .5 + .18 * (c.w - .5));
    col = mix(col,
              float3(.83, 1.08, 1.15) * (.66 + .46 * vis) * mix(float3(1), float3(.068, .192, .38), f.lens.z),
              saturate(foam));
    float hazeSea = 1 - exp(-max(z - 17, 0.f) * .0092);
    col = mix(col,
              mix(haze * .71 + noon * pow(saturate(dot(-view, f.sun.xyz)), 6.f) * .68,
                  float3(.042, .067, .16), f.lens.z),
              hazeSea);
    col = mix(col, orig, smoothstep(208.f, 376.f, z));
    return half4(half3(col + beaconMist(ray, z, f)), 1);
}
fragment half4 glow(Screen s [[stage_in]], constant Frame& f [[buffer(0)]],
                    texture2d<half> src [[texture(0)]]) {
    half3 sum = 0;
    float2 px = 1.f / float2(src.get_width(), src.get_height());
    for (int i = 0; i < 4; i++)
        for (int j = 0; j < 4; j++) {
            half3 c = src.sample(filterLinear, s.uv + px * (float2(i, j) - 1.5)).rgb;
            sum += min(c, half(10));
        }
    sum /= 16.h;
    return half4(sum * smoothstep(.85h, 1.84h, dot(sum, half3(.26, .6, .14))), 1);
}
fragment half4 diffuseGlow(Screen s [[stage_in]], texture2d<half> src [[texture(0)]]) {
    float2 px = 1.f / float2(src.get_width(), src.get_height());
    half3 sum = 0;
    for (int i = -2; i <= 2; i++)
        for (int j = -2; j <= 2; j++) {
            sum += src.sample(filterLinear, s.uv + px * float2(i, j) * 1.75).rgb *
                   half((3 - abs(i)) * (3 - abs(j)));
        }
    return half4(sum / 81.h, 1);
}
float luminance(float3 rgb) { return dot(rgb, float3(.24, .66, .10)); }
float3 film(float3 x) {
    // Smooth shoulder keeps gold highlights distinct from warm limestone.
    x = max(x, 0.f);
    return saturate(x * (2.26 * x + .025) / (x * (2.29 * x + .7) + .205));
}
fragment half4 grade(Screen s [[stage_in]], constant Frame& f [[buffer(0)]],
                     texture2d<half> src [[texture(0)]], texture2d<half> bloom [[texture(1)]]) {
    float2 uv = s.uv, px = 1.f / float2(src.get_width(), src.get_height());
    float3 rgb = float3(src.sample(filterLinear, uv).rgb);
    float l = luminance(rgb);
    float nw = luminance(float3(src.sample(filterLinear, uv - px * .74).rgb));
    float ne = luminance(float3(src.sample(filterLinear, uv + px * float2(.74, -.74)).rgb));
    float sw = luminance(float3(src.sample(filterLinear, uv + px * float2(-.74, .74)).rgb));
    float se = luminance(float3(src.sample(filterLinear, uv + px * .74).rgb));
    float low = min(l, min(min(ne, nw), min(se, sw))), high = max(l, max(max(nw, ne), max(sw, se)));
    if (high - low > max(.036f, high * .13f)) {
        float2 edge = float2((sw + se) - (nw + ne), (nw + sw) - (ne + se));
        edge =
            clamp(edge / (min(abs(edge.x), abs(edge.y)) + .036 * (nw + ne + sw + se) + .009), -5.f, 5.f) * px;
        float3 ab = (float3(src.sample(filterLinear, uv + edge * .164).rgb) +
                     float3(src.sample(filterLinear, uv - edge * .164).rgb)) *
                    .5;
        float3 cd = (float3(src.sample(filterLinear, uv + edge * .43).rgb) +
                     float3(src.sample(filterLinear, uv - edge * .43).rgb)) *
                        .25 +
                    ab * .5;
        rgb = mix(rgb, luminance(cd) < low || luminance(cd) > high ? ab : cd, .81);
    }
    float2 sun = project(f.eyeTime.xyz + f.sun.xyz * 21, f).xy /
                     max(.01f, 21 * dot(f.sun.xyz, f.forward.xyz)) * float2(.5, -.5) +
                 .5;
    float3 halation = float3(bloom.sample(filterLinear, uv).rgb);
    if (dot(f.sun.xyz, f.forward.xyz) > .25) {
        float3 shafts = 0;
        for (int i = 0; i < 12; i++) {
            float w = (i + .4) / 12.f;
            shafts += float3(bloom.sample(filterLinear, mix(uv, sun, w * .67)).rgb) * (1 - w);
        }
        rgb += shafts * .009;
        float2 d = (sun - uv) * float2(f.lens.y / f.lens.x, 1);
        float r = length(d);
        rgb += float3(1.3, .56, .125) * .11 * exp(-r * 3.6f) * (1 - f.lens.z);
    }
    rgb += halation * (.122 + .24 * f.lens.z);
    float2 centered = uv * 2 - 1;
    rgb *= 1 - .14 * dot(centered, centered);
    float3 x = film(rgb * .94);
    x = mix(float3(luminance(x)), x, 1.13);
    x += float3(.001, .006, .02) * (1 - x) * (1 - x);
    float grain = fract(52.982 * fract(dot(s.position.xy, float2(.06711, .005837)))) - .5;
    return half4(half3(pow(saturate(x), float3(1. / 2.2)) + grain * .005), 1);
}
