import React,{useEffect,useRef,useState} from 'react';
import {auth} from '../firebase';
import {readVehicleDocumentLocally,readExpressPrintLocally,readOwnerNumberCropLocally} from '../services/marketIqExpressBrowserOcr';
import {resolvedExpressBrand} from '../services/marketIqExpressFipeHandoff';
import {assessExpressCommercial,type ExpressVehicleExtract} from '../services/marketIqExpress';
import {rankWebmotorsCandidates,type ShortlistEntry} from '../services/marketIqWebmotorsShortlist';
import {buildWebmotorsBrowseLinks,withWebmotorsOrder} from '../services/marketIqWebmotorsBrowseLinks';

type IndicativeAd={price:number;km:number;year:number;title:string;pageUrl:string};
type Message={role:'assistant'|'user';text:string;images?:string[];links?:ShortlistEntry[];indicative?:IndicativeAd[];browseUrl?:string};
type MarketContext={searchedAt:string;ads:ShortlistEntry[];indicative:IndicativeAd[];warning:string;browseUrl?:string};
type Props={onClose:()=>void;onReview:()=>void};
const digits=(s:string)=>s.replace(/\D/g,'');
const cpfValid=(s:string)=>{const d=digits(s);if(d.length!==11||/^(\d)\1+$/.test(d))return false;
 const digit=(n:number)=>{const v=d.slice(0,n).split('').reduce((sum,c,i)=>sum+Number(c)*(n+1-i),0);const t=v*10%11;return t===10?0:t;};
 return Number(d[9])===digit(9)&&Number(d[10])===digit(10);};
const cnpjValid=(s:string)=>{const d=digits(s);if(d.length!==14||/^(\d)\1+$/.test(d))return false;
 const dig=(n:number)=>{const w=n===12?[5,4,3,2,9,8,7,6,5,4,3,2]:[6,5,4,3,2,9,8,7,6,5,4,3,2];const sum=d.slice(0,n).split('').reduce((v,c,i)=>v+Number(c)*w[i],0);const m=sum%11;return m<2?0:11-m;};
 return Number(d[12])===dig(12)&&Number(d[13])===dig(13);};
