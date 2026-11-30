import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {
 connectBleMidi, connectUsbMidi, listUsbMidiDevices, startBleMidiScan,
 stopBleMidiScan, subscribeBleDevices,
} from './pocketMidiNative';

const C={bg:'#090B0D',panel:'#121619',panel2:'#191F23',line:'#252D31',text:'#F3F5F4',muted:'#879398',green:'#B7F34A',orange:'#F3A65A'};

export default function PocketDeviceScreen({session,connection={}}){
 const [usbDevices,setUsbDevices]=useState([]);
 const [bleDevices,setBleDevices]=useState([]);
 const [scanning,setScanning]=useState(false);
 const [loading,setLoading]=useState('');
 const [error,setError]=useState('');

 const refreshUsb=async()=>{
  setLoading('usb');setError('');
  try{setUsbDevices(await listUsbMidiDevices());}
  catch(e){setError(e.message||'Gagal membaca perangkat USB-MIDI.');}
  finally{setLoading('');}
 };
 useEffect(()=>{
  refreshUsb();
  const subscription=subscribeBleDevices(device=>{
   setBleDevices(old=>old.some(item=>item.address===device.address)?old.map(item=>item.address===device.address?device:item):[...old,device]);
  });
  return ()=>{subscription.remove();stopBleMidiScan().catch(()=>{});};
 },[]);

 const scan=async()=>{
  if(scanning){await stopBleMidiScan();setScanning(false);return;}
  setBleDevices([]);setError('');
  try{await startBleMidiScan();setScanning(true);}
  catch(e){setError(e.message||'BLE scan gagal. Periksa izin Bluetooth.');}
 };
 const connectUsb=async device=>{
  setLoading('connect-usb-'+device.id);setError('');
  try{session.setTransport('usb');await connectUsbMidi(device.id);}
  catch(e){session.setTransport(null);setError(e.message||'Koneksi USB-MIDI gagal.');}
  finally{setLoading('');}
 };
 const connectBle=async device=>{
  setLoading('connect-ble-'+device.address);setError('');
  try{await stopBleMidiScan();setScanning(false);session.setTransport('ble');await connectBleMidi(device.address);}
  catch(e){session.setTransport(null);setError(e.message||'Koneksi BLE-MIDI gagal.');}
  finally{setLoading('');}
 };
 const disconnect=async()=>{
  setLoading('disconnect');
  try{await session.disconnect();}
  catch(e){setError(e.message||'Disconnect gagal.');}
  finally{setLoading('');}
 };

 return <ScrollView style={s.root} contentContainerStyle={s.content}>
  <Text style={s.eyebrow}>HARDWARE · MIDI TRANSPORT</Text>
  <Text style={s.title}>Device manager</Text>
  <View style={s.card}>
   <View style={s.row}>
    <View style={[s.dot,{backgroundColor:connection.connected?C.green:C.muted}]}/>
    <View style={{flex:1}}>
     <Text style={s.deviceName}>Sonicake Pocket Master</Text>
     <Text style={s.muted}>{connection.connected?'Connected · '+String(connection.transport||'MIDI').toUpperCase():'Not connected'}</Text>
    </View>
    {connection.connected&&<Pressable disabled={Boolean(loading)} onPress={disconnect} style={s.disconnect}><Text style={s.disconnectText}>DISCONNECT</Text></Pressable>}
   </View>
   <Text style={s.body}>Koneksi menggunakan Android MIDI API. USB-MIDI dan Bluetooth LE MIDI tidak memerlukan Android Developer Options.</Text>
   {connection.connected&&<Text style={s.success}>MIDI transport aktif. Protokol perangkat masih perlu divalidasi dengan unit fisik.</Text>}
  </View>

  <View style={s.sectionHeader}><Text style={s.section}>USB MIDI</Text><Pressable onPress={refreshUsb} disabled={Boolean(loading)}><Text style={s.action}>REFRESH</Text></Pressable></View>
  {loading==='usb'?<ActivityIndicator color={C.green}/>:usbDevices.length===0?<Text style={s.empty}>Belum ada perangkat USB-MIDI yang terdeteksi. Sambungkan Pocket Master dengan kabel USB data, lalu refresh.</Text>:usbDevices.map(device=><View key={device.id} style={s.deviceRow}>
   <View style={{flex:1}}><Text style={s.deviceName}>{device.name}</Text><Text style={s.muted}>{device.manufacturer} {device.product} · {device.inputPorts} IN / {device.outputPorts} OUT</Text></View>
   <Pressable disabled={Boolean(loading)||connection.connected} onPress={()=>connectUsb(device)} style={s.connectButton}>
    {loading==='connect-usb-'+device.id?<ActivityIndicator color="#10150B"/>:<Text style={s.connectText}>CONNECT</Text>}
   </Pressable>
  </View>)}

  <View style={s.sectionHeader}><Text style={s.section}>BLUETOOTH LE MIDI</Text><Pressable onPress={scan} disabled={Boolean(loading)}><Text style={s.action}>{scanning?'STOP SCAN':'SCAN'}</Text></Pressable></View>
  <Text style={s.empty}>Pastikan Pocket Master dalam mode Bluetooth MIDI dan berada dekat perangkat Android. Izin Bluetooth akan diminta saat scan pertama.</Text>
  {scanning&&<View style={s.scanning}><ActivityIndicator color={C.green}/><Text style={s.muted}>Scanning BLE MIDI devices…</Text></View>}
  {bleDevices.map(device=><View key={device.address} style={s.deviceRow}>
   <View style={{flex:1}}><Text style={s.deviceName}>{device.name}</Text><Text style={s.muted}>{device.address} · RSSI {device.rssi}</Text></View>
   <Pressable disabled={Boolean(loading)||connection.connected} onPress={()=>connectBle(device)} style={s.connectButton}>
    {loading==='connect-ble-'+device.address?<ActivityIndicator color="#10150B"/>:<Text style={s.connectText}>CONNECT</Text>}
   </Pressable>
  </View>)}
  {!!error&&<Text style={s.error}>{error}</Text>}
  <Text style={s.footnote}>Jika koneksi USB tidak muncul, periksa kabel USB OTG/data dan izin perangkat Android. Jika BLE tidak ditemukan, pastikan perangkat mendukung BLE-MIDI dan sedang menyiarkan layanan MIDI.</Text>
 </ScrollView>;
}
const s=StyleSheet.create({
 root:{flex:1,backgroundColor:C.bg},content:{padding:18,paddingBottom:30,gap:12},
 eyebrow:{fontSize:10,letterSpacing:1.5,fontWeight:'800',color:C.green},title:{fontSize:27,fontWeight:'900',color:C.text},
 card:{padding:14,backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:14,gap:10},
 row:{flexDirection:'row',alignItems:'center',gap:10},dot:{width:9,height:9,borderRadius:5},deviceName:{fontSize:12,fontWeight:'800',color:C.text},muted:{fontSize:10,color:C.muted,marginTop:4,lineHeight:15},body:{fontSize:10,lineHeight:16,color:C.muted},success:{fontSize:10,color:C.green,lineHeight:15},
 disconnect:{borderWidth:1,borderColor:C.orange,borderRadius:7,padding:8},disconnectText:{fontSize:9,fontWeight:'900',color:C.orange},
 sectionHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:8},section:{fontSize:10,fontWeight:'900',letterSpacing:1.4,color:C.green},action:{fontSize:10,fontWeight:'900',color:C.green},
 empty:{fontSize:10,color:C.muted,lineHeight:16},deviceRow:{flexDirection:'row',alignItems:'center',gap:10,padding:12,backgroundColor:C.panel,borderRadius:11,borderWidth:1,borderColor:C.line},
 connectButton:{backgroundColor:C.green,paddingHorizontal:12,paddingVertical:9,borderRadius:7,minWidth:75,alignItems:'center'},connectText:{fontSize:9,fontWeight:'900',color:'#10150B'},
 scanning:{flexDirection:'row',alignItems:'center',gap:10},error:{fontSize:11,color:C.orange,lineHeight:17},footnote:{fontSize:9,color:C.muted,lineHeight:15,marginTop:8}
});
