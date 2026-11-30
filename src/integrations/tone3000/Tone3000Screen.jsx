import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import RNFS from 'react-native-fs';
import {Download} from 'lucide-react-native';
import {buildIrUploadFrames} from '../../core/ir/irUpload';
import {decodeUserNames} from '../../data/presetCodec';
import {disconnectTone3000, getTone3000Connection, handleTone3000Redirect, startTone3000Login} from './Tone3000Auth';
import {downloadTone3000Model, getLatestTone3000, getTone3000Library, getTone3000Models, searchTone3000} from './Tone3000Library';

const C={bg:'#090B0D',panel:'#121619',panel2:'#191F23',line:'#252D31',text:'#F3F5F4',muted:'#879398',green:'#B7F34A',orange:'#F3A65A'};
const listFrom=response=>{
 if(Array.isArray(response))return response;
 if(Array.isArray(response?.data))return response.data;
 if(Array.isArray(response?.data?.data))return response.data.data;
 if(Array.isArray(response?.tones))return response.tones;
 if(Array.isArray(response?.items))return response.items;
 return [];
};
const labelFor=tone=>tone?.title||tone?.name||tone?.slug||('Tone '+tone?.id);
const formatFor=tone=>String(tone?.format||tone?.type||'').toUpperCase();

function decodeBase64(value) {
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 const lookup=new Map(Array.from(alphabet,(char,index)=>[char,index]));
 const output=[];
 let buffer=0,bits=0;
 for(const char of String(value).replace(/[^A-Za-z0-9+/]/g,'')){
  const digit=lookup.get(char);
  if(digit===undefined)continue;
  buffer=(buffer<<6)|digit;bits+=6;
  if(bits>=8){bits-=8;output.push((buffer>>bits)&0xff);}
 }
 return Uint8Array.from(output);
}

