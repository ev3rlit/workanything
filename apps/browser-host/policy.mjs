export class HostError extends Error { constructor(code,message,status=400){super(message);this.code=code;this.status=status;} }
export function fail(code,message,status=400){throw new HostError(code,message,status);}
export function id(value,name='ID'){if(typeof value!=='string'||!value||value.length>128||! /^[\w.-]+$/.test(value))fail('BROWSER_INPUT',`${name} 형식 오류`);return value;}
export function url(value){let parsed;try{parsed=new URL(value);}catch{fail('BROWSER_URL','HTTP(S) URL이 필요합니다');}if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.href.length>8192)fail('BROWSER_URL','계정정보 없는 HTTP(S) URL이 필요합니다');return parsed.href;}
export function publicUrl(value){try{const parsed=new URL(url(value));parsed.search='';parsed.hash='';return parsed.href;}catch{return '';}}
export function number(value,min,max,name){if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)fail('BROWSER_INPUT',`${name}: ${min}~${max} 범위입니다`);return value;}
export const PRESETS={desktop:{width:1280,height:800},tablet:{width:768,height:1024},phone:{width:390,height:844}};
export function viewport(input={}){const device=typeof input.device==='string'&&input.device in PRESETS?input.device:'desktop',base=PRESETS[device];return {device,width:Math.round(number(input.width??base.width,240,1920,'화면 너비')),height:Math.round(number(input.height??base.height,200,1440,'화면 높이')),zoom:number(input.zoom??1,.5,2,'확대')};}
export function actor(value){if(!value||typeof value!=='object')fail('BROWSER_ACTOR','인증된 실행 host만 사용할 수 있습니다',403);return {id:id(value.id,'사용자 ID'),name:String(value.name??'참여자').slice(0,100),editor:value.editor===true,operator:value.operator===true};}
export function readable(session,who,canvas){if(!session||session.canvasId!==canvas)fail('BROWSER_GONE','브라우저 세션이 없습니다. 실행 host가 재시작되었을 수 있습니다.',404);if(session.owner!==who.id&&!session.shared)fail('BROWSER_PRIVATE','공유하지 않은 개인 브라우저입니다',403);return session;}
export function controlled(session,who,canvas){readable(session,who,canvas);if(!who.editor||session.controller!==who.id)fail('BROWSER_CONTROL','현재 입력 담당자만 페이지를 조작할 수 있습니다',403);}
export function owned(session,who,canvas){readable(session,who,canvas);if(session.owner!==who.id||!who.operator)fail('BROWSER_OWNER','생성한 서버 운영자만 공유·입력 제어를 변경할 수 있습니다',403);}
export function safeEnvironment(){const result={};for(const key of ['PATH','LANG','LC_ALL','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','TMPDIR','TEMP','TMP','SystemRoot','WINDIR'])if(process.env[key])result[key]=process.env[key];return result;}
