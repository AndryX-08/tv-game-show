const uploads='https://upload.wikimedia.org/wikipedia/commons/';
const api='https://commons.wikimedia.org/w/api.php';
const limit=65*1024*1024;
export const starter={title:'Neon Rush',artist:'TV Game Night',src:'beat-strike/neon-rush.mp3',source:'TVGN'};
// Curated CC0 titles also appear when the search API is unavailable.
// No third-party request until a player chooses a track or submits a search.
const featured=[
  ['Roller Fever','7/7c/Loyalty_Freak_Music_-_01_-_Roller_Fever.ogg'],
  ['One Cool Minute','4/4f/Loyalty_Freak_Music_-_02_-_One_Cool_Minute.ogg'],
  ['Sunglasses','c/cc/Loyalty_Freak_Music_-_01_-_Sunglasses.ogg'],
  ['Sweet You','b/b0/Loyalty_Freak_Music_-_01_-_Sweet_You.ogg'],
  ["I'm on Fire",'b/bc/Loyalty_Freak_Music_-_03_-_IM_ON_FIRE.ogg'],
  ['Once More with You','4/4f/Loyalty_Freak_Music_-_01_-_Once_more_with_you.ogg'],
  ['Untitled','d/de/Loyalty_Freak_Music_-_12_-_Untitled.ogg'],
  ['Arpeggio Dreamer','f/f5/Arpeggio_Dreamer.ogg','dolphinana'],
  ['Exquisite Music','7/7e/Exquisite_Music_by_Greg_Walker.ogg','Greg Walker'],
  ['Bitpop','5/5c/Bitpop.wav','Laurel Wreath of Victors']
].map(([title,path,artist='Loyalty Freak Music'])=>({title,artist,src:uploads+path,source:'CC0'}));

export function catalog(tracks=[]){
  const local=tracks.filter(t=>/^Sarabanda\/[^/?#]+\.mp3$/i.test(t.src))
    .map(t=>({...t,source:'Sarabanda'}));
  return [starter,...featured,...local];
}
const normalize=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function filterTracks(items,query){
  const words=normalize(query).split(' ');
  return items.filter(t=>{
    const text=normalize([t.title,t.artist,t.source].join(' '));
    return words.every(w=>text.includes(w));
  });
}
export async function searchCommons(query,signal){
  const words=normalize(query);
  if(!words)return [];
  const params=new URLSearchParams({
    origin:'*',format:'json',formatversion:'2',action:'query',generator:'search',
    gsrnamespace:'6',gsrlimit:'30',gsrsearch:words+' filetype:audio incategory:CC-Zero',
    prop:'imageinfo',iiprop:'url|mime|size|extmetadata|metadata',
    iiextmetadatafilter:'LicenseShortName|LicenseUrl|Artist'
  });
  const response=await fetch(api+'?'+params,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error('Ricerca non disponibile');
  const data=await response.json();
  if(data.error)throw Error('Ricerca non disponibile');
  const found=[];
  for(const page of data.query?.pages||[]){
    const info=page.imageinfo?.[0],meta=info?.extmetadata;
    const duration=Number(info?.metadata?.find(m=>m.name==='length')?.value);
    if(!/^CC0(?: 1\.0)?$/i.test(meta?.LicenseShortName?.value) ||
       !info.url?.startsWith(uploads) || !(info.mime==='application/ogg' || /^audio\//.test(info.mime)) ||
       info.size>limit || (duration && (duration<20 || duration>600)))continue;
    const artist=String(meta.Artist?.value||'').replace(/<[^>]*>/g,'').trim().slice(0,70);
    const filename=page.title.replace(/^File:/,'');
    const known=featured.find(track=>track.src.endsWith('/'+filename.replaceAll(' ','_')));
    if(known){found.push(known);continue;}
    const title=filename.replace(/\.[^.]+$/,'');
    const prefix=artist+' - ';
    found.push({title:artist && title.startsWith(prefix)?title.slice(prefix.length).replace(/^\d+ - /,''):title,
      artist:artist||'Wikimedia Commons',source:'CC0',src:info.url});
  }
  return found;
}

export async function readTrack(track,signal){
  const tooLarge=()=>Error('Scegli un brano entro 65 MB.');
  if(track.file){
    if(track.file.size>limit)throw tooLarge();
    return track.file.arrayBuffer();
  }
  const response=await fetch(track.src,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok || response.headers.get('Content-Type')?.includes('text/html'))
    throw Error('Brano non disponibile. Scegline un altro.');
  if(Number(response.headers.get('Content-Length'))>limit)throw tooLarge();
  const reader=response.body.getReader(),parts=[];
  let size=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){await reader.cancel();throw tooLarge();}
    parts.push(value);
  }
  return new Blob(parts).arrayBuffer();
}
