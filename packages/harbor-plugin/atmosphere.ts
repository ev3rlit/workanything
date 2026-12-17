export const common = /* glsl */ `
uniform float clock, dusk, twilight, night, mist, clouds, wind, windTime, lights;
uniform vec3 sun, moon, horizon, key, keyColor;
uniform sampler2D noiseMap;
const float PI=3.14159265;
float sq(float x) { return x*x; }
float hash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return texture2D(noiseMap,(i+f+.5)/256.).r;
}
float fbm(vec2 p){
  mat2 m=mat2(1.65,1.22,-1.22,1.65);
  float a=noise(p)*.5;
  p=m*p+4.1; a+=noise(p)*.25;
  p=m*p+7.2; a+=noise(p)*.14;
  p=m*p; a+=noise(p)*.075;
  return a+.035*noise(m*p);
}
vec3 air(vec3 color,vec3 p,vec3 dir){
  float distanceToEye=length(p-cameraPosition);
  float seaMist=exp(-max(0.,p.y)*.135);
  float depth=distanceToEye*(.0004+mist*mist*.011+seaMist*mist*mist*.021);
  depth+=max(0.,distanceToEye-61.)*.006;
  vec3 veil=mix(horizon,vec3(.09,.29,.71)*(1.-night*.94),.71)*.76;
  veil+=keyColor*pow(max(0.,dot(dir,key)),18.)*.087;
  return mix(color,veil,1.-exp(-depth));
}
`;

export const shadow = /* glsl */ `uniform mat4 sunMatrix;
uniform highp sampler2DShadow sunlight;
float visibility(vec3 p,vec3 n){
  vec3 st=(sunMatrix*vec4(p+n*.041,1.)).xyz*.5+.5;
  if(max(abs(st.x-.5),abs(st.y-.5))>.497)return 1.;
  st.z-=.00044;
  float a=0.;
  vec2 h=vec2(.00039,.00022);
  a+=texture(sunlight,st+vec3(h,0.));
  a+=texture(sunlight,st-vec3(h,0.));
  a+=texture(sunlight,st+vec3(-h.y,h.x,0.));
  a+=texture(sunlight,st-vec3(-h.y,h.x,0.));
  return a*.25;
}
`;

export const skyVertex = /* glsl */ `
varying vec3 ray;
void main(){
  ray=position;
  gl_Position=(projectionMatrix*viewMatrix*vec4(position,0.)).xyww;
}
`;

