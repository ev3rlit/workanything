// Parametric trefoil in a tidal basin. Geometry and lighting are generated on the GPU.
#include <metal_stdlib>
using namespace metal;
constant float tau = 6.28318530718;
struct Params { float time, aspect, orbit, lift; uint signal, view; };
struct Vertex { float4 clip [[position]]; float3 p, normal; float2 uv; float material; };
struct Screen { float4 clip [[position]]; float2 uv; };
vertex Screen screen(uint i [[vertex_id]]) {
    float2 uv = float2((i << 1) & 2, i & 2);
    return {float4(uv * float2(2,-2) + float2(-1,1),.99999,1),uv};
}
float3 turn(float3 p, float a) {
    return float3(p.x*cos(a)+p.z*sin(a),p.y,p.z*cos(a)-p.x*sin(a));
}
float3 tilt(float3 p, float a) {
    return float3(p.x,p.y*cos(a)-p.z*sin(a),p.y*sin(a)+p.z*cos(a));
}
float hash(float n) { return fract(sin(n*17.273+3.71)*4138.73); }
float2 quadPoint(uint i) {
    return float2(i == 1 || i == 2 || i == 4, i == 2 || i == 4 || i == 5);
}
float3 center(float t) {
    float r = 1.45 + .52*cos(3*t);
    return float3(r*cos(2*t), r*sin(2*t), .83*sin(3*t));
}
vertex Vertex mesh(uint vi [[vertex_id]], uint id [[instance_id]],
                   constant Params& u [[buffer(0)]], constant uint& kind [[buffer(1)]]) {
    uint cols = kind == 0 ? 360 : kind == 1 ? 216 : 16;
    uint rows = kind == 0 ? 40 : kind == 1 ? 10 : 10;
    uint q = vi / 6;
    float2 st = (float2(q%cols,q/cols)+quadPoint(vi%6))/float2(cols,rows);
    float t = st.x*tau, a = st.y*tau;
    float time = u.time + u.view*2.27, phi = time*.27 + u.orbit;
    float3 p,n;
    float mat;
    if (kind == 0) {
        float3 c = center(t), dir = normalize(center(t+.002)-center(t-.002));
        float3 side = normalize(cross(dir,float3(0,0,1)));
        n = cos(a)*side+sin(a)*cross(dir,side);
        float radius = .337+.044*cos(6*t-time*1.6)+.012*cos(12*a+18*t);
        p = c + n*radius;
        p = turn(tilt(p,.26+.16*sin(time*.48)),phi);
        n = turn(tilt(n,.26+.16*sin(time*.48)),phi);
        mat = 0;
    } else if (kind == 1) {
        float3 b = float3(cos(t),0,sin(t));
        n = b*cos(a)+float3(0,sin(a),0);
        float angle = float(id)*.21+.15*sin(time*.43);
        p = turn(tilt(b*(2.77+.12*id)+n*(id==0?.016:.008),angle),phi*.66);
        n = turn(tilt(n,angle),phi*.66);
        mat = 1;
    } else {
        n = float3(cos(t)*sin(.5*a),cos(.5*a),sin(t)*sin(.5*a));
        float f = float(id)+1., v = f*2.39996+time*(.13+.15*hash(f)), r = 2.55+1.9*hash(f+20.);
        float3 c = float3(r*cos(v),4.8*(hash(100.+f)-.5)+.16*sin(time+f),r*sin(v));
        float size = .015+.085*pow(hash(f+71.),4.);
        if (id % 6 == 0) size *= 1.8;
        p = c+n*size;
        mat = id%4==0 ? 2 : 1;
    }
    p.y += .20+u.lift+.14*sin(time*.86);
    float3 pos = tilt(p-float3(0,1.45,10.4),.137);
    float z = -pos.z;
    return {float4(pos.x*3.48/u.aspect,pos.y*3.48,1.001*z-.10,z),
            p,n,st,mat};
}
float3 keyLight() {return normalize(float3(-.64,.43,.72));}
float3 sky(float3 d) {
    float h = smoothstep(-.07,.6,d.y);
    float3 haze = mix(float3(.55,.24,.13), float3(.10,.18,.26),smoothstep(-.9,.34,d.x));
    float3 c = mix(haze,float3(.012,.027,.082),h);
    float edge = pow(saturate(dot(d,normalize(float3(-.42,.085,-1.)))),80.);
    c += float3(1.6,.62,.14)*edge;
    return c;
}
float3 finish(float3 c) {
    c *= 1.17;
    return pow(saturate((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14)),float3(.45455));
}
fragment float4 backdrop(Screen s [[stage_in]],constant Params& u [[buffer(0)]]) {
    float2 xy = (s.uv*2.-1.)*float2(u.aspect,-1.);
    float3 d = normalize(tilt(float3(xy,-3.48),-.137));
    float3 c = sky(d);
    float horizon = d.y;
    for(int k=0;k<5;k++) {
        float f = k*3.57+5., x = d.x+.5*sin(f);
        float ridge = -.013*k+.055*sin(x*f)+.022*sin(x*3.3*f)
                    + .008*cos(7*x*f)+.003*cos(19*x*f);
        c = mix(c, mix(sky(float3(d.x,0,-1)),float3(.008,.014,.047),.47+.11*k),
                smoothstep(-.002,.002,ridge-horizon));
    }
    if(horizon < -.046) {
        float t = -3.94/horizon;
        float3 p = d*t+float3(0,0,10.4);
        float r = length(p.xz);
        float wave = sin(16.*r-u.time*2.)*.014 + .006*cos(17.*p.x+2.*p.z+u.time);
        float3 n = normalize(float3(wave,1.,.011*sin(p.z*13.+u.time)+wave));
        float3 ref = sky(reflect(d,n));
        float3 sea = ref*(.28+.42*pow(1.+horizon,6.));
        sea += float3(1.,.34,.08)*pow(saturate(.91-abs(d.x+.418+wave)*4.+wave*4.),5.);
        sea += float3(.025,.36,.48)*exp(-.15*r*r)*(.58+.35*cos(28.*r-2.*u.time));
        c = mix(c,sea,smoothstep(.046,.064,-horizon));
    }
    c *= 1.-.14*dot(xy,xy)*.65;
    // A small colour witness is enabled only during the input timing test.
    if(u.signal && all(s.uv > float2(.055,.085)) && all(s.uv < float2(.095,.145)))
        return (u.signal & 1) ? float4(1,0,1,1) : float4(0,1,0,1);
    return float4(finish(c),1);
}
fragment float4 shade(Vertex v [[stage_in]],constant Params& u [[buffer(0)]]) {
    float3 n=normalize(v.normal), eye=normalize(float3(0,1.45,10.4)-v.p);
    float3 l=keyLight(), r=reflect(-eye,n);
    float rim=pow(1.-saturate(dot(n,eye)),3.);
    float3 gold=float3(1.,.48,.125), cyan=float3(.02,.6,.68);
    float3 base=mix(float3(.009,.035,.09),cyan,smoothstep(-1.8,1.8,v.p.y));
    float shine=pow(saturate(dot(r,l)),80.);
    float3 env=sky(r)+float3(.16,.24,.37)*smoothstep(.48,.5,r.y);
    env += float3(1.,.91,.8)*smoothstep(.972,.986,dot(r,normalize(float3(-.48,.67,-.48))))*4.;
    env += float3(.22,.7,1.)*smoothstep(.968,.98,r.x);
    if(v.material<.5) {
        float phase=v.uv.x*6.-u.time*.13;
        float cut=abs(fract(phase)-.5);
        float grid=abs(fract(phase*12.)-.5);
        float band=1.-smoothstep(.022,.026,cut);
        float stripe=1.-smoothstep(.026,.042,grid);
        base *= .48+.47*(.5+.5*cos(tau*(12.*v.uv.y+18.*v.uv.x)));
        base = mix(base,gold,band);
        base += stripe*float3(.015,.037,.045);
        base += gold*exp(-abs(cut-.038)*460.)*2.;
    } else base=v.material<1.5 ? gold*1.8 : cyan*.34;
    float3 col=base*(.18+.92*saturate(dot(n,l)))+env*(.48+rim*.52)
                +gold*shine*2.+rim*mix(float3(.04,.36,.50),gold,saturate(-n.x));
    return float4(finish(col),1);
}
fragment float4 copyFrame(Screen s [[stage_in]],texture2d<float> src [[texture(0)]]) {
    constexpr sampler linearSampler(filter::linear,address::clamp_to_edge);
    return src.sample(linearSampler,s.uv);
}
