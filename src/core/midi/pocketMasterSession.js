import {TransactionQueue,waitForMessage} from './transactionQueue';
import {subscribeMidiData,subscribeConnection,sendMidiBytes,disconnectMidi,connectUsbMidi,connectBleMidi} from './pocketMidiNative';
import {classifyInbound} from '../protocol/inboundMessage';
import {nativeMidiFrameToWire} from '../protocol/framing';
import {bytesToHex} from '../protocol/hex';
import {MultiPacketReassembler} from '../protocol/multiPacketReassembler';

const CLONE='8080F0030500010000000201020204F7';
const IR='8080F0020900010000000201020200F7';
const GLOBAL='8080F00B0900010000000201020100F7';
const NAMES='8080F0000E00010000000201020400F7';
const CURRENT='8080F0000700010000000201020403F7';
const MODIFIED='8080F0010500010000000201020405F7';
const STATE='8080F0000900010000000201020401F7';
const NAME_TERMINATOR='8080F0030601050104000200000000F7';
const USB_PRESET_HEADER='8080F00706000100000000';

function selectedIndex(frame) {
  const hex=String(frame||'').toUpperCase();
  if(hex.length<34||hex.slice(24,30)!=='020403')return null;
  const high=parseInt(hex.slice(30,32),16);
  const low=parseInt(hex.slice(32,34),16);
  if(!Number.isFinite(high)||!Number.isFinite(low)||high>15||low>15)return null;
  const index=(high<<4)|low;
  return index>=0&&index<100?index:null;
}

function splitUsbPresetDump(hex) {
  if(typeof hex!=='string'||hex.length<1624)return [];
  return [
    USB_PRESET_HEADER+hex.slice(22,422)+'F7',
    USB_PRESET_HEADER+hex.slice(422,822)+'F7',
    USB_PRESET_HEADER+hex.slice(822,1222)+'F7',
    USB_PRESET_HEADER+hex.slice(1222,1622)+'F7',
    USB_PRESET_HEADER+hex.slice(1622),
  ];
}

export class PocketMasterSession {
  constructor({onState=()=>{},onMessage=()=>{},onPresetChanged=()=>{}}={}) {
    this.onState=onState;
    this.onMessage=onMessage;
    this.onPresetChanged=onPresetChanged;
    this.transport=null;
    this.connected=false;
    this.lastPresetIndex=null;
    this.queue=new TransactionQueue();
    this.reassembler=new MultiPacketReassembler();
    this.listeners=[];
    this.messageListeners=new Set();
    this.modifiedPollTimer=null;
    this.modifiedPollPending=false;
    this.diagnostics={txCount:0,rxEventCount:0,rxSysExCount:0,completeFrameCount:0,lastTxHex:'',lastRxRawHex:'',lastRxHex:'',lastRxTransport:'',lastResponseType:'',lastSyncStep:'',lastSyncResult:'',lastSyncError:''};
    this.messageBus={addListener:callback=>{this.messageListeners.add(callback);return {remove:()=>this.messageListeners.delete(callback)};}};
  }

  publishDiagnostics() { this.onState({diagnostics:{...this.diagnostics}}); }

  attach() {
    if(this.listeners.length)return;
    this.listeners.push(subscribeMidiData(event=>this.handleData(event)));
    this.listeners.push(subscribeConnection(event=>{
      this.connected=event.state==='connected';
      if(!this.connected){
        this.stopModifiedPolling();
        this.queue.close();
        this.reassembler.reset();
      } else {
        this.queue.reopen();
      }
      this.onState({connected:this.connected,transport:event.detail||this.transport,state:event.state});
    }));
  }

