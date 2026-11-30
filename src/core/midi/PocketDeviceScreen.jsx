import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Animated,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {listUsbMidiDevices,startBleMidiScan,stopBleMidiScan,subscribeBleDevices} from './pocketMidiNative';
import {Cable, Bluetooth, Radar, RefreshCw, Square, CheckCircle2, X, SkipForward} from 'lucide-react-native';

const C={bg:'#080B0D',panel:'#11191D',line:'#263238',text:'#F4F7F5',muted:'#91A0A4',green:'#C3F56A',greenDark:'#26351A',orange:'#FFB36B',blue:'#7DC8FF',purple:'#C3A3FF'};

export default function PocketDeviceScreen({session,connection={},onSkip}){
 const [usbDevices,setUsbDevices]=useState([]);
 const [bleDevices,setBleDevices]=useState([]);
 const [scanning,setScanning]=useState(false);
 const [loading,setLoading]=useState('');
 const [error,setError]=useState('');
 const pulse=useRef(new Animated.Value(0)).current;

 const refreshUsb=async()=>{
  setLoading('usb');setError('');
  try{setUsbDevices(await listUsbMidiDevices());}
  catch(e){setError(e.message||'Tidak dapat mencari perangkat USB-MIDI.');}
  finally{setLoading('');}
 };
 const startScan=async()=>{
  setBleDevices([]);setError('');
  try{await startBleMidiScan();setScanning(true);}
  catch(e){setScanning(false);setError(e.message||'Pencarian Bluetooth gagal. Periksa izin Bluetooth.');}
 };
 const stopScan=async()=>{
  try{await stopBleMidiScan();}catch(_){}
  setScanning(false);
 };
 useEffect(()=>{
  refreshUsb();
  const sub=subscribeBleDevices(device=>{
   if(!device.isMidi)return;
   setBleDevices(old=>old.some(x=>x.address===device.address)?old.map(x=>x.address===device.address?device:x):[...old,device]);
  });
  startScan();
  return()=>{sub.remove();stopBleMidiScan().catch(()=>{});};
 },[]);
 useEffect(()=>{
  const loop=Animated.loop(Animated.sequence([
   Animated.timing(pulse,{toValue:1,duration:1450,useNativeDriver:true}),
   Animated.timing(pulse,{toValue:0,duration:0,useNativeDriver:true})
  ]));
  if(scanning)loop.start();else{loop.stop();pulse.setValue(0);}
  return()=>loop.stop();
 },[scanning,pulse]);

 const connectUsb=async device=>{
  setLoading('usb-'+device.id);setError('');
  try{await stopScan();await session.connectUsb(device.id);}
  catch(e){session.setTransport(null);setError(e.message||'Koneksi USB-MIDI gagal.');}
  finally{setLoading('');}
 };
 const connectBle=async device=>{
  setLoading('ble-'+device.address);setError('');
  try{await stopScan();await session.connectBle(device.address);}
  catch(e){session.setTransport(null);setError(e.message||'Koneksi BLE-MIDI gagal.');}
  finally{setLoading('');}
 };
 const disconnect=async()=>{
  setLoading('disconnect');
  try{await session.disconnect();}
  catch(e){setError(e.message||'Disconnect gagal.');}
  finally{setLoading('');}
 };
 const retry=async()=>{await refreshUsb();await startScan();};
 const DeviceRow=({device,kind})=>{
  const canConnect=kind==='USB'||device.isMidi!==false;
  return <View style={s.deviceRow}>
  <View style={[s.deviceIcon,{backgroundColor:kind==='USB'?'#183044':'#2A2440'}]}>{kind==='USB'?<Cable size={19} color={C.blue}/>:<Bluetooth size={19} color={C.purple}/>}</View>
  <View style={{flex:1,minWidth:0}}>
   <Text numberOfLines={1} style={s.deviceName}>{device.name||'MIDI device'}</Text>
   <Text numberOfLines={1} style={s.deviceMeta}>{kind==='USB'?[device.manufacturer,device.product].filter(Boolean).join(' · ')||'USB MIDI':(canConnect?'BLE MIDI':'BLUETOOTH DEVICE')+' · '+device.address}</Text>
  </View>
  <Pressable disabled={Boolean(loading)||!canConnect} onPress={()=>kind==='USB'?connectUsb(device):connectBle(device)} style={[s.pairButton,!canConnect&&{backgroundColor:'#293238'}]}>
   {loading===(kind==='USB'?'usb-'+device.id:'ble-'+device.address)?<View style={{flexDirection:'row',alignItems:'center',gap:6}}><ActivityIndicator color="#10150B" size="small"/><Text style={s.pairText}>MENGHUBUNGKAN</Text></View>:<Text style={[s.pairText,!canConnect&&{color:C.muted}]}>{canConnect?'HUBUNGKAN':'NON-MIDI'}</Text>}
  </Pressable>
 </View>;
 };

 const scale=pulse.interpolate({inputRange:[0,1],outputRange:[0.78,1.28]});
 const opacity=pulse.interpolate({inputRange:[0,1],outputRange:[0.5,0]});
 return <View style={s.root}>
  <View style={s.header}>
   <View style={s.logo}><Text style={s.logoText}>S</Text></View>
   <Text style={s.brand}>SONICAKE <Text style={{color:C.green}}>MASTER+</Text></Text>
   <Text style={s.caption}>POCKET MASTER</Text>
   {!!onSkip&&!connection.connected&&<Pressable onPress={onSkip} style={s.skipButton}><Text style={s.skipText}>SKIP</Text><SkipForward size={14} color={C.green}/></Pressable>}
  </View>
  <View style={s.radarSection}>
   <View style={s.radar}>
    <View style={[s.ring,s.ringOuter]}/><View style={[s.ring,s.ringMiddle]}/><View style={[s.ring,s.ringInner]}/>
    <View style={s.radarCrossH}/><View style={s.radarCrossV}/>
    <Animated.View style={[s.pulseRing,{transform:[{scale}],opacity}]}/>
    <View style={s.radarCenter}><Radar size={29} color={C.green} strokeWidth={1.8}/></View>
    <View style={s.radarSweep}/>
   </View>
   <Text style={s.title}>{scanning?'Mencari perangkat…':'Siap menghubungkan'}</Text>
   <Text style={s.subtitle}>Nyalakan Pocket Master dan pastikan berada di dekat ponsel. Perangkat USB dan Bluetooth MIDI akan muncul di bawah.</Text>
   <View style={s.scanStatus}><View style={[s.statusDot,{backgroundColor:scanning?C.green:C.orange}]}/><Text style={s.statusText}>{scanning?'PEMINDAIAN BLUETOOTH AKTIF':'PEMINDAIAN DIJEDA'}</Text></View>
   <Pressable onPress={scanning?stopScan:retry} disabled={Boolean(loading)} style={s.scanButton}>
    {scanning?<Square size={13} color="#10150B" fill="#10150B"/>:<RefreshCw size={14} color="#10150B"/>}<Text style={s.scanButtonText}>{scanning?'HENTIKAN PENCARIAN':'CARI PERANGKAT'}</Text>
   </Pressable>
  </View>
  <ScrollView style={s.results} contentContainerStyle={s.resultsContent} showsVerticalScrollIndicator={false}>
   <View style={s.resultHeading}><Text style={s.resultTitle}>Perangkat ditemukan</Text><Text style={s.resultCount}>{usbDevices.length+bleDevices.length}</Text></View>
   {loading==='usb'?<ActivityIndicator color={C.green} style={{margin:18}}/>:null}
   {usbDevices.map(device=><DeviceRow key={'usb-'+device.id} device={device} kind="USB"/>)}
   {bleDevices.map(device=><DeviceRow key={'ble-'+device.address} device={device} kind="BLE"/>)}
   {!usbDevices.length&&!bleDevices.length&&loading!=='usb'?<View style={s.empty}><Text style={s.emptyText}>{scanning?'Belum ada perangkat terdeteksi.':'Belum ada perangkat.'}</Text><Text style={s.emptyHint}>Hubungkan kabel USB atau aktifkan Bluetooth MIDI pada Pocket Master.</Text></View>:null}
   {!!error&&<View style={s.errorBox}><Text style={s.errorText}>{error}</Text></View>}
   {connection.state==='connecting'?<View style={s.connectedBox}><View style={{flexDirection:'row',alignItems:'center',gap:8}}><ActivityIndicator color={C.green}/><Text style={s.connectedTitle}>Menghubungkan ke Pocket Master…</Text></View><Text style={s.connectedMeta}>Menunggu Android membuka koneksi BLE-MIDI.</Text></View>:null}{connection.connected?<View style={s.connectedBox}><View style={{flexDirection:'row',alignItems:'center',gap:7}}><CheckCircle2 size={16} color={C.green}/><Text style={s.connectedTitle}>Pocket Master terhubung</Text></View><Text style={s.connectedMeta}>{String(connection.transport||'MIDI').toUpperCase()} · ONLINE</Text><Pressable onPress={disconnect} style={s.disconnectButton}><View style={{flexDirection:'row',alignItems:'center',gap:6}}><X size={12} color={C.orange}/><Text style={s.disconnectText}>PUTUSKAN</Text></View></Pressable></View>:null}
   <Text style={s.footer}>Pilih perangkat untuk masuk ke Tone Studio.</Text>
  </ScrollView>
 </View>;
}

