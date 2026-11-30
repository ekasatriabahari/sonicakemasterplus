import {TransactionQueue,waitForMessage} from './transactionQueue';
import {subscribeMidiData,subscribeConnection,sendMidiBytes,disconnectMidi,connectUsbMidi,connectBleMidi} from './pocketMidiNative';
import {classifyInbound} from '../protocol/inboundMessage';
import {usbFrameToWire,bleNotificationToUsbStyle} from '../protocol/framing';
import {MultiPacketReassembler} from '../protocol/multiPacketReassembler';
export class PocketMasterSession{
 constructor({onState=()=>{},onMessage=()=>{},onPresetChanged=()=>{}}={}){
  this.onState=onState;this.onMessage=onMessage;this.onPresetChanged=onPresetChanged;this.transport=null;this.connected=false;
  this.queue=new TransactionQueue();this.reassembler=new MultiPacketReassembler();this.listeners=[];this.messageListeners=new Set();
  this.messageBus={addListener:callback=>{this.messageListeners.add(callback);return {remove:()=>this.messageListeners.delete(callback)};}};
 }
 attach(){
  if(this.listeners.length)return;
  this.listeners.push(subscribeMidiData(event=>this.handleData(event)));
  this.listeners.push(subscribeConnection(event=>{this.connected=event.state==='connected';if(!this.connected){this.queue.close();this.reassembler.reset();}else this.queue.reopen();this.onState({connected:this.connected,transport:event.detail||this.transport,state:event.state});}));
 }
 handleData(event){
  const raw=Uint8Array.from(event.bytes||[]),wire=event.transport==='ble'?bleNotificationToUsbStyle(raw):raw;
  if(!wire.length||wire[0]!==0xf0)return;
  const assembled=this.reassembler.addPacket(wire);if(!assembled)return;
  const message=classifyInbound(assembled);if(message.type==='MALFORMED')return;
  this.messageListeners.forEach(callback=>callback(message));this.onMessage(message);
  if(message.type==='PRESET_MODIFIED'||message.type==='PRESET_SAVED')this.onPresetChanged(message);
 }
 async connectUsb(id){this.setTransport('usb');this.queue.reopen();this.reassembler.reset();await connectUsbMidi(id);this.connected=true;this.onState({connected:true,transport:'usb',state:'connected'});return this.initializeDevice();}
 async connectBle(address){this.setTransport('ble');this.queue.reopen();this.reassembler.reset();await connectBleMidi(address);this.connected=true;this.onState({connected:true,transport:'ble',state:'connected'});return this.initializeDevice();}
 async initializeDevice(){
  const result={cloneNames:null,irNames:null,globalSettings:null,presetNames:[],currentPreset:null,currentPresetIndex:null,presetState:[],errors:[]},ble=this.transport==='ble';
  const steps=[
   ['cloneNames','Membaca nama Clone',()=>this.requestUserNames('clone',ble?10000:6000)],
   ['irNames','Membaca nama User IR',()=>this.requestUserNames('ir',ble?10000:6000)],
   ['globalSettings','Membaca Global Settings',()=>this.requestGlobalSettings(ble?10000:6000)],
   ['presetNames','Membaca 100 nama preset',()=>this.requestPresetNames(ble?25000:15000)],
   ['currentPreset','Mendeteksi preset aktif',()=>this.requestCurrentPreset(ble?8000:5000)],
   ['presetState','Membaca status, urutan, model dan parameter efek',()=>this.requestPresetState(ble?15000:10000)],
  ];
  this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:0,total:steps.length,label:'Menyiapkan komunikasi MIDI'}});
  for(let n=0;n<steps.length;n+=1){
   const [key,label,run]=steps[n];this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:n,total:steps.length,label}});
   try{result[key]=await run();if(key==='currentPreset')result.currentPresetIndex=result.currentPreset?.index??null;const empty=Array.isArray(result[key])?result[key].length===0:!result[key];if(empty)result.errors.push(key+': tidak menerima data yang diharapkan.');}
   catch(error){result.errors.push(key+': '+(error?.message||'permintaan gagal'));}
  }
  this.onState({connected:true,transport:this.transport,state:result.errors.length?'ready_with_warnings':'ready',progress:{current:steps.length,total:steps.length,label:result.errors.length?'Sinkronisasi selesai dengan peringatan':'Sinkronisasi selesai'},initializationErrors:result.errors,initializationData:result});
  return result;
 }
 setTransport(value){this.transport=value;}
 async sendFrame(hex){if(!this.connected)throw new Error('Pocket Master is not connected');return sendMidiBytes(usbFrameToWire(hex));}
 async sendAndWait(frame,selector,timeout=3000){return this.queue.run(()=>waitForMessage(this.messageBus,()=>this.sendFrame(frame),selector,timeout));}
 async sendAndWaitForAck(frame,timeout=1200){return Boolean(await this.sendAndWait(frame,item=>item.type==='ACK'?item:null,timeout));}
 async requestUserNames(kind='ir',timeout=8000){
  const clone=kind==='clone',frame=clone?'8080F0030500010000000201020204F7':'8080F0020900010000000201020200F7',field=clone?'1224':'1220';
  const reply=await this.sendAndWait(frame,item=>item.type==='DATA'&&item.field===field?item:null,timeout);return reply?.hex||null;
 }
 async requestGlobalSettings(timeout=8000){
  const reply=await this.sendAndWait('8080F00B0900010000000201020100F7',item=>item.type==='DATA'&&item.field==='1210'?item:null,timeout);return reply?.hex||null;
 }
 async requestPresetNames(timeout=20000){
  const reply=await this.sendAndWait('8080F0000E00010000000201020400F7',item=>item.type==='DATA'&&item.field==='1240'?item:null,timeout);return reply?[reply.hex]:[];
 }
 async requestCurrentPreset(timeout=6000){
  const reply=await this.sendAndWait('8080F0000700010000000201020403F7',item=>item.type==='DATA'&&item.field==='1243'&&item.payloadHex.length>=8?item:null,timeout);
  if(!reply)return null;const low=parseInt(reply.payloadHex.slice(4,6),16),high=parseInt(reply.payloadHex.slice(6,8),16),index=low|(high<<8);
  if(!Number.isInteger(index)||index<0||index>99)throw new Error('Current preset response contains an invalid preset index');
  return {hex:reply.hex,payloadHex:reply.payloadHex,index};
 }
 async requestPresetState(timeout=12000){
  const reply=await this.sendAndWait('8080F0000900010000000201020401F7',item=>item.type==='DATA'&&item.field==='1241'?item:null,timeout);
  return reply?[reply.hex]:[];
 }
 async uploadChunks({chunks,context='ir',commitSignature,onProgress,ackTimeoutMs=1200,ackRetries=10,commitTimeoutMs=6000}){
  if(!Array.isArray(chunks)||!chunks.length)throw new Error('Upload contains no SysEx chunks');
  const contextFrame=context==='clone'?'8080F0030500010000000201020204F7':'8080F0020900010000000201020200F7';
  return this.queue.run(async()=>{
   const contextReply=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),item=>item.type==='DATA'?item:null,5000);
   if(!contextReply)throw new Error('Device did not enter the upload context');
   for(let n=0;n<chunks.length;n+=1){let acked=false;for(let attempt=0;attempt<ackRetries&&!acked;attempt+=1){acked=Boolean(await waitForMessage(this.messageBus,()=>this.sendFrame(chunks[n]),item=>item.type==='ACK'?item:null,ackTimeoutMs));}if(!acked)return 'noAck';if(onProgress)onProgress(n+1,chunks.length);}
   const commit=await waitForMessage(this.messageBus,()=>Promise.resolve(),item=>item.type==='DATA'&&item.hex.includes(commitSignature)?item:null,commitTimeoutMs);
   const refresh=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),item=>item.type==='DATA'?item:null,5000);
   if(!refresh)this.onMessage({type:'WARNING',detail:'Upload completed but slot names could not be refreshed'});return commit?'committed':'notCommitted';
  });
 }
 async disconnect(){this.queue.close();await disconnectMidi();this.connected=false;this.transport=null;this.reassembler.reset();this.onState({connected:false,state:'disconnected'});}
 dispose(){this.listeners.forEach(listener=>listener.remove());this.listeners=[];this.messageListeners.clear();this.disconnect().catch(()=>{});}
}
