// Joy-Con R Bluetooth MCU status probe. This never requests image fragments.
// Protocol references: dekuNukem/Nintendo_Switch_Reverse_Engineering,
// aka256/joycon-webhid (operation tester).
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function crc(bytes){
  let x=0;
  for(const byte of bytes){
    x^=byte;
    for(let i=0;i<8;i++)x=((x<<1)^((x&128)?7:0))&255;
  }
  return x;
}
export async function probe(device,signal){
  if(device.vendorId!==0x057e || device.productId!==0x2007 || device.opened)
    throw Error('Scegli un Joy-Con R libero.');
  let seq=0,mode=null,packets=0,restored=true;
  const receive=({reportId,data})=>{
    if(reportId!==0x31 || data.byteLength<56)return;
    packets++;
    if(data.getUint8(48)===1)mode=data.getUint8(55);
  };
  async function send(id,...payload){
    const bytes=Uint8Array.of(seq++&15,0,1,64,64,0,1,64,64,...payload);
    let timer;
    try{
      await Promise.race([device.sendReport(id,bytes),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Timeout HID')),550);
      })]);
      await wait(60);
    }finally{clearTimeout(timer);}
  }
  await device.open();
  device.addEventListener('inputreport',receive);
  try{
    signal.throwIfAborted();
    await send(1,3,0x31);
    await send(1,0x22,1);
    const config=new Uint8Array(36);
    config[1]=5;
    for(let i=0;i<10 && mode!==5;i++){
      signal.throwIfAborted();
      if(i===2 || i===6)await send(1,0x21,0x21,...config,crc(config));
      await send(0x11,1);
      await wait(95);
    }
  }finally{
    device.removeEventListener('inputreport',receive);
    for(const args of [[1,0x22,0],[1,3,0x30]]){
      try{await send(...args);}catch{restored=false;}
    }
    await device.close();
  }
  return {mode,packets,restored};
}
