import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ArrowRight,Check,ChevronDown,ChevronUp,ClipboardCopy,RefreshCw,ShieldAlert,Sparkles} from 'lucide-react';
import type {DealerStockSnapshot} from '../services/marketIqDealerRadar';
import type {QuotationRecord} from '../services/quotationWorkspaceCloud';
import {readQuotationsForBriefing} from '../services/quotationWorkspaceCloud';
import {buildPrimeBriefing,primeCopyBriefing,type PrimeStockSource} from '../services/motyqPrimeBriefing';

type Props={
 companyId:string;current:DealerStockSnapshot|null;previous:DealerStockSnapshot|null;
 stockSource:PrimeStockSource;onOpenStock:(model:string)=>void;onOpenQuotation:(plate:string)=>void;
};
const dayLocal=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const brl=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(n);
const dateBR=(raw:string)=>/^\d{4}-\d{2}-\d{2}$/.test(raw)?raw.slice(8,10)+'/'+raw.slice(5,7)+'/'+raw.slice(0,4):raw;
export default function MotyqPrimeBriefing({companyId,current,previous,stockSource,onOpenStock,onOpenQuotation}:Props){
 const [opened,setOpened]=useState(false);
 const [quotes,setQuotes]=useState<QuotationRecord[]|null>(null);
 const [loading,setLoading]=useState(false);
 const [failed,setFailed]=useState(false);
 const [showAll,setShowAll]=useState(false);
 const [copied,setCopied]=useState(false);
 const requestRef=useRef(0);
 useEffect(()=>{
  requestRef.current++;
  setOpened(false);setQuotes(null);setFailed(false);setLoading(false);setShowAll(false);
 },[companyId]);
 const briefing=useMemo(()=>buildPrimeBriefing({
  current,previous,quotes,stockSource,today:dayLocal()
 }),[current,previous,quotes,stockSource]);
 const analyze=async()=>{
  if(loading)return;
  setOpened(true);setLoading(true);setFailed(false);setCopied(false);
  const request=++requestRef.current;
  try{
   const fetched=await readQuotationsForBriefing(companyId);
   if(request!==requestRef.current)return;
   setQuotes(fetched);
  }catch{
   if(request!==requestRef.current)return;
   setQuotes(null);setFailed(true);
  }finally{
   if(request===requestRef.current)setLoading(false);
  }
 };
 const copy=async()=>{
  try{await navigator.clipboard.writeText(primeCopyBriefing(briefing));setCopied(true);}
  catch{setCopied(false);}
 };
 const visible=showAll?briefing.actions:briefing.actions.slice(0,3);
 return <section aria-label="MOTYQ PRIME · decisões do dia" className="overflow-hidden rounded-3xl border border-[#a6c8da] bg-white shadow-sm">
  <div className="relative overflow-hidden bg-[#102d3e] px-5 py-6 text-white sm:px-6">
   <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-24 h-60 w-60 rounded-full bg-cyan-400/15 blur-3xl"/>
   <div className="relative flex flex-wrap items-center justify-between gap-4">
    <div className="max-w-2xl">
     <div className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.16em] text-cyan-200"><Sparkles size={15}/> MOTYQ PRIME · Inteligência operacional</div>
     <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">O que merece sua atenção primeiro?</h2>
     <p className="mt-2 text-sm leading-6 text-[#cee3ec]">Cruza estoque e cotações, identifica dinheiro imobilizado e destaca decisões que podem passar despercebidas.</p>
    </div>
    <button type="button" onClick={()=>{void analyze();}} disabled={loading}
     className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-black text-[#0b2e41] shadow-sm hover:bg-cyan-200 disabled:opacity-60">
     {loading?<RefreshCw className="animate-spin" size={16}/>:<Sparkles size={17}/>}
     {loading?'Cruzando informações...':opened?'Reanalisar agora':'Descobrir prioridades'}<ArrowRight size={16}/>
    </button>
   </div>
  </div>
  {opened&&<div className="space-y-4 p-4 sm:p-6">
   <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-600">
    <span className="rounded-full bg-slate-100 px-3 py-1.5">Estoque: {briefing.reportDate?dateBR(briefing.reportDate):'não confirmado'}</span>
    <span className="rounded-full bg-slate-100 px-3 py-1.5">Cotações: {quotes===null?(loading?'consultando':failed?'indisponíveis':'não consultadas'):quotes.length+' registros'}</span>
    <span className="rounded-full bg-slate-100 px-3 py-1.5">Nenhuma ação automática</span>
   </div>
   {stockSource!=='shared'&&<p role="status" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    <ShieldAlert className="mt-0.5 shrink-0" size={17}/>Estoque compartilhado não confirmado. O PRIME não considera o cache local como prova da situação atual.
   </p>}
   {briefing.ageDays!==null&&briefing.ageDays>2&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    A posição do Dealer tem {briefing.ageDays} dias. Confirme se houve atualização antes de tomar decisões de compra.
   </p>}
   {failed&&<p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    Não consegui confirmar as cotações. Exibindo apenas sinais do estoque que puderam ser validados.
   </p>}
   <div className="grid gap-3 sm:grid-cols-3">
    <div className="rounded-xl border border-slate-200 p-3">
     <p className="text-xs font-semibold text-slate-600">Veículos confirmados</p>
     <p className="mt-1 text-2xl font-black tabular-nums text-[#102d3e]">{briefing.totalVehicles===null?'—':briefing.totalVehicles.toLocaleString('pt-BR')}</p>
    </div>
    <div className="rounded-xl border border-slate-200 p-3">
     <p className="text-xs font-semibold text-slate-600">Capital há mais de 90 dias</p>
     <p className="mt-1 text-xl font-black tabular-nums text-[#102d3e]">{briefing.agedCapital===null?'—':brl(briefing.agedCapital)}</p>
    </div>
    <div className="rounded-xl border border-slate-200 p-3">
     <p className="text-xs font-semibold text-slate-600">Placas cotadas localizadas no estoque</p>
     <p className="mt-1 text-2xl font-black tabular-nums text-[#102d3e]">{briefing.quoteMatches===null?'—':briefing.quoteMatches.toLocaleString('pt-BR')}</p>
    </div>
   </div>
   <div className="flex flex-wrap items-center justify-between gap-3">
    <h3 className="text-sm font-black uppercase tracking-wide text-slate-900">Prioridades encontradas</h3>
    <button type="button" onClick={()=>{void copy();}} disabled={!briefing.actions.length}
     className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:opacity-50">
     {copied?<Check size={15}/>:<ClipboardCopy size={15}/>} {copied?'Resumo copiado':'Copiar resumo'}
    </button>
   </div>
   {loading&&<p role="status" className="text-sm text-slate-600">Verificando as cotações e cruzando as placas com o estoque...</p>}
   {!loading&&visible.length===0&&<p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
    Nenhum dos alertas monitorados apareceu nas bases confirmadas. Isso não substitui a conferência da operação.
   </p>}
   {!loading&&visible.map((item,index)=><article key={item.id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-[#fcfdff] p-4 sm:flex-row sm:items-center">
    <span className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-base font-black '+
     (item.priority==='high'?'bg-amber-100 text-amber-900':'bg-cyan-100 text-cyan-900')}>{String(index+1).padStart(2,'0')}</span>
    <div className="min-w-0 flex-1">
     <h4 className="text-sm font-black text-slate-950">{item.title}</h4>
     <p className="mt-1 text-xs leading-5 text-slate-700">{item.detail}</p>
     {item.amount!==null&&<p className="mt-1 text-xs font-bold text-slate-900">{item.amountLabel}: {brl(item.amount)}</p>}
    </div>
    <button type="button" className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#153f51] px-4 py-2 text-xs font-black text-white hover:bg-[#23607d]"
     onClick={()=>item.kind==='stock'?onOpenStock(item.search):onOpenQuotation(item.search)}>
     {item.kind==='stock'?'Abrir no Radar':'Tratar cotação'} <ArrowRight size={14}/>
    </button>
   </article>)}
   {!loading&&briefing.actions.length>3&&<button type="button" onClick={()=>setShowAll(v=>!v)}
    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#115772]">
    {showAll?'Mostrar só as 3 prioridades':'Ver mais '+(briefing.actions.length-3)+' sinais'}{showAll?<ChevronUp size={15}/>:<ChevronDown size={15}/>}
   </button>}
   <p className="border-t border-slate-100 pt-3 text-[11px] leading-5 text-slate-500">
    Os valores vêm do Dealer e das cotações autorizadas, sem estimar preço de mercado, prever vendas ou aprovar compras. Dados incompletos aparecem como indisponíveis, nunca como zero confirmado.
   </p>
  </div>}
 </section>;
}