export const skyFragment =
  common +
  /* glsl */ `
varying vec3 ray;
uniform highp sampler3D volume;
float field(vec3 p){
  vec3 q=p*.015625;
  return texture(volume,q).r*.56+texture(volume,q*2.13).r*.26+texture(volume,q*4.52).r*.125+texture(volume,q*9.14).r*.055;
}
// Ray march a shallow bank of cumulus. Compare density towards the key at
// each occupied sample, retaining the warm silver lining as the sun sets.
vec3 cumulus(vec3 d,vec3 sky,float solar) {
  vec3 ray=vec3(d.x,d.y+.17,d.z);
  vec3 origin=vec3(windTime*.068+1.3,4.12,22.13);
  float rayStep=1.32/(ray.y*16.);
  float start=1.65/ray.y;
  float cover=.785-clouds*.48;
  float opacity=0.;
  vec3 cloud=vec3(0.);
  vec3 top=mix(vec3(1.18,1.36,1.45),vec3(2.15,.81,.35),twilight);
  vec3 base=mix(vec3(.16,.33,.64),vec3(.235,.111,.276),twilight);
  top=mix(top,vec3(.072,.13,.32),night);
  base=mix(base,vec3(.012,.009,.065),night);
  float glare=pow(solar,11.);
  for(int j=0;j<16;j++){
    float h=(float(j)+.5)/16.;
    vec3 p=origin+ray*(start+(float(j)+.5)*rayStep);
    float cap=sq(h*2.-1.)*.24;
    float f=field(p);
    float density=f-cover-cap;
    if(density>0.){
      float light=field(p+key*.36);
      float nl=clamp(.59+(f-light)*3.6+h*.34-density*2.7,0.,1.);
      float absorb=(1.-exp(-density*rayStep*17.))*(1.-opacity);
      vec3 rim=vec3(1.,.83,.56)*glare*(1.-night)*max(0.,1.-density*7.);
      cloud+=absorb*(mix(base,top,nl)+rim*1.4);
      opacity+=absorb;
      if(opacity>.985)break;
    }
  }
  float fade=smoothstep(.0,.14,d.y)*min(1.,clouds*5.);
  return sky*(1.-opacity*fade)+cloud*fade;
}
float stars(vec2 p,float size){
  vec2 cell=floor(p),uv=fract(p)-.5;
  float h=hash(cell);
  vec2 jitter=vec2(hash(cell+2.),hash(cell-4.))-.5;
  return smoothstep(.93,1.,h)*(1.-smoothstep(0.,size,length(uv-jitter*.62)))*(.83+.17*sin(clock*2.+h*430.));
}
vec3 sky(vec3 d){
  float elevation=max(d.y,0.);
  vec3 zenith=mix(vec3(.001,.095,.415),vec3(.069,.033,.212),twilight);
  zenith=mix(zenith,vec3(.001,.004,.027),night);
  float g=1.-exp(-elevation*6.2);
  vec3 col=mix(horizon,zenith,pow(g,.69));
  float solar=max(dot(d,sun),0.),lunar=max(dot(d,moon),0.);
  float halo=pow(solar,8.);
  vec3 peach=mix(vec3(1.,.82,.56),vec3(1.,.32,.09),twilight);
  col+=peach*(halo*.12+pow(solar,96.)*.48+pow(solar,1600.)*1.9)*(1.-night);
  col+=peach*vec3(6.,5.,4.)*smoothstep(.99942,.99952,solar)*(1.-night);
  if(night>.001){
    vec2 uv=d.xy/(.26+abs(d.z));
    float band=exp(-sq((d.x*.52+d.y-.18)*4.));
    float nebula=fbm(uv*6.7);
    col+=night*band*vec3(.067,.085,.231)*sq(nebula*1.35);
    float dots=stars(uv*98.,.153)+stars(uv*35.,.12)*2.5;
    col+=vec3(.74,.87,1.)*dots*night*smoothstep(.008,.19,d.y);
    float cut=dot(d,normalize(moon+vec3(.018,.012,0.)));
    float disc=smoothstep(.99919,.99926,lunar)*(1.-smoothstep(.99922,.99929,cut));
    col+=vec3(.52,.84,1.)*(disc*5.+pow(lunar,110.)*.24+pow(lunar,800.)*.72)*night;
  }
  if(d.y>.001 && clouds>.001){
    col=cumulus(d,col,solar);
    float cirrus=fbm(d.xz*vec2(3.,7.)/(d.y+.12)+windTime*.041);
    col+=vec3(.54,.64,.78)*smoothstep(.59,.91,cirrus)*clouds*(1.-night*.93);
  }
  return col;
}
void main(){ gl_FragColor=vec4(sky(normalize(ray)),1.); }
`;

export const waterVertex = /* glsl */ `
varying vec3 world;
varying vec4 reflected;
uniform mat4 mirrorMatrix;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  reflected=mirrorMatrix*vec4(world,1.);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;

export const waterFragment =
  common +
  shadow +
  /* glsl */ `
