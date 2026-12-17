import { colorGrade } from "./scene";
const look = colorGrade();
export const quadVertex = /* glsl */ `
varying vec2 screen;
void main(){
  screen=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;

// Downsample first, then use a mip pyramid so the halo is stable when a
// narrow illuminated window or part of the astrolabe crosses a pixel.
export const extract = /* glsl */ `
varying vec2 screen;
uniform sampler2D image;
uniform vec2 pixel;
vec3 bright(vec2 p){
  vec3 c=texture2D(image,p).rgb;
  float l=max(max(c.r,c.g),c.b);
  return c*smoothstep(.86,2.1,l);
}
void main(){
  vec2 d=pixel*.83;
  vec3 color=bright(screen+d)+bright(screen-d)+bright(screen+vec2(d.x,-d.y))+bright(screen+vec2(-d.x,d.y));
  gl_FragColor=vec4(color*.25,1.);
}
`;

export const grade = /* glsl */ `
varying vec2 screen;
uniform sampler2D image, glow, depthMap;
uniform vec2 pixel, sunUV;
uniform float night, shafts;
uniform bool hdr;
float rangeAt(vec2 p){
  float depth=texture2D(depthMap,p).r;
  return .12/(1.-depth*(1.-.12/520.));
}
float contact(vec2 uv,float z){
  if(z>72.)return 1.;
  float ao=0.;
  vec2 delta=vec2(.79,.61);
  for(int i=0;i<8;i++){
    float rad=1.8+float(i)*1.64;
    vec2 offset=delta*rad*pixel;
    float diff=z-rangeAt(uv+offset);
    float scale=.0021*z*rad;
    ao+=smoothstep(.22*scale,1.8*scale,diff)*(1.-smoothstep(.18,1.3,diff));
    delta=mat2(-.7374,.6755,-.6755,-.7374)*delta;
  }
  return 1.-ao*.061;
}
vec3 filmic(vec3 rgb){
  vec3 x=max(vec3(0.),rgb);
  return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.);
}
void main(){
  vec3 rgb=texture2D(image,screen).rgb;
  float z=rangeAt(screen);
  rgb*=contact(screen,z);
  vec3 bloom=textureLod(glow,screen,.8).rgb*.33+textureLod(glow,screen,2.3).rgb*.39+textureLod(glow,screen,4.45).rgb*.35;
  rgb+=bloom*(hdr?${look.bloom}:.055);
  vec2 d=sunUV-screen;
  if(shafts>0. && dot(d,d)<.27){
    float sun=0.;
    for(int i=0;i<12;i++){
      vec2 pos=screen+d*(float(i)+.25)*.067;
      sun+=step(.99999,texture2D(depthMap,pos).r);
    }
    rgb+=vec3(1.,.59,.29)*shafts*sun*.005*exp(-dot(d,d)*16.);
  }
  vec2 edge=screen-.5;
  rgb*=1.-dot(edge,edge)*.36;
  vec3 col=filmic(rgb*${look.exposure}*${look.tint}*mix(.87,.9,night));
  float l=dot(col,vec3(.2126,.7152,.0722));
  col=mix(vec3(l),col,${look.saturation});
  col=pow(max(col,vec3(0.)),vec3(.454545));
  col+=.0035*(fract(dot(gl_FragCoord.xy,vec2(.75487766,.56984029)))-.5);
  gl_FragColor=vec4(col,1.);
}
`;
