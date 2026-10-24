const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
app.setPath('userData',process.env.WA_CONTROL_PROFILE);
app.commandLine.appendSwitch('disable-features','DeclarativePerformanceObserver');
const record=(event,extra={})=>fs.writeSync(1,JSON.stringify({event,time:Date.now(),monotonicNs:process.hrtime.bigint().toString(),...extra})+'\n');
for(const event of ['before-quit','will-quit','quit'])app.on(event,(_event,code)=>record(event,{code}));
app.on('child-process-gone',(_event,value)=>record('child-process-gone',{type:value.type,reason:value.reason,exitCode:value.exitCode}));
process.once('exit',code=>record('node-exit',{code}));
app.on('window-all-closed',()=>app.quit());
app.whenReady().then(async()=>{
const window=new BrowserWindow({width:800,height:600,show:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
window.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
window.on('closed',()=>record('window-closed'));
await window.loadURL('data:text/html,'+encodeURIComponent('<title>WorkAnything own Electron quit control</title><style>body{font:24px system-ui;background:#f6f5f2;color:#282827;margin:48px}</style><p>Own Electron window</p><p>Native shutdown comparison</p>'));
await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
record('ready',{pid:process.pid,versions:process.versions,dpoDisabled:app.commandLine.getSwitchValue('disable-features').includes('DeclarativePerformanceObserver')});
});
