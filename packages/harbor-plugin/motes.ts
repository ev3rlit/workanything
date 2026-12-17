import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
} from "three";
import { random } from "./geometry";

export function fireflies(uniforms: Record<string, { value: unknown }>) {
  const rnd = random(968);
  const coords = [];
  for (let i = 0; i < 350; i++) {
    if (i < 110)
      coords.push(-13 + rnd() * 10, 11.45 + rnd() * 2.41, 52 + rnd() * 8);
    else coords.push((rnd() - 0.5) * 32, 7 + rnd() * 8, 9 + rnd() * 41);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(coords, 3));
  return new Points(
    geometry,
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
      uniform float clock,wind,dusk,screenHeight;
      varying float energy;
      void main(){
        float phase=position.x+position.y*19.;
        float t=clock*.83+phase;
        vec3 p=position+vec3(.62*cos(t)+wind*sin(clock),.42*sin(t*1.4),.57*sin(t));
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        energy=(.52+.48*sin(t*2.+cos(phase)*3.))*smoothstep(.48,.88,dusk);
        gl_PointSize=clamp(.095*screenHeight/max(.9,gl_Position.w),2.,22.);
      }
    `,
      fragmentShader: /* glsl */ `
      varying float energy;
      void main(){
        float r=length(gl_PointCoord-.5)*2.;
        float falloff=exp(-r*r*6.)+exp(-r*r*72.)*2.8;
        gl_FragColor=vec4(vec3(1.,.92,.25)*falloff*energy,1.);
      }
    `,
    }),
  );
}