export default function Tone3000Screen({session,connection={}}){
 const [connected,setConnected]=useState(false);
 const [query,setQuery]=useState('');
 const [format,setFormat]=useState('NAM');
 const [tones,setTones]=useState([]);
 const [models,setModels]=useState({});
 const [library,setLibrary]=useState([]);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const [irSlot,setIrSlot]=useState(0);
 const [uploadProgress,setUploadProgress]=useState(null);
 const [irSlotNames,setIrSlotNames]=useState([]);
 const [namSlotNames,setNamSlotNames]=useState([]);

 const refresh=useCallback(async()=>{
  try{const state=await getTone3000Connection();setConnected(state.connected);setLibrary(await getTone3000Library());}
  catch(e){setError(e.message||'Tidak dapat membaca status TONE3000.');}
 },[]);

 useEffect(()=>{
  refresh();
  const receive=async url=>{
   if(!url||!url.startsWith('sonicakemasterplus://tone3000/'))return;
   try{await handleTone3000Redirect(url);setError('');await refresh();Alert.alert('TONE3000 terhubung','Akun TONE3000 berhasil dihubungkan.');}
   catch(e){setError(e.message||'Login TONE3000 gagal.');}
  };
  Linking.getInitialURL().then(receive).catch(()=>{});
  const subscription=Linking.addEventListener('url',event=>receive(event.url));
  return ()=>subscription.remove();
 },[refresh]);

 useEffect(()=>{
  if(!connection.connected||!session)return;
  let active=true;
  Promise.all([session.requestUserNames('ir'),session.requestUserNames('clone')]).then(([ir,nam])=>{
   if(!active)return;
   if(ir)setIrSlotNames(decodeUserNames(ir,'User IR'));
   if(nam)setNamSlotNames(decodeUserNames(nam,'User Profile'));
  }).catch(()=>{});
  return ()=>{active=false;};
 },[connection.connected,session]);

 const connect=async()=>{
  setBusy('connect');setError('');
  try{await startTone3000Login();}
  catch(e){setError(e.message||'Tidak dapat memulai login TONE3000.');}
  finally{setBusy('');}
 };
 const disconnect=async()=>{
  try{await disconnectTone3000();setConnected(false);setTones([]);setModels({});}
  catch(e){setError(e.message||'Gagal memutuskan akun.');}
 };
 const search=async()=>{
  setLoading(true);setError('');setModels({});
  try{
   const response=query.trim()
    ? await searchTone3000({query:query.trim(),format:format.toLowerCase(),page:1,pageSize:20})
    : await getLatestTone3000();
   setTones(listFrom(response));
   if(!listFrom(response).length)setError('Tidak ada hasil. Coba kata kunci atau format lain.');
  }catch(e){setError(e.message||'Pencarian TONE3000 gagal.');}
  finally{setLoading(false);}
 };
 const loadModels=async tone=>{
  const id=tone?.id;
  if(id===undefined||id===null){setError('Hasil TONE3000 tidak memiliki ID tone.');return;}
  setBusy('models-'+id);setError('');
  try{
   const response=await getTone3000Models(id,tone.architecture||tone.architecture_version);
   const items=listFrom(response);
   setModels(old=>({...old,[id]:items}));
   if(!items.length)setError('Tone ini belum memiliki model yang tersedia untuk diunduh.');
  }catch(e){setError(e.message||'Gagal memuat daftar model.');}
  finally{setBusy('');}
 };
 const download=async(tone,model)=>{
  const id=String(model.id||labelFor(tone));
  setBusy('download-'+id);setError('');
  try{
   const item=await downloadTone3000Model(model,tone);
   const next=await getTone3000Library();setLibrary(next);
   Alert.alert('Download selesai',`${item.name} disimpan di library lokal sebagai .${item.extension}.`);
  }catch(e){setError(e.message||'Download model gagal.');}
  finally{setBusy('');}
 };

 return <ScrollView style={s.root} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
  <Text style={s.eyebrow}>IR · NAM · COMMUNITY MODELS</Text>
  <Text style={s.title}>Tone3000</Text>
  <Text style={s.description}>Hubungkan akun, cari model, lalu unduh file yang ingin kamu simpan.</Text>
  <View style={s.connection}>
   <View style={{flex:1}}>
    <Text style={s.connectionTitle}>{connected?'ACCOUNT CONNECTED':'ACCOUNT NOT CONNECTED'}</Text>
    <Text style={s.muted}>{connected?'OAuth PKCE · token tersimpan terenkripsi':'Login resmi TONE3000 diperlukan untuk mengakses katalog'}</Text>
   </View>
   <Pressable disabled={busy==='connect'} onPress={connected?disconnect:connect} style={s.primaryButton}>
    {busy==='connect'?<ActivityIndicator color="#10150B"/>:<Text style={s.primaryText}>{connected?'DISCONNECT':'CONNECT'}</Text>}
   </Pressable>
  </View>
  <View style={s.searchPanel}>
   <Text style={s.section}>DISCOVER MODELS</Text>
   <View style={s.formats}>
    {['NAM','IR'].map(item=><Pressable key={item} onPress={()=>setFormat(item)} style={[s.format,format===item&&s.formatActive]}><Text style={[s.formatText,format===item&&{color:C.green}]}>{item}</Text></Pressable>)}
   </View>
   <TextInput value={query} onChangeText={setQuery} placeholder={format==='NAM'?'Search NAM profiles…':'Search impulse responses…'} placeholderTextColor={C.muted} style={s.input} returnKeyType="search" onSubmitEditing={search}/>
   <Pressable disabled={!connected||loading} onPress={search} style={[s.searchButton,(!connected||loading)&&{opacity:0.45}]}>
    {loading?<ActivityIndicator color={C.green}/>:<Text style={s.searchText}>SEARCH TONE3000</Text>}
   </Pressable>
   {!connected&&<Text style={s.hint}>Hubungkan akun terlebih dahulu untuk mencari dan mengunduh model.</Text>}
  </View>
  {!!error&&<Text style={s.error}>{error}</Text>}
  {tones.map((tone,index)=>{
   const id=tone.id??index;
   const toneModels=models[id];
   return <View key={String(id)} style={s.toneCard}>
    <View style={s.toneTop}>
     <View style={{flex:1}}>
      <Text style={s.toneName}>{labelFor(tone)}</Text>
      <Text style={s.muted}>{formatFor(tone)||format} {tone?.user?.username?'· '+tone.user.username:''}</Text>
     </View>
     <Text style={s.tag}>{formatFor(tone)||format}</Text>
    </View>
    {tone.description?<Text style={s.descriptionSmall} numberOfLines={3}>{tone.description}</Text>:null}
    <Pressable onPress={()=>loadModels(tone)} disabled={busy==='models-'+id} style={s.outlineButton}>
     {busy==='models-'+id?<ActivityIndicator color={C.green}/>:<Text style={s.outlineText}>{toneModels?'REFRESH MODELS':'VIEW DOWNLOADS'}</Text>}
    </Pressable>
    {toneModels?.map((model,modelIndex)=>{
     const modelId=String(model.id??modelIndex);
     const downloading=busy==='download-'+modelId;
     return <View key={modelId} style={s.modelRow}>
      <View style={{flex:1}}>
       <Text style={s.modelName}>{model.name||model.file_name||('Model '+(modelIndex+1))}</Text>
       <Text style={s.muted}>{model.architecture_version||model.architecture||model.format||'Model file'}{model.license?' · '+model.license:''}</Text>
      </View>
      <Pressable onPress={()=>download(tone,model)} disabled={Boolean(busy)} style={s.downloadButton}>
       {downloading?<ActivityIndicator color="#10150B" size="small"/>:<Download size={16} color="#10150B" strokeWidth={2.4}/>}
      </Pressable>
     </View>;
    })}
   </View>;
  })}
  <View style={s.libraryPanel}>
   <Text style={s.section}>LOCAL DOWNLOADS · {library.length}</Text>
   {library.length===0?<Text style={s.muted}>Belum ada file TONE3000 yang diunduh.</Text>:library.slice(0,30).map(item=>{
    const isIr=item.type==='IR'||(item.extension==='wav'&&String(item.format||'').toLowerCase()==='ir');
    const isNam=item.extension==='nam'||item.type==='NAM';
    return <View key={item.id} style={s.libraryRow}>
     <View style={{flex:1}}><Text style={s.modelName}>{item.name}</Text><Text style={s.muted}>{item.type} · {item.license||'License not supplied'} · {item.creator||'Unknown creator'}</Text></View>
     <Text style={s.fileTag}>.{item.extension}</Text>
     {isNam&&<Text style={s.namStatus}>{item.namValidation?.supported?'WaveNet supported · conversion pending':item.namValidation?.error||'NAM architecture unsupported'}</Text>}
     {isIr&&<Pressable disabled={!connection.connected||Boolean(busy)} onPress={async()=>{
      setBusy('ir-'+item.id);setError('');setUploadProgress(0);
      try{
       const base64=await RNFS.readFile(item.path,'base64');
       const wavBytes=decodeBase64(base64);
       const name=String(item.name||'Tone3000 IR').replace(/\.[^.]+$/,'').slice(0,10);
       const chunks=buildIrUploadFrames({slot:irSlot,name,wavBytes});
       const result=await session.uploadChunks({chunks,context:'ir',commitSignature:'0102010B0004',onProgress:(sent,total)=>setUploadProgress(sent/total)});
       if(result==='committed'){const names=await session.requestUserNames('ir');if(names)setIrSlotNames(decodeUserNames(names,'User IR'));Alert.alert('IR uploaded',name+' berhasil disimpan ke User IR '+(irSlot+1)+'.');}
       else if(result==='noAck')setError('IR upload gagal: perangkat tidak mengirim ACK. Coba ulangi.');
       else setError('Semua chunk diterima, tetapi flash commit tidak dikonfirmasi. Power-cycle Pocket Master sebelum mencoba lagi.');
      }catch(e){setError(e.message||'IR upload gagal.');}
      finally{setBusy('');setUploadProgress(null);await refresh();}
     }} style={[s.miniButton,(!connection.connected||Boolean(busy))&&{opacity:0.4}]}>
      <Text style={s.miniButtonText}>{busy==='ir-'+item.id?'UPLOADING…':'UPLOAD'}</Text>
     </Pressable>}
     {isNam&&<Text style={s.fileTag}>NAM SAVED</Text>}
    </View>;
   })}
   <Text style={s.muted}>IR WAV dapat dikirim ke salah satu dari 5 slot. NAM tersimpan lokal; konversi NAM ke profil perangkat belum tersedia pada build ini.</Text><Text style={s.section}>USER NAM PROFILE SLOTS</Text>{[0,1,2,3,4].map(slot=><Text key={slot} style={s.slotRow}>{'PROFILE '+(slot+1)+' · '+(namSlotNames[slot]||'User Profile '+(slot+1))}</Text>)}
   <Text style={s.section}>TARGET USER IR SLOT</Text>
   <View style={s.formats}>{[0,1,2,3,4].map(slot=><Pressable key={slot} onPress={()=>setIrSlot(slot)} style={[s.format,irSlot===slot&&s.formatActive]}><Text style={[s.formatText,irSlot===slot&&{color:C.green}]}>{slot+1}</Text><Text style={s.slotName}>{irSlotNames[slot]||'User IR '+(slot+1)}</Text></Pressable>)}</View>
   {uploadProgress!==null&&<View style={s.progressTrack}><View style={[s.progressFill,{width:(uploadProgress*100)+'%'}]}/></View>}
   {!connection.connected&&<Text style={s.hint}>Hubungkan Pocket Master dari tab Device untuk mengaktifkan transfer IR.</Text>}
  </View>
  <Text style={s.footnote}>NAM divalidasi untuk arsitektur WaveNet yang didukung dan disimpan lokal; konversi ke profil perangkat masih tahap berikutnya. IR WAV diubah ke 44.1 kHz, mono, 512 taps saat proses transfer.</Text>
 </ScrollView>;
}