  handleData(event) {
    const raw=Uint8Array.from(event.bytes||[]);
    this.diagnostics.rxEventCount+=1;
    this.diagnostics.lastRxRawHex=bytesToHex(raw);
    this.diagnostics.lastRxTransport=event.transport||this.transport||'';
    const start=raw.indexOf(0xf0);
    const end=raw.lastIndexOf(0xf7);
    if(start<0||end<=start){this.diagnostics.lastResponseType='INCOMPLETE/NON-SYSEX';this.publishDiagnostics();return;}
    this.diagnostics.rxSysExCount+=1;
    const packet=raw.slice(start,end+1);
    const transport=event.transport||this.transport;
    let frames=[];

    if(transport==='usb') {
      // PocketEdit reassembles only the USB WebMIDI transport. BLE notifications
      // are individual protocol packets and are routed by the active sync state.
      const frame=this.reassembler.addPacket(packet);
      if(!frame){this.diagnostics.lastResponseType='USB-FRAGMENT';this.publishDiagnostics();return;}
      frames=[frame];
    } else {
      // Android MidiManager removes BLE-MIDI timestamps on RX and restores them
      // on TX. Rebuild PocketEdit's canonical 8080-prefixed message for routing.
      frames=['8080'+bytesToHex(packet)];
    }

    for(const hex of frames) {
      const message=classifyInbound(hex);
      if(message.type==='MALFORMED'){this.diagnostics.lastResponseType='MALFORMED';this.publishDiagnostics();continue;}
      this.diagnostics.completeFrameCount+=1;
      this.diagnostics.lastRxHex=hex;
      this.diagnostics.lastResponseType=message.type;
      const routed={...message,frames:[hex],transport};
      const index=selectedIndex(hex);
      if(index!==null)this.lastPresetIndex=index;
      this.messageListeners.forEach(callback=>callback(routed));
      this.onMessage(routed);
      if(routed.type==='PRESET_MODIFIED'||routed.type==='PRESET_SAVED')this.onPresetChanged(routed);
    }
    this.publishDiagnostics();
  }

  async connectUsb(id) {
    this.stopModifiedPolling();
    this.setTransport('usb');
    this.queue.reopen();
    this.reassembler.reset();
    this.lastPresetIndex=null;
    await connectUsbMidi(id);
    this.connected=true;
    this.onState({connected:true,transport:'usb',state:'connected'});
    const result=await this.initializeDevice();
    this.startModifiedPolling();
    return result;
  }

  async connectBle(id) {
    this.stopModifiedPolling();
    this.setTransport('ble');
    this.queue.reopen();
    this.reassembler.reset();
    this.lastPresetIndex=null;
    await connectBleMidi(id);
    this.connected=true;
    this.onState({connected:true,transport:'ble',state:'connected'});
    const result=await this.initializeDevice();
    this.startModifiedPolling();
    return result;
  }