const s=StyleSheet.create({
 root:{flex:1,backgroundColor:C.bg},
 header:{alignItems:'center',paddingTop:22,paddingBottom:7,position:'relative'},
 skipButton:{position:'absolute',right:16,top:27,flexDirection:'row',alignItems:'center',gap:5,paddingHorizontal:11,paddingVertical:8,borderRadius:9,borderWidth:1,borderColor:'#435638',backgroundColor:'#172116'},skipText:{fontSize:9,color:C.green,fontWeight:'900',letterSpacing:1},
 logo:{width:42,height:42,borderRadius:14,backgroundColor:C.green,alignItems:'center',justifyContent:'center',marginBottom:9},
 logoText:{fontSize:26,fontWeight:'900',color:'#10150B'},
 brand:{fontSize:14,fontWeight:'900',letterSpacing:1,color:C.text},
 caption:{fontSize:8,color:C.muted,letterSpacing:2,marginTop:4,fontWeight:'800'},
 radarSection:{alignItems:'center',paddingHorizontal:28,paddingTop:8,paddingBottom:18},
 radar:{width:190,height:190,alignItems:'center',justifyContent:'center',marginBottom:12},
 ring:{position:'absolute',borderWidth:1,borderColor:'#33443A',borderRadius:100},
 ringOuter:{width:184,height:184},ringMiddle:{width:132,height:132},ringInner:{width:78,height:78},
 radarCrossH:{position:'absolute',width:184,height:1,backgroundColor:'#26372F'},
 radarCrossV:{position:'absolute',width:1,height:184,backgroundColor:'#26372F'},
 pulseRing:{position:'absolute',width:76,height:76,borderRadius:40,borderWidth:2,borderColor:C.green},
 radarCenter:{width:58,height:58,borderRadius:30,backgroundColor:C.greenDark,borderWidth:1,borderColor:C.green,alignItems:'center',justifyContent:'center'},
 radarIcon:{fontSize:30,color:C.green,fontWeight:'900'},
 radarSweep:{position:'absolute',width:82,height:82,borderTopWidth:2,borderRightWidth:2,borderColor:'#C3F56A70',borderTopRightRadius:82,top:13,right:13,transform:[{rotate:'8deg'}]},
 title:{fontSize:23,color:C.text,fontWeight:'900',letterSpacing:-.5,textAlign:'center'},
 subtitle:{fontSize:11,color:C.muted,lineHeight:17,textAlign:'center',marginTop:7,maxWidth:310},
 scanStatus:{flexDirection:'row',alignItems:'center',gap:7,marginTop:13},
 statusDot:{width:7,height:7,borderRadius:4},statusText:{fontSize:8,color:C.muted,fontWeight:'900',letterSpacing:1},
 scanButton:{marginTop:14,backgroundColor:C.green,borderRadius:10,paddingHorizontal:25,paddingVertical:12,minWidth:190,alignItems:'center',flexDirection:'row',justifyContent:'center',gap:8},
 scanButtonText:{fontSize:10,color:'#10150B',fontWeight:'900',letterSpacing:1},
 results:{flex:1,borderTopWidth:1,borderTopColor:C.line},resultsContent:{paddingHorizontal:18,paddingTop:15,paddingBottom:24},
 resultHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:11},
 resultTitle:{fontSize:14,color:C.text,fontWeight:'900'},resultCount:{fontSize:10,color:C.green,fontWeight:'900',backgroundColor:C.greenDark,paddingHorizontal:9,paddingVertical:4,borderRadius:8},
 deviceRow:{flexDirection:'row',alignItems:'center',gap:10,padding:11,backgroundColor:C.panel,borderRadius:12,borderWidth:1,borderColor:C.line,marginBottom:8},
 deviceIcon:{width:36,height:36,borderRadius:10,alignItems:'center',justifyContent:'center'},
 deviceName:{fontSize:11,fontWeight:'900',color:C.text},deviceMeta:{fontSize:8,color:C.muted,marginTop:4},
 pairButton:{backgroundColor:C.green,paddingHorizontal:11,paddingVertical:10,borderRadius:8,minWidth:85,alignItems:'center',justifyContent:'center'},
 pairText:{fontSize:8,fontWeight:'900',color:'#10150B',letterSpacing:.4},
 empty:{alignItems:'center',paddingHorizontal:20,paddingVertical:22,backgroundColor:C.panel,borderRadius:12,borderWidth:1,borderColor:C.line,borderStyle:'dashed'},
 emptyText:{fontSize:11,color:C.text,fontWeight:'800'},emptyHint:{fontSize:9,color:C.muted,textAlign:'center',lineHeight:15,marginTop:5},
 errorBox:{padding:11,backgroundColor:'#2A1B16',borderRadius:9,marginTop:10},errorText:{fontSize:9,color:C.orange,lineHeight:15},
 connectedBox:{padding:13,backgroundColor:'#142018',borderRadius:11,borderWidth:1,borderColor:'#354D35',marginTop:10},
 connectedTitle:{fontSize:11,color:C.green,fontWeight:'900'},connectedMeta:{fontSize:8,color:C.muted,marginTop:4},
 disconnectButton:{alignSelf:'flex-start',marginTop:10,paddingHorizontal:11,paddingVertical:8,borderWidth:1,borderColor:C.orange,borderRadius:7},disconnectText:{fontSize:8,color:C.orange,fontWeight:'900'},
 footer:{fontSize:9,color:'#68777C',textAlign:'center',marginTop:14}
});