const s=StyleSheet.create({
 root:{flex:1,backgroundColor:C.bg},content:{padding:18,paddingBottom:30,gap:12},
 eyebrow:{fontSize:10,letterSpacing:1.6,fontWeight:'800',color:C.green},title:{fontSize:27,fontWeight:'900',color:C.text},
 description:{fontSize:12,lineHeight:18,color:C.muted},
 connection:{flexDirection:'row',alignItems:'center',gap:12,padding:14,borderWidth:1,borderColor:C.line,borderRadius:14,backgroundColor:C.panel},
 connectionTitle:{fontSize:11,fontWeight:'900',color:C.text,letterSpacing:0.8},muted:{fontSize:10,color:C.muted,marginTop:4,lineHeight:15},
 primaryButton:{backgroundColor:C.green,paddingHorizontal:14,paddingVertical:11,borderRadius:9,minWidth:90,alignItems:'center'},primaryText:{fontSize:10,fontWeight:'900',color:'#10150B'},
 searchPanel:{padding:14,backgroundColor:C.panel,borderColor:C.line,borderWidth:1,borderRadius:14,gap:10},
 section:{fontSize:10,fontWeight:'900',letterSpacing:1.3,color:C.green},
 formats:{flexDirection:'row',gap:8},format:{borderWidth:1,borderColor:C.line,paddingHorizontal:18,paddingVertical:8,borderRadius:8},formatActive:{borderColor:C.green,backgroundColor:'#273719'},formatText:{fontSize:11,fontWeight:'800',color:C.muted},
 input:{backgroundColor:C.panel2,borderRadius:9,borderWidth:1,borderColor:C.line,paddingHorizontal:12,paddingVertical:10,color:C.text,fontSize:12},
 searchButton:{alignItems:'center',justifyContent:'center',padding:12,borderRadius:9,borderWidth:1,borderColor:C.green,minHeight:40},searchText:{fontSize:10,fontWeight:'900',letterSpacing:1,color:C.green},
 hint:{fontSize:10,color:C.muted,lineHeight:15},error:{fontSize:11,color:C.orange,lineHeight:17},
 toneCard:{padding:14,backgroundColor:C.panel,borderRadius:13,borderWidth:1,borderColor:C.line,gap:10},
 toneTop:{flexDirection:'row',alignItems:'center',gap:8},toneName:{fontSize:14,fontWeight:'800',color:C.text},tag:{fontSize:9,fontWeight:'900',color:C.green,borderColor:C.line,borderWidth:1,borderRadius:6,paddingHorizontal:8,paddingVertical:5},
 descriptionSmall:{fontSize:10,lineHeight:15,color:C.muted},
 outlineButton:{borderWidth:1,borderColor:C.line,borderRadius:8,padding:9,alignItems:'center',minHeight:34},outlineText:{fontSize:9,fontWeight:'900',color:C.green,letterSpacing:0.8},
 modelRow:{flexDirection:'row',alignItems:'center',gap:10,paddingTop:10,borderTopWidth:1,borderTopColor:C.line},modelName:{fontSize:11,fontWeight:'700',color:C.text},downloadButton:{width:34,height:34,borderRadius:8,backgroundColor:C.green,alignItems:'center',justifyContent:'center'},downloadText:{fontSize:20,fontWeight:'900',color:'#10150B'},
 libraryPanel:{padding:14,backgroundColor:C.panel,borderRadius:13,borderWidth:1,borderColor:C.line,gap:10},libraryRow:{flexDirection:'row',alignItems:'center',gap:8,paddingVertical:7,borderTopWidth:1,borderTopColor:C.line},fileTag:{fontSize:10,fontWeight:'900',color:C.green},
 footnote:{fontSize:9,color:C.muted,lineHeight:14},miniButton:{paddingHorizontal:9,paddingVertical:7,borderRadius:7,backgroundColor:C.green},miniButtonText:{fontSize:8,fontWeight:'900',color:'#10150B'},progressTrack:{height:5,backgroundColor:C.line,borderRadius:4,overflow:'hidden'},progressFill:{height:5,backgroundColor:C.green},slotName:{fontSize:8,color:C.muted,marginTop:4},slotRow:{fontSize:10,color:C.muted,paddingVertical:5,borderTopWidth:1,borderTopColor:C.line},namStatus:{fontSize:8,color:C.orange}
});
