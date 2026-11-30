import React, {useEffect, useRef, useState} from 'react';
import {Activity, AudioWaveform, Zap, Guitar, SlidersHorizontal, Waves, Clock3, Droplets, GripVertical, X, Save, Star, ChevronLeft, ChevronRight, ArrowRight, ArrowLeft, ArrowDown, ArrowUpRight, Sparkles, Plus, Library, CheckCircle2, Circle, Lock} from 'lucide-react-native';
import {Alert, Modal, PanResponder, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {getEffectChoices, getEffectDefinition, getEffectSignatureMap, EFFECTS, COMMANDS, PARAMETER_LOCATIONS, PARAMETER_VALUE_LOOKUP} from './src/data/effectCatalog';
import characterMap from './src/data/character_map.json';
import Tone3000Screen from './src/integrations/tone3000/Tone3000Screen';
import PocketDeviceScreen from './src/core/midi/PocketDeviceScreen';
import {PocketMasterSession} from './src/core/midi/pocketMasterSession';
import {PocketMasterCommands} from './src/core/midi/pocketMasterCommands';

const C={bg:'#080B0D',panel:'#11171A',panel2:'#182126',line:'#263238',text:'#F4F7F5',muted:'#91A0A4',green:'#C3F56A',greenDark:'#26351A',orange:'#FFB36B',blue:'#7DC8FF',purple:'#C3A3FF'};
const movableModules=[0,1,6,7,8];
const moduleSpecs=[
 {moduleId:0,module:'NR',defaultEffect:1,color:C.blue,icon:Activity},
 {moduleId:1,module:'FX1',defaultEffect:101,color:C.blue,icon:Waves},
 {moduleId:2,module:'DRV',defaultEffect:201,color:C.orange,icon:Zap},
 {moduleId:3,module:'AMP',defaultEffect:308,color:C.green,icon:Guitar},
 {moduleId:4,module:'IR',defaultEffect:410,color:C.green,icon:AudioWaveform},
 {moduleId:5,module:'EQ',defaultEffect:501,color:C.blue,icon:SlidersHorizontal},
 {moduleId:6,module:'FX2',defaultEffect:106,color:C.blue,icon:AudioWaveform},
 {moduleId:7,module:'DLY',defaultEffect:707,color:C.purple,icon:Clock3},
 {moduleId:8,module:'RVB',defaultEffect:805,color:C.purple,icon:Droplets}
];
function toModuleItem(spec,effect){
 const params=effect.alg||[];
 return {id:'module-'+spec.moduleId,moduleId:spec.moduleId,module:spec.module,algorithmId:effect.id,name:effect.name,description:effect.descriptionEn||effect.description||'Effect model available on Pocket Master.',type:spec.module,color:spec.color,icon:spec.icon,enabled:true,labels:params.map(p=>String(p.name).toUpperCase()),units:params.map(p=>p.unit||'%'),values:params.map(p=>p.defaultValue??0),parameterDefs:params};
}
const starter=moduleSpecs.map(spec=>{
 const choices=spec.moduleId===0?[{id:1,...getEffectDefinition(1)}]:getEffectChoices(spec.moduleId);
 return toModuleItem(spec,choices.find(x=>x.id===spec.defaultEffect)||choices[0]||{id:spec.defaultEffect,name:spec.module,alg:[]});
});
const presetData=[...Array.from({length:50},(_,i)=>({code:`F${String(i+1).padStart(2,'0')}`,bank:'factory',name:`Factory preset F${String(i+1).padStart(2,'0')}`,description:'Connect device to read the actual preset name'})),...Array.from({length:50},(_,i)=>({code:`P${String(i+1).padStart(2,'0')}`,bank:'user',name:`User preset P${String(i+1).padStart(2,'0')}`,description:'Connect device to read the actual preset name'}))];
const tabs=[['Presets',Library],['Editor',SlidersHorizontal],['Library',Library],['Device',AudioWaveform]];
function decodePresetNames(input){
 const frames=Array.isArray(input)?input:[input];
 const decoded=[];
 for(const frameValue of frames){
  let frame=String(frameValue||'').toUpperCase();
  if(frame.startsWith('8080F0'))frame=frame.slice(6);
  else if(frame.startsWith('F0'))frame=frame.slice(2);
  if(frame.endsWith('F7'))frame=frame.slice(0,-2);
  for(let offset=0;offset+40<=frame.length;){
   const block=frame.slice(offset,offset+40);
   let padding=false,hasChar=false,name='',valid=true;
   for(let j=0;j<10;j++){
    const code=block.slice(j*4,j*4+4);
    if(padding){if(code!=='0000'){valid=false;break;}continue;}
    if(!Object.prototype.hasOwnProperty.call(characterMap,code)){valid=false;break;}
    const character=characterMap[code];
    if(character==null){padding=true;continue;}
    hasChar=true;name+=character;
   }
   if(valid&&hasChar){decoded.push(name);offset+=40;}
   else offset+=4;
  }
 }
 const names={};
 decoded.slice(0,100).forEach((name,i)=>{
  const code=(i<50?'P':'F')+String(i%50+1).padStart(2,'0');
  names[code]=name;
 });
 return names;
}
function decodePresetStructure(hex){
 const fallback={chainOrder:moduleSpecs.map(spec=>spec.module),moduleStates:{}};
 try{
  if(hex.length<422)return fallback;
  const packet=`8080F00706000100000000${hex.slice(22,422)}F7`;
  const bytes=packet.match(/.{2}/g)||[];
  const payload=bytes.slice(5,-1),payloadText=payload.join('');
  const marker='0A000000',markerIndex=payloadText.lastIndexOf(marker);
  if(markerIndex<0||markerIndex%2!==0)return fallback;
  const chainByteIndex=markerIndex/2,globalIndex=chainByteIndex-10,n1=chainByteIndex-13,n2=chainByteIndex-12;
  if(globalIndex<0||n1<0||!payload[n1]||!payload[n2])return fallback;
  const globalByte=parseInt(payload[globalIndex],16),isClone=(globalByte&2)!==0,rvbOn=(globalByte&1)!==0;
  const bitmask=parseInt(payload[n1][1]+payload[n2][1],16),moduleStates={};
  moduleSpecs.forEach(spec=>{let enabled=spec.moduleId===8?rvbOn:(bitmask&(1<<spec.moduleId))!==0;if(isClone&&spec.moduleId===4)enabled=true;moduleStates[spec.module]=enabled;});
  const chainData=payload.slice(chainByteIndex+4),ids=[],seen=new Set();
  for(let i=0;i<chainData.length-1&&ids.length<9;i++){
   const id=parseInt(chainData[i],16);
   if(Number.isInteger(id)&&moduleSpecs.some(spec=>spec.moduleId===id)&&chainData[i+1]==='00'&&!seen.has(id)){ids.push(id);seen.add(id);i++;}
  }
  if(!seen.has(0)){ids.unshift(0);seen.add(0);}
  moduleSpecs.forEach(spec=>{if(!seen.has(spec.moduleId))ids.push(spec.moduleId);});
  return {chainOrder:ids.map(id=>moduleSpecs.find(spec=>spec.moduleId===id).module),moduleStates};
 }catch{return fallback;}
}
function effectsFromPresetDump(input){
 const frames=Array.isArray(input)?input:[input];
 if(!frames.length)return starter;
 const frame=String(frames[0]||'').toUpperCase();
 if(frame.startsWith('8080F01241')&&frame.endsWith('F7')){
  const hex=frame.slice(10,-2),bytes=hex.match(/.{2}/g)||[],fields={};
  const u16=(at)=>parseInt(bytes[at+1]+bytes[at],16);
  const u32=(list,at=0)=>parseInt(list[at+3]+list[at+2]+list[at+1]+list[at],16)>>>0;
  let offset=0;
  while(offset+8<=bytes.length){
   const section=u16(offset),field=u16(offset+2),length=u32(bytes,offset+4),valueStart=offset+8;
   if(!Number.isFinite(length)||valueStart+length>bytes.length)break;
   fields[section.toString(16).padStart(4,'0')+field.toString(16).padStart(4,'0')]=bytes.slice(valueStart,valueStart+length);
   offset=valueStart+length;
  }
  const maskBytes=fields['00023001']||[],mask=maskBytes.length>=4?u32(maskBytes):null;
  const chain=fields['00023002']||[],orderedIds=chain.slice(0,10).map(value=>parseInt(value,16)).filter(id=>Number.isInteger(id)&&id>=0&&id<=8);
  const order=[...new Set(orderedIds)];moduleSpecs.forEach(spec=>{if(!order.includes(spec.moduleId))order.push(spec.moduleId);});
  const hardwareIds=(fields['00023003']||[]),parameterBytes=Uint8Array.from((fields['00023004']||[]).map(value=>parseInt(value,16)));
  const parameterView=parameterBytes.length>=320?new DataView(parameterBytes.buffer,parameterBytes.byteOffset,parameterBytes.byteLength):null;
  const effectMap={};
  Object.entries(COMMANDS.effectTypes||{}).forEach(([moduleId,choices])=>{
   Object.entries(choices||{}).forEach(([appId,command])=>{
    const clean=String(command||'').toUpperCase().replace(/^8080/,'').replace(/^F0/,'').replace(/F7$/,'');
    if(clean.length%2)return;
    const encoded=clean.match(/.{2}/g)||[],decoded=[];
    for(let n=0;n<encoded.length;n+=2){const hi=parseInt(encoded[n],16),lo=parseInt(encoded[n+1],16);if(hi>15||lo>15)return;decoded.push((hi<<4)|lo);}
    const payload=decoded.slice(4);
    if(payload[0]!==0x11||payload[1]!==0x47||payload.length<10)return;
    const commandModule=(payload[2]|(payload[3]<<8)|(payload[4]<<16)|(payload[5]<<24))>>>0,effectOffset=payload.length>=14?10:6,hardwareId=(payload[effectOffset]|(payload[effectOffset+1]<<8)|(payload[effectOffset+2]<<16)|(payload[effectOffset+3]<<24))>>>0;
    if(commandModule===Number(moduleId))effectMap[moduleId+':'+hardwareId]=Number(appId);
   });
  });
  const state={},byId=new Map();
  moduleSpecs.forEach(spec=>{
   const enabled=mask===null?true:(mask&(1<<spec.moduleId))!==0;
   const hardwareId=hardwareIds.length>=(spec.moduleId+1)*4?u32(hardwareIds,spec.moduleId*4):null;
   const effectId=hardwareId===null?spec.defaultEffect:(effectMap[spec.moduleId+':'+hardwareId]??spec.defaultEffect);
   const definition=EFFECTS[effectId],choices=getEffectChoices(spec.moduleId);
   const effect=definition?{id:effectId,...definition}:choices.find(item=>item.id===spec.defaultEffect)||choices[0]||{id:spec.defaultEffect,name:spec.module,alg:[]};
   const item=toModuleItem(spec,effect);
   const values=item.parameterDefs.map(parameter=>{
    const slot=spec.moduleId*8+Number(parameter.algId);
    if(!parameterView||!Number.isInteger(slot)||slot<0||slot>=80)return parameter.defaultValue??0;
    const value=parameterView.getFloat32(slot*4,true);
    return Number.isFinite(value)?Math.max(parameter.min??-Infinity,Math.min(parameter.max??Infinity,value)):(parameter.defaultValue??0);
   });
   byId.set(spec.moduleId,{...item,enabled,values});
  });
  return order.map(id=>byId.get(id)).filter(Boolean);
 }
 // Compatibility fallback for older PocketEdit dump format.
 const selectedFrame=frames.length>1?frames[1]:frames[0],selectedBytes=String(selectedFrame||'').toUpperCase().match(/.{2}/g)||[],selected={0:1};
 for(const [moduleId,spec] of Object.entries(getEffectSignatureMap())){const signature=selectedBytes.slice(spec.offset,spec.offset+spec.length).join(''),effectId=spec.signatureToEffectId[signature];if(effectId!==undefined)selected[moduleId]=effectId;}
 const values={};
 for(const [moduleIdText,effectId] of Object.entries({0:1,...selected})){
  const moduleId=Number(moduleIdText),definition=EFFECTS[effectId];if(!definition)continue;const moduleValues={};
  for(const parameter of definition.alg||[]){const location=PARAMETER_LOCATIONS[`${moduleId}_${parameter.algId}`],packet=location?(String(frames[location.p]||'').toUpperCase().match(/.{2}/g)||[]):[];if(!location||packet.length<location.o+6)continue;const block=packet.slice(location.o,location.o+6).join('');if(Object.prototype.hasOwnProperty.call(PARAMETER_VALUE_LOOKUP,block))moduleValues[parameter.algId]=PARAMETER_VALUE_LOOKUP[block];}
  values[moduleId]=moduleValues;
 }
 const state=decodePresetStructure(frames[0]),byId=new Map(moduleSpecs.map(spec=>{const effectId=selected[spec.moduleId]??spec.defaultEffect,definition=EFFECTS[effectId],effect=definition?{id:effectId,...definition}:getEffectChoices(spec.moduleId)[0]||{id:spec.defaultEffect,name:spec.module,alg:[]},item=toModuleItem(spec,effect),moduleValues=values[spec.moduleId]||{};return [spec.moduleId,{...item,enabled:state.moduleStates[spec.module]??true,values:item.parameterDefs.map(parameter=>moduleValues[parameter.algId]??parameter.defaultValue??0)}];}));
 const order=state.chainOrder.map(name=>moduleSpecs.find(spec=>spec.module===name)?.moduleId).filter(id=>id!==undefined);
 return [...order,...moduleSpecs.map(spec=>spec.moduleId).filter(id=>!order.includes(id))].map(id=>byId.get(id));
}

function EffectBlock({item,index,selected,onSelect,onToggle,onMove,gridWidthRef,locked=false}){
 const [dragging,setDragging]=useState(false),[dragX,setDragX]=useState(0),[dragY,setDragY]=useState(0);
 const movable=movableModules.includes(item.moduleId);
 const latest=useRef({index,onMove,gridWidthRef,locked,movable});
 latest.current={index,onMove,gridWidthRef,locked,movable};
 const pan=useRef(null);
 if(!pan.current)pan.current=PanResponder.create({
  onStartShouldSetPanResponder:()=>false,
  onMoveShouldSetPanResponder:(_,g)=>!latest.current.locked&&latest.current.movable&&(Math.abs(g.dx)>6||Math.abs(g.dy)>6),
  onMoveShouldSetPanResponderCapture:(_,g)=>!latest.current.locked&&latest.current.movable&&(Math.abs(g.dx)>6||Math.abs(g.dy)>6),
  onPanResponderGrant:()=>setDragging(true),
  onPanResponderMove:(_,g)=>{setDragX(g.dx);setDragY(g.dy);},
  onPanResponderRelease:(_,g)=>{
   setDragging(false);setDragX(0);setDragY(0);
   const current=latest.current,sourceRow=current.index<5?0:1,sourceCol=sourceRow===0?current.index:8-current.index;
   const pitch=Math.max(1,current.gridWidthRef.current*0.205);
   const targetRow=Math.max(0,Math.min(1,sourceRow+Math.round(g.dy/128)));
   const targetCol=Math.max(0,Math.min(targetRow===0?4:3,sourceCol+Math.round(g.dx/pitch)));
   const targetIndex=targetRow===0?targetCol:8-targetCol;
   if(targetIndex!==current.index)current.onMove(current.index,targetIndex);
  },
  onPanResponderTerminate:()=>{setDragging(false);setDragX(0);setDragY(0);},
  onPanResponderTerminationRequest:()=>false
 });
 return <View {...(movable&&!locked?pan.current.panHandlers:{})} style={[s.blockWrap,!movable&&s.blockWrapFixed,selected&&s.blockWrapSelected,dragging&&s.blockDragging,{transform:[{translateX:dragging?dragX:0},{translateY:dragging?dragY:0},{scale:dragging?1.035:1}]}]}>
  <Pressable onPress={()=>onSelect(item.id)} style={[s.block,!movable&&s.fixedBlock,locked&&s.lockedBlock]}>
   <View style={s.blockTop}><View style={[s.fxIcon,{backgroundColor:item.color+'20',borderColor:item.color+'60'}]}><item.icon size={20} color={item.color} strokeWidth={2.2}/></View><Pressable hitSlop={8} onPress={()=>onToggle(item.id)} style={[s.toggle,{backgroundColor:item.enabled?C.green:C.line},locked&&{opacity:0.35}]}><View style={[s.toggleDot,item.enabled&&{alignSelf:'flex-end'}]}/></Pressable></View>
   <Text numberOfLines={1} style={s.fxName}>{item.name}</Text><Text style={[s.fxType,{color:item.color}]}>{item.module}</Text>
   <View style={s.blockBottom}><Text style={s.fxIndex}>{String(index+1).padStart(2,'0')}</Text>{movable&&!locked?<View style={s.dragHandle}><GripVertical size={19} color={C.green}/></View>:<View style={s.fixedBadge}><Lock size={9} color={C.orange}/><Text style={s.lockGlyph}>FIXED</Text></View>}</View>
  </Pressable>
 </View>;
}

function Param({parameter,value,color,onChange,disabled=false}){
 const type=parameter?.widgetType??0;
 const [trackWidth,setTrackWidth]=useState(1);
 const min=Number.isFinite(parameter?.min)?parameter.min:(type===3?-50:0);
 const max=Number.isFinite(parameter?.max)?parameter.max:100;
 const step=Number.isFinite(parameter?.step)&&parameter.step>0?parameter.step:1;
 const label=parameter?.name||'Parameter';
 const unit=parameter?.unit||'';
 const numericValue=Number.isFinite(Number(value))?Number(value):min;
 const display=Number.isInteger(numericValue)?String(numericValue):numericValue.toFixed(1);
 if(type===1){
  const enabled=numericValue!==0;
  return <View style={[s.param,disabled&&{opacity:0.35}]}><View style={s.paramHead}><Text style={s.paramLabel}>{label}</Text><Text style={[s.paramValue,{color}]}>{enabled?'ON':'OFF'}</Text></View><Pressable disabled={disabled} onPress={()=>onChange(enabled?0:1)} style={[s.paramToggle,enabled&&s.paramToggleOn]}><Text style={[s.paramToggleText,enabled&&{color:C.green}]}>{enabled?'ENABLED':'DISABLED'}</Text><View style={[s.toggle,s.paramToggleSwitch,{backgroundColor:enabled?C.green:C.line}]}><View style={[s.toggleDot,enabled&&{alignSelf:'flex-end'}]}/></View></Pressable></View>;
 }
 if(type===2){
  const options=parameter.options||[];
  return <View style={[s.param,disabled&&{opacity:0.35}]}><View style={s.paramHead}><Text style={s.paramLabel}>{label}</Text><Text style={[s.paramValue,{color}]}>{options[numericValue]??String(value)}</Text></View><View style={s.paramChoiceRow}>{options.map((option,index)=><Pressable key={String(option)} disabled={disabled} onPress={()=>onChange(index)} style={[s.paramChoice,numericValue===index&&s.paramChoiceActive]}><Text style={[s.paramChoiceText,numericValue===index&&s.paramChoiceTextActive]}>{option}</Text></Pressable>)}</View></View>;
 }
 const pct=Math.max(0,Math.min(100,(numericValue-min)/(max-min||1)*100));
 return <View style={[s.param,disabled&&{opacity:0.35}]}><View style={s.paramHead}><Text style={s.paramLabel}>{label}</Text><Text style={[s.paramValue,{color}]}>{display}{unit?' '+unit:''}</Text></View><View style={s.track} onLayout={event=>setTrackWidth(Math.max(1,event.nativeEvent.layout.width))}><View style={[s.trackFill,{width:pct+'%',backgroundColor:color}]}/><View style={[s.knob,{left:pct+'%',borderColor:color}]}/><Pressable disabled={disabled} style={StyleSheet.absoluteFill} onPress={event=>{const ratio=Math.max(0,Math.min(1,event.nativeEvent.locationX/trackWidth));const raw=min+ratio*(max-min);const stepped=Math.round(raw/step)*step;onChange(Math.max(min,Math.min(max,Number(stepped.toFixed(5)))));}}/></View><View style={s.scale}><Text style={s.scaleText}>{min}</Text><Text style={s.scaleText}>{max}{unit?' '+unit:''}</Text></View></View>;
}

export default function App(){
 const [deviceState,setDeviceState]=useState({connected:false,transport:null});
 const [tab,setTab]=useState('Editor');
 const [hasSkipped,setHasSkipped]=useState(false);
 const locked=!deviceState.connected;
 const sessionRef=useRef(null);
 if(!sessionRef.current)sessionRef.current=new PocketMasterSession({onState:state=>{setDeviceState(previous=>({...previous,...state}));if(state.connected)setTab('Editor');else setTab('Device');if(state.state==='ready_with_warnings'&&state.initializationErrors?.length){Alert.alert('Terhubung, tetapi sinkronisasi belum lengkap',state.initializationErrors.join('\n'));}if(state.state==='ready'||state.state==='ready_with_warnings'){const data=state.initializationData||{};const names=decodePresetNames(data.presetNames||[]);if(Object.keys(names).length)setPresetNames(names);if(Number.isInteger(data.currentPresetIndex)&&data.currentPresetIndex>=0&&data.currentPresetIndex<100){const index=data.currentPresetIndex;setPresetBank(index<50?'user':'factory');setPresetIndex(index%50);}if(data.presetState?.length)setEffects(effectsFromPresetDump(data.presetState));}},onMessage:message=>{if(message.type==='PRESET_MODIFIED')setDirty(true);if(message.type==='PRESET_SAVED')setDirty(false);}});
 useEffect(()=>{sessionRef.current.attach();return ()=>sessionRef.current?.dispose();},[]);
 const [effects,setEffects]=useState(starter),[selectedId,setSelectedId]=useState('module-2'),[presetBank,setPresetBank]=useState('factory'),[presetIndex,setPresetIndex]=useState(0),[presetNames,setPresetNames]=useState({}),[dirty,setDirty]=useState(false),[favorite,setFavorite]=useState(true),[addOpen,setAddOpen]=useState(false),[saveOpen,setSaveOpen]=useState(false),[saveName,setSaveName]=useState(''),[saveSlot,setSaveSlot]=useState(1),[saving,setSaving]=useState(false);
 const currentPresetCode=`${presetBank==='factory'?'F':'P'}${String(presetIndex+1).padStart(2,'0')}`;
 const currentPreset=presetData.find(item=>item.code===currentPresetCode);
 const chainWidthRef=useRef(0);
 const selected=effects.find(e=>e.id===selectedId)||effects[0];
 const update=(id,patch)=>{setEffects(old=>old.map(e=>e.id===id?{...e,...patch}:e));setDirty(true);};
 const move=(from,to)=>{
  const next=[...effects];
  const groups=[];
  for(let i=0;i<next.length;){
   if(next[i].moduleId===2){
    groups.push({fixed:true,items:next.slice(i,i+4)});
    i+=4;
   }else{
    groups.push({fixed:false,items:[next[i]]});
    i+=1;
   }
  }
  const sourceId=effects[from]?.moduleId;
  if(!movableModules.includes(sourceId))return;
  const sourceGroup=groups.findIndex(group=>!group.fixed&&group.items[0].moduleId===sourceId);
  if(sourceGroup<0)return;
  let targetGroup=0,nearest=Infinity,position=0;
  groups.forEach((group,index)=>{
   const distance=Math.abs(position-to);
   if(distance<nearest){nearest=distance;targetGroup=index;}
   position+=group.items.length;
  });
  if(sourceGroup===targetGroup)return;
  const [moving]=groups.splice(sourceGroup,1);
  if(sourceGroup<targetGroup)targetGroup-=1;
  groups.splice(Math.max(0,Math.min(targetGroup,groups.length)),0,moving);
  const reordered=groups.flatMap(group=>group.items);
  setEffects(reordered);setDirty(true);
  if(sessionRef.current?.connected)PocketMasterCommands.setChainOrder(sessionRef.current,reordered.map(module=>module.moduleId)).catch(error=>Alert.alert('Chain order not confirmed',error.message||'The device did not confirm the new signal-chain order.'));
 };
 const addable=selected?getEffectChoices(selected.moduleId).map(effect=>toModuleItem(moduleSpecs.find(spec=>spec.moduleId===selected.moduleId),effect)):[];
 const add=effect=>{if(!selected||selected.moduleId===0)return;const spec=moduleSpecs.find(x=>x.moduleId===selected.moduleId);const item=toModuleItem(spec,effect);setEffects(old=>old.map(module=>module.moduleId===selected.moduleId?{...module,...item,enabled:module.enabled}:module));setDirty(true);setAddOpen(false);if(sessionRef.current?.connected)PocketMasterCommands.setEffectType(sessionRef.current,selected.moduleId,effect.id).catch(error=>Alert.alert('Model change not confirmed',error.message||'Device did not confirm this model.'));};
 const selectPreset=(bank,index)=>{const code=`${bank==='factory'?'F':'P'}${String(index+1).padStart(2,'0')}`;setPresetBank(bank);setPresetIndex(index);setDirty(false);if(sessionRef.current?.connected)PocketMasterCommands.selectPreset(sessionRef.current,code,bank).then(()=>sessionRef.current.requestPresetState()).catch(error=>Alert.alert('Preset not loaded',error.message||'Device did not confirm this preset.'));};
 const changePreset=d=>selectPreset(presetBank,(presetIndex+d+50)%50);
 const toggleModule=id=>{const item=effects.find(x=>x.id===id);if(!item)return;const enabled=!item.enabled;update(id,{enabled});if(sessionRef.current?.connected)PocketMasterCommands.setModuleState(sessionRef.current,item.moduleId,enabled).catch(error=>Alert.alert('Bypass not confirmed',error.message||'Device did not confirm module state.'));};
 const changeParameter=(index,value)=>{const values=selected.values.map((n,j)=>index===j?value:n);update(selected.id,{values});const parameter=selected.parameterDefs?.[index];if(sessionRef.current?.connected&&parameter)PocketMasterCommands.setParameter(sessionRef.current,selected.moduleId,parameter.algId,value).catch(error=>Alert.alert('Parameter not confirmed',error.message||'Device did not confirm parameter value.'));};
 const saveCurrentPreset=async()=>{if(!sessionRef.current?.connected)return;const name=saveName.trim();if(!name){Alert.alert('Preset name required','Enter a name for this User preset.');return;}setSaving(true);try{await PocketMasterCommands.savePreset(sessionRef.current,saveSlot,name);const code='P'+String(saveSlot).padStart(2,'0');setPresetBank('user');setPresetIndex(saveSlot-1);setPresetNames(old=>({...old,[code]:name}));setDirty(false);setSaveOpen(false);try{await new Promise(resolve=>setTimeout(resolve,600));await PocketMasterCommands.selectPreset(sessionRef.current,code,'user');await new Promise(resolve=>setTimeout(resolve,300));const dump=await sessionRef.current.requestPresetState(3000);if(dump?.length)setEffects(effectsFromPresetDump(dump));const namesDump=await sessionRef.current.requestPresetNames(10000);if(namesDump?.length){const names=decodePresetNames(namesDump);if(Object.keys(names).length)setPresetNames(names);}}catch(refreshError){Alert.alert('Preset saved','The preset was saved, but the device view could not be fully refreshed. Reconnect or select the slot again.');}}catch(error){Alert.alert('Save failed',error.message||'Pocket Master did not confirm the save.');}finally{setSaving(false);}};
 const disconnect=()=>sessionRef.current?.disconnect().catch(e=>Alert.alert('Disconnect failed',e.message||'Unable to disconnect'));
 const skipDevice=()=>{setHasSkipped(true);setTab('Editor');};
 const renderChainRow=(items,reverse=false,offset=0)=><View style={[s.chainRow,reverse&&s.chainRowReverse]}>{items.map((item,visualIndex)=>{
  const index=offset+(reverse?items.length-1-visualIndex:visualIndex);
  return <React.Fragment key={item.id}><EffectBlock item={item} index={index} selected={item.id===selectedId} onSelect={setSelectedId} onToggle={toggleModule} onMove={move} gridWidthRef={chainWidthRef}/>{visualIndex<items.length-1&&<View style={s.connector}><View style={s.connectorLine}/>{reverse?<ArrowLeft size={11} color={C.green}/>:<ArrowRight size={11} color={C.green}/>}</View>}</React.Fragment>;
 })}</View>;
 return <SafeAreaView style={s.safe}><StatusBar barStyle="light-content" backgroundColor={C.bg}/><View style={s.app}>
  {!deviceState.connected&&!hasSkipped?<PocketDeviceScreen session={sessionRef.current} connection={deviceState} onSkip={skipDevice}/>:<>
   <View style={s.header}><View style={s.brandRow}><View style={s.brandMark}><Text style={s.brandMarkText}>S</Text></View><View><Text style={s.brand}>SONICAKE <Text style={{color:C.green}}>MASTER+</Text></Text><Text style={s.brandSub}>POCKET MASTER CONTROL</Text></View></View>{deviceState.connected?<Pressable onPress={disconnect} style={s.connectedPill}><View style={[s.connectedDot,deviceState.state==='syncing'&&{backgroundColor:C.orange}]}/><Text style={s.connectedText}>{deviceState.state==='syncing'?`SYNC ${deviceState.progress?.current||0}/${deviceState.progress?.total||4}`:`${String(deviceState.transport||'MIDI').toUpperCase()} · ONLINE`}</Text><X size={16} color={C.muted}/></Pressable>:<Pressable onPress={()=>setTab('Device')} style={s.connectPill}><Circle size={7} color={C.orange}/><Text style={s.connectedText}>DEVICE OFFLINE</Text><ArrowUpRight size={14} color={C.green}/></Pressable>}</View>
   {deviceState.connected&&deviceState.state==='syncing'&&<View style={s.syncProgress}><View style={s.syncProgressHead}><Text style={s.syncProgressLabel}>{deviceState.progress?.label||'Menyinkronkan perangkat'}</Text><Text style={s.syncProgressCount}>{deviceState.progress?.current||0}/{deviceState.progress?.total||4}</Text></View><View style={s.syncTrack}><View style={[s.syncFill,{width:`${Math.max(3,((deviceState.progress?.current||0)/(deviceState.progress?.total||4))*100)}%`}]}/></View><Text style={s.syncHint}>Jangan matikan Pocket Master selama proses ini</Text></View>}
   {tab==='Editor'?<ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.scroll}>
    <View style={s.pageHeading}><View><Text style={s.eyebrow}>YOUR SOUND / LIVE EDITOR</Text><Text style={s.pageTitle}>Tone studio</Text></View><Pressable onPress={()=>{setSaveName(presetNames[currentPresetCode]||'');setSaveSlot(presetBank==='user'?presetIndex+1:1);setSaveOpen(true);}} style={s.saveButton}><View style={{flexDirection:'row',alignItems:'center',gap:6}}><Save size={13} color="#10150B"/><Text style={s.saveText}>SAVE</Text></View></Pressable></View>
    {locked&&<View style={s.lockBanner}><Lock size={14} color={C.orange}/><Text style={s.lockBannerText}>OFFLINE PREVIEW · LOCAL INTERACTION ONLY</Text><Pressable onPress={()=>setTab('Device')}><Text style={s.lockBannerAction}>CONNECT</Text></Pressable></View>}
    <View style={s.presetCard}><View style={s.presetAccent}/><View style={s.presetContent}><View style={s.presetTop}><View style={s.pill}><Text style={s.pillText}>{locked?'OFFLINE PREVIEW':presetBank==='factory'?'FACTORY PRESET':'USER PRESET'}</Text></View><Pressable disabled={locked} onPress={()=>setFavorite(!favorite)}><Text style={[s.star,{color:favorite?C.green:C.muted}]}><Star size={21} color={favorite?C.green:C.muted} fill={favorite?C.green:'transparent'}/></Text></Pressable></View><View style={s.presetMain}><View style={s.presetNumber}><Text style={[s.presetNumberText,locked&&s.lockedText]}>{currentPresetCode}</Text></View><View style={{flex:1}}><Text style={[s.presetName,locked&&s.lockedText]}>{presetNames[currentPresetCode]||currentPreset?.name}</Text><Text style={[s.presetDetail,locked&&s.lockedText]}>{presetNames[currentPresetCode]?'NAME SYNCED FROM POCKET MASTER':currentPreset?.description}</Text></View><View style={s.arrows}><Pressable onPress={()=>changePreset(-1)} style={[s.arrow,locked&&s.lockedControl]}><ChevronLeft size={19} color={C.text}/></Pressable><Pressable onPress={()=>changePreset(1)} style={[s.arrow,locked&&s.lockedControl]}><ChevronRight size={19} color={C.text}/></Pressable></View></View><View style={s.presetFooter}><Text style={[s.presetGenre,locked&&s.lockedText]}>{locked?'PREVIEW DATA · NOT FROM DEVICE':presetBank==='factory'?'FACTORY BANK':'USER BANK'}</Text><View style={{flexDirection:'row',alignItems:'center',gap:4}}>{dirty?<Circle size={9} color={C.orange} fill={C.orange}/>:<CheckCircle2 size={10} color={C.green}/>}<Text style={s.modified}>{locked?'PREVIEW':dirty?'UNSAVED':'SYNCED'}</Text></View></View></View></View>
    <View style={s.sectionHead}><View><Text style={s.sectionTitle}>Signal chain</Text><Text style={s.sectionSub}>9 HARDWARE MODULES · DRAG MOVABLE EFFECTS</Text></View><View style={s.count}><Text style={s.countText}>5 MOVABLE · 4 FIXED</Text></View></View>
    <View style={s.chainLegend}><View style={s.signalLine}/><Text style={s.legendText}>INPUT</Text><ArrowRight size={13} color={C.green}/><Text style={s.legendEnd}>OUTPUT</Text></View>
    <View style={s.chainContainer}><View style={s.chainGrid} onLayout={event=>{chainWidthRef.current=event.nativeEvent.layout.width;}}>{renderChainRow(effects.slice(0,5))}<View style={s.chainTurn}><View style={s.chainTurnLine}/><ArrowDown size={11} color={C.green}/></View>{renderChainRow(effects.slice(5).reverse(),true,5)}</View><View style={s.chainDirection}><Text style={s.chainFootText}>INPUT</Text><View style={s.directionLine}/><ArrowRight size={14} color={C.green}/><Text style={s.chainFootText}>OUTPUT</Text></View></View>
    <View style={s.chainFoot}><Text style={s.chainFootText}>Fixed block: DRV · AMP · IR · EQ</Text><Text style={s.activeCount}>{effects.filter(e=>e.enabled).length} ACTIVE</Text></View>
    {selected&&<View style={s.parameterCard}><View style={s.parameterHead}><View style={[s.parameterIcon,{backgroundColor:selected.color+'20'}]}><selected.icon size={22} color={selected.color} strokeWidth={2.1}/></View><View style={{flex:1}}><Text style={s.parameterTitle}>{selected.name}</Text><Text style={[s.parameterSub,{color:selected.color}]}>{selected.module} MODULE · SLOT {String(effects.findIndex(e=>e.id===selected.id)+1).padStart(2,'0')}</Text></View><Pressable onPress={()=>toggleModule(selected.id)} style={[s.bypass,selected.enabled&&s.bypassOn]}><Text style={[s.bypassText,selected.enabled&&{color:C.green}]}>{selected.enabled?'ON':'BYPASSED'}</Text></Pressable></View><View style={s.modelDescription}><Text style={s.modelDescriptionLabel}>ABOUT THIS MODEL</Text><Text style={s.modelDescriptionText}>{selected.description||'No model description available.'}</Text></View><View style={s.divider}/><View style={s.params}>{(selected.parameterDefs||[]).map((parameter,i)=><Param key={parameter.algId+'-'+parameter.name} parameter={parameter} value={selected.values[i]??parameter.defaultValue??0} color={selected.color} disabled={false} onChange={v=>changeParameter(i,v)}/>)}</View><View style={s.paramFooter}><Text style={s.paramFooterText}>MODULE PARAMETERS</Text>{addable.length>1&&<Pressable onPress={()=>setAddOpen(true)}><View style={{flexDirection:'row',alignItems:'center',gap:4}}><Text style={s.changeType}>CHANGE MODEL</Text><ArrowUpRight size={12} color={C.green}/></View></Pressable>}</View></View>}
    <View style={s.note}><Sparkles size={16} color={C.green}/><Text style={s.noteText}>{locked?'OFFLINE PREVIEW · UI edits are local only. Hardware preset names and live parameter values appear after connection.':'Drag any movable block to reorder offline. DRV · AMP · IR · EQ are fixed together; NR, FX1, FX2, DLY and RVB can move.'}</Text></View>
   </ScrollView>:tab==='Presets'?<ScrollView contentContainerStyle={s.other}><Text style={s.eyebrow}>POCKET MASTER · 100 PRESET SLOTS</Text><Text style={s.pageTitle}>Preset browser</Text><View style={s.bankTabs}><Pressable onPress={()=>{setPresetBank('factory');}} style={[s.bankTab,presetBank==='factory'&&s.bankTabActive]}><Text style={[s.bankTabText,presetBank==='factory'&&s.bankTabTextActive]}>FACTORY <Text style={s.bankCount}>50</Text></Text></Pressable><Pressable onPress={()=>{setPresetBank('user');}} style={[s.bankTab,presetBank==='user'&&s.bankTabActive]}><Text style={[s.bankTabText,presetBank==='user'&&s.bankTabTextActive]}>PRESET <Text style={s.bankCount}>50</Text></Text></Pressable></View><Text style={s.browserHint}>{presetBank==='factory'?'F01–F50 · FACTORY SLOTS · READ ONLY':'P01–P50 · USER SLOTS · EDITABLE'}</Text>{Array.from({length:50},(_,i)=>({code:`${presetBank==='factory'?'F':'P'}${String(i+1).padStart(2,'0')}`,index:i})).map(item=><Pressable key={item.code} onPress={()=>{selectPreset(presetBank,item.index);setTab('Editor');}} style={[s.presetItem,currentPresetCode===item.code&&s.presetItemActive]}><View style={[s.presetListNo,currentPresetCode===item.code&&s.presetNoActive]}><Text style={{color:C.green,fontWeight:'900'}}>{item.code}</Text></View><View style={{flex:1}}><Text style={s.presetListName}>{presetNames[item.code]||(presetBank==='factory'?'Factory preset':'User preset')+' '+item.code}</Text><Text style={s.presetListSub}>{presetNames[item.code]?'NAME SYNCED FROM DEVICE':locked?'PREVIEW SLOT · NAME AVAILABLE AFTER DEVICE SYNC':presetBank==='factory'?'FACTORY BANK · READ ONLY':'USER BANK · EDITABLE SLOT'}</Text></View>{currentPresetCode===item.code?<CheckCircle2 size={18} color={C.green}/>:<ChevronRight size={17} color={C.muted}/>}</Pressable>)}</ScrollView>:tab==='Library'?<Tone3000Screen session={sessionRef.current} connection={deviceState}/>:<PocketDeviceScreen session={sessionRef.current} connection={deviceState} onSkip={skipDevice}/>}
   <View style={s.tabBar}>{tabs.map(t=>{const TabIcon=t[1];return <Pressable key={t[0]} onPress={()=>setTab(t[0])} style={s.tab}><TabIcon size={19} color={tab===t[0]?C.green:C.muted} strokeWidth={2}/><Text style={[s.tabLabel,tab===t[0]&&s.tabActive]}>{t[0].toUpperCase()}</Text>{tab===t[0]&&<View style={s.tabIndicator}/>}</Pressable>;})}</View>
   <Modal visible={addOpen} transparent animationType="slide" onRequestClose={()=>setAddOpen(false)}><View style={s.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={()=>setAddOpen(false)}/><View style={s.sheet}><View style={s.sheetHandle}/><View style={s.sheetHead}><View><Text style={s.sheetTitle}>Choose {selected?.module||'module'} model</Text><Text style={s.sheetSub}>{addable.length} MODELS · AVAILABLE OFFLINE</Text></View><Pressable onPress={()=>setAddOpen(false)}><X size={20} color={C.muted}/></Pressable></View><ScrollView style={{maxHeight:460}} showsVerticalScrollIndicator>{addable.map(e=>{const active=e.algorithmId===selected?.algorithmId;return <Pressable key={e.id} onPress={()=>add(e)} style={[s.option,active&&s.optionSelected]}><View style={[s.optionIcon,{backgroundColor:e.color+'20'}]}><e.icon size={19} color={e.color} strokeWidth={2.1}/></View><View style={{flex:1}}><View style={s.optionTitleRow}><Text style={s.optionName}>{e.name}</Text>{active&&<Text style={s.optionCurrent}>CURRENT</Text>}</View><Text style={s.optionDescription}>{e.description||'Effect model available on Pocket Master.'}</Text></View>{active?<CheckCircle2 size={18} color={C.green}/>:<Plus size={17} color={C.green}/>}</Pressable>;})}</ScrollView></View></View></Modal>
   <Modal visible={saveOpen} transparent animationType="slide" onRequestClose={()=>setSaveOpen(false)}><View style={s.modalBackdrop}><Pressable style={StyleSheet.absoluteFill} onPress={()=>setSaveOpen(false)}/><View style={s.sheet}><View style={s.sheetHandle}/><View style={s.sheetHead}><View><Text style={s.sheetTitle}>Save to User preset</Text><Text style={s.sheetSub}>Factory slots are never overwritten</Text></View><Pressable onPress={()=>setSaveOpen(false)}><X size={20} color={C.muted}/></Pressable></View><Text style={s.paramLabel}>PRESET NAME · MAX 10 CHARACTERS</Text><TextInput value={saveName} onChangeText={setSaveName} maxLength={10} autoCorrect={false} placeholder="e.g. Modern Lead" placeholderTextColor="#647177" style={s.nameInput}/><Text style={[s.paramLabel,{marginTop:17}]}>DESTINATION SLOT</Text><View style={s.slotPicker}><Pressable disabled={saveSlot<=1} onPress={()=>setSaveSlot(value=>Math.max(1,value-1))} style={s.arrow}><ChevronLeft size={20} color={C.text}/></Pressable><View style={{alignItems:'center',flex:1}}><Text style={s.slotCode}>{'P'+String(saveSlot).padStart(2,'0')}</Text><Text style={s.slotHint}>USER / EDITABLE</Text></View><Pressable disabled={saveSlot>=50} onPress={()=>setSaveSlot(value=>Math.min(50,value+1))} style={s.arrow}><ChevronRight size={20} color={C.text}/></Pressable></View>{locked&&<Text style={s.saveOfflineHint}>PREVIEW ONLY · Connect Pocket Master to write this preset.</Text>}<Pressable disabled={locked||saving||!saveName.trim()} onPress={saveCurrentPreset} style={[s.saveSubmit,(locked||saving||!saveName.trim())&&s.saveSubmitDisabled]}><Text style={s.saveSubmitText}>{saving?'SAVING…':'SAVE TO P'+String(saveSlot).padStart(2,'0')}</Text></Pressable></View></View></Modal>
  </>}
 </View></SafeAreaView>;
}

const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:C.bg},app:{flex:1,backgroundColor:C.bg},
 header:{height:72,paddingHorizontal:18,borderBottomWidth:1,borderBottomColor:C.line,flexDirection:'row',alignItems:'center',justifyContent:'space-between'},brandRow:{flexDirection:'row',alignItems:'center',gap:11},brandMark:{width:38,height:38,borderRadius:12,backgroundColor:C.green,alignItems:'center',justifyContent:'center'},brandMarkText:{fontSize:24,fontWeight:'900',color:'#10150B'},brand:{fontSize:13,fontWeight:'900',letterSpacing:1.1,color:C.text},brandSub:{fontSize:8,color:C.muted,letterSpacing:1.5,marginTop:4,fontWeight:'800'},connectPill:{flexDirection:'row',alignItems:'center',gap:7,backgroundColor:C.panel,paddingHorizontal:10,paddingVertical:9,borderRadius:10,borderWidth:1,borderColor:C.line},connectedPill:{flexDirection:'row',alignItems:'center',gap:7,backgroundColor:C.panel,paddingHorizontal:10,paddingVertical:9,borderRadius:10,borderWidth:1,borderColor:C.line},connectedDot:{width:7,height:7,borderRadius:4,backgroundColor:C.green},connectedText:{fontSize:8,fontWeight:'900',letterSpacing:.5,color:C.text},syncProgress:{paddingHorizontal:18,paddingVertical:11,backgroundColor:'#121B16',borderBottomWidth:1,borderBottomColor:'#354D35'},syncProgressHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:7},syncProgressLabel:{fontSize:10,color:C.text,fontWeight:'800'},syncProgressCount:{fontSize:9,color:C.green,fontWeight:'900'},syncTrack:{height:4,backgroundColor:'#2B3830',borderRadius:4,overflow:'hidden'},syncFill:{height:4,backgroundColor:C.green,borderRadius:4},syncHint:{fontSize:8,color:C.muted,marginTop:6},disconnectGlyph:{fontSize:17,color:C.muted,marginLeft:3},
 scroll:{paddingHorizontal:18,paddingTop:20,paddingBottom:28},lockedBlock:{opacity:0.32},lockedControl:{opacity:0.35},lockedText:{color:'#657176'},pageHeading:{flexDirection:'row',alignItems:'flex-end',justifyContent:'space-between',marginBottom:17},eyebrow:{fontSize:9,color:C.green,letterSpacing:1.7,fontWeight:'900',marginBottom:6},pageTitle:{fontSize:29,color:C.text,fontWeight:'900',letterSpacing:-.8},saveButton:{height:38,paddingHorizontal:15,borderRadius:10,backgroundColor:C.green,justifyContent:'center'},saveText:{fontSize:10,fontWeight:'900',letterSpacing:1,color:'#10150B'},
 lockBanner:{flexDirection:'row',alignItems:'center',gap:8,padding:11,marginBottom:13,borderRadius:10,borderWidth:1,borderColor:'#59452D',backgroundColor:'#211B14'},lockBannerText:{flex:1,fontSize:8,color:C.orange,fontWeight:'900',letterSpacing:.5},lockBannerAction:{fontSize:8,color:C.green,fontWeight:'900',letterSpacing:.7},presetCard:{backgroundColor:C.panel,borderRadius:17,borderWidth:1,borderColor:C.line,overflow:'hidden',flexDirection:'row',marginBottom:27},presetAccent:{width:4,backgroundColor:C.green},presetContent:{flex:1,padding:15},presetTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},pill:{paddingHorizontal:9,paddingVertical:5,borderRadius:6,backgroundColor:C.greenDark},pillText:{fontSize:8,fontWeight:'900',letterSpacing:1,color:C.green},star:{fontSize:22},presetMain:{flexDirection:'row',alignItems:'center',gap:12,marginTop:13},presetNumber:{width:48,height:49,borderRadius:11,backgroundColor:C.panel2,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:C.line},presetNumberText:{fontSize:13,color:C.green,fontWeight:'900'},presetName:{fontSize:20,fontWeight:'900',color:C.text},presetDetail:{fontSize:10,color:C.muted,marginTop:4},arrows:{flexDirection:'row',gap:6},arrow:{width:31,height:31,borderRadius:9,backgroundColor:C.panel2,alignItems:'center',justifyContent:'center'},arrowText:{fontSize:23,color:C.text,marginTop:-3},presetFooter:{marginTop:14,paddingTop:11,borderTopWidth:1,borderTopColor:C.line,flexDirection:'row',justifyContent:'space-between'},presetGenre:{fontSize:8,color:C.muted,letterSpacing:1,fontWeight:'900'},modified:{fontSize:8,color:C.green,fontWeight:'900',letterSpacing:.6},
 sectionHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:11},sectionTitle:{fontSize:19,color:C.text,fontWeight:'900'},sectionSub:{fontSize:8,color:C.muted,letterSpacing:1.1,marginTop:4,fontWeight:'800'},count:{paddingHorizontal:9,paddingVertical:6,backgroundColor:C.panel2,borderRadius:7},countText:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:.6},chainLegend:{flexDirection:'row',alignItems:'center',gap:7,marginBottom:12},signalLine:{height:3,width:17,backgroundColor:C.green,borderRadius:2},legendText:{fontSize:8,color:C.muted,letterSpacing:1,fontWeight:'900'},legendArrow:{color:C.green,fontSize:12},legendEnd:{marginLeft:'auto',fontSize:8,color:C.muted,letterSpacing:1,fontWeight:'900'},
 chainContainer:{backgroundColor:'#0E1417',borderWidth:1,borderColor:C.line,borderRadius:16,padding:10},chainGrid:{flexDirection:'column',gap:0},chainRow:{width:'100%',flexDirection:'row',alignItems:'center',justifyContent:'space-between'},chainRowReverse:{justifyContent:'flex-end'},chainTurn:{height:16,alignItems:'flex-end',justifyContent:'center',paddingRight:'8.5%'},chainTurnLine:{position:'absolute',right:'8.5%',top:0,bottom:0,width:2,backgroundColor:'#52605B'},blockWrap:{width:'17%',minWidth:0},blockWrapFixed:{borderWidth:1,borderColor:'#5A4731',borderRadius:12,padding:1},fixedBlock:{borderColor:'#5A4731',backgroundColor:'#191813'},blockWrapSelected:{borderRadius:14,borderWidth:1,borderColor:C.green,padding:2},blockDragging:{zIndex:20,elevation:10,shadowColor:C.green,shadowOpacity:.28,shadowRadius:12},block:{height:108,borderRadius:10,backgroundColor:C.panel,borderWidth:1,borderColor:C.line,padding:4,justifyContent:'space-between'},blockTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start'},fxIcon:{width:22,height:22,borderRadius:7,borderWidth:1,alignItems:'center',justifyContent:'center'},toggle:{width:20,height:13,borderRadius:9,padding:2,justifyContent:'center'},toggleDot:{width:9,height:9,borderRadius:5,backgroundColor:'#10150B'},fxName:{fontSize:8,color:C.text,fontWeight:'900',marginTop:3},fxType:{fontSize:8,fontWeight:'900',letterSpacing:1.1,marginTop:3},blockBottom:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginTop:5},fxIndex:{fontSize:9,color:C.muted,fontWeight:'900'},dragHandle:{width:27,height:23,alignItems:'center',justifyContent:'center',backgroundColor:C.panel2,borderRadius:6},dragGlyph:{fontSize:19,color:C.green},lockGlyph:{fontSize:7,color:C.orange,fontWeight:'900',letterSpacing:.5},fixedBadge:{flexDirection:'row',alignItems:'center',gap:2},connector:{width:'3.5%',height:22,alignItems:'center',justifyContent:'center'},connectorLine:{position:'absolute',height:2,width:'100%',backgroundColor:'#52605B'},
 chainDirection:{flexDirection:'row',alignItems:'center',gap:8,marginTop:12,paddingHorizontal:3},directionLine:{height:2,flex:1,backgroundColor:'#52605B'},bankTabs:{flexDirection:'row',gap:8,marginTop:20,marginBottom:10},bankTab:{flex:1,paddingVertical:13,alignItems:'center',backgroundColor:C.panel,borderRadius:10,borderWidth:1,borderColor:C.line},bankTabActive:{borderColor:C.green,backgroundColor:C.greenDark},bankTabText:{fontSize:10,fontWeight:'900',letterSpacing:1,color:C.muted},bankTabTextActive:{color:C.green},bankCount:{fontSize:9,color:C.orange},browserHint:{fontSize:9,color:C.muted,letterSpacing:.7,marginBottom:13},presetItemActive:{borderColor:C.green,backgroundColor:'#152019'},presetNoActive:{backgroundColor:C.greenDark},chainFoot:{flexDirection:'row',justifyContent:'space-between',marginTop:8,marginBottom:18},chainFootText:{fontSize:9,color:C.muted},activeCount:{fontSize:8,color:C.green,fontWeight:'900',letterSpacing:1},parameterCard:{backgroundColor:C.panel,borderRadius:17,borderWidth:1,borderColor:C.line,padding:16},parameterHead:{flexDirection:'row',alignItems:'center',gap:11},parameterIcon:{width:42,height:42,borderRadius:12,alignItems:'center',justifyContent:'center'},parameterTitle:{fontSize:16,color:C.text,fontWeight:'900'},parameterSub:{fontSize:8,fontWeight:'900',letterSpacing:1.1,marginTop:4},bypass:{paddingHorizontal:11,paddingVertical:7,borderRadius:7,backgroundColor:C.panel2},bypassOn:{backgroundColor:C.greenDark},bypassText:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:.8},divider:{height:1,backgroundColor:C.line,marginVertical:15},params:{flexDirection:'row',flexWrap:'wrap',gap:17},param:{width:'47%',minWidth:120,marginBottom:3},paramHead:{flexDirection:'row',justifyContent:'space-between',marginBottom:11},paramLabel:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:1},paramValue:{fontSize:11,fontWeight:'900'},track:{height:5,borderRadius:5,backgroundColor:'#303B40',justifyContent:'center'},trackFill:{height:5,borderRadius:5},knob:{position:'absolute',width:13,height:13,borderRadius:7,borderWidth:2,backgroundColor:C.text,marginLeft:-6},scale:{flexDirection:'row',justifyContent:'space-between',marginTop:8},scaleText:{fontSize:8,color:'#718086'},paramFooter:{borderTopWidth:1,borderTopColor:C.line,marginTop:16,paddingTop:12,flexDirection:'row',justifyContent:'space-between'},paramFooterText:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:1},changeType:{fontSize:8,color:C.green,fontWeight:'900',letterSpacing:.7},note:{marginTop:14,flexDirection:'row',alignItems:'center',gap:9,padding:13,borderRadius:11,backgroundColor:'#131B14'},noteIcon:{color:C.green,fontSize:15},noteText:{fontSize:9,color:'#A8B5A4',flex:1,lineHeight:15},
 tabBar:{height:66,borderTopWidth:1,borderTopColor:C.line,backgroundColor:'#0D1214',flexDirection:'row',justifyContent:'space-around',alignItems:'center',paddingBottom:3},tab:{flex:1,alignItems:'center',justifyContent:'center',height:60,gap:4},tabIcon:{fontSize:19,color:C.muted},tabLabel:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:1},tabActive:{color:C.green},tabIndicator:{width:19,height:2,borderRadius:2,backgroundColor:C.green,position:'absolute',top:0},
 nameInput:{marginTop:9,height:48,borderWidth:1,borderColor:C.line,borderRadius:10,backgroundColor:C.panel2,paddingHorizontal:13,color:C.text,fontSize:14},slotPicker:{flexDirection:'row',alignItems:'center',marginTop:10,padding:9,backgroundColor:C.panel2,borderRadius:11,borderWidth:1,borderColor:C.line},slotCode:{fontSize:22,color:C.green,fontWeight:'900',letterSpacing:1},slotHint:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:1,marginTop:3},saveOfflineHint:{fontSize:9,color:C.orange,marginTop:14},saveSubmit:{height:46,alignItems:'center',justifyContent:'center',borderRadius:10,backgroundColor:C.green,marginTop:17},saveSubmitDisabled:{opacity:0.35},saveSubmitText:{fontSize:10,color:'#10150B',fontWeight:'900',letterSpacing:1},other:{padding:20,paddingBottom:35},presetItem:{flexDirection:'row',alignItems:'center',gap:12,padding:14,backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:12,marginBottom:10},presetListNo:{width:42,height:42,borderRadius:9,backgroundColor:C.panel2,alignItems:'center',justifyContent:'center'},presetListName:{fontSize:13,color:C.text,fontWeight:'900'},presetListSub:{fontSize:9,color:C.muted,marginTop:4},chevron:{fontSize:22,color:C.muted},
 modalBackdrop:{flex:1,backgroundColor:'#000B',justifyContent:'flex-end'},sheet:{backgroundColor:'#11191D',borderTopLeftRadius:23,borderTopRightRadius:23,borderWidth:1,borderColor:C.line,padding:19,paddingBottom:30,maxHeight:'80%'},sheetHandle:{width:39,height:4,borderRadius:4,backgroundColor:'#526168',alignSelf:'center',marginBottom:18},sheetHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:16},sheetTitle:{fontSize:20,color:C.text,fontWeight:'900'},sheetSub:{fontSize:10,color:C.muted,marginTop:5},close:{fontSize:28,color:C.muted,paddingHorizontal:5},option:{flexDirection:'row',alignItems:'center',gap:11,paddingVertical:13,paddingHorizontal:8,borderBottomWidth:1,borderBottomColor:C.line},optionSelected:{backgroundColor:C.greenDark,borderRadius:9,borderBottomColor:'transparent'},optionIcon:{width:39,height:39,borderRadius:10,alignItems:'center',justifyContent:'center'},optionTitleRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},optionName:{fontSize:12,color:C.text,fontWeight:'900',flexShrink:1},optionCurrent:{fontSize:7,color:C.green,fontWeight:'900',letterSpacing:.8},optionDescription:{fontSize:10,color:C.muted,lineHeight:15,marginTop:5},modelDescription:{marginTop:14,marginBottom:4,padding:12,borderRadius:10,backgroundColor:C.panel2,borderWidth:1,borderColor:C.line},modelDescriptionLabel:{fontSize:8,color:C.green,fontWeight:'900',letterSpacing:1.1,marginBottom:6},modelDescriptionText:{fontSize:11,color:C.muted,lineHeight:17}
,paramToggle:{minHeight:42,borderWidth:1,borderColor:C.line,borderRadius:9,backgroundColor:C.panel2,paddingHorizontal:10,flexDirection:'row',alignItems:'center',justifyContent:'space-between'},paramToggleOn:{borderColor:C.green+'70',backgroundColor:C.greenDark},paramToggleText:{fontSize:9,color:C.muted,fontWeight:'900',letterSpacing:.7},paramToggleSwitch:{width:34,height:19,borderRadius:10,padding:3},paramChoiceRow:{flexDirection:'row',flexWrap:'wrap',gap:6},paramChoice:{paddingHorizontal:10,paddingVertical:9,borderRadius:8,borderWidth:1,borderColor:C.line,backgroundColor:C.panel2},paramChoiceActive:{borderColor:C.green,backgroundColor:C.greenDark},paramChoiceText:{fontSize:9,color:C.muted,fontWeight:'800'},paramChoiceTextActive:{color:C.green}});
