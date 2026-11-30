import {TransactionQueue,waitForMessage} from './transactionQueue';
import {subscribeMidiData,subscribeConnection,sendMidiBytes,disconnectMidi,connectUsbMidi,connectBleMidi} from './pocketMidiNative';
import {classifyInbound} from '../protocol/inboundMessage';
import {usbFrameToWire,bleFrameToWire,bleNotificationToUsbStyle} from '../protocol/framing';
import {MultiPacketReassembler} from '../protocol/multiPacketReassembler';
const INIT='8080F0050900010000000201020300F7';
const CLONE='8080F0030500010000000201020204F7';
const IR='8080F0020900010000000201020200F7';
const GLOBAL='8080F00B0900010000000201020100F7';
const NAMES='8080F0000E00010000000201020400F7';
const STATE='8080F0000900010000000201020401F7';
const HEADER='8080F00706000100000000';
function selectedIndex(hex){const h=String(hex||'').toUpperCase();if(h.length<34||h.slice(24,30)!=='020403')return null;const n=parseInt(h.slice(30,32),16)*16+parseInt(h.slice(32,34),16);return n>=0&&n<100?n:null;}
function splitDump(hex){
 const h=String(hex||'').toUpperCase();
 if(!h.startsWith('8080F0')||!h.endsWith('F7')||h.length<1624)throw new Error('Preset dump incomplete: complete device response was not received');
 return [[22,422],[422,822],[822,1222],[1222,1622],[1622,h.length-2]].map(([a,b])=>HEADER+h.slice(a,b)+'F7');
}
export class PocketMasterSession{
 constructor({onState=()=>{},onMessage=()=>{},onPresetChanged=()=>{}}={}){
  this.onState=onState;this.onMessage=onMessage;this.onPresetChanged=onPresetChanged;this.transport=null;this.connected=false;this.lastPresetIndex=null;
  this.queue=new TransactionQueue();this.reassembler=new MultiPacketReassembler();this.listeners=[];this.messageListeners=new Set();
  this.messageBus={addListener:cb=>{this.messageListeners.add(cb);return {remove:()=>this.messageListeners.delete(cb)};}};
 }
 attach(){
  if(this.listeners.length)return;
  this.listeners.push(subscribeMidiData(e=>this.handleData(e)));
  this.listeners.push(subscribeConnection(e=>{this.connected=e.state==='connected';if(!this.connected){this.queue.close();this.reassembler.reset();}else this.queue.reopen();this.onState({connected:this.connected,transport:e.detail||this.transport,state:e.state});}));
 }
 handleData(e){
  const raw=Uint8Array.from(e.bytes||[]),wire=e.transport==='ble'?bleNotificationToUsbStyle(raw):raw;
  if(!wire.length||wire[0]!==0xf0)return;
  const frame=this.reassembler.addPacket(wire);if(!frame)return;
  const m=classifyInbound(frame);if(m.type==='MALFORMED')return;
  const index=selectedIndex(m.hex);if(index!==null)this.lastPresetIndex=index;
  this.messageListeners.forEach(cb=>cb(m));this.onMessage(m);
  if(m.type==='PRESET_MODIFIED'||m.type==='PRESET_SAVED')this.onPresetChanged(m);
 }
 async connectUsb(id){this.setTransport('usb');this.queue.reopen();this.reassembler.reset();this.lastPresetIndex=null;await connectUsbMidi(id);this.connected=true;this.onState({connected:true,transport:'usb',state:'connected'});return this.initializeDevice();}
 async connectBle(id){this.setTransport('ble');this.queue.reopen();this.reassembler.reset();this.lastPresetIndex=null;await connectBleMidi(id);this.connected=true;this.onState({connected:true,transport:'ble',state:'connected'});return this.initializeDevice();}
 async initializeDevice(){
  const result={session:null,cloneNames:null,irNames:null,globalSettings:null,presetNames:[],currentPreset:null,currentPresetIndex:null,presetState:[],errors:[]},ble=this.transport==='ble';
  const steps=[
   ['session','Membuka sesi edit perangkat',()=>this.requestSessionInit(ble?5000:3000)],
   ['cloneNames','Membaca nama Clone',()=>this.requestUserNames('clone',ble?12000:8000)],
   ['irNames','Membaca nama User IR',()=>this.requestUserNames('ir',ble?12000:8000)],
   ['globalSettings','Membaca Global Settings',()=>this.requestGlobalSettings(ble?12000:8000)],
   ['presetNames','Membaca 100 nama preset',()=>this.requestPresetNames(ble?15000:10000)],
   ['currentPreset','Mendeteksi preset aktif',()=>Promise.resolve(this.lastPresetIndex===null?null:{index:this.lastPresetIndex,source:'device-notification'})],
   ['presetState','Membaca status, urutan, model dan parameter efek',()=>this.requestPresetState(ble?20000:15000)],
  ];
  this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:0,total:steps.length,label:'Menyiapkan komunikasi MIDI'}});
  for(let n=0;n<steps.length;n++){
   const [key,label,run]=steps[n];this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:n,total:steps.length,label}});
   try{result[key]=await run();const optional=key==='session'||key==='currentPreset',empty=Array.isArray(result[key])?!result[key].length:!result[key];if(empty&&!optional)result.errors.push(key+': perangkat tidak mengirim respons DATA yang valid.');if(key==='currentPreset'&&result[key])result.currentPresetIndex=result[key].index;}
   catch(err){result.errors.push(key+': '+(err?.message||'permintaan gagal'));}
  }
  this.onState({connected:true,transport:this.transport,state:result.errors.length?'ready_with_warnings':'ready',progress:{current:steps.length,total:steps.length,label:result.errors.length?'Sinkronisasi selesai dengan peringatan':'Sinkronisasi selesai'},initializationErrors:result.errors,initializationData:result});
  return result;
 }
 setTransport(v){this.transport=v;}
 async sendFrame(hex){if(!this.connected)throw new Error('Pocket Master is not connected');return sendMidiBytes(this.transport==='ble'?bleFrameToWire(hex):usbFrameToWire(hex));}
 async sendAndWait(frame,selector,timeout=5000){return this.queue.run(()=>waitForMessage(this.messageBus,()=>this.sendFrame(frame),selector,timeout));}
 async requestSessionInit(timeout=3000){const r=await this.sendAndWait(INIT,m=>m.type==='DATA'?m:null,timeout);return r?.hex||null;}
 async requestUserNames(kind='ir',timeout=8000){const r=await this.sendAndWait(kind==='clone'?CLONE:IR,m=>m.type==='DATA'?m:null,timeout);return r?.hex||null;}
 async requestGlobalSettings(timeout=8000){const r=await this.sendAndWait(GLOBAL,m=>m.type==='DATA'?m:null,timeout);return r?.hex||null;}
 async requestPresetNames(timeout=10000){const r=await this.sendAndWait(NAMES,m=>m.type==='DATA'?m:null,timeout);return r?[r.hex]:[];}
 async requestPresetState(timeout=15000){const r=await this.sendAndWait(STATE,m=>m.type==='DATA'?m:null,timeout);return r?splitDump(r.hex):[];}
 async uploadChunks({chunks,context='ir',commitSignature,onProgress,ackTimeoutMs=1200,ackRetries=10,commitTimeoutMs=6000}){
  if(!Array.isArray(chunks)||!chunks.length)throw new Error('Upload contains no SysEx chunks');
  const contextFrame=context==='clone'?CLONE:IR;
  return this.queue.run(async()=>{
   const ready=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),m=>m.type==='DATA'?m:null,5000);if(!ready)throw new Error('Device did not enter upload context');
   for(let n=0;n<chunks.length;n++){let ack=false;for(let attempt=0;attempt<ackRetries&&!ack;attempt++)ack=Boolean(await waitForMessage(this.messageBus,()=>this.sendFrame(chunks[n]),m=>m.type==='ACK'?m:null,ackTimeoutMs));if(!ack)return 'noAck';onProgress?.(n+1,chunks.length);}
   const committed=await waitForMessage(this.messageBus,()=>Promise.resolve(),m=>m.type==='DATA'&&m.hex.includes(commitSignature)?m:null,commitTimeoutMs);
   const refreshed=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),m=>m.type==='DATA'?m:null,5000);
   if(!refreshed)this.onMessage({type:'WARNING',detail:'Upload completed but slot names could not be refreshed'});
   return committed?'committed':'notCommitted';
  });
 }
 async disconnect(){this.queue.close();await disconnectMidi();this.connected=false;this.transport=null;this.lastPresetIndex=null;this.reassembler.reset();this.onState({connected:false,state:'disconnected'});}
 dispose(){this.listeners.forEach(x=>x.remove());this.listeners=[];this.messageListeners.clear();this.disconnect().catch(()=>{});}
}