  async initializeDevice() {
    const result={cloneNames:null,irNames:null,globalSettings:null,presetNames:[],currentPreset:null,currentPresetIndex:null,presetState:[],errors:[]};
    const ble=this.transport==='ble';
    const steps=[
      ['cloneNames','Membaca nama Clone',()=>this.requestUserNames('clone',ble?8000:5000)],
      ['irNames','Membaca nama User IR',()=>this.requestUserNames('ir',ble?8000:5000)],
      ['globalSettings','Membaca Global Settings',()=>this.requestGlobalSettings(ble?8000:5000)],
      ['presetNames','Membaca nama preset',()=>this.requestPresetNames(ble?12000:10000)],
      ['currentPreset','Mendeteksi preset aktif',()=>this.requestCurrentPreset(ble?5000:4000)],
      ['presetState','Membaca status dan seluruh parameter efek',()=>this.requestPresetState(ble?5000:10000)],
    ];

    this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:0,total:steps.length,label:'Menyiapkan komunikasi MIDI'}});
    for(let index=0;index<steps.length;index+=1) {
      const [key,label,run]=steps[index];
      this.diagnostics.lastSyncStep=key;
      this.diagnostics.lastSyncResult='waiting';
      this.diagnostics.lastSyncError='';
      this.onState({connected:true,transport:this.transport,state:'syncing',progress:{current:index,total:steps.length,label},diagnostics:{...this.diagnostics}});
      try {
        result[key]=await run();
        this.diagnostics.lastSyncResult=Array.isArray(result[key])?(result[key].length?'received '+result[key].length+' frame(s)':'empty'):(result[key]?'received':'empty');
        const empty=Array.isArray(result[key])?!result[key].length:result[key]==null;
        if(empty){const errorText=key+': perangkat tidak mengirim respons yang diharapkan.';result.errors.push(errorText);this.diagnostics.lastSyncError=errorText;}
        if(key==='currentPreset'&&result[key])result.currentPresetIndex=result[key].index;
      } catch(error) {
        const errorText=key+': '+(error?.message||'permintaan gagal');
        result.errors.push(errorText);
        this.diagnostics.lastSyncResult='timeout/error';
        this.diagnostics.lastSyncError=errorText;
      }
      this.publishDiagnostics();
    }

    this.onState({
      connected:true,
      transport:this.transport,
      state:result.errors.length?'ready_with_warnings':'ready',
      progress:{current:steps.length,total:steps.length,label:result.errors.length?'Sinkronisasi selesai dengan peringatan':'Sinkronisasi selesai'},
      initializationErrors:result.errors,
      initializationData:result,
    });
    return result;
  }

  setTransport(value) {
    this.transport=value;
  }

  startModifiedPolling() {
    if(this.modifiedPollTimer||!this.connected)return;
    this.modifiedPollTimer=setInterval(async()=>{
      if(!this.connected||this.modifiedPollPending)return;
      this.modifiedPollPending=true;
      try {
        await this.sendAndWait(MODIFIED,message=>message.type==='PRESET_MODIFIED'||message.type==='PRESET_SAVED'?message:null,1500);
      } catch {}
      finally { this.modifiedPollPending=false; }
    },3000);
  }

  stopModifiedPolling() {
    if(this.modifiedPollTimer){clearInterval(this.modifiedPollTimer);this.modifiedPollTimer=null;}
    this.modifiedPollPending=false;
  }

  async sendFrame(hex) {
    if(!this.connected)throw new Error('Pocket Master is not connected');
    const wire=nativeMidiFrameToWire(hex);
    await sendMidiBytes(wire);
    this.diagnostics.txCount+=1;
    this.diagnostics.lastTxHex='8080'+bytesToHex(wire);
    this.publishDiagnostics();
    return true;
  }

  async sendAndWait(frame,selector,timeout=5000) {
    return this.queue.run(()=>{
      this.reassembler.reset();
      return waitForMessage(this.messageBus,()=>this.sendFrame(frame),selector,timeout);
    });
  }

  collectFrames(frame,{timeoutMs=5000,quietMs=0,accept=message=>message.type==='DATA',complete=()=>false,stopOnTerminator=false}={}) {
    return this.queue.run(()=>new Promise((resolve,reject)=>{
      this.reassembler.reset();
      const frames=[];
      let settled=false;
      let overallTimer=null;
      let quietTimer=null;
      let subscription=null;
      const finish=value=>{
        if(settled)return;
        settled=true;
        clearTimeout(overallTimer);
        clearTimeout(quietTimer);
        subscription?.remove();
        resolve(value);
      };
      const fail=error=>{
        if(settled)return;
        settled=true;
        clearTimeout(overallTimer);
        clearTimeout(quietTimer);
        subscription?.remove();
        reject(error);
      };
      subscription=this.messageBus.addListener(message=>{
        if(message.type==='TERMINATOR'&&stopOnTerminator){finish(frames);return;}
        if(!accept(message))return;
        const candidate=message.hex;
        if(!candidate)return;
        frames.push(candidate);
        if(complete(message,frames)){finish(frames);return;}
        if(quietMs>0){
          clearTimeout(quietTimer);
          quietTimer=setTimeout(()=>finish(frames),quietMs);
        }
      });
      overallTimer=setTimeout(()=>finish(frames),timeoutMs);
      this.sendFrame(frame).catch(fail);
    }));
  }

  async requestUserNames(kind='ir',timeout=8000) {
    const signature=kind==='clone'?'01020204':'01020200';
    const message=await this.sendAndWait(
      kind==='clone'?CLONE:IR,
      item=>item.type==='DATA'&&item.hex.includes(signature)?item:null,
      timeout,
    );
    return message?.hex||null;
  }

  async requestGlobalSettings(timeout=8000) {
    const message=await this.sendAndWait(GLOBAL,item=>item.type==='DATA'?item:null,timeout);
    return message?.hex||null;
  }

  async requestPresetNames(timeout=12000) {
    if(this.transport==='usb') {
      const message=await this.sendAndWait(NAMES,item=>item.type==='DATA'?item:null,timeout);
      return message?.hex?[message.hex]:[];
    }
    // PocketEdit BLE: collect each name packet until the explicit terminator.
    // If firmware omits the terminator, process the packets received after 1.5s idle.
    return this.collectFrames(NAMES,{
      timeoutMs:timeout,
      quietMs:1500,
      accept:message=>message.type==='DATA',
      stopOnTerminator:true,
    });
  }

  async requestCurrentPreset(timeout=5000) {
    const message=await this.sendAndWait(CURRENT,item=>selectedIndex(item.hex)!==null?item:null,timeout);
    const index=message?selectedIndex(message.hex):null;
    return index===null?null:{index,source:'device-query'};
  }

  async requestPresetState(timeout=5000) {
    if(this.transport==='usb') {
      const message=await this.sendAndWait(STATE,item=>item.type==='DATA'?item:null,timeout);
      if(!message?.hex)return [];
      return splitUsbPresetDump(message.hex);
    }
    // PocketEdit BLE: five separate SysEx notifications make up the preset dump.
    const frames=await this.collectFrames(STATE,{
      timeoutMs:timeout,
      accept:message=>message.type==='DATA'&&message.hex.length>50,
      complete:(message,received)=>received.length>=5,
    });
    if(frames.length<5)throw new Error(`Preset dump incomplete: received ${frames.length}/5 BLE packets`);
    return frames.slice(0,5);
  }

  async sendAndWaitForAck(frame,timeout=1200) {
    const message=await this.sendAndWait(frame,item=>item.type==='ACK'?item:null,timeout);
    return Boolean(message);
  }

  async uploadChunks({chunks,context='ir',commitSignature,onProgress,ackTimeoutMs=1200,ackRetries=10,commitTimeoutMs=6000}) {
    if(!Array.isArray(chunks)||!chunks.length)throw new Error('Upload contains no SysEx chunks');
    const contextFrame=context==='clone'?CLONE:IR;
    return this.queue.run(async()=>{
      this.reassembler.reset();
      const ready=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),message=>message.type==='DATA'?message:null,5000);
      if(!ready)throw new Error('Device did not enter upload context');
      for(let index=0;index<chunks.length;index+=1) {
        let ack=false;
        for(let attempt=0;attempt<ackRetries&&!ack;attempt+=1) {
          ack=Boolean(await waitForMessage(this.messageBus,()=>this.sendFrame(chunks[index]),message=>message.type==='ACK'?message:null,ackTimeoutMs));
        }
        if(!ack)return 'noAck';
        onProgress?.(index+1,chunks.length);
      }
      const committed=await waitForMessage(
        this.messageBus,
        ()=>Promise.resolve(),
        message=>message.type==='DATA'&&(message.frames||[message.hex]).some(value=>value.includes(commitSignature))?message:null,
        commitTimeoutMs,
      );
      const refreshed=await waitForMessage(this.messageBus,()=>this.sendFrame(contextFrame),message=>message.type==='DATA'?message:null,5000);
      if(!refreshed)this.onMessage({type:'WARNING',detail:'Upload completed but slot names could not be refreshed'});
      return committed?'committed':'notCommitted';
    });
  }

  async disconnect() {
    this.stopModifiedPolling();
    this.queue.close();
    await disconnectMidi();
    this.connected=false;
    this.transport=null;
    this.lastPresetIndex=null;
    this.reassembler.reset();
    this.onState({connected:false,state:'disconnected'});
  }

  dispose() {
    this.listeners.forEach(listener=>listener.remove());
    this.listeners=[];
    this.messageListeners.clear();
    this.disconnect().catch(()=>{});
  }
}
