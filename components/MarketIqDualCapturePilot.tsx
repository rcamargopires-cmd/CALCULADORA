import React,{useEffect,useRef,useState} from 'react';
import {readExpressPrintLocally,readVehicleDocumentLocally,readOwnerNumberCropLocally} from '../services/marketIqExpressBrowserOcr';
import {assessExpressCommercial, type ExpressVehicleExtract,type ExpressAssessment} from '../services/marketIqExpress';
import {resolvedExpressBrand} from '../services/marketIqExpressFipeHandoff';

type Origin='standard'|'simples';
type Company={cnpj?:string;razao_social?:string;opcao_pelo_simples?:boolean|null;opcao_pelo_mei?:boolean|null;descricao_situacao_cadastral?:string};
type Props={onClose:()=>void;onApply:(vehicle:ExpressVehicleExtract,assessment:ExpressAssessment,origin:Origin)=>void};
const onlyDigits=(s:string)=>s.replace(/\D/g,'');
const plate=(s:string)=>(s.toUpperCase().match(/\b[A-Z]{3}[0-9][A-Z0-9][0-9]{2}\b/)||[])[0]||'';
const cpfValid=(s:string)=>{
 const d=onlyDigits(s);if(d.length!==11||/^(\d)\1+$/.test(d))return false;
 const digit=(count:number)=>{const sum=d.slice(0,count).split('').reduce((acc,x,i)=>acc+Number(x)*(count+1-i),0);
  const mod=(sum*10)%11;return mod===10?0:mod;};
 return Number(d[9])===digit(9)&&Number(d[10])===digit(10);
};
const docNumber=(s:string,label:'CPF'|'CNPJ',n:number,allowUnlabelled=false)=>{
 // Parse only a labelled tax field in a full CRLV. The dedicated owner crop
 // may use a unique, checksum-valid number even if the heading is unreadable.
 const normalized=s.replace(/\\n/gi,'\n').toUpperCase().replace(/\r/g,'')
  .replace(/[–—−]/g,'-').replace(/\u00a0/g,' ');
 const heading=(label==='CPF'?/C\s*P\s*F/i:/C\s*N\s*P\s*J/i).test(normalized);
 const candidates=new Set<string>();
 const valid=(digits:string)=>digits.length===n&&(n===11?cpfValid(digits):cnpjValid(digits));
 const add=(raw:string)=>{
  const cleaned=raw.replace(/[OQ]/g,'0').replace(/[IL|]/g,'1')
   .replace(/B/g,'8').replace(/S/g,'5').replace(/Z/g,'2').replace(/G/g,'6');
  const digits=onlyDigits(cleaned);
  if(valid(digits))candidates.add(digits);
 };
 const formatted=label==='CPF'?
  /(?<![0-9A-Z])[0-9OQIL|BSZG]{3}\s*[.,]\s*[0-9OQIL|BSZG]{3}\s*[.,]\s*[0-9OQIL|BSZG]{3}\s*[- ]\s*[0-9OQIL|BSZG]{2}(?![0-9A-Z])/g:
  /(?<![0-9A-Z])[0-9OQIL|BSZG]{2}\s*[.,]\s*[0-9OQIL|BSZG]{3}\s*[.,]\s*[0-9OQIL|BSZG]{3}\s*[/ ]\s*[0-9OQIL|BSZG]{4}\s*[- ]\s*[0-9OQIL|BSZG]{2}(?![0-9A-Z])/g;
 if(heading||allowUnlabelled)
  for(const hit of normalized.matchAll(formatted))add(hit[0]);
 if(heading){
  const labels=label==='CPF'?/C\s*P\s*F(?:\s*\/\s*C\s*N\s*P\s*J)?/g:/C\s*N\s*P\s*J/g;
  for(const match of normalized.matchAll(labels)){
   const following=normalized.slice((match.index||0)+match[0].length,(match.index||0)+match[0].length+95);
   // OCR can wrap number groups, split lines or omit punctuation.
   for(const hit of following.matchAll(/(?<![0-9A-Z])[0-9OQIL|BSZG](?:[0-9OQIL|BSZG]|[.,\/\-]|\s(?=[0-9OQIL|BSZG])){9,24}[0-9OQIL|BSZG](?![0-9A-Z])/g))add(hit[0]);
  }
 }
 if(allowUnlabelled&&!candidates.size){
  // Last resort applies only to the explicitly supplied owner-number crop:
  // exactly one candidate after checksum validation, never a RENAVAM guess.
  for(const hit of normalized.matchAll(/(?<![0-9A-Z])[0-9OQIL|BSZG](?:[0-9OQIL|BSZG]|[.,\/\-]|\s(?=[0-9OQIL|BSZG])){9,24}[0-9OQIL|BSZG](?![0-9A-Z])/g))add(hit[0]);
 }
 return candidates.size===1?[...candidates][0]:'';
};
const cnpjValid=(s:string)=>{
 const d=onlyDigits(s);if(d.length!==14||/^(\d)\1+$/.test(d))return false;
 const check=(at:number)=>{const part=d.slice(0,at);const w=at===12?[5,4,3,2,9,8,7,6,5,4,3,2]:[6,5,4,3,2,9,8,7,6,5,4,3,2];
  const rest=part.split('').reduce((n,v,i)=>n+Number(v)*w[i],0)%11;return Number(d[at])===(rest<2?0:11-rest);};
 return check(12)&&check(13);
};
const field='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950';
export default function MarketIqDualCapturePilot({onClose,onApply}:Props){
 const [doc,setDoc]=useState<File|null>(null),[auto,setAuto]=useState<File|null>(null);
 const documentPasteRef=useRef<HTMLDivElement>(null),autoPasteRef=useRef<HTMLDivElement>(null);
 const [docPreview,setDocPreview]=useState(''),[autoPreview,setAutoPreview]=useState('');
 useEffect(()=>{
  if(!doc){setDocPreview('');return;}
  const src=URL.createObjectURL(doc);setDocPreview(src);
  return ()=>URL.revokeObjectURL(src);
 },[doc]);
 useEffect(()=>{
  if(!auto){setAutoPreview('');return;}
  const src=URL.createObjectURL(auto);setAutoPreview(src);
  return ()=>URL.revokeObjectURL(src);
 },[auto]);
 const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
 const cropPasteRef=useRef<HTMLDivElement>(null);
 const [cpf,setCpf]=useState(''),[cnpj,setCnpj]=useState(''),[docPlate,setDocPlate]=useState('');
 const [vehicle,setVehicle]=useState<ExpressVehicleExtract|null>(null),[company,setCompany]=useState<Company|null>(null);
 const [consulted,setConsulted]=useState(false),[origin,setOrigin]=useState<Origin|'unknown'>('unknown');
 const [confirmed,setConfirmed]=useState(false),[checkedFiscal,setCheckedFiscal]=useState(false);
 const resetVerification=()=>{setCompany(null);setConsulted(false);setOrigin('unknown');setConfirmed(false);setCheckedFiscal(false);};
 const acceptImage=(file:File|undefined,kind:'document'|'auto')=>{
  if(!file)return;
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)){setError('Use uma captura de tela em PNG, JPG ou WebP.');return;}
  if(file.size>12*1024*1024){setError('Imagem muito grande. Faça uma captura menor que 12 MB.');return;}
  setError('');setStatus('');setVehicle(null);resetVerification();
  if(kind==='document'){setDoc(file);setCpf('');setCnpj('');setDocPlate('');}
  else setAuto(file);
 };
 const pasteImage=(event:React.ClipboardEvent<HTMLDivElement>,kind:'document'|'auto')=>{
  const item=Array.from(event.clipboardData.items).find(x=>x.type.startsWith('image/'));
  const file=item?.getAsFile()||Array.from(event.clipboardData.files).find(x=>x.type.startsWith('image/'));
  event.preventDefault();
  if(file)acceptImage(file,kind);
  else setError('A área de transferência não contém um print. Capture a tela com Win + Shift + S e cole novamente com Ctrl + V.');
 };
 const dropImage=(event:React.DragEvent<HTMLDivElement>,kind:'document'|'auto')=>{
  event.preventDefault();acceptImage(Array.from(event.dataTransfer.files).find(x=>x.type.startsWith('image/')),kind);
 };
 const read=async()=>{
  if(!doc||!auto||busy)return;
  setBusy(true);setError('');setVehicle(null);setStatus('Preparando documentos…');resetVerification();
  try{
   let text='';
   try{text=await readVehicleDocumentLocally(doc,setStatus);}
   catch{setError('A imagem do documento está pouco nítida. Preencha o CPF/CNPJ manualmente na conferência abaixo.');}
   const foundCnpj=docNumber(text,'CNPJ',14);
   const foundCpf=docNumber(text,'CPF',11);
   const foundPlate=plate(text);
   setCnpj(foundCnpj);setCpf(foundCpf);setDocPlate(foundPlate);
   setStatus('Lendo os dados do Auto Avaliar…');
   const item=await readExpressPrintLocally(auto,setStatus);
   setVehicle({...item,brand:resolvedExpressBrand(item.brand,item.model)});
   if(!foundCnpj&&!foundCpf)setError('Não consegui confirmar o CPF/CNPJ com segurança nesta foto. Amplie a região do proprietário na próxima captura ou digite o número na conferência abaixo. Não é necessário repetir o print do Auto Avaliar.');
   if(foundPlate&&item.plate&&foundPlate!==item.plate)setError('A placa do documento não coincide com a placa do Auto Avaliar. Confira os dois prints.');
  }catch(e:any){setError(String(e?.message||'Falha na leitura das imagens.'));}
  finally{setBusy(false);setStatus('');}
 };
 const readOwnerCrop=async(file:File|undefined)=>{
  if(!file||busy)return;
  setBusy(true);setError('');setStatus('Lendo recorte do CPF/CNPJ…');
  try{
   const text=await readOwnerNumberCropLocally(file,setStatus);
   const foundCnpj=docNumber(text,'CNPJ',14,true);
   const foundCpf=docNumber(text,'CPF',11,true);
   if(foundCnpj){setCnpj(foundCnpj);setCpf('');resetVerification();}
   else if(foundCpf){setCpf(foundCpf);setCnpj('');resetVerification();}
   else setError('Não consegui confirmar o número nesse recorte. Digite o CPF/CNPJ no campo abaixo.');
  }catch{setError('Não consegui ler o recorte. Digite o número no campo abaixo.');}
  finally{setBusy(false);setStatus('');}
 };
 const pasteOwnerCrop=(event:React.ClipboardEvent<HTMLDivElement>)=>{
  event.preventDefault();
  const image=Array.from(event.clipboardData.items).find(x=>x.type.startsWith('image/'))?.getAsFile();
  if(image)void readOwnerCrop(image);
  else setError('Copie a área do CPF/CNPJ com Win + Shift + S e cole aqui.');
 };
 const lookup=async()=>{
  const value=onlyDigits(cnpj);setError('');resetVerification();
  if(!cnpjValid(value)){setError('CNPJ inválido. Confira os 14 dígitos antes da consulta.');return;}
  setBusy(true);setStatus('Consultando a situação do CNPJ…');
  try{
   const response=await fetch('https://brasilapi.com.br/api/cnpj/v1/'+value,{cache:'no-store'});
   if(!response.ok)throw new Error('Consulta indisponível. Confirme no portal oficial do Simples Nacional.');
   const data:Company=await response.json();
   if(onlyDigits(data.cnpj||'')!==value)throw new Error('CNPJ retornado não corresponde ao documento.');
   setCompany(data);setConsulted(true);
   if(data.opcao_pelo_mei===true){
    setOrigin('unknown');
    setError('MEI identificado: confirme com o fiscal o percentual aplicável antes de prosseguir.');
   }else if(data.opcao_pelo_simples===true)setOrigin('simples');
   else if(data.opcao_pelo_simples===false)setOrigin('standard');
   else setError('A consulta não confirmou a opção pelo Simples. Verifique no portal oficial.');
  }catch(e:any){setError(String(e?.message||'Não foi possível consultar o CNPJ.'));}
  finally{setBusy(false);setStatus('');}
 };
 const updateVehicle=(change:Partial<ExpressVehicleExtract>)=>{
  setVehicle(previous=>previous?{...previous,...change}:previous);
  setConfirmed(false);
 };
 const mismatch=Boolean(docPlate&&vehicle?.plate&&docPlate!==vehicle.plate);
 const isCpf=cpfValid(cpf)&&!cnpj;
 const resolvedOrigin:Origin|'unknown'=isCpf?'standard':origin;
 const missingFields=vehicle?[
  ...(!vehicle.brand.trim()?['marca']:[]),
  ...(!vehicle.model.trim()?['modelo e versão']:[]),
  ...(!vehicle.yearModel||!/^(19|20)\d{2}$/.test(vehicle.yearModel)?['ano modelo']:[]),
  ...(vehicle.km===null||!Number.isInteger(vehicle.km)||vehicle.km<0||vehicle.km>999999?['quilometragem']:[]),
  ...(!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(vehicle.plate)?['placa válida']:[])
 ]:[];
 const blockers=[
  ...(missingFields.length?['Preencha ou corrija: '+missingFields.join(', ')+'.']:[]),
  ...(mismatch?['As placas do documento e do Auto Avaliar são diferentes.']:[]),
  ...(!cpf&&!cnpj?['Preencha CPF ou CNPJ do vendedor.']:[]),
  ...(Boolean(cpf)&&!cpfValid(cpf)?['CPF inválido: confira os 11 dígitos.']:[]),
  ...(Boolean(cnpj)&&!cnpjValid(cnpj)?['CNPJ inválido.']:[]),
  ...(Boolean(cnpj)&&(!consulted||origin==='unknown'||company?.opcao_pelo_mei===true||
     company?.opcao_pelo_simples===null||company?.opcao_pelo_simples===undefined)?
     ['Consulta ou confirmação do Simples Nacional pendente.']:[]),
  ...(!checkedFiscal?['Confirme o enquadramento fiscal.']:[]),
  ...(!confirmed?['Confira e confirme os dados do veículo e do vendedor.']:[])
 ];
 const canApply=Boolean(vehicle&&resolvedOrigin!=='unknown'&&blockers.length===0);
 const money=(v:number)=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
 const apply=()=>{if(!canApply||!vehicle||resolvedOrigin==='unknown')return;onApply(vehicle,assessExpressCommercial(vehicle,{demandConfirmed:false,stockZeroConfirmed:false}),resolvedOrigin);};
 return <div role="dialog" aria-modal="true" aria-label="Avaliação fiscal com dois prints" className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4">
  <section className="flex max-h-[96vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white text-slate-950">
   <header className="flex items-start justify-between bg-[#153f51] p-4 text-white">
    <div><p className="text-xs font-black text-cyan-200">MOTYQ IQ · PILOTO</p><h2 className="mt-1 text-xl font-black">Avaliação com dois prints</h2><p className="mt-1 text-xs text-slate-200">Documento do veículo + tela do Auto Avaliar</p></div>
    <button type="button" onClick={onClose} className="rounded-lg border border-white/50 px-3 py-2 text-sm">Fechar</button>
   </header>
   <main className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
    <p className="rounded-lg bg-cyan-50 p-3 text-xs text-cyan-950">O texto das duas imagens é lido no seu navegador. As imagens não são guardadas nem enviadas ao servidor MOTYQ. Somente o CNPJ digitado/extraído é enviado à consulta pública de empresas.</p>
    <p className="rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-sm font-semibold text-cyan-950">
     Sem salvar arquivos: no documento ou no Auto Avaliar, pressione <strong>Win + Shift + S</strong>, selecione a área, volte aqui, clique no campo correspondente e pressione <strong>Ctrl + V</strong>.
    </p>
    <section className="space-y-2">
     <h3 className="text-sm font-black">1. Documento do veículo (DUT / CRLV)</h3>
     <div ref={documentPasteRef} tabIndex={0} role="button" aria-label="Colar print do documento do veículo" onClick={()=>documentPasteRef.current?.focus()}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();documentPasteRef.current?.focus();}}}
      onPaste={e=>pasteImage(e,'document')} onDragOver={e=>e.preventDefault()} onDrop={e=>dropImage(e,'document')}
      className="flex min-h-32 cursor-text flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-cyan-500 bg-cyan-50 p-4 text-center outline-none focus-visible:ring-4 focus-visible:ring-cyan-400">
      {docPreview?<img src={docPreview} alt="Prévia do documento colado" className="max-h-36 max-w-full rounded object-contain"/>:<span className="text-2xl" aria-hidden="true">📋</span>}
      <strong className="text-sm text-cyan-950">{doc?'Documento recebido! Clique e cole outro para substituir.':'Clique aqui e pressione Ctrl + V para colar o documento'}</strong>
      <span className="text-xs text-cyan-800">Também aceita arrastar um print para esta área.</span>
     </div>
     <label className="inline-block cursor-pointer text-xs font-semibold text-slate-600 underline">Ou escolher uma imagem (opcional)
      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e=>{acceptImage(e.target.files?.[0],'document');e.currentTarget.value='';}}/>
     </label>
    </section>
    <section className="space-y-2">
     <h3 className="text-sm font-black">2. Tela do Auto Avaliar</h3>
     <div ref={autoPasteRef} tabIndex={0} role="button" aria-label="Colar print do Auto Avaliar" onClick={()=>autoPasteRef.current?.focus()}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();autoPasteRef.current?.focus();}}}
      onPaste={e=>pasteImage(e,'auto')} onDragOver={e=>e.preventDefault()} onDrop={e=>dropImage(e,'auto')}
      className="flex min-h-32 cursor-text flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-cyan-500 bg-cyan-50 p-4 text-center outline-none focus-visible:ring-4 focus-visible:ring-cyan-400">
      {autoPreview?<img src={autoPreview} alt="Prévia do Auto Avaliar colada" className="max-h-36 max-w-full rounded object-contain"/>:<span className="text-2xl" aria-hidden="true">📋</span>}
      <strong className="text-sm text-cyan-950">{auto?'Auto Avaliar recebido! Clique e cole outro para substituir.':'Clique aqui e pressione Ctrl + V para colar o Auto Avaliar'}</strong>
      <span className="text-xs text-cyan-800">Você pode copiar a tela sem criar ou guardar arquivo.</span>
     </div>
     <label className="inline-block cursor-pointer text-xs font-semibold text-slate-600 underline">Ou escolher uma imagem (opcional)
      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e=>{acceptImage(e.target.files?.[0],'auto');e.currentTarget.value='';}}/>
     </label>
    </section>
    <button type="button" disabled={!doc||!auto||busy} onClick={()=>void read()} className="rounded-xl bg-cyan-800 px-4 py-3 text-sm font-black text-white disabled:opacity-50">{busy?'Lendo…':'Ler os dois prints'}</button>
    {status&&<p role="status" className="text-sm text-cyan-800">{status}</p>}
    {error&&<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-900">{error}</p>}
    {vehicle&&!cpf&&!cnpj&&<section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <p className="text-sm font-bold text-amber-950">CPF/CNPJ não encontrado no documento completo</p>
      <p className="text-xs text-amber-900">Se preferir, copie somente o quadro CPF/CNPJ do documento com Win + Shift + S. Não precisa repetir a captura do Auto Avaliar.</p>
      <div ref={cropPasteRef} tabIndex={0} role="button" onClick={()=>cropPasteRef.current?.focus()} onPaste={pasteOwnerCrop}
       onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void readOwnerCrop(Array.from(e.dataTransfer.files).find(x=>x.type.startsWith('image/')));}}
       className="rounded-lg border-2 border-dashed border-amber-500 bg-white p-4 text-center text-sm font-bold text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
       📋 Clique aqui e cole o recorte do CPF/CNPJ (Ctrl + V)
      </div>
     </section>}
    {vehicle&&<section className="space-y-3 rounded-xl border border-slate-200 p-4">
     <h3 className="font-black">Conferir identificação do veículo</h3>
     <p className="text-sm">{vehicle.brand||'Marca pendente'} · {vehicle.model||'Modelo pendente'} · {vehicle.yearManufacture||'?'}/{vehicle.yearModel||'?'} · {vehicle.km?.toLocaleString('pt-BR')||'KM não identificada'} km</p>
     <p className="rounded-lg bg-cyan-50 p-3 text-xs font-semibold text-cyan-950">
      O OCR preenche o que conseguiu identificar. Corrija os campos em branco diretamente aqui, sem repetir a captura.
     </p>
     <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-bold">Marca {missingFields.includes('marca')&&<span className="text-amber-700">· preencher</span>}
       <input className={field} value={vehicle.brand} placeholder="Ex.: Volkswagen" maxLength={80}
        onChange={e=>updateVehicle({brand:e.target.value})}/></label>
      <label className="text-xs font-bold">Modelo e versão {missingFields.includes('modelo e versão')&&<span className="text-amber-700">· preencher</span>}
       <input className={field} value={vehicle.model} placeholder="Ex.: Polo Highline 1.0 TSI" maxLength={140}
        onChange={e=>updateVehicle({model:e.target.value})}/></label>
      <label className="text-xs font-bold">Ano fabricação
       <input className={field} value={vehicle.yearManufacture} placeholder="Ex.: 2025" inputMode="numeric" maxLength={4}
        onChange={e=>updateVehicle({yearManufacture:e.target.value.replace(/\\D/g,'').slice(0,4)})}/></label>
      <label className="text-xs font-bold">Ano modelo {missingFields.includes('ano modelo')&&<span className="text-amber-700">· conferir</span>}
       <input className={field} value={vehicle.yearModel} placeholder="Ex.: 2026" inputMode="numeric" maxLength={4}
        onChange={e=>updateVehicle({yearModel:e.target.value.replace(/\\D/g,'').slice(0,4)})}/></label>
      <label className="text-xs font-bold">Quilometragem {missingFields.includes('quilometragem')&&<span className="text-amber-700">· conferir</span>}
       <input className={field} type="number" min={0} max={999999} value={vehicle.km??''}
        placeholder="Ex.: 17500" onChange={e=>{
         const value=e.target.value;updateVehicle({km:value===''?null:Number(value)});
        }}/></label>
     </div>
     <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-bold">Placa no Auto Avaliar<input className={field} value={vehicle.plate} maxLength={7} onChange={e=>updateVehicle({plate:plate(e.target.value)||e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,7)})}/></label>
      <label className="text-xs font-bold">Placa no documento<input className={field} value={docPlate} maxLength={7} onChange={e=>{setDocPlate(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,7));setConfirmed(false);}}/></label>
     </div>
     {mismatch&&<p role="alert" className="text-sm font-bold text-red-700">Placas divergentes. É preciso corrigir antes de transferir.</p>}
     <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-bold">CPF do proprietário (somente local)<input className={field} inputMode="numeric" value={cpf} onChange={e=>{setCpf(onlyDigits(e.target.value).slice(0,11));setCnpj('');resetVerification();}}/></label>
      <label className="text-xs font-bold">CNPJ do proprietário<input className={field} inputMode="numeric" value={cnpj} onChange={e=>{setCnpj(onlyDigits(e.target.value).slice(0,14));setCpf('');resetVerification();}}/></label>
     </div>
     {isCpf?<p className="rounded-lg bg-cyan-50 p-3 text-sm">Pessoa física: desconto de 18% pela regra informada pela Mesa.</p>:
      <button type="button" disabled={busy||!cnpjValid(cnpj)} onClick={()=>void lookup()} className="rounded-lg bg-[#153f51] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Consultar CNPJ e Simples Nacional</button>}
     {company&&<div className="rounded-lg bg-slate-100 p-3 text-sm">
      <p className="font-bold">{company.razao_social||'Empresa sem razão social'}</p>
      <p>Situação: {company.descricao_situacao_cadastral||'Não informada'}</p>
      <p>Simples Nacional: {company.opcao_pelo_simples===true?'SIM':company.opcao_pelo_simples===false?'NÃO':'NÃO CONFIRMADO'}</p>
      <p>MEI: {company.opcao_pelo_mei===true?'SIM':company.opcao_pelo_mei===false?'NÃO':'NÃO CONFIRMADO'}</p>
     </div>}
     <a className="block text-xs font-semibold text-cyan-800 underline" target="_blank" rel="noopener noreferrer" href="https://www8.receita.fazenda.gov.br/SimplesNacional/aplicacoes.aspx?id=21">Conferir situação no portal oficial do Simples</a>
     {isCpf?<p className="text-xs text-slate-700">Regra aplicada: pessoa física, 18%.</p>:<p className="text-xs text-slate-700">A consulta pública é indicativa. Não substitui a conferência fiscal do vendedor efetivo.</p>}
     <label className="block text-sm font-bold">Desconto da mesa
      <select className={field} value={isCpf?'standard':origin} disabled={isCpf||!consulted} onChange={e=>{setOrigin(e.target.value as Origin|'unknown');setConfirmed(false);}}>
       <option value="unknown">Aguardando validação</option><option value="standard">18% · PF/PJ fora do Simples</option><option value="simples">26% · PJ Simples Nacional</option>
      </select>
     </label>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={checkedFiscal} onChange={e=>setCheckedFiscal(e.target.checked)}/>Confirmei o enquadramento no portal fiscal e não há divergências.</label>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Confirmei que o proprietário do documento é o vendedor fiscal desta operação, e que veículo, placa e dados estão corretos.</label>
     <p className="text-xs text-slate-600">FIPE do print: {vehicle.fipeReference?money(vehicle.fipeReference):'não identificada'}. A referência comercial de mercado e o destino showroom/repasse ainda precisam ser conferidos na Mesa.</p>
     <button type="button" disabled={!canApply||busy} onClick={apply} className="w-full rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40">Transferir para precificação MOTYQ IQ</button>
     {!canApply&&<div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
      <p className="font-black">Para liberar a transferência:</p>
      <ul className="mt-1 list-disc space-y-1 pl-4">{blockers.map((message,i)=><li key={i}>{message}</li>)}</ul>
     </div>}
    </section>}
   </main>
  </section>
 </div>;
}
