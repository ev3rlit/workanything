/** Injected only in the opaque renderer. send() is the existing nonce-scoped request bridge. */
export const channelClient = String.raw`
const listening = new Map(), recent = new Map(), handlers = new Map(), jobs = new Map();
let reduced = true;
const motionListeners = new Set();
const motion = Object.freeze({
  getSnapshot: () => reduced,
  subscribe(fn) {
    if(typeof fn!=="function") throw Error("BAD_VALUE");
    motionListeners.add(fn);
    return () => {motionListeners.delete(fn);};
  }
});
function currentReading(change) {
  const expires = change.packet?.expiresAt;
  return expires !== undefined && Date.now() >= expires ? {status:"stale"} : change;
}
function notifyOne(callback, change) {
  try { callback(structuredClone(currentReading(change))); } catch (e) { report(e); }
}
async function acceptChannel(message) {
  const {name, change, callId, method} = message;
  if (method === "channel.motion") {
    if (typeof message.reduced !== "boolean" || reduced === message.reduced) return;
    reduced = message.reduced;
    for (const fn of [...motionListeners]) { try { fn(); } catch (e) { report(e); } }
  } else if (method === "channel.delivery") {
    if (message.mode !== "event" || !change.packet) recent.set(name,currentReading(change));
    for (const fn of listening.get(name) || []) notifyOne(fn,change);
  } else if (method === "channel.cancel") {
    jobs.get(callId)?.abort();
  } else if (method === "channel.invoke") {
    const controller=new AbortController();
    jobs.set(callId,controller);
    const signal=controller.signal, handler=handlers.get(name), deadline=message.deadline;
    const assertCurrent=()=>{
      if(signal.aborted || !handler || handlers.get(name)!==handler) throw Error("CANCELLED");
      if(!Number.isFinite(deadline) || Date.now()>=deadline){
        controller.abort(Error("TIMEOUT"));
        throw signal.reason;
      }
    };
    let result;
    try {
      assertCurrent();
      const value=await handler(message.value,Object.freeze({signal,assertCurrent,id:message.id,deadline}));
      assertCurrent(); result={value,success:true};
    } catch { result={success:false}; }
    finally { jobs.delete(callId); }
    if (!signal.aborted) await send("channel.reply",{name,callId,...result}).catch(()=>{});
  }
}
const channels=Object.freeze({
  motion,
  publish:(name,value)=>send("channel.publish",{name,value}),
  clear:name=>send("channel.clear",{name}),
  subscribe(name,callback){
    if(typeof callback!=="function")throw Error("BAD_PORT");
    const group=listening.get(name)||new Set();
    group.add(callback);listening.set(name,group);
    if(recent.has(name))notifyOne(callback,recent.get(name));
    return ()=>{group.delete(callback);if(!group.size)listening.delete(name)};
  },
  async request(name,value,options={}){
    if(options.signal?.aborted)throw Error("CANCELLED");
    const callId=String(++seq);
    const cancel=()=>{void send("channel.abort",{callId}).catch(()=>{});};
    options.signal?.addEventListener("abort",cancel,{once:true});
    try{return await send("channel.request",{name,value,callId,id:options.id,timeoutMs:options.timeoutMs});}
    finally{options.signal?.removeEventListener("abort",cancel);}
  },
  async handle(name,fn){
    if(handlers.has(name)||typeof fn!=="function")throw Error("BAD_PORT");
    handlers.set(name,fn);
    try{await send("channel.handle",{name});}catch(e){handlers.delete(name);throw e;}
    return async()=>{if(handlers.get(name)===fn){handlers.delete(name);await send("channel.unhandle",{name});}};
  }
});
`;