varying vec3 world;
varying vec4 reflected;
uniform sampler2D reflection;
uniform vec4 hulls[BOATS];
float waterline(vec2 p){
  float distanceToBoat=12.;
  for(int i=0;i<BOATS;i++){
    vec4 h=hulls[i];
    vec2 q=mat2(h.z,h.w,-h.w,h.z)*(p-h.xy);
    // A narrow band at the freeboard, stretched towards bow and stern.
    distanceToBoat=min(distanceToBoat,length(q*vec2(1.,.236))-.755);
  }
  return distanceToBoat;
}
float island(vec2 p,vec2 center,vec2 radii){
  return (length((p-center)/radii)-1.09)*min(radii.x,radii.y);
}
float shore(vec2 p){
  float a=min(island(p,vec2(0.,-3.),vec2(21.,14.)),island(p,vec2(0.,69.),vec2(21.,18.)));
  a=min(a,min(island(p,vec2(-21.,-6.),vec2(10.,9.)),island(p,vec2(23.,0.),vec2(12.,9.))));
  a=min(a,min(island(p,vec2(-42.,16.),vec2(9.,14.)),island(p,vec2(41.,22.),vec2(12.,19.))));
  if(p.y>12.5&&p.y<57.5)a=min(a,length(vec2(max(0.,abs(p.x)-3.13),mod(p.y+3.5,7.)-3.5))-.8);
  return max(a,0.);
}
void main(){
  vec3 dir=normalize(world-cameraPosition);
  vec2 p=world.xz;
  float t=windTime;
  vec2 q=vec2(p.x+sin(p.y*.74)*.5,p.y);
  vec2 a=texture2D(noiseMap,(q*vec2(.83,2.7)+vec2(.4,-1.32)*t)/256.).rg-.5;
  vec2 b=texture2D(noiseMap,(q.yx*vec2(5.,2.)+t*vec2(2.,-.57))/256.).gb-.5;
  vec2 ripple=(a+.55*b)*(.036+.19*wind);
  vec3 n=normalize(vec3(ripple.x,1.,ripple.y));
  float fresnel=.16+.77*pow(1.-max(0.,dot(-dir,n)),3.);
  vec2 uv=reflected.xy/reflected.w*.5+.5;
  vec3 mirror=texture2D(reflection,clamp(uv+ripple*.21,.002,.998)).rgb;
  float dist=shore(p);
  float hull=waterline(p);
  // Filter the shadow again over a wider footprint for the rippling sea.
  vec3 sampleAt=world+vec3(a.x,0.,a.y)*.84;
  vec3 up=vec3(0.,1.,0.);
  vec3 radius=vec3(.74,0.,.32);
  float sunlit=.32*visibility(sampleAt,up)
    +.17*(visibility(sampleAt+radius,up)+visibility(sampleAt-radius,up)
      +visibility(sampleAt+radius.zyx,up)+visibility(sampleAt-radius.zyx,up));
  float shallow=exp(-dist*.16);
  vec3 lagoon=mix(vec3(.001,.073,.157),vec3(.016,.6,.51),shallow);
  lagoon*=mix(vec3(1.),vec3(.08,.13,.27),night);
  lagoon*=.66+.46*noise(p*.31)+.16*a.y;
  vec2 refracted=p*1.61+a*.27;
  float caustic=1.-smoothstep(.003,.115,abs(noise(refracted+.45*t)-noise(refracted.yx*1.18-.32*t)));
  lagoon+=vec3(.042,.135,.123)*caustic*shallow*(1.-night);
  vec3 col=mix(lagoon*(.47+.53*sunlit),mirror,fresnel);
  col*=.4+.6*smoothstep(-.2,1.32,hull);
  float surf=noise(p*1.6+.52*t)+.58*noise(p*4.1-t*.71);
  float froth=1.-smoothstep(.19,.85,dist+surf*.89-.7+.26*sin(t*2.+p.y));
  froth+=.84*(1.-smoothstep(.026,.21,abs(dist+surf*.6-1.54-.53*sin(t*1.9+p.x))))*smoothstep(.45,.93,surf);
  float rings=sin(21.*hull-6.*t+surf*3.2);
  froth+=.6*(1.-smoothstep(.02,.36,hull+.19*a.x))*(.22+surf*.68);
  froth+=.5*max(0.,rings)*smoothstep(.64,1.12,surf)*(1.-smoothstep(.05,1.,hull));
  col=mix(col,vec3(.71,1.,.98)*(1.-night*.8)*(.62+.38*sunlit),clamp(froth,0.,1.));
  float shine=max(0.,dot(reflect(dir,n),key));
  col+=keyColor*(.14+.86*sunlit)*(pow(shine,640.)*2.31+pow(shine,46.)*.29);
  col+=vec3(.6,.92,1.)*pow(abs(a.x+a.y),16.)*max(0.,.65+wind)*(1.-night*.86);
  gl_FragColor=vec4(air(col,world,dir),1.);
}
`;
