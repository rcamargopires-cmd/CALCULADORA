import React,{useEffect,useMemo,useState} from 'react';
import type {QuotationRecord,SharedQuotation} from '../services/quotationWorkspaceCloud';
import {archiveBlankQuotation,isBlankQuotation,writeQuotation} from '../services/quotationWorkspaceCloud';
import {isOpenQuotation,normalizedPlate} from '../services/quotationStockMatching';
import type {ExpressVehicleExtract} from '../services/marketIqExpress';
import {parseExpressAutoAvaliar} from '../services/quotationExpressCapture';

type Filter='pending'|'requote'|'invoiced'|'lost'|'all';
type DatePreset='all'|'today'|'7days'|'30days'|'month'|'custom';
type Props={
 company:string;email:string;rows:QuotationRecord[];buyers:string[];
 ready:boolean;error?:string;initialFavorite?:ExpressVehicleExtract|null;
 focusPlate?:string;focusToken?:number;
 onOpenManagement:()=>void;
};
const localDay=(d=new Date())=>
 [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
/** Calendar date filtering (no UTC conversion of the local day).
 * An unset range keeps historic undated rows visible; a selected range
 * excludes dates we cannot verify. Both endpoints are inclusive. */
export const quotationDateMatches=(raw:string,from:string,to:string):boolean=>{
 if(!from&&!to)return true;
 if(from&&to&&from>to)return false;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return false;
 const [y,m,d]=raw.split('-').map(Number);
 const check=new Date(Date.UTC(y,m-1,d));
 if(check.getUTCFullYear()!==y||check.getUTCMonth()!==m-1||check.getUTCDate()!==d)return false;
 return (!from||raw>=from)&&(!to||raw<=to);
};
export const quotationDatePreset=(preset:DatePreset,today=localDay()):{from:string;to:string}=>{
 if(preset==='all'||preset==='custom')return {from:'',to:''};
 if(preset==='today')return {from:today,to:today};
 const [year,month,day]=today.split('-').map(Number);
 if(preset==='month')return {from:localDay(new Date(year,month-1,1)),to:localDay(new Date(year,month,0))};
 const offset=preset==='7days'?6:29;
 return {from:localDay(new Date(year,month-1,day-offset)),to:today};
};
const money=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(n);
const daysSince=(iso:string)=>{
 if(!/^\d{4}-\d\d-\d\d$/.test(iso))return null;
 const [year,month,day]=iso.split('-').map(Number);
 const start=Date.UTC(year,month-1,day),check=new Date(start);
 if(check.getUTCFullYear()!==year||check.getUTCMonth()!==month-1||check.getUTCDate()!==day)return null;
 const [y,m,d]=localDay().split('-').map(Number);
 return Math.floor((Date.UTC(y,m-1,d)-start)/86400000);
};
export const quotationSimpleStatus=(r:SharedQuotation):'Pendente'|'Faturado'|'Não convertido'=>{
 const invoice=(r.invoiced||'').toUpperCase();
 if(invoice==='SIM'||r.status==='Faturado')return 'Faturado';
 if(/NÃO|NAO/.test(invoice)||r.status==='Não convertido')return 'Não convertido';
 return 'Pendente';
};
export const quotationSimpleNeedsRequote=(r:SharedQuotation)=>isOpenQuotation(r)&&(daysSince(r.date)??-1)>=10;
export const quotationSimpleMath=(r:SharedQuotation)=>{
 const valid=r.paid>0&&r.quoted>0&&Number.isFinite(r.paid)&&Number.isFinite(r.quoted);
 const tax=valid?r.quoted*.018+(r.quoted-r.paid)*.0365:0;
 const gross=valid?r.quoted-r.paid-tax:0;
 const commission=valid?gross*.03:0;
 return {valid,tax,gross,commission,rate:r.quoted>0?r.repasseMargin/r.quoted:0};
};
const blank=():SharedQuotation=>({
 id:'manual-'+Date.now()+'-'+Math.random().toString(36).slice(2),
 date:localDay(),plate:'',model:'',year:'',km:0,paid:0,quoted:0,fipe:0,
 buyer:'',company:'',appraiser:'',days:'',status:'Pendente',
 delivery:'',tax:0,gross:0,repasseMargin:0,rate:0,
 commission:0,invoicedAt:'',invoiced:''
});
const input='w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-950 focus:border-cyan-700 focus:outline-none focus:ring-2 focus:ring-cyan-200';
const fmtDate=(d:string)=>/^\d{4}-\d\d-\d\d$/.test(d)?d.slice(8,10)+'/'+d.slice(5,7):d||'—';
const norm=(text:string)=>String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
export default function MarketIqCotacaoMesaSimples({company,email,rows,buyers,ready,error,initialFavorite,focusPlate,focusToken,onOpenManagement}:Props){
 const [filter,setFilter]=useState<Filter>('pending');
 const [query,setQuery]=useState('');
 const [datePreset,setDatePreset]=useState<DatePreset>('all');
 const [dateFrom,setDateFrom]=useState('');
 const [dateTo,setDateTo]=useState('');
 const applyDatePreset=(preset:DatePreset)=>{
  const dates=quotationDatePreset(preset);
  setDatePreset(preset);setDateFrom(dates.from);setDateTo(dates.to);
 };
 const dateRangeInvalid=Boolean(dateFrom&&dateTo&&dateFrom>dateTo);
 const [draft,setDraft]=useState<SharedQuotation|null>(null);
 const [pasteOpen,setPasteOpen]=useState(false);
 const [paste,setPaste]=useState('');
 const [more,setMore]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 useEffect(()=>{
  if(!focusToken||!focusPlate)return;
  // PRIME opens a specific existing plate, without editing it or bypassing verification.
  setFilter('all');setQuery(focusPlate);
 },[focusPlate,focusToken]);

 const [cleanupProgress,setCleanupProgress]=useState('');
 const blankRows=useMemo(()=>rows.filter(isBlankQuotation),[rows]);
 const active=useMemo(()=>rows.find(r=>r.id===draft?.id),[rows,draft?.id]);
 const calc=draft?quotationSimpleMath(draft):null;
 const dateFilteredRows=useMemo(()=>rows.filter(r=>
  quotationDateMatches(r.date,dateFrom,dateTo)&&
  (!query||norm([r.plate,r.model,r.year,r.buyer,r.appraiser].join(' ')).includes(norm(query)))
 ),[rows,dateFrom,dateTo,query]);
 const counts=useMemo(()=>({
  pending:dateFilteredRows.filter(r=>quotationSimpleStatus(r)==='Pendente').length,
  requote:dateFilteredRows.filter(quotationSimpleNeedsRequote).length,
  invoiced:dateFilteredRows.filter(r=>quotationSimpleStatus(r)==='Faturado').length,
  lost:dateFilteredRows.filter(r=>quotationSimpleStatus(r)==='Não convertido').length,
  all:dateFilteredRows.length
 }),[dateFilteredRows]);
 const filtered=useMemo(()=>dateFilteredRows.filter(r=>
  filter==='all'||filter==='requote'&&quotationSimpleNeedsRequote(r)||
  filter==='pending'&&quotationSimpleStatus(r)==='Pendente'||
  filter==='invoiced'&&quotationSimpleStatus(r)==='Faturado'||
  filter==='lost'&&quotationSimpleStatus(r)==='Não convertido'
 ).sort((a,b)=>Number(quotationSimpleNeedsRequote(b))-Number(quotationSimpleNeedsRequote(a))||
  b.date.localeCompare(a.date)),[dateFilteredRows,filter]);
 useEffect(()=>{
  if(!initialFavorite)return;
  setDraft({...blank(),plate:initialFavorite.plate||'',
   model:[initialFavorite.brand,initialFavorite.model].filter(Boolean).join(' ').slice(0,200),
   year:[initialFavorite.yearManufacture,initialFavorite.yearModel].filter(Boolean).join('/'),
   km:initialFavorite.km??0,fipe:initialFavorite.fipeReference??0,
   company:initialFavorite.company||'',appraiser:initialFavorite.appraiser||''});
  setNotice('Ficha recebida. Confira os dados e complete pago, calçado e lojista.');
  setMore(false);
 },[initialFavorite]);
 const startNew=()=>{setDraft(blank());setPasteOpen(false);setPaste('');setMore(false);setNotice('');};
 const startEdit=(r:QuotationRecord)=>{
  setDraft({...r});setPasteOpen(false);setPaste('');setMore(false);setNotice('');
  requestAnimationFrame(()=>document.getElementById('motyq-mesa-simple-entry')?.scrollIntoView({behavior:'smooth',block:'start'}));
 };
 const update=<K extends keyof SharedQuotation>(key:K,value:SharedQuotation[K])=>setDraft(prev=>prev?{...prev,[key]:value}:prev);
 const importPaste=()=>{
  const found=parseExpressAutoAvaliar(paste);
  if(!found.plate&&!found.model){setNotice('Não identifiquei placa ou modelo no texto copiado.');return;}
  setDraft(old=>({...old||blank(),
   plate:found.plate||old?.plate||'',model:found.model||old?.model||'',
   year:found.year||old?.year||'',km:found.km||old?.km||0,
   fipe:found.fipe||old?.fipe||0,appraiser:found.appraiser||old?.appraiser||'',
   company:found.company||old?.company||''}));
  setPasteOpen(false);
  setNotice('Campos preenchidos. Confira placa, modelo e ano antes de salvar.');
 };
 const setStage=(value:string)=>{
  if(!draft)return;
  setDraft({...draft,status:value==='Pendente'?'Pendente':'',
   invoiced:value==='Faturado'?'SIM':value==='Não convertido'?'NÃO CONVERTIDO':'',
   invoicedAt:value==='Faturado'?(draft.invoicedAt||localDay()):''});
 };
 const save=async()=>{
  if(!draft||!ready||busy)return;
  const plate=normalizedPlate(draft.plate);
  if(!plate){setNotice('Confira a placa: informe uma placa brasileira válida.');return;}
  if(!draft.model.trim()||!draft.year.trim()){
   setNotice('Informe o modelo e o ano/modelo do veículo.');return;
  }
  if(!draft.buyer.trim()||draft.paid<=0||draft.quoted<=0){
   setNotice('Preencha pago, calçado e lojista para salvar.');return;
  }
  if(!active&&rows.some(r=>r.id!==draft.id&&normalizedPlate(r.plate)===plate&&isOpenQuotation(r))){
   setNotice('Esta placa já tem uma cotação aberta. Busque a placa e edite o registro existente, sem duplicar.');return;
  }
  const result=quotationSimpleMath(draft);
  if(!result.valid){setNotice('Os valores de compra e calçado não são válidos.');return;}
  const row={...draft,plate:draft.plate.trim().toUpperCase(),date:draft.date||localDay(),
   model:draft.model.trim(),year:draft.year.trim(),buyer:draft.buyer.trim(),
   tax:result.tax,gross:result.gross,commission:result.commission,rate:result.rate};
  setBusy(true);setNotice('');
  try{
   await writeQuotation(company,row,email,active?.revision);
   setDraft(null);setPaste('');setMore(false);
   setNotice('Cotação salva para a equipe. Pronto para o próximo carro.');
  }catch(e){setNotice(e instanceof Error?e.message:'Não foi possível salvar. Os campos foram preservados.');}
  finally{setBusy(false);}
 };
 const deleteEmpty=async(r:QuotationRecord)=>{
  if(!ready||busy||!isBlankQuotation(r))return;
  if(!window.confirm('Excluir esta linha vazia de '+fmtDate(r.date)+'? Ela sairá da lista de cotações, mas o registro continuará preservado no histórico técnico.'))return;
  setBusy(true);setNotice('');
  try{
   await archiveBlankQuotation(company,r,email);
   if(draft?.id===r.id)setDraft(null);
   setNotice('Registro vazio excluído da lista. Nenhuma cotação preenchida foi alterada.');
  }catch(e){setNotice(e instanceof Error?e.message:'Não foi possível excluir. Atualize a lista e tente novamente.');}
  finally{setBusy(false);}
 };
 const deleteAllEmpty=async()=>{
  if(!ready||busy||!blankRows.length)return;
  if(!window.confirm('Excluir '+blankRows.length+' linha(s) sem placa, veículo e valores, inclusive fora do filtro atual? Registros preenchidos não serão afetados. Esta ação apenas arquiva as linhas vazias.'))return;
  setBusy(true);setNotice('');
  let done=0,failed=0;
  for(const r of blankRows){
   try{await archiveBlankQuotation(company,r,email);done++;}
   catch{failed++;}
   setCleanupProgress((done+failed)+' de '+blankRows.length+' verificadas');
  }
  if(draft&&blankRows.some(r=>r.id===draft.id))setDraft(null);
  setNotice(done+' linha(s) vazia(s) excluída(s) da lista.'+(failed?' '+failed+' não foram alteradas. Atualize a página e confira.':''));
  setCleanupProgress('');setBusy(false);
 };
 const filters:Array<{key:Filter;label:string;count:number}>=[
  {key:'pending',label:'Pendentes',count:counts.pending},
  {key:'requote',label:'Calçar novamente',count:counts.requote},
  {key:'invoiced',label:'Faturadas',count:counts.invoiced},
  {key:'lost',label:'Não convertidas',count:counts.lost},
  {key:'all',label:'Todas',count:counts.all}
 ];
 return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-3 text-slate-950 shadow-sm sm:p-5" aria-label="Mesa Simples de cotações">
  <header className="flex flex-wrap items-center justify-between gap-3">
   <div><p className="text-xs font-extrabold uppercase tracking-wider text-cyan-800">MOTYQ · MESA SIMPLES</p>
    <h2 className="text-xl font-black text-slate-950 sm:text-2xl">Controle de cotações</h2>
    <p className="text-sm text-slate-600">Uma linha por veículo. Preencha, salve e siga.</p></div>
   <div className="flex flex-wrap gap-2">
    <button type="button" onClick={startNew} disabled={!ready||busy} className="rounded-lg bg-cyan-800 px-4 py-2.5 text-sm font-extrabold text-white disabled:opacity-50">+ Nova cotação</button>
    {blankRows.length>0&&<button type="button" onClick={()=>{void deleteAllEmpty();}} disabled={!ready||busy} className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-sm font-bold text-rose-900 disabled:opacity-50">Limpar {blankRows.length} registro(s) vazio(s)</button>}
    <button type="button" onClick={onOpenManagement} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-800">Gestão e relatórios</button>
   </div>
  </header>
  <p role="status" className={'rounded-lg px-3 py-2 text-sm font-semibold '+(ready?'bg-emerald-50 text-emerald-950':'bg-amber-50 text-amber-950')}>
   {ready?'Carteira compartilhada · '+rows.length+' cotações':error||'Conectando à carteira compartilhada...'}
  </p>
  {cleanupProgress&&<p role="status" className="rounded-lg bg-amber-50 p-2 text-sm font-bold text-amber-950">{cleanupProgress}</p>}
  {notice&&<p role="status" className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2 text-sm font-semibold text-cyan-950">{notice}</p>}
  {draft&&<section id="motyq-mesa-simple-entry" aria-label={active?'Editar cotação':'Nova cotação'} className="space-y-3 rounded-xl border-2 border-cyan-700 bg-cyan-50 p-3 sm:p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="text-base font-black text-cyan-950">{active?'Editar cotação · '+active.plate:'Nova cotação'}</h3>
    <button type="button" className="text-sm font-bold text-cyan-900 underline" onClick={()=>{setDraft(null);setNotice('');}}>Fechar sem salvar</button>
   </div>
   <div className="grid gap-2 sm:grid-cols-4">
    <label className="text-xs font-bold">Placa<input aria-label="Placa" autoComplete="off" className={input+' mt-1 font-bold uppercase'} value={draft.plate} onChange={e=>update('plate',e.target.value)} placeholder="ABC1D23"/></label>
    <label className="text-xs font-bold sm:col-span-2">Modelo<input aria-label="Modelo" className={input+' mt-1'} value={draft.model} onChange={e=>update('model',e.target.value)} placeholder="Ex.: Toro Endurance 1.3"/></label>
    <label className="text-xs font-bold">Ano / modelo<input aria-label="Ano modelo" className={input+' mt-1'} value={draft.year} onChange={e=>update('year',e.target.value)} placeholder="2022/2023"/></label>
   </div>
   <div className="grid gap-2 sm:grid-cols-4">
    <label className="text-xs font-extrabold">Pago (R$)<input aria-label="Valor pago" type="number" min="0" step="0.01" className={input+' mt-1'} value={draft.paid||''} onChange={e=>update('paid',Number(e.target.value)||0)}/></label>
    <label className="text-xs font-extrabold">Calçado (R$)<input aria-label="Valor calçado" type="number" min="0" step="0.01" className={input+' mt-1'} value={draft.quoted||''} onChange={e=>update('quoted',Number(e.target.value)||0)}/></label>
    <label className="text-xs font-extrabold sm:col-span-2">Lojista<input aria-label="Lojista" className={input+' mt-1'} list="motyq-mesa-simple-buyers" value={draft.buyer} onChange={e=>update('buyer',e.target.value)} placeholder="Selecione ou digite"/>
     <datalist id="motyq-mesa-simple-buyers">{buyers.map(name=><option key={name} value={name}/>)}</datalist></label>
   </div>
   <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 text-sm text-slate-900">
    <span>Diferença: <strong>{money(draft.quoted-draft.paid)}</strong></span>
    <span>Margem bruta: <strong>{calc?.valid?money(calc.gross):'—'}</strong></span>
    <span>Comissão estimada: <strong>{calc?.valid?money(calc.commission):'—'}</strong></span>
    <span className="text-xs text-slate-600">Imposto calculado automaticamente; margem repasse informada separadamente.</span>
   </div>
   <div className="flex flex-wrap items-center gap-3">
    <button type="button" onClick={()=>setMore(v=>!v)} aria-expanded={more} className="text-sm font-bold text-cyan-900 underline">{more?'Ocultar campos adicionais':'Mais campos (KM, margem, situação)'}</button>
    {!active&&<button type="button" onClick={()=>setPasteOpen(v=>!v)} aria-expanded={pasteOpen} className="text-sm font-bold text-cyan-900 underline">Colar ficha do AutoAvaliar</button>}
   </div>
   {pasteOpen&&<div className="space-y-2 rounded-lg bg-white p-3">
    <label className="block text-xs font-bold">Texto copiado do AutoAvaliar<textarea aria-label="Ficha copiada do AutoAvaliar" className={input+' mt-1 min-h-24'} value={paste} onChange={e=>setPaste(e.target.value)} placeholder="Cole os dados da ficha aqui"/></label>
    <button type="button" onClick={importPaste} className="rounded-lg border border-cyan-700 px-3 py-2 text-sm font-bold text-cyan-900">Preencher campos</button>
   </div>}
   {more&&<div className="grid gap-2 rounded-lg bg-white p-3 sm:grid-cols-4">
    <label className="text-xs font-bold">Data<input aria-label="Data da cotação" type="date" className={input+' mt-1'} value={draft.date} onChange={e=>update('date',e.target.value)}/></label>
    <label className="text-xs font-bold">KM<input aria-label="Quilometragem" type="number" min="0" className={input+' mt-1'} value={draft.km||''} onChange={e=>update('km',Number(e.target.value)||0)}/></label>
    <label className="text-xs font-bold">FIPE<input aria-label="Valor FIPE" type="number" min="0" className={input+' mt-1'} value={draft.fipe||''} onChange={e=>update('fipe',Number(e.target.value)||0)}/></label>
    <label className="text-xs font-bold">Margem Repasse (manual)<input aria-label="Margem repasse" type="number" step="0.01" className={input+' mt-1'} value={draft.repasseMargin||''} onChange={e=>update('repasseMargin',Number(e.target.value)||0)}/></label>
    <label className="text-xs font-bold">Avaliador<input aria-label="Avaliador" className={input+' mt-1'} value={draft.appraiser} onChange={e=>update('appraiser',e.target.value)}/></label>
    <label className="text-xs font-bold">Empresa<input aria-label="Empresa" className={input+' mt-1'} value={draft.company} onChange={e=>update('company',e.target.value)}/></label>
    <label className="text-xs font-bold">Situação<select aria-label="Situação" className={input+' mt-1'} value={quotationSimpleStatus(draft)} onChange={e=>setStage(e.target.value)}>
      <option>Pendente</option><option>Faturado</option><option>Não convertido</option>
     </select></label>
    <label className="text-xs font-bold">Previsão de entrega<input aria-label="Previsão de entrega" className={input+' mt-1'} value={draft.delivery} onChange={e=>update('delivery',e.target.value)}/></label>
   </div>}
   <div className="flex flex-wrap items-center justify-between gap-2">
    <p className="text-xs text-cyan-950">Cálculo preservado: 1,8% sobre calçado + 3,65% sobre diferença; comissão 3% da margem bruta.</p>
    <button type="button" disabled={!ready||busy} onClick={()=>{void save();}} className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-black text-white disabled:opacity-50">{busy?'Salvando...':'Salvar e próximo →'}</button>
   </div>
  </section>}
  <div className="flex flex-wrap gap-2" role="group" aria-label="Situação das cotações">
   {filters.map(item=><button type="button" key={item.key} onClick={()=>setFilter(item.key)} aria-pressed={filter===item.key}
    className={'rounded-lg border px-3 py-2 text-xs font-extrabold '+(filter===item.key?'border-cyan-900 bg-cyan-900 text-white':'border-slate-300 bg-white text-slate-800')}>
    {item.label} <span className="ml-1 tabular-nums">{item.count}</span>
   </button>)}
  </div>
  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-label="Filtro por data da cotação">
   <div className="flex flex-wrap items-center gap-2">
    <span className="mr-1 text-xs font-extrabold text-slate-800">Data da cotação</span>
    {([
     {id:'all',title:'Todas as datas'},
     {id:'today',title:'Hoje'},
     {id:'7days',title:'7 dias'},
     {id:'30days',title:'30 dias'},
     {id:'month',title:'Este mês'}
    ] as const).map(item=><button type="button" key={item.id} onClick={()=>applyDatePreset(item.id)}
     aria-pressed={datePreset===item.id}
     className={'rounded-lg border px-2.5 py-1.5 text-xs font-bold transition '+(datePreset===item.id?
      'border-cyan-800 bg-cyan-800 text-white':'border-slate-300 bg-white text-slate-700 hover:border-cyan-500')}>
     {item.title}
    </button>)}
   </div>
   <div className="flex flex-wrap items-end gap-2">
    <label className="min-w-[135px] flex-1 text-xs font-bold text-slate-700 sm:max-w-[185px]">De
     <input type="date" aria-label="Data inicial da cotação" value={dateFrom}
      onChange={e=>{setDatePreset('custom');setDateFrom(e.target.value);}}
      className={input+' mt-1'}/>
    </label>
    <label className="min-w-[135px] flex-1 text-xs font-bold text-slate-700 sm:max-w-[185px]">Até
     <input type="date" aria-label="Data final da cotação" value={dateTo}
      onChange={e=>{setDatePreset('custom');setDateTo(e.target.value);}}
      className={input+' mt-1'}/>
    </label>
    {(dateFrom||dateTo)&&<button type="button" onClick={()=>applyDatePreset('all')}
     className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100">
     Limpar período
    </button>}
    <span className="pb-2 text-xs text-slate-500">{datePreset==='all'?'Sem limite de datas':dateRangeInvalid?
     'Corrija o período selecionado':counts.all+' cotação(ões) no período e na busca'}</span>
   </div>
   {dateRangeInvalid&&<p role="alert" className="text-xs font-bold text-rose-700">A data inicial não pode ser posterior à data final.</p>}
  </div>
  <label className="block">
   <span className="sr-only">Buscar placa, modelo ou lojista</span>
   <input aria-label="Buscar placa, modelo ou lojista" className={input} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Pesquisar placa, modelo, lojista ou avaliador..."/>
  </label>
  <div className="max-h-[min(66vh,720px)] overflow-auto rounded-xl border border-slate-200">
   <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-900"><tr>
     {['Data','Placa','Veículo','Ano/Mod','Pago','Calçado','Lojista','Margem repasse','Situação','Ação'].map(k=><th key={k} className="whitespace-nowrap border-b border-slate-300 px-3 py-3 font-black">{k}</th>)}
    </tr></thead>
    <tbody>{filtered.map((r,index)=><tr key={r.id} className={'border-b border-slate-100 '+(quotationSimpleNeedsRequote(r)?'bg-amber-50':index%2?'bg-slate-50/60':'bg-white')}>
     <td className="whitespace-nowrap px-3 py-2">{fmtDate(r.date)}</td>
     <td className="whitespace-nowrap px-3 py-2 font-black">{r.plate}</td>
     <td className="max-w-60 truncate px-3 py-2" title={r.model}>{r.model||'—'}</td>
     <td className="whitespace-nowrap px-3 py-2">{r.year||'—'}</td>
     <td className="whitespace-nowrap px-3 py-2 font-semibold">{money(r.paid)}</td>
     <td className="whitespace-nowrap px-3 py-2 font-semibold">{money(r.quoted)}</td>
     <td className="max-w-36 truncate px-3 py-2" title={r.buyer}>{r.buyer||'—'}</td>
     <td className="whitespace-nowrap px-3 py-2">{money(r.repasseMargin)}</td>
     <td className="whitespace-nowrap px-3 py-2">
      {quotationSimpleNeedsRequote(r)?<span className="rounded bg-amber-100 px-2 py-1 font-bold text-amber-950">Calçar novamente</span>:<span className={quotationSimpleStatus(r)==='Faturado'?'font-bold text-emerald-800':'text-slate-700'}>{quotationSimpleStatus(r)}</span>}
     </td>
     <td className="px-3 py-2"><div className="flex items-center gap-2">
      <button type="button" onClick={()=>startEdit(r)} disabled={busy}
       className="rounded-lg border border-cyan-700 px-3 py-1.5 font-extrabold text-cyan-900 disabled:opacity-50">Editar</button>
      {isBlankQuotation(r)&&<button type="button" aria-label={'Excluir registro vazio de '+fmtDate(r.date)} onClick={()=>{void deleteEmpty(r);}} disabled={busy||!ready}
       className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 font-extrabold text-rose-800 disabled:opacity-50">Excluir</button>}
     </div></td>
    </tr>)}</tbody>
   </table>
   {!filtered.length&&<p className="px-4 py-8 text-center text-sm text-slate-600">Nenhuma cotação corresponde aos filtros. Ajuste as datas, a busca ou selecione “Todas” nas situações.</p>}
  </div>
  <p className="text-xs text-slate-500">A regra de “Calçar novamente” segue os 10 dias da planilha. Relatórios, cadastros, importação de Excel e acompanhamentos avançados ficam em Gestão e relatórios. Nenhum registro é apagado ao trocar de visão. Exclusão de linhas vazias arquiva a informação e não elimina o histórico técnico.</p>
 </section>;
}