const identifyOwner=(text:string)=>{
 const source=text.replace(/\\n/gi,'\n').toUpperCase().replace(/[–—]/g,'-');
 const fix=(s:string)=>digits(s.replace(/[OQ]/g,'0').replace(/[IL|]/g,'1').replace(/B/g,'8').replace(/S/g,'5').replace(/Z/g,'2'));
 const cpf=[...source.matchAll(/(?<![A-Z0-9])[0-9OQIL|BSZ]{3}\s*[.,]\s*[0-9OQIL|BSZ]{3}\s*[.,]\s*[0-9OQIL|BSZ]{3}\s*[- ]\s*[0-9OQIL|BSZ]{2}(?![A-Z0-9])/g)].map(x=>fix(x[0])).filter(cpfValid);
 const cnpj=[...source.matchAll(/(?<![A-Z0-9])[0-9OQIL|BSZ]{2}\s*[.,]\s*[0-9OQIL|BSZ]{3}\s*[.,]\s*[0-9OQIL|BSZ]{3}\s*[/ ]\s*[0-9OQIL|BSZ]{4}\s*[- ]\s*[0-9OQIL|BSZ]{2}(?![A-Z0-9])/g)].map(x=>fix(x[0])).filter(cnpjValid);
 return {cpf:[...new Set(cpf)].length===1?cpf[0]:'',cnpj:[...new Set(cnpj)].length===1?cnpj[0]:''};
};
export default function MarketIqConversationalCapture({onClose,onReview}:Props){
 const [messages,setMessages]=useState<Message[]>([{role:'assistant',text:'Pode mandar os prints aqui, como numa conversa. Cole o documento do veículo e a tela do Auto Avaliar com Ctrl + V. Depois eu analiso e você pode perguntar o que quiser sobre a avaliação.'}]);
 const [files,setFiles]=useState<File[]>([]),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[progress,setProgress]=useState('');
 const [vehicle,setVehicle]=useState<ExpressVehicleExtract|null>(null),[ownerType,setOwnerType]=useState<'CPF'|'CNPJ'|'unknown'>('unknown');
 const [fiscalStatus,setFiscalStatus]=useState(''),[origin,setOrigin]=useState<'standard'|'simples'|'unknown'>('unknown');
 const [error,setError]=useState('');
 const [market,setMarket]=useState<MarketContext|null>(null);
 const scroll=useRef<HTMLDivElement>(null),composer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:'smooth'});},[messages,progress]);
 const receive=(file:File|undefined)=>{if(!file)return;if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>12*1024*1024){setError('Use uma imagem PNG, JPG ou WebP com até 12 MB.');return;}
  setFiles(prev=>prev.length>=2?[...prev.slice(1),file]:[...prev,file]);setError('');
 };
 const paste=(e:React.ClipboardEvent<HTMLTextAreaElement>)=>{const image=Array.from(e.clipboardData.items).find(x=>x.type.startsWith('image/'))?.getAsFile();if(image){e.preventDefault();receive(image);}};
 const chooseText=(value:string)=>value.trim().slice(0,800);
 const fetchMarket=async(v:ExpressVehicleExtract):Promise<MarketContext>=>{
  const user=auth.currentUser;
  if(!user)throw new Error('Entre na sua conta do MOTYQ para pesquisar anúncios.');
  if(!v.brand.trim()||!v.model.trim()||!Number(v.yearModel)||!v.km)
   throw new Error('Para pesquisar, preciso da marca, versão, ano-modelo e quilometragem do print.');
  const token=await user.getIdToken();
  const browse=buildWebmotorsBrowseLinks({brand:v.brand,model:v.model,year:Number(v.yearModel),vehicleType:'car'},'sp');
  const browseUrl=withWebmotorsOrder(browse.versionUrl||browse.modelUrl,'lowest-price')||undefined;
  const response=await fetch('/api/marketiq-market-scan',{
   method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
   body:JSON.stringify({action:'desk_market_search',brand:v.brand,model:v.model,year:Number(v.yearModel),yearManufacture:Number(v.yearManufacture),km:v.km,vehicleType:'car'})
  });
  const body=await response.json().catch(()=>({}));
  // A 429/503 from the public index does NOT mean the Webmotors has no cars.
  // Continue once through the existing grounded MarketScan fallback.
  const firstError=!response.ok?String(body.error||'Serviço de indexação indisponível'):'';
  const firstCode=!response.ok?String(body.code||'MARKET_SOURCE_UNAVAILABLE'):'';
  const indicative=(Array.isArray(body.ads)?body.ads:[]).flatMap((item:any)=>{
   if(item?.catalog!==true||item?.source!=='webmotors')return [];
   const price=Number(item.price),km=Number(item.km),year=Number(item.year);
   let url:URL;
   try{url=new URL(String(item.url||''));}catch{return [];}
   if(url.protocol!=='https:'||!['www.webmotors.com.br','webmotors.com.br'].includes(url.hostname)||
      !/^\/(?:carros|carros-usados)\/sp(?:\/|-)/.test(url.pathname)||
      !Number.isFinite(price)||price<15000||price>2000000||
      !Number.isFinite(km)||km<1||year!==Number(v.yearModel)||
      Math.abs(km-v.km!)>(v.km!>=150000?60000:30000))return [];
   return [{price,km,year,title:String(item.title||'Vitrine Webmotors').slice(0,100),pageUrl:url.origin+url.pathname}];
  }).sort((a:IndicativeAd,b:IndicativeAd)=>a.price-b.price).filter((ad:IndicativeAd,i:number,arr:IndicativeAd[])=>
   arr.findIndex(x=>x.price===ad.price&&x.km===ad.km)===i).slice(0,5);
  const shortlist=rankWebmotorsCandidates(Array.isArray(body.ads)?body.ads:[],{
   brand:v.brand,model:v.model,year:Number(v.yearModel),km:v.km,vehicleType:'car',fipe:v.fipeReference
  });
  if(shortlist.topFive.length) return {searchedAt:String(body.searchedAt||new Date().toISOString()),
   ads:shortlist.topFive,indicative,browseUrl,warning:'Candidatos indexados, não verificados em tempo real. Exigem confirmação da loja, versão, procedência, preço e disponibilidade.'};
  // Second pass: reuse the existing grounded MarketScan when the public index
  // returns no compatible individual ads. It remains a lead-only source.
  const second=await fetch('/api/marketiq-market-scan',{
   method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
   body:JSON.stringify({model:(v.brand+' '+v.model).trim(),year:Number(v.yearModel),yearLabel:(v.yearManufacture&&v.yearManufacture!==v.yearModel?v.yearManufacture+'/'+v.yearModel:v.yearModel),
    // Collect ALL listing evidence, including ads above FIPE; FIPE caps a later
    // purchase-reference decision but must not erase the market sample.
    km:v.km,fipe:0,storeName:'Sorocaba, SP'})
  });
  if(!second.ok){
   const fallbackBody=await second.json().catch(()=>({}));
   const reason=String(fallbackBody.error||'Busca alternativa indisponível').slice(0,150);
   return {searchedAt:new Date().toISOString(),ads:[],browseUrl,indicative,
    warning:(firstError?'O índice público falhou ('+firstCode+'): '+firstError+'. ':'O índice não encontrou anúncios individuais. ')+
      'A segunda busca também não respondeu: '+reason+'. Isso NÃO significa que não existem anúncios na Webmotors.'};
  }
  const secondary=await second.json().catch(()=>({}));
  const entries=(Array.isArray(secondary.comparables)?secondary.comparables:[]).flatMap((ad:any)=>{
   try{
    const url=new URL(String(ad.url||''));
    const parts=url.pathname.split('/').filter(Boolean);
    const price=Number(ad.price),km=Number(ad.km),year=Number(ad.year);
    const loc=String(ad.location||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    // No cross-state or merely similar variants are offered to the operator.
    if(url.protocol!=='https:'||!['webmotors.com.br','www.webmotors.com.br'].includes(url.hostname)||
      parts[0]!=='comprar'||parts.length<5||!/^\d{7,}$/.test(parts[parts.length-1])||
      ad.matchType!=='exact'||year!==Number(v.yearModel)||
      !/(?:\bsp\b|sao paulo|sorocaba|campinas|santos|ribeirao preto|jundiai)/.test(loc)||
      !Number.isFinite(price)||price<1000||!Number.isFinite(km)||km<1||
      Math.abs(km-v.km!)>(v.km!>=150000?60000:30000))return [];
    return [{source:'webmotors',title:String(ad.title||'Anúncio Webmotors'),price,km,url:url.origin+url.pathname,status:'pending'}];
   }catch{return [];}
  });
  const fallback=rankWebmotorsCandidates(entries,{
    brand:v.brand,model:v.model,year:Number(v.yearModel),km:v.km,vehicleType:'car',fipe:v.fipeReference});
  return {searchedAt:new Date().toISOString(),ads:fallback.topFive,indicative,browseUrl,
   warning:(firstError?'Índice público indisponível ('+firstCode+'): '+firstError+'. ':'')+
     'Busca alternativa concluída, sem teto FIPE na COLETA de anúncios: preço anunciado acima da FIPE continua visível, mas não libera teto de compra. Confirmar anúncio ativo, versão e loja em SP.'};
 };
 const wantsMarket=(value:string)=>/quanto.*pag|valor.*pag|pre[cç]o.*mercado|pesquis|webmotors|an[uú]ncio|menor.*pre[cç]o|teto.*compra|avali[aç][aã]o|precific|parecer|compra|repasse/i.test(value);
 const askAi=async(v:ExpressVehicleExtract|null,question:string,kind:'CPF'|'CNPJ'|'unknown',taxStatus:string,mode:'standard'|'simples'|'unknown',marketInfo:MarketContext|null=null,marketStatus='')=>{
  const token=await auth.currentUser?.getIdToken();
  if(!token)throw new Error('Faça login no MOTYQ para usar a conversa.');
  const safeVehicle=v?{brand:v.brand,model:v.model,yearManufacture:v.yearManufacture,yearModel:v.yearModel,km:v.km,
   plate:v.plate,fipeReference:v.fipeReference,conditionScore:v.conditionScore,repairTotal:v.repairTotal,
   repairDetails:v.repairDetails.slice(0,12)}:null;
  // Never transmit owner name, CPF/CNPJ, license-document image or OCR text.
  const history=messages.filter(m=>m.text).slice(-6).map(m=>({role:m.role,text:m.text.slice(0,1000)}));
  const reply=await fetch('/api/analyze-deal?action=iq-chat',{
   method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
   body:JSON.stringify({vehicle:safeVehicle,question,history,ownerType:kind,fiscalStatus:taxStatus,origin:mode,
    marketCandidates:marketInfo?.ads.map(ad=>({title:ad.title,price:ad.price,km:ad.km,year:ad.year,url:ad.url}))||[],
    marketIndicative:marketInfo?.indicative.map(ad=>({title:ad.title,price:ad.price,km:ad.km,year:ad.year,pageUrl:ad.pageUrl}))||[],
    marketSearchedAt:marketInfo?.searchedAt||'',marketStatus})
  });
  const result=await reply.json().catch(()=>({}));
  if(!reply.ok)throw new Error(String(result.error||'Não consegui obter a resposta da IA agora.'));
  return String(result.text||'Sem resposta no momento.').slice(0,5000);
 };
 const send=async()=>{
  if(busy||(!files.length&&!draft.trim()))return;
  const uploaded=[...files],question=chooseText(draft)||'Faça uma avaliação inicial dos dados disponíveis.';
  setFiles([]);setDraft('');setBusy(true);setError('');
  const preview=uploaded.map(f=>URL.createObjectURL(f));
  setMessages(prev=>[...prev,{role:'user',text:uploaded.length?question:' '+question,images:preview}]);
  try{
   let v=vehicle,kind=ownerType,tax=fiscalStatus,mode=origin;
   if(uploaded.length){
    setProgress('Lendo os prints no navegador…');
    // Document is identified by CPF/CNPJ fields, independent of upload order.
    const scans=await Promise.all(uploaded.map(f=>readVehicleDocumentLocally(f,setProgress).catch(() =>'')));
    // Auto Avaliar sometimes includes a customer's CPF in the sidebar.
    // Identify the vehicle card by its own headings before detecting an owner document.
    let vehicleIndex=scans.findIndex(x=>/AUTO\s*AVALIAR|NOTAS DA AVALIA[ÇC][ÃA]O|ITENS AVALIADOS|REFER[ÊE]NCIAS[\s\S]{0,80}FIPE/i.test(x));
    let docIndex=scans.findIndex((x,i)=>i!==vehicleIndex&&/CPF\s*\/\s*CNPJ|PROPRIET[ÁA]RIO|NOME DO PROPRIET[ÁA]RIO/i.test(x));
    if(uploaded.length===2){
     if(vehicleIndex<0&&docIndex>=0)vehicleIndex=docIndex===0?1:0;
     if(docIndex<0&&vehicleIndex>=0)docIndex=vehicleIndex===0?1:0;
     if(vehicleIndex<0&&docIndex<0){docIndex=0;vehicleIndex=1;}
    }
    if(uploaded.length===1&&vehicleIndex<0&&docIndex<0)vehicleIndex=0;
    if(docIndex>=0){
     const enhanced=await readOwnerNumberCropLocally(uploaded[docIndex],setProgress).catch(()=>scans[docIndex]);
     const found=identifyOwner(enhanced);
     kind=found.cnpj?'CNPJ':found.cpf?'CPF':'unknown';
     tax=kind==='CPF'?'Pessoa física, com CPF validado localmente.':kind==='CNPJ'?'CNPJ validado localmente; Simples Nacional ainda não confirmado.':'Documento recebido; CPF/CNPJ não confirmado.';
     mode=kind==='CPF'?'standard':'unknown';
     setOwnerType(kind);setFiscalStatus(tax);setOrigin(mode);
    }
    if(vehicleIndex>=0){
     setProgress('Conferindo os dados do Auto Avaliar…');
     v=await readExpressPrintLocally(uploaded[vehicleIndex],setProgress);
     v={...v,brand:resolvedExpressBrand(v.brand,v.model)};
     // Never silently keep the previous car, nor treat the FIPE from a
     // partially parsed screenshot as sufficient to price the vehicle.
     setVehicle(v);
     setMarket(null);
     const missing=[
      ...(!v.brand?.trim()?['marca']:[]),
      ...(!v.model?.trim()?['modelo/versão']:[]),
      ...(!/^(?:19|20)\d{2}$/.test(v.yearModel)?['ano-modelo']:[]),
      ...(v.km===null?['quilometragem'] : [])
     ];
     if(missing.length){
      setMessages(prev=>[...prev,{role:'assistant',
       text:'Recebi o print, mas não consegui identificar com segurança: '+missing.join(', ')+'. A FIPE isolada não é suficiente para calcular quanto pagar. Envie um print mais completo do Auto Avaliar, mostrando o cabeçalho com modelo, ano e KM.'}]);
      setBusy(false);setProgress('');return;
     }
    }
    if(!v){
     setMessages(prev=>[...prev,{role:'assistant',text:kind==='unknown'?'Recebi a imagem. Envie também o print do Auto Avaliar para analisar o carro.':'Documento recebido. Agora envie o print do Auto Avaliar.'}]);
     setBusy(false);setProgress('');return;
    }
   }
   const assessment=v?assessExpressCommercial(v,{demandConfirmed:false,stockZeroConfirmed:false}):null;
   let marketInfo:MarketContext|null=uploaded.length?null:market;
   let marketWarning='';
   let marketStatus='Pesquisa não solicitada';
   const browseFallback=v?withWebmotorsOrder((()=>{const b=buildWebmotorsBrowseLinks({brand:v!.brand,model:v!.model,year:Number(v!.yearModel),vehicleType:'car'},'sp');return b.versionUrl||b.modelUrl;})(),'lowest-price')||undefined:undefined;
   if(v&&wantsMarket(question)){
    setProgress('Buscando candidatos na Webmotors · resultados indexados…');
    try{marketInfo=await fetchMarket(v);setMarket(marketInfo);
      marketStatus=(marketInfo.ads.length?'Anúncios individuais INDEXADOS, sem confirmação em tempo real. ':marketInfo.indicative.length?'Vitrines com preços INDICATIVOS, não anúncios individuais. ':'Sem anúncios individuais aprovados na busca automática. ')+marketInfo.warning;}
    catch(e:any){marketWarning=String(e?.message||'Fonte de mercado indisponível');marketInfo=null;marketStatus='Falha na pesquisa: '+marketWarning;}
   }
   setProgress('Preparando o parecer do MOTYQ…');
   const reply=await askAi(v,question,kind,tax,mode,marketInfo,marketStatus);
   const note=assessment?.fleetGuideline==='REPASSE'
    ? (v?.conditionScore!==null&&v?.conditionScore!==undefined&&v.conditionScore<6
       ? 'Destino indicado: REPASSE pela quilometragem. A nota de condição baixa exige inspeção e levantamento de gastos antes de fechar a oferta.'
       : 'Destino indicado: REPASSE pela quilometragem. O valor de compra depende de uma referência realista de revenda.')
    : assessment?.needsReview?'A classificação comercial e os custos ainda exigem conferência da Mesa.':'';
   const marketNote=marketWarning?'\n\nA consulta de mercado falhou: '+marketWarning+'. Abaixo está o link direto para pesquisa da Webmotors SP.':
    marketInfo&&wantsMarket(question)&&!marketInfo.ads.length?'\n\nSituação da pesquisa: '+marketInfo.warning+'\n\nA pesquisa Webmotors SP por menor preço está no link abaixo.':'';
   setMessages(prev=>[...prev,{role:'assistant',text:reply+(note?'\n\n'+note:'')+marketNote,
    links:marketInfo&&wantsMarket(question)?marketInfo.ads:undefined,
    indicative:marketInfo&&wantsMarket(question)?marketInfo.indicative:undefined,
    browseUrl:wantsMarket(question)?marketInfo?.browseUrl||browseFallback:undefined}]);
  }catch(e:any){setMessages(prev=>[...prev,{role:'assistant',text:'Não consegui concluir essa resposta: '+String(e?.message||'erro de leitura')+'. Você pode reenviar apenas o print que faltou ou usar a conferência fiscal.'}]);}
  finally{setBusy(false);setProgress('');}
 };
 useEffect(()=>()=>{for(const msg of messages)for(const src of msg.images||[])URL.revokeObjectURL(src);},[]);
 return <div role="dialog" aria-modal="true" aria-label="Conversa MOTYQ IQ" className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4">
 <section className="flex h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white text-slate-900">
  <header className="flex items-center justify-between bg-[#153f51] px-4 py-3 text-white">
   <div><p className="text-xs font-semibold text-cyan-200">MOTYQ IQ</p><h2 className="text-lg font-black">Converse com o MOTYQ</h2></div>
   <div className="flex items-center gap-2"><button type="button" onClick={onReview} className="rounded-lg border border-white/30 px-3 py-2 text-xs font-semibold">Conferência fiscal</button><button type="button" onClick={onClose} className="rounded-lg border border-white/30 px-3 py-2 text-xs">Fechar</button></div>
  </header>
  <div ref={scroll} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-slate-50 px-3 py-5 sm:px-6" aria-live="polite">
   {messages.map((m,i)=><div key={i} className={'flex '+(m.role==='user'?'justify-end':'justify-start')}>
    <div className={'max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed '+(m.role==='user'?'bg-[#155b70] text-white':'border border-slate-200 bg-white text-slate-900 shadow-sm')}>
     {m.images&&<div className="mb-2 flex flex-wrap gap-2">{m.images.map((src,j)=><img key={j} src={src} alt={'Print '+(j+1)} className="max-h-32 max-w-40 rounded-lg object-contain"/>)}</div>}
     {m.text}
     {m.indicative&&m.indicative.length>0&&<div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-slate-900">
      <p className="mb-2 text-xs font-bold text-amber-950">Preços de vitrine indexados · NÃO são anúncios confirmados</p>
      {m.indicative.map((ad,i)=><div key={i} className="py-1 text-xs">
       <span className="font-semibold">{ad.price.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0})}</span>
       {' · '+ad.km.toLocaleString('pt-BR')+' km · '+ad.year+' · '}
       <a href={ad.pageUrl} target="_blank" rel="noopener noreferrer" className="text-cyan-800 underline">Conferir página de vitrine</a>
      </div>)}
      <p className="mt-2 text-[11px]">Pode incluir anúncios vencidos ou sem comprovação de disponibilidade. Não usar como teto automático de compra.</p>
     </div>}
     {m.browseUrl&&<a href={m.browseUrl} target="_blank" rel="noopener noreferrer" className="mt-3 block rounded-lg border border-cyan-300 bg-cyan-50 p-3 text-xs font-semibold text-cyan-900 underline">Abrir pesquisa Webmotors SP por menor preço (página de busca, não anúncio confirmado)</a>}
     {m.links&&m.links.length>0&&<div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
      <p className="text-xs font-bold">Candidatos Webmotors indexados, não confirmados</p>
      {m.links.map(ad=><a key={ad.id} href={ad.url} target="_blank" rel="noopener noreferrer" className="block rounded-lg border border-cyan-200 bg-cyan-50 p-2 text-cyan-950 underline">
       {ad.price.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0})} · {ad.km.toLocaleString('pt-BR')} km · ano {ad.year} · conferir anúncio
      </a>)}
     </div>}
    </div>
   </div>)}
   {progress&&<p className="text-sm text-cyan-800">{progress}</p>}
  </div>
  <div className="space-y-2 border-t border-slate-200 bg-white p-3 sm:p-4">
   {files.length>0&&<div className="flex flex-wrap gap-2">{files.map((f,i)=><div key={i} className="rounded-lg bg-cyan-50 px-3 py-2 text-xs text-cyan-950">📎 Print {i+1} pronto <button type="button" onClick={()=>setFiles(x=>x.filter((_,j)=>j!==i))} aria-label="Remover print" className="ml-2 font-bold">×</button></div>)}</div>}
   {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}
   <div className="flex items-end gap-2 rounded-xl border border-slate-300 px-2 py-2">
    <label className="cursor-pointer rounded-lg px-2 py-2 text-lg" title="Anexar print">📎<input type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e=>{for(const file of Array.from(e.target.files||[]))receive(file);e.target.value='';}}/></label>
    <textarea ref={composer} value={draft} onChange={e=>setDraft(e.target.value)} onPaste={paste} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}}}
     placeholder="Pergunte qualquer coisa ou cole prints com Ctrl + V…" rows={2} className="max-h-28 min-h-12 flex-1 resize-none outline-none" disabled={busy}/>
    <button type="button" disabled={busy||(!files.length&&!draft.trim())} onClick={()=>void send()} className="rounded-lg bg-[#14627d] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">Enviar</button>
   </div>
   <p className="text-[11px] text-slate-500">Os prints e documentos são lidos no navegador. A IA recebe apenas dados extraídos do veículo e o texto da conversa, sem o CPF/CNPJ ou imagem do documento. O Copilot pode pesquisar candidatos indexados da Webmotors, mas anúncios precisam ser conferidos antes de definir teto definitivo.</p>
  </div>
 </section></div>;
}
