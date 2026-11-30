import {TransactionQueue,waitForMessage} from './transactionQueue';
import {subscribeMidiData,subscribeConnection,sendMidiBytes,disconnectMidi,connectUsbMidi,connectBleMidi} from './pocketMidiNative';
import {classifyInbound} from '../protocol/inboundMessage';
import {nativeMidiFrameToWire,bleNotificationToUsbStyle} from '../protocol/framing';
import {MultiPacketReassembler} from '../protocol/multiPacketReassembler';
const CLONE='8080F0030500010000000201020204F7';
const IR='8080F0020900010000000201020200F7';
const GLOBAL='8080F00B0900010000000201020100F7';
const NAMES='8080F0000E00010000000201020400F7';
const CURRENT='8080F0000700010000000201020403F7';
const MODIFIED='8080F0010500010000000201020405F7';
const STATE='8080F0000900010000000201020401F7';
function selectedIndex(hex){const h=String(hex||'').toUpperCase();if(h.length<34||h.slice(24,30)!=='020403')return null;const n=parseInt(h.slice(30,32),16)*16+parseInt(h.slice(32,34),16);return n>=0&&n<100?n:null;}
export class PocketMasterSession{
 constructor({onState=()=>{},onMessage=()=>{},onPresetChanged=()=>{}}={}){
  this.onState=onState;this.onMessage=onMessage;this.onPresetChanged=onPresetChanged;this.transport=null;this.connected=false;this.lastPresetIndex=null;
  this.queue=new TransactionQueue();this.reassembler=new MultiPacketReassembler();this.listeners=[];this.messageListeners=new Set();this.modifiedPollTimer=null;this.modifiedPollPending=false;
  this.messageBus={addListener:cb=>{this.messageListeners.add(cb);return {remove:()=>this.messageListeners.delete(cb)};}};
 }
 attach(){
  if(this.listeners.length)return;
  this.listeners.push(subscribeMidiData(e=>this.handleData(e)));
  this.listeners.push(subscribeConnection(e=>{this.connected=e.state==='connected';if(!this.connected){this.stopModifiedPolling();this.queue.close();this.reassembler.reset();}else this.queue.reopen();this.onState({connected:this.connected,transport:e.detail||this.transport,state:e.state});}));
 }
 handleData(e){
  const raw=Uint8Array.from(e.bytes||[]),wire=e.transport==='ble'?bleNotificationToUsbStyle(raw):raw;
  if(!wire.length||wire[0]!==0xf0)return;
  const frames=this.reassembler.addPacket(wire);if(!frames?.length)return;
  const first=classifyInbound(frames[0]);if(first.type==='MALFORMED')return;
  const m={...first,frames};
  for(const frame of frames){const index=selectedIndex(frame);if(index!==null)this.lastPresetIndex=index;}
  this.messageListeners.forEach(cb=>cb(m));this.onMessage(m);
  if(m.type==='PRESET_MODIFIED'||m.type==='PRESET_SAVED')this.onPresetChanged(m);
 }
 async connectUsb(id){this.stopModifiedPolling();this.setTransport('usb');this.queue.reopen();this.reassembler.reset();this.lastPresetIndex=null;await connectUsbMidi(id);this.connected=true;this.onState({connected:true,transport:'usb',state:'connected'});const result=await this.initializeDevice();this.startModifiedPolling();return result;}
 async connectBle(id){this.stopModifiedPolling();this.setTransport('ble');this.queue.reopen();this.reassembler.reset();this.lastPresetIndex=null;await connectBleMidi(id);this.connected=true;this.onState({connected:true,transport:'ble',state:'connected'});const result=await this.initializeDevice();this.startModifiedPolling();return result;}
 async initializeDevice(){
  const result={cloneNames:[],irNames:[],globalSettings:[],presetNames:[],currentPreset:null,currentPresetIndex:null,presetState:[],errors:[]},ble=this.transport==='ble';
  const steps=[
   ['cloneNames','Membaca nama Clone',()=>this.requestUserNames('clone',ble?12000:8000)],
   ['irNames','Membaca nama User IR',()=>this.requestUserNames('ir',ble?12000:8000)],
   ['globalSettings','Membaca Global Settings',()=>this.requestGlobalSettings(ble?12000:8000)],
   ['presetNames','Membaca 100 nama preset',()=>this.requestPresetNames(ble?15000:10000)],
   ['currentPreset','Mendeteksi preset aktif',()=>this.requestCurrentPreset(ble?10000:7000)],
   ['presetState','Membaca status, urutan, model dan parameter efek',()=>this.requestPresetState(ble?20000:15000)],
  ];
  this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:0,total:steps.length,label:'Menyiapkan komunikasi MIDI'}});
  for(let n=0;n<steps.length;n++){
   const [key,label,run]=steps[n];this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:n,total:steps.length,label}});
   try{result[key]=await run();const optional=false,empty=Array.isArray(result[key])?!result[key].length:!result[key];if(empty&&!optional)result.errors.push(key+': perangkat tidak mengirim respons DATA yang valid.');if(key==='currentPreset'&&result[key])result.currentPresetIndex=result[key].index;}
   catch(err){result.errors.push(key+': '+(err?.message||'permintaan gagal'));}
  }
  this.onState({connected:true,transport:this.transport,state:result.errors.length?'ready_with_warnings':'ready',progress:{current:steps.length,total:steps.length,label:result.errors.length?'Sinkronisasi selesai dengan peringatan':'Sinkronisasi selesai'},initializationErrors:result.errors,initializationData:result});
  return result;
 }
 setTransport(v){this.transport=v;}
 startModifiedPolling(){
  if(this.modifiedPollTimer||!this.connected)return;
  this.modifiedPollTimer=setInterval(async()=>{
   if(!this.connected||this.modifiedPollPending)return;
   this.modifiedPollPending=true;
   try{await this.sendAndWait(MODIFIED,m=>m.type==='PRESET_MODIFIED'||m.type==='PRESET_SAVED'?m:null,1500);}
   catch{}
   finally{this.modifiedPollPending=false;}
  },3000);
 }
 stopModifiedPolling(){
  if(this.modifiedPollTimer){clearInterval(this.modifiedPollTimer);this.modifiedPollTimer=null;}
  this.modifiedPollPending=false;
 }
 async sendFrame(hex){if(!this.connected)throw new Error('Pocket Master is not connected');return sendMidiBytes(nativeMidiFrameToWire(hex));}
 async sendAndWait(frame,selector,timeout=5000){return this.queue.run(()=>{this.reassembler.reset();return waitForMessage(this.messageBus,()=>this.sendFrame(frame),selector,timeout);});}
 async sendAndWaitForAck(frame,timeout=1200){const message=await this.sendAndWait(frame,item=>item.type==='ACK'?item:null,timeout);return Boolean(message);}
 async requestUserNames(kind='ir',timeout=8000){const r=await this.sendAndWait(kind==='clone'?CLONE:IR,m=>m.type==='DATA'?m:null,timeout);return r?.frames||[];}
 async requestGlobalSettings(timeout=8000){const r=await this.sendAndWait(GLOBAL,m=>m.type==='DATA'?m:null,timeout);return r?.frames||[];}
 async requestPresetNames(timeout=15000){const r=await this.sendAndWait(NAMES,m=>m.type==='DATA'&&m.frames?.length>=20?m:null,timeout);return r?.frames||[];}
 async requestCurrentPreset(timeout=8000){const r=await this.sendAndWait(CURRENT,m=>m.type==='DATA'&&selectedIndex(m.hex)!==null?m:null,timeout);const index=r?selectedIndex(r.hex):null;return index===null?null:{index,source:'device-query'};}
 async requestPresetState(timeout=20000){const r=await this.sendAndWait(STATE,m=>m.type==='DATA'&&m.frames?.length>=5?m:null,timeout);return r?.frames||[];}
 async uploadChunks({chunks,context='ir',commitSignature,onProgress,ackTimeoutMs=1200,ackRetries=10,commitTimeoutMs=6000}){
  if(!Array.isArray(chunks)||!chunks.length)throw new Error('Upload contains no SysEx chunks');
  const contextFrame=context==='clone'?CLONE:IR;
  return this.queue.run(async()=>{
   this.reassembler.reset();
   const ready=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),m=>m.type==='DATA'?m:null,5000);if(!ready)throw new Error('Device did not enter upload context');
   for(let n=0;n<chunks.length;n++){let ack=false;for(let attempt=0;attempt<ackRetries&&!ack;attempt++)ack=Boolean(await waitForMessage(this.messageBus,()=>this.sendFrame(chunks[n]),m=>m.type==='ACK'?m:null,ackTimeoutMs));if(!ack)return 'noAck';onProgress?.(n+1,chunks.length);}
   const committed=await waitForMessage(this.messageBus,()=>Promise.resolve(),m=>m.type==='DATA'&&(m.frames||[m.hex]).some(frame=>frame.includes(commitSignature))?m:null,commitTimeoutMs);
   const refreshed=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),m=>m.type==='DATA'?m:null,5000);
   if(!refreshed)this.onMessage({type:'WARNING',detail:'Upload completed but slot names could not be refreshed'});
   return committed?'committed':'notCommitted';
  });
 }
 async disconnect(){this.stopModifiedPolling();this.queue.close();await disconnectMidi();this.connected=false;this.transport=null;this.lastPresetIndex=null;this.reassembler.reset();this.onState({connected:false,state:'disconnected'});}
 dispose(){this.listeners.forEach(x=>x.remove());this.listeners=[];this.messageListeners.clear();this.disconnect().catch(()=>{});}
}
