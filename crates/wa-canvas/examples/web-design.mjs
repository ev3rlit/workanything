// Existing TS implementation is bundled only as a verification oracle.
import { build } from "esbuild";
import { isDeepStrictEqual } from "node:util";
import svgpath from "svgpath";
export async function verifyDesign(fixtures, root) {
  const built = await build({stdin:{contents:'export {resolveDesignTree,flattenDesignTree,pathSvg} from "./apps/web/src/design.ts";',resolveDir:root,sourcefile:"native-parity-oracle.ts"},bundle:true,write:false,platform:"node",format:"esm",logLevel:"silent"});
  const legacy=await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString("base64")}`);
  const normalize=node=>({id:node.id,kind:node.kind,x:node.x,y:node.y,width:node.width,height:node.height,text:node.text,foreground:node.data.design?.foreground??null,fontSize:node.data.design?.typography?.size??null,opacity:node.data.design?.opacity??null,theme:node.data.__resolvedTheme??null,instance:node.data.instance??null});
  // Legacy trees retain hidden nodes for inspector selection. Both products
  // exclude the entire hidden subtree from the visible flattened scene.
  const visible=node=>node.data.hidden?[]:[node,...node.children.flatMap(visible)];
  for(const fixture of fixtures){
    const expected=visible(legacy.resolveDesignTree(fixture.objects,fixture.rootId)).map(normalize);
    if(!isDeepStrictEqual(expected,fixture.native))throw Error(`${fixture.label}: native/legacy tree mismatch\n${JSON.stringify({native:fixture.native,legacy:expected})}`);
    for(const node of fixture.objects.filter(object=>object.kind==="path")){
      const actual=svgpath(fixture.paths[node.id]).segments,legacyPath=svgpath(legacy.pathSvg(node)).segments;
      if(!isDeepStrictEqual(actual,legacyPath))throw Error(`${fixture.label}: native/legacy Bezier segments mismatch`);
    }
  }
  return fixtures.map(fixture=>fixture.label);
}
