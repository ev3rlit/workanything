import {unzipSync,zipSync,strFromU8,strToU8} from "fflate";
import * as Y from "yjs";
import {createHash} from "node:crypto";
import readline from "node:readline";
import {verifyDesign} from "./web-design.mjs";
import {fileURLToPath} from "node:url";
const lines=readline.createInterface({input:process.stdin});
let input;
for await(const line of lines){input=JSON.parse(line);break;}
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const files=unzipSync(Buffer.from(input.bundle,"base64"));
const manifest=JSON.parse(strFromU8(files["manifest.json"]));
if(manifest.format!=="workanything.bundle"||manifest.version!==1)throw Error("native bundle schema");
for(const file of manifest.files){if(files[file.path].byteLength!==file.bytes||hash(files[file.path])!==file.sha256)throw Error("native bundle integrity");}
const portable=JSON.parse(strFromU8(files["document.json"]));
const doc=new Y.Doc();Y.applyUpdate(doc,files["state.ydoc"]);
const body=doc.getMap("objects").get("note").get("text");
if(!(body instanceof Y.Text)||body.toString()!=="Rust 원문🙂")throw Error("Yjs native document");
body.insert(0,"Yjs🙂");portable.objects.find(o=>o.id==="note").text=body.toString();
files["document.json"]=strToU8(JSON.stringify(portable));files["state.ydoc"]=Y.encodeStateAsUpdate(doc);
delete files["manifest.json"];
files["manifest.json"]=strToU8(JSON.stringify({format:"workanything.bundle",version:1,files:Object.entries(files).map(([path,bytes])=>({path,bytes:bytes.byteLength,sha256:hash(bytes)}))}));
const design=await verifyDesign(input.design??[],fileURLToPath(new URL("../../../",import.meta.url)));
console.log(JSON.stringify({bundle:Buffer.from(zipSync(files,{level:6})).toString("base64"),design}));doc.destroy();
