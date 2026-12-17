import { common, shadow } from "./atmosphere";
import { surface as m } from "./geometry";

export const vertex = /* glsl */ `
attribute vec3 tint;
attribute vec2 detail;
varying vec3 world, pigment, outward;
varying vec2 cloth;
flat varying int kind;
uniform float clock, wind, windTime;
void main(){
  kind=int(detail.x+.5);
  pigment=tint;
  cloth=tint.rg;
  outward=normalize(mat3(modelMatrix)*normal);
  world=(modelMatrix*vec4(position,1.)).xyz;
  float k=detail.y;
  float t=windTime;
  if(kind==${m.flag}){
    world.z+=k*wind*.72*sin(k*8.-t*5.+world.y*.42+world.z);
    world.y+=k*.27*wind*sin(k*5.-t*3.+world.z);
    world.x+=sign(world.x)*k*.31*(wind-.5);
  }else if(kind==${m.sail}){
    world.x+=k*.27*wind*sin(t*3.+world.z);
  }else if(kind==${m.grass}||kind==${m.petal}||kind==${m.leaf}){
    world.x+=wind*k*(.17+.19*sin(world.x*1.28+world.z*.57-t*2.3));
    world.z+=wind*k*.08*cos(world.z*1.7-t*3.);
  }else if(kind==${m.bird}){
    world.y+=k*.49*sin(clock*4.+floor(position.x*.25));
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;

export const fragment =
  common +
  shadow +
  /* glsl */ `
