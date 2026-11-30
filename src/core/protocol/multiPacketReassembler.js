import {bytesToHex} from './hex';
function crc8(bytes){let crc=0;for(const value of bytes){crc^=value;for(let bit=0;bit<8;bit+=1)crc=crc&0x80?((crc<<1)^0x07)&255:(crc<<1)&255;}return crc;}
function decodeFragment(input){
 const packet=input instanceof Uint8Array?input:Uint8Array.from(input||[]);
 if(packet.length<10||packet[0]!==0xf0||packet[packet.length-1]!==0xf7)return null;
 const encoded=packet.slice(1,-1);
 if(encoded.length%2!==0||encoded.some(value=>value>15))return null;
 const body=new Uint8Array(encoded.length/2);
 for(let n=0;n<body.length;n+=1)body[n]=(encoded[n*2]<<4)|encoded[n*2+1];
 if(body.length<4||body.length!==4+body[3])return null;
 const check=Uint8Array.from(body),received=check[0];check[0]=0;
 if(crc8(check)!==received)return null;
 const count=body[1],index=body[2];
 if(count<1||index>=count)return null;
 return {count,index,payload:body.slice(4)};
}
// Both USB and BLE deliver nibble-encoded fragments, not complete logical replies.
export class MultiPacketReassembler{
 constructor(){this.transfer=null;}
 reset(){this.transfer=null;}
 addPacket(input){
  const fragment=decodeFragment(input);if(!fragment)return null;
  if(fragment.count===1){if(fragment.index!==0)return null;return '8080F0'+bytesToHex(fragment.payload)+'F7';}
  if(!this.transfer||this.transfer.count!==fragment.count)this.transfer={count:fragment.count,packets:new Map()};
  const previous=this.transfer.packets.get(fragment.index);
  if(previous){const same=previous.length===fragment.payload.length&&previous.every((v,n)=>v===fragment.payload[n]);if(!same)this.transfer=null;return null;}
  this.transfer.packets.set(fragment.index,fragment.payload);
  if(this.transfer.packets.size!==this.transfer.count)return null;
  const payload=[];
  for(let n=0;n<this.transfer.count;n+=1){const part=this.transfer.packets.get(n);if(!part)return null;payload.push(...part);}
  this.transfer=null;
  return '8080F0'+bytesToHex(Uint8Array.from(payload))+'F7';
 }
}
