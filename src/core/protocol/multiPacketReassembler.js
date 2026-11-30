import {bytesToHex} from './hex';
// Port of the proven SonicMaster reassembler. The device uses packet-count/index
// nibbles in bytes 3..6; payload bytes start at offset 9. No CRC or nibble decode.
export class MultiPacketReassembler {
  constructor(){this.responses=new Map();}
  reset(){this.responses.clear();}
  addPacket(input){
    const packet=input instanceof Uint8Array?input:Uint8Array.from(input||[]);
    if(packet.length<7||packet[0]!==0xf0||packet[packet.length-1]!==0xf7)return null;
    const total=(packet[3]<<4)|packet[4],current=(packet[5]<<4)|packet[6];
    if(total<=1)return bytesToHex(Uint8Array.from([0x80,0x80,...packet]));
    if(current>=total||packet.length<10)return null;
    const id=packet[3]+'_'+packet[4];
    let response=this.responses.get(id);
    if(!response){response={total,packets:new Map()};this.responses.set(id,response);}
    if(response.total!==total){this.responses.delete(id);return null;}
    response.packets.set(current,packet);
    if(response.packets.size<total)return null;
    for(let n=0;n<total;n+=1)if(!response.packets.has(n))return null;
    const payload=[];
    for(let n=0;n<total;n+=1)payload.push(...response.packets.get(n).slice(9,-1));
    const first=response.packets.get(0);this.responses.delete(id);
    return bytesToHex(Uint8Array.from([0x80,0x80,0xf0,first[1],first[2],0,1,0,0,0,0,...payload,0xf7]));
  }
}