varying vec3 world, pigment, outward;
varying vec2 cloth;
flat varying int kind;
uniform bool mirrored;
// Correlated Smith visibility and GGX normal distribution for the sun and
// lanterns. Roughness is perceptual. Clamp the lobe for sub-pixel gold trim.
vec3 highlight(vec3 n,vec3 view,vec3 l,float rough,vec3 f0){
  vec3 h=normalize(l+view);
  float nh=max(0.,dot(n,h)),nv=max(.002,dot(n,view)),nl=max(.002,dot(n,l));
  float a=sq(sq(rough));
  float D=a/(PI*sq(1.+nh*nh*(a-1.)));
  float V=.5/(nl*sqrt(nv*nv*(1.-a)+a)+nv*sqrt(nl*nl*(1.-a)+a));
  vec3 F=f0+(1.-f0)*pow(1.-clamp(dot(view,h),0.,1.),5.);
  return min(vec3(6.),D*V*F);
}
void main(){
  if(mirrored && world.y<0.) discard;
  vec3 v=normalize(cameraPosition-world);
  vec3 n=normalize(outward);
  if(kind==${m.rock}){
    n=normalize(mix(n,normalize(cross(dFdx(world),dFdy(world))),.63));
  }
  if(dot(n,v)<0.)n=-n;
  vec3 albedo=pigment;
  float metal=0., rough=.82,ao=1.;
  vec3 emission=vec3(0.);
  bool plant=kind==${m.leaf}||kind==${m.grass}||kind==${m.turf}||kind==${m.petal};
  vec2 uv=world.xz+world.y*vec2(.71,1.17);
  vec3 grain=texture2D(noiseMap,uv*.073).rgb;
  float stains=noise(uv*1.64);
  if(kind==${m.stone}||kind==${m.paving}||kind==${m.rock}||kind==${m.plaster}){
    float rock=float(kind==${m.rock});
    albedo*=.66+.25*stains+.21*grain.y+.14*noise(uv*.53);
    if(kind==${m.stone}&&abs(n.y)<.48){
      vec2 courses=vec2((world.x+world.z)*.78,world.y*1.68);
      courses.x+=floor(courses.y)*.5;
      vec2 line=abs(fract(courses)-.5);
      vec2 aa=max(fwidth(courses),vec2(.001));
      vec2 joint=(1.-smoothstep(vec2(.467)-aa,vec2(.5)+aa,line));
      albedo*=.83+.17*joint.x*joint.y+.09*hash(floor(courses));
    }
    if(kind==${m.paving}){
      rough=.26+.48*smoothstep(.21,.61,stains);
      ao*=.67+.33*(1.-smoothstep(1.93,3.23,abs(world.x)));
    }
    if(kind==${m.rock}){
      float strata=noise(world.xz*.22+world.y*vec2(.4,1.89));
      albedo*=.66+strata*.76;
      albedo=mix(albedo,vec3(.14,.23,.042),smoothstep(.48,.9,n.y+stains*.18)*.72);
      ao*=.38+.62*smoothstep(-.36,3.9,world.y);
    }
    n=normalize(n+(grain-.5)*(.077+rock*.045));
  }else if(kind==${m.gold}||kind==${m.inlay}||kind==${m.copper}){
    metal=kind==${m.copper}?.57:.84;
    rough=.205+stains*.19;
    albedo*=.74+grain.g*.32+stains*.19;
    n=normalize(n+(grain-.5)*.06);
  }else if(kind==${m.roof}||kind==${m.wood}){
    float grainLine=noise(world.xz*vec2(1.,21.)+world.y*1.3);
    albedo*=.78+grainLine*.45;
    if(kind==${m.roof})albedo*=.72+.28*smoothstep(.01,.15,fract(world.y*4.8));
  }else if(plant){
    albedo*=.55+.63*stains+.22*grain.y;
    if(kind==${m.turf}){
      albedo*=.52+.91*noise(uv*.49);
      ao*=.68;
    }
    n=normalize(n+vec3(0.,.38,0.));
    rough=.91;
  }else if(kind==${m.lamp}||kind==${m.glass}){
    float power=kind==${m.glass}?1.83:4.6;
    float intensity=lights*(.013+smoothstep(.34,.81,dusk));
    emission=albedo*power*intensity;
    albedo*=kind==${m.glass}?.013:.26;
    rough=.24;
  }else if(kind==${m.solar}){
    emission=albedo*(3.9+stains*2.);
  }else if(kind==${m.flag}||kind==${m.sail}){
    n=normalize(cross(dFdx(world),dFdy(world)));
    if(kind==${m.flag}){
      vec2 q=(cloth-vec2(.428,.5))*vec2(1.38,1.);
      float r=length(q);
      float x=abs(q.x)+abs(q.y);
      float star=pow(abs(q.x),.52)+pow(abs(q.y),.52);
      float symbol=min(abs(r-.234)-.014,min(star-.436,abs(x-.32)-.011));
      float hem=min(min(cloth.x,1.-cloth.x)*1.5,min(cloth.y,1.-cloth.y));
      float ink=min(min(symbol,hem-.026),abs(hem-.062)-.006);
      float aa=max(fwidth(ink),.003);
      albedo=mix(vec3(.56,.007,.026),vec3(1.,.61,.16),1.-smoothstep(-aa,aa,ink));
    }
    albedo*=.93+.17*grain.b;
  }

  float nv=clamp(dot(n,v),0.,1.);
  float nl=dot(n,key);
  float sunlit=visibility(world,n);
  float rim=pow(1.-nv,3.)*(kind==${m.rock}?.1:1.);
  vec3 bounce=mix(vec3(.23,.14,.115),vec3(.34,.56,.98),.5+.5*n.y);
  bounce=mix(bounce,vec3(.32,.255,.52)*(.8+.32*n.y),twilight);
  bounce=mix(bounce,vec3(.037,.069,.15)*(.86+.41*n.y),night);
  vec3 f0=mix(vec3(.04),albedo,metal);
  vec3 diffuse=albedo*(1.-metal*.86);
  vec3 col=bounce*diffuse*.78*ao;
  float wrap=plant?.26:.04;
  col+=keyColor*sunlit*max(0.,(nl+wrap)/(1.+wrap))*(diffuse+highlight(n,v,key,rough,f0));
  vec3 sky=mix(horizon,vec3(.14,.47,.91)*(1.-night*.86),smoothstep(-.17,.5,reflect(-v,n).y));
  col+=sky*(f0+rim*(1.-f0))*(1.-rough*.82)*ao;
  if(kind==${m.rock}&&length(world.xz)>89.){
    col=mix(vec3(.048,.11,.225),vec3(.28,.35,.54),smoothstep(3.,34.,world.y))*(1.-.9*night);
    col*=.63+.37*max(0.,nl);
  }
  if(plant||kind==${m.sail}||kind==${m.flag}){
    float transmitted=pow(max(0.,dot(-v,key)),2.);
    col+=albedo*keyColor*(.1+transmitted*.36)*sunlit;
  }
  // A warm harbour-side bounce picks up bevels facing away from the sun.
  vec3 fill=normalize(vec3(.71,.4,.58));
  float soft=max(0.,dot(fill,n));
  col+=(diffuse*.48+highlight(n,v,fill,max(.33,rough),f0)*.32)*soft*vec3(1.,.73,.45)*(1.-night*.9)*ao;
  float lampPower=lights*(.043+smoothstep(.2,.78,dusk));
  if(world.z>8.&&world.z<60.&&abs(world.x)<9.){
    for(int i=0;i<2;i++){
      vec3 delta=vec3(i==0?-3.:3.,10.59,clamp(floor(world.z/7.+.5),2.,8.)*7.)-world;
      float d2=dot(delta,delta);
      vec3 l=normalize(delta);
      col+=vec3(1.,.39,.066)*lampPower*(6.4/(.75+d2))*(diffuse+highlight(n,v,l,rough,f0))*max(0.,dot(n,l));
    }
  }
  if(length(world.xz)<18.){
    vec3 l=vec3(0.,19.,0.)-world;
    col+=vec3(1.,.44,.11)*albedo*(.38+lampPower)*(35./(11.+dot(l,l)))*(.45+.55*abs(dot(n,normalize(l))));
  }
  col+=emission;
  gl_FragColor=vec4(air(col,world,-v),1.);
}
`;
