import React,{useEffect,useRef,useState} from 'react';
import {ImagePlus,Mic,Send,X,MessageSquareText} from 'lucide-react';
import {auth} from '../firebase';
import {dealerRadarTextMatches,type DealerStockSnapshot} from '../services/marketIqDealerRadar';

type SavedItem={plate?:string;model:string;year:string;km:string;value:number;paidValue?:number;paidAt?:string;approvedValue?:number;date:string;repasse:boolean};
type Turn={role:'user'|'assistant';text:string;imageName?:string};
type Props={snapshot:DealerStockSnapshot|null;stockShared:boolean;history:SavedItem[];companyId:string;onClose:()=>void};
const reais=(value:number)=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
const plateOf=(s:string)=>(s.toUpperCase().match(/\b[A-Z]{3}[0-9][A-Z0-9][0-9]{2}\b/)||[])[0]||'';
const getImage=async(file:File):Promise<{mimeType:string;imageBase64:string}>=>{
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>1800000)
  throw new Error('Envie PNG, JPEG ou WebP de até 1,8 MB, sem dados pessoais do cliente.');
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve({mimeType:file.type,imageBase64:String(reader.result||'').split(',')[1]||''});
  reader.onerror=()=>reject(new Error('Não foi possível abrir a imagem.'));
  reader.readAsDataURL(file);
 });
};
const normalize=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const modelFrom=(text:string)=>{
 const norm=normalize(text);
 const names=['corolla cross','onix plus','t-cross','tcross','hb20s','compass','renegade','creta','tracker','nivus','virtus','polo','onix','hb20','ka','kicks','taos','toro','rampage','spin','civic','corolla','argo','pulse','gol','fox','sandero','ecosport','commander','tiggo'];
 return names.find(name=>norm.includes(name))||'';
};
export default function MotyqCopilotChat({snapshot,stockShared,history,companyId,onClose}:Props){
 const [turns,setTurns]=useState<Turn[]>([{role:'assistant',text:'Sou o MOTYQ COPILOT. Envie um print, escreva ou fale sobre um carro. Vou usar o histórico e o estoque disponíveis, distinguindo fatos de estimativas.'}]);
 const [input,setInput]=useState('');const [file,setFile]=useState<File|null>(null);
 const [busy,setBusy]=useState(false);const [listening,setListening]=useState(false);const [error,setError]=useState('');
 const picker=useRef<HTMLInputElement>(null);const recognition=useRef<any>(null);const end=useRef<HTMLDivElement>(null);
 const vehicleContext=useRef<{plate:string;model:string;extracted:any}|null>(null);
 useEffect(()=>end.current?.scrollIntoView({behavior:'smooth'}),[turns,busy]);
 useEffect(()=>()=>{recognition.current?.abort?.();},[]);
 const startSpeech=()=>{
  if(listening){recognition.current?.stop();return;}
  const Speech=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
  if(!Speech){setError('Ditado não disponível neste navegador. Use o teclado ou um navegador com reconhecimento de voz.');return;}
  const listener=new Speech();recognition.current=listener;
  listener.lang='pt-BR';listener.interimResults=false;listener.maxAlternatives=1;
  listener.onresult=(ev:any)=>setInput(prev=>[prev,ev.results[0][0].transcript].filter(Boolean).join(' '));
  listener.onerror=()=>setError('Não foi possível transcrever o áudio. Você pode digitar normalmente.');
  listener.onend=()=>setListening(false);
  setError('');setListening(true);listener.start();
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();if(busy||(!input.trim()&&!file))return;
  const message=input.trim().slice(0,1800),image=file;
  setInput('');setFile(null);setError('');setBusy(true);
  const outgoing:Turn={role:'user',text:message||'Analise a imagem deste veículo.',imageName:image?.name};
  const next=[...turns,outgoing];setTurns(next);
  try{
   const token=await auth.currentUser?.getIdToken();
   if(!token)throw new Error('Sua sessão expirou. Entre novamente.');
   const imageData=image?await getImage(image):null;
   let extracted:any=null;
   if(imageData){
    // Existing authenticated Auto Avaliar reader: use extracted details to
    // retrieve history/stock BEFORE asking the conversational model.
    try{
     const ocr=await fetch('/api/analyze-deal?action=iq-express-print',{
      method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
      body:JSON.stringify(imageData)
     });
     if(ocr.ok){const result=await ocr.json();extracted=result?.vehicle||null;}
    }catch{/* A photo or unreadable print can still be discussed without OCR. */}
   }
   // Keep a selected vehicle across natural follow-up messages such as
   // "pagamos 80 mil" or "quantos temos?" without asking for the print again.
   const explicitPlate=plateOf(message)||plateOf(String(extracted?.plate||''));
   const explicitModel=modelFrom(message)||modelFrom(String(extracted?.model||''))||
    modelFrom(String(extracted?.brand||'')+' '+String(extracted?.model||''));
   if(explicitPlate||explicitModel)vehicleContext.current={
    plate:explicitPlate,model:explicitModel,extracted:extracted||null
   };
   const plate=explicitPlate||vehicleContext.current?.plate||'';
   const model=explicitModel||vehicleContext.current?.model||'';
   const term=plate||model;
   const stockMatches=term&&snapshot?snapshot.vehicles.filter(v=>dealerRadarTextMatches(v,term)): [];
   const historyMatches=term?history.filter(h=>plate?plateOf(String(h.plate||''))===plate:normalize(h.model).includes(normalize(model))).slice(0,25):[];
   const stock=stockMatches.slice(0,35).map(v=>({plate:v.plate,brand:v.brand,model:v.model,year:v.year,km:v.km,days:v.days,store:v.store,purchase:v.purchase,cost:v.cost,price:v.price}));
   const response=await fetch('/api/analyze-deal?action=iq-copilot',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify({companyId,text:message,turns:next.slice(-8).map(t=>({role:t.role,text:t.text})),image:imageData,
     context:{extracted:extracted||vehicleContext.current?.extracted||null,stock,stockMatchCount:stockMatches.length,stockDate:snapshot?.reportDate||'',stockShared,stockAvailable:Boolean(snapshot),
     history:historyMatches.map(h=>({plate:h.plate,model:h.model,year:h.year,km:h.km,value:h.value,paidValue:h.paidValue||null,approvedValue:h.approvedValue||null,date:h.date,repasse:h.repasse}))}})});
   const payload=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(String(payload.error||'Não foi possível consultar o Copilot.'));
   setTurns(old=>[...old,{role:'assistant',text:String(payload.reply||'Não consegui concluir a análise.')}]);
  }catch(err:any){setError(String(err?.message||'Erro ao consultar o Copilot.'));setInput(message);setFile(image);}
  finally{setBusy(false);}
 };
 return <section aria-label="MOTYQ Copilot Chat" className="overflow-hidden rounded-2xl border border-cyan-200 bg-white shadow-md">
  <header className="flex items-center justify-between bg-[#10364a] px-4 py-3 text-white">
   <div><h2 className="flex items-center gap-2 font-black"><MessageSquareText size={19}/>MOTYQ COPILOT <span className="rounded bg-cyan-700 px-2 py-0.5 text-[10px]">PILOTO</span></h2>
   <p className="mt-1 text-xs text-cyan-100">Texto · print · ditado de voz · estoque · histórico</p></div>
   <button type="button" title="Fechar chat" onClick={onClose} className="rounded p-2 hover:bg-white/10"><X size={20}/></button>
  </header>
  <div aria-live="polite" className="flex max-h-[65vh] min-h-[320px] flex-col gap-3 overflow-y-auto bg-slate-50 px-3 py-5 sm:px-5">
   {turns.map((t,i)=><div key={i} className={'max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6 '+(t.role==='user'?'self-end bg-[#14627d] text-white':'self-start border border-slate-200 bg-white text-slate-900')}>
    {t.imageName&&<p className="mb-2 text-xs font-bold">📎 {t.imageName}</p>}{t.text}</div>)}
   {busy&&<p className="self-start rounded-xl bg-white p-3 text-sm text-slate-600">Analisando informações disponíveis…</p>}
   <div ref={end}/>
  </div>
  <form onSubmit={submit} className="space-y-2 border-t border-slate-200 p-3">
   {file&&<div className="flex items-center justify-between rounded-lg bg-cyan-50 px-3 py-2 text-xs text-cyan-900">📎 {file.name}<button type="button" onClick={()=>setFile(null)} aria-label="Remover imagem"><X size={15}/></button></div>}
   <div className="flex items-end gap-2">
    <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e=>setFile(e.target.files?.[0]||null)}/>
    <button type="button" title="Anexar print ou foto" onClick={()=>picker.current?.click()} className="rounded-xl border border-slate-300 p-3 text-[#14627d]"><ImagePlus size={20}/></button>
    <button type="button" title="Ditado por voz" aria-pressed={listening} onClick={startSpeech} className={'rounded-xl border p-3 '+(listening?'border-red-400 bg-red-50 text-red-700':'border-slate-300 text-[#14627d]')}><Mic size={20}/></button>
    <textarea value={input} onChange={e=>setInput(e.target.value)} rows={2} maxLength={1800} aria-label="Mensagem para o MOTYQ" placeholder="Pergunte sobre compra, estoque ou mande um print…" className="min-w-0 flex-1 resize-none rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950"/>
    <button disabled={busy||(!input.trim()&&!file)} title="Enviar mensagem" className="rounded-xl bg-[#14627d] p-3 text-white disabled:opacity-40"><Send size={20}/></button>
   </div>
   {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}
   <p className="text-[11px] text-slate-500">Imagens não são salvas no chat. Evite dados pessoais. Anúncios externos não são verificados automaticamente neste piloto.</p>
  </form>
 </section>;
}
