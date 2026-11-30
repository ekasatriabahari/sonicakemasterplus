import {normalizeHex} from './hex';
const KNOWN=new Map([
 ['8080F00B02000100000003010400080000F7','ACK'],
 ['8080F0070A000100000003010204050001F7','PRESET_MODIFIED'],
 ['8080F0070D000100000003010204050000F7','PRESET_SAVED'],
 ['8080F0030601050104000200000000F7','TERMINATOR'],
]);
export function classifyInbound(frameHex){
 const hex=normalizeHex(frameHex),known=KNOWN.get(hex);
 if(known)return {type:known,hex};
 if(!hex.startsWith('8080F0')||!hex.endsWith('F7')||hex.length<12)return {type:'MALFORMED',hex};
 const payloadHex=hex.slice(6,-2);
 if(payloadHex.startsWith('1408'))return {type:'ACK',hex,payloadHex};
 if(payloadHex.startsWith('1245'))return {type:payloadHex.slice(4,6)==='00'?'PRESET_SAVED':'PRESET_MODIFIED',hex,payloadHex};
 return {type:'DATA',hex,payloadHex,field:payloadHex.slice(0,4)};
}
export function classifyInboundBytes(bytes){return classifyInbound(normalizeHex(bytes));}
