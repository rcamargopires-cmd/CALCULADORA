import React,{useEffect,useState} from 'react';
import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {BarChart3,X,Upload,Save,Lock,Plus,Printer} from 'lucide-react';
import {User} from '../types';
import {companyIdForUser} from '../services/companyService';
import {dmsPermissions} from '../services/dmsPermissions';
import {MESA_TARGET,CaptureMonth,CaptureRecord,CaptureStore,captured,conversion,hasMismatch,importCaptureWorkbook,newRecord,totals,validPeriod,validateStores,zeroStores} from '../services/captureReport';
import {listCaptureMonths,writeCaptureMonth} from '../services/captureCloud';

const int=(n:number)=>n.toLocaleString('pt-BR');
const pct=(n:number)=>(n*100).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:2})+'%';
const nowPeriod=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')};
const blank=(period:string,stores:CaptureStore[]=[]):CaptureMonth=>({period,stores,status:'open',revision:0});
const btn='rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40';
const input='w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-sm text-slate-900 disabled:bg-slate-50';
function RecordEditor({record,disabled,change}:{record:CaptureRecord;disabled:boolean;change:(r:CaptureRecord)=>void}){
  return <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
    <label className="col-span-2 md:col-span-1 text-xs text-slate-500">Nome<input className={input} disabled={disabled} value={record.name} onChange={e=>change({...record,name:e.target.value})}/></label>
    {([['a','Avaliados'],['u','Utilizados'],['c','Comprados']] as const).map(([key,label])=><label key={key} className="text-xs text-slate-500">{label}<input className={input} disabled={disabled} type="number" min="0" step="1" value={record[key]} onChange={e=>change({...record,[key]:Number(e.target.value)})}/></label>)}

  </div>;
}
export default function CaptureManagerModule({user,embedded=false,onExit,backLabel='Voltar à mesa'}:{user:User;embedded?:boolean;onExit?:()=>void;backLabel?:string}){
  const allowed=dmsPermissions(user).captureManage;
  const company=companyIdForUser(user);
  const previewMode=window.location.hostname.startsWith('dealmaster-')&&window.location.hostname.endsWith('-reinaldo-ribas-projects.vercel.app')&&new URLSearchParams(window.location.search).get('capturePreview')==='1';
  const previewKey='motyq:capture:preview:'+company+':'+user.email;
  const readMonths=async():Promise<CaptureMonth[]>=>{
    if(!previewMode)return listCaptureMonths(company);
    const raw=sessionStorage.getItem(previewKey);
    return raw?JSON.parse(raw) as CaptureMonth[]:[];
  };
  const [rankingStore,setRankingStore]=useState('');
  // Indicadores de estoque real são uma referência separada do consolidado oficial da mesa.
  // Mantidos por competência e usuário, sem alterar os totais de captação do sistema.
  const realStockKey='motyq:capture:real-stock:v1:'+company+':'+String(user.email||'').toLowerCase();
  type RealStock={evaluated:number;toEnter:number;inStock:number};
  const [realStockMonths,setRealStockMonths]=useState<Record<string,RealStock>>(()=>{
    try{return JSON.parse(localStorage.getItem(realStockKey)||'{}') as Record<string,RealStock>;}catch{return {};}
  });
  const [editingStock,setEditingStock]=useState(false);
  const [draftStock,setDraftStock]=useState<RealStock>({evaluated:2256,toEnter:124,inStock:384});
  const [rankingSeller,setRankingSeller]=useState('');
  const [open,setOpen]=useState(embedded),[months,setMonths]=useState<CaptureMonth[]>([]),[month,setMonth]=useState<CaptureMonth>(blank(nowPeriod())),[loading,setLoading]=useState(false),[dirty,setDirty]=useState(false),[message,setMessage]=useState(''),[tab,setTab]=useState<'report'|'edit'|'history'>('report'),[expanded,setExpanded]=useState<number|null>(null);
  useEffect(()=>{if(!allowed)return;const handler=()=>setOpen(true);window.addEventListener('motyq:open-capture',handler);return()=>window.removeEventListener('motyq:open-capture',handler);},[allowed]);
  useEffect(()=>{if(!open||!allowed)return;let alive=true;setLoading(true);setMessage('');setDirty(false);setMonth(blank(nowPeriod()));setMonths([]);setTab('report');readMonths().then(items=>{if(alive){setMonths(items);setMonth(items[0]||blank(nowPeriod()));}}).catch(e=>{if(alive)setMessage('Falha ao consultar: '+e.message);}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[open,allowed,company,previewMode,previewKey]);
  if(!allowed||!open)return null;
  const locked=month.status==='closed'||loading;
  const t=totals(month.stores),goal=Math.ceil(t.a*MESA_TARGET),goalRate=MESA_TARGET;
  const done=captured(t),den=Math.max(1,goal,done),buy=t.c/den*100,used=t.u/den*100,missing=Math.max(0,goal-done);
  const exampleStock:RealStock={evaluated:2256,toEnter:124,inStock:384};
  const realStock=realStockMonths[month.period]||(month.period==='2026-11'?exampleStock:undefined);
  const realStockIsReference=month.period==='2026-11'&&!realStockMonths[month.period];
  const realStockRate=realStock&&realStock.evaluated>0?(realStock.toEnter+realStock.inStock)/realStock.evaluated:null;
  const saveRealStock=()=>{
    if(![draftStock.evaluated,draftStock.toEnter,draftStock.inStock].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)){
      setMessage('Informe quantidades válidas e não negativas para Estoque Real.');return;
    }
    const updated={...realStockMonths,[month.period]:draftStock};
    try{localStorage.setItem(realStockKey,JSON.stringify(updated));setRealStockMonths(updated);setEditingStock(false);setMessage('Estoque Real salvo neste navegador para '+month.period+'.');}
    catch{setMessage('Não foi possível salvar o Estoque Real neste navegador.');}
  };
    const mismatches=month.stores.filter(hasMismatch).length;
  const prior=months.find(m=>m.period<month.period);
  const rankingStores=month.stores.map(s=>s.name).filter(Boolean).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const sellerRows=month.stores.filter(s=>!rankingStore||s.name===rankingStore).flatMap(s=>s.people.filter(p=>p.a!==0||captured(p)!==0).map(p=>({...p,store:s.name}))).sort((a,b)=>captured(b)-captured(a));
  const sellerNames=[...new Set(sellerRows.map(p=>p.name))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const filteredSellers=sellerRows.filter(p=>!rankingSeller||p.name===rankingSeller);
  const sellerChart=filteredSellers.slice(0,10).map(p=>({name:p.name,loja:p.store,avaliados:p.a,captados:captured(p),taxa:conversion(p)}));
  const rankingGroups=month.stores.filter(store=>(!rankingStore||store.name===rankingStore))
    .map(store=>({store,people:store.people.filter(p=>(p.a!==0||captured(p)!==0)&&(!rankingSeller||p.name===rankingSeller))
      .sort((a,b)=>captured(b)-captured(a)||conversion(b)-conversion(a)||a.name.localeCompare(b.name,'pt-BR'))}))
    .filter(group=>group.people.length>0)
    .sort((a,b)=>captured(b.store)-captured(a.store)||a.store.name.localeCompare(b.store.name,'pt-BR'));
  const changeStores=(stores:CaptureStore[])=>{setMonth(m=>({...m,stores}));setDirty(true);};
  const select=(p:string)=>{if(!validPeriod(p))return;if(dirty&&!window.confirm('Descartar alterações não salvas?'))return;setMonth(months.find(m=>m.period===p)||blank(p));setExpanded(null);setDirty(false);setMessage('');};
  const close=()=>{if(!loading&&(!dirty||window.confirm('Descartar alterações não salvas?'))){setOpen(false);onExit?.();}};
  const update=async(action:'save'|'close'|'reopen')=>{
    if(action==='close'&&!window.confirm('Fechar esta competência e bloquear alterações?'))return;
    if(action==='reopen'&&!window.confirm('Reabrir competência fechada?'))return;
    setLoading(true);setMessage('');
    try{
      if(previewMode){
        validateStores(month.stores);
        if(!validPeriod(month.period))throw new Error('Competência inválida.');
        if(action==='close'&&!month.stores.length)throw new Error('Informe os dados antes de fechar.');
        const existing=await readMonths(),saved=existing.find(m=>m.period===month.period);
        if(saved?.status==='closed'&&action!=='reopen')throw new Error('Competência fechada.');
        if(action==='reopen'&&user.role!=='admin')throw new Error('Somente administrador pode reabrir.');
        const nextMonth={...month,status:action==='close'?'closed':'open',revision:month.revision+1} as CaptureMonth;
        sessionStorage.setItem(previewKey,JSON.stringify([nextMonth,...existing.filter(m=>m.period!==month.period)].sort((a,b)=>b.period.localeCompare(a.period))));
      }else await writeCaptureMonth(company,month,action,user.email);
      const next=await readMonths();
      setMonths(next);setMonth(next.find(m=>m.period===month.period)||month);setDirty(false);setMessage('Competência atualizada.');
    }catch(e){setMessage(e instanceof Error?e.message:'Não foi possível salvar.');}finally{setLoading(false);}
  };
  const importFile=async(file:File)=>{setLoading(true);setMessage('');try{const stores=await importCaptureWorkbook(file);if(window.confirm('Importar '+stores.length+' unidades? Os dados em edição serão substituídos.')){changeStores(stores);setTab('report');setMessage('Importado. Confira e clique em Salvar.');}}catch(e){setMessage(e instanceof Error?e.message:'Arquivo inválido.');}finally{setLoading(false);}};
  const editStore=(i:number,s:CaptureStore)=>changeStores(month.stores.map((old,j)=>j===i?s:old));
  return <div className={(embedded?"relative min-h-screen":"fixed inset-0 z-[9999] overflow-auto")+" bg-slate-100 p-3 md:p-6 text-slate-900"} role={embedded?"region":"dialog"} aria-modal={embedded?undefined:true} aria-label="MOTYQ Capture">
    <style>{'@media print {body:has(#capture-report) > *:not(#root){display:none!important} body:has(#capture-report) #root *{visibility:hidden} body:has(#capture-report) #capture-report,body:has(#capture-report) #capture-report *{visibility:visible} body:has(#capture-report) #capture-report{position:absolute;inset:0;background:white;padding:0;overflow:visible} body:has(#capture-report) .capture-no-print{display:none!important}}'}</style>
    <main id="capture-report" className="mx-auto max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#153d4c] p-5 text-white">
        <div><div className="flex items-center gap-2 text-xs font-bold tracking-widest text-teal-200"><BarChart3 size={18}/> MOTYQ CAPTURE</div><h1 className="mt-2 text-2xl font-bold">Gestão de captação</h1><p className="text-sm text-slate-200">Competência {month.period} · {month.status==='closed'?'Fechada':'Em aberto'}</p></div>
        <button type="button" onClick={close} disabled={loading} className="capture-no-print rounded-xl border border-white/30 p-2">{embedded?<span className="text-sm font-bold">{backLabel}</span>:<X size={20}/>}</button>
      </header>
      {previewMode&&<p role="status" className="capture-no-print rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">AMBIENTE DE TESTE · Dados salvos somente nesta sessão do navegador. Nenhuma gravação no Firestore.</p>}
      <div className="capture-no-print flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-sm">
        <label className="text-xs font-bold">Competência <input className="ml-2 rounded-md border p-1" type="month" value={month.period} disabled={loading} onChange={e=>select(e.target.value)}/></label>
        <select aria-label="Histórico de meses" className={btn} value={months.some(m=>m.period===month.period)?month.period:''} disabled={loading} onChange={e=>select(e.target.value)}><option value="">Selecionar salvo</option>{months.map(m=><option key={m.period} value={m.period}>{m.period} · {m.status==='closed'?'Fechado':'Aberto'}</option>)}</select>
        <label className={btn+' cursor-pointer'}><Upload size={14} className="inline mr-1"/> Importar Excel<input className="hidden" type="file" accept=".xlsx,.xls" disabled={locked} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f&&!locked)void importFile(f);}}/></label>
        <button className={btn} disabled={locked||!!month.stores.length||!prior} onClick={()=>prior&&changeStores(zeroStores(prior.stores))}>Copiar cadastro anterior</button>
        <button className={btn} disabled={locked} onClick={()=>void update('save')}><Save size={14} className="inline mr-1"/>Salvar</button>
        <button className={btn} disabled={locked||!month.stores.length} onClick={()=>void update('close')}><Lock size={14} className="inline mr-1"/>Fechar mês</button>
        {user.role==='admin'&&month.status==='closed'&&<button className={btn} disabled={loading} onClick={()=>void update('reopen')}>Reabrir mês</button>}
        <button className={btn} onClick={()=>{setTab('report');window.setTimeout(()=>window.print(),100);}}><Printer size={14} className="inline mr-1"/>Relatório / PDF</button>
        {dirty&&<span className="text-xs font-semibold text-amber-700">Alterações não salvas</span>}
      </div>
      {message&&<p role="status" className="capture-no-print rounded-xl border bg-white p-3 text-sm">{message}</p>}
      {loading&&<p className="capture-no-print text-sm">Carregando…</p>}
      <nav className="capture-no-print flex gap-2">{(['report','edit','history'] as const).map((v,i)=><button key={v} className={btn+(tab===v?' !bg-teal-700 !text-white':'')} onClick={()=>setTab(v)}>{['Dashboard e relatório','Alimentar dados','Histórico'][i]}</button>)}</nav>
      {tab==='report'&&<>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{[['Avaliados',int(t.a)],['Comprados',int(t.c)],['Utilizados',int(t.u)],['Captados',int(captured(t))],['Captação',pct(conversion(t))]].map(([label,value])=><div key={label} className="rounded-xl border bg-white p-4"><p className="text-xs font-bold text-slate-500">{label}</p><p className="mt-2 text-2xl font-black">{value}</p></div>)}</div>
        <section className="rounded-xl border border-emerald-200 bg-white p-4" aria-label="Indicadores de estoque real">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-sm font-black uppercase tracking-wide text-[#153f51]">Estoque Real</h2>
              <p className="text-xs text-slate-500">Dados informados separadamente dos indicadores da mesa · competência {month.period}</p></div>
            {!editingStock&&<button type="button" className={btn+' capture-no-print'} onClick={()=>{setDraftStock(realStock||{evaluated:2256,toEnter:124,inStock:384});setEditingStock(true);}}>{realStockMonths[month.period]?'Editar Estoque Real':'Confirmar Estoque Real'}</button>}
          </div>
          {editingStock?<div className="capture-no-print space-y-3">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {([['evaluated','Avaliados'],['toEnter','Blá Entrar'],['inStock','VBA Estoque']] as const).map(([field,label])=><label key={field} className="text-xs font-bold text-slate-700">{label}
                <input type="number" min="0" step="1" className={input+' mt-1 w-full'} value={draftStock[field]} onChange={e=>setDraftStock(v=>({...v,[field]:Number(e.target.value)}))}/>
              </label>)}
              <div className="rounded-lg bg-emerald-50 p-2"><p className="text-xs font-bold text-slate-600">Captação</p><p className="mt-1 text-xl font-black text-emerald-800">{draftStock.evaluated>0?Math.round((draftStock.toEnter+draftStock.inStock)/draftStock.evaluated*100)+'%':'—'}</p></div>
            </div>
            <div className="flex gap-2"><button type="button" className={btn+' !bg-emerald-700 !text-white'} onClick={saveRealStock}>Salvar Estoque Real</button><button type="button" className={btn} onClick={()=>setEditingStock(false)}>Cancelar</button></div>
            <p className="text-xs text-amber-800">Os valores iniciais reproduzem a referência enviada (2.256, 124 e 384). Confirme a competência antes de salvar. Armazenamento local, não compartilhado com outros usuários.</p>
          </div>:<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {([['Avaliados',realStock?int(realStock.evaluated):'—'],['Blá Entrar',realStock?int(realStock.toEnter):'—'],['VBA Estoque',realStock?int(realStock.inStock):'—'],['Captação',realStockRate===null?'—':Math.round(realStockRate*100)+'%']] as const).map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 bg-emerald-50/30 p-3"><p className="text-xs font-bold text-slate-600">{label}</p><p className="mt-2 text-xl font-black text-slate-950">{value}</p></div>)}
          </div>}
          {realStockIsReference&&<p className="mt-2 text-xs font-semibold text-amber-800">Referência recebida para conferência. Clique em Confirmar Estoque Real para salvar os valores de novembro de 2026.</p>}
          <p className="mt-2 text-xs text-slate-500">Captação do Estoque Real = (Blá Entrar + VBA Estoque) ÷ Avaliados. Salvos neste navegador por competência.</p>
        </section>
        <section className="rounded-2xl border border-teal-100 bg-gradient-to-br from-white to-teal-50 p-6 print:bg-white">
          <div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-widest text-teal-700">Mesa de precificação</p><h2 className="mt-1 text-2xl font-black">Realizado x meta</h2><p className="text-sm text-slate-500">Comprados + utilizados · referência consolidada de 20%</p></div><span className="self-start rounded-lg bg-teal-100 px-3 py-2 text-xs font-black text-teal-800">META 20%</span></div>
          <div className="mt-6 grid items-center gap-6 md:grid-cols-[220px_1fr]">
            <div className="grid justify-items-center gap-3"><div role="img" aria-label={goal?pct(done/goal)+' da meta atingida':'Sem avaliações'} className="grid h-48 w-48 place-items-center rounded-full" style={{background:'conic-gradient(#0f9488 0% '+buy+'%,#39aee1 '+buy+'% '+(buy+used)+'%,#e2e8f0 '+(buy+used)+'% 100%)',printColorAdjust:'exact'}}><div className="grid h-36 w-36 place-content-center rounded-full bg-white text-center"><b className="text-3xl">{goal?pct(done/goal):'—'}</b><span className="text-xs text-slate-500">da meta atingida</span></div></div><p className="text-sm font-bold">{int(done)} de {int(goal)} veículos</p></div>
            <div><div className="grid grid-cols-3 gap-2">{[['Resultado',t.a?pct(conversion(t)):'—'],['Meta',pct(goalRate)],[missing?'Faltam':'Excedente',int(missing||Math.max(0,done-goal))]].map(([k,v])=><div key={k} className="rounded-xl border bg-white p-3"><p className="text-xs text-slate-500">{k}</p><b className="text-xl">{v}</b></div>)}</div>
              <div className="mt-5 flex h-6 overflow-hidden rounded-lg bg-slate-200" style={{printColorAdjust:'exact'}}><div style={{width:buy+'%',background:'#0f9488'}}/><div style={{width:used+'%',background:'#39aee1'}}/></div>
              <div className="mt-3 flex flex-wrap gap-4 text-sm"><span className="text-teal-700">● Comprados <b>{int(t.c)}</b></span><span className="text-sky-600">● Utilizados <b>{int(t.u)}</b></span><span className="text-slate-500">● Faltantes <b>{int(missing)}</b></span></div>
              <p className="mt-4 border-t pt-3 text-xs text-slate-600">Taxa exclusiva de compras: <b>{t.a?pct(t.c/t.a):'—'}</b> · {prior?'Variação em relação a '+prior.period+': '+((conversion(t)-conversion(totals(prior.stores)))*100).toFixed(2)+' p.p.':'Sem competência anterior salva.'}</p></div>
          </div>
        </section>
        {!!mismatches&&<p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{mismatches} unidade(s) com divergência entre total oficial e vendedores. O consolidado usa os totais das unidades.</p>}
        <section className="rounded-xl border bg-white p-4"><h2 className="text-lg font-bold">Ranking de unidades</h2><div className="overflow-x-auto"><table className="mt-3 w-full text-left text-sm"><thead><tr>{['Unidade','Avaliados','Utilizados','Comprados','Captados','Captação','Ref. mesa'].map(s=><th key={s} className="p-2 text-xs text-slate-500">{s}</th>)}</tr></thead><tbody>{[...month.stores].sort((a,b)=>captured(b)-captured(a)).map((s,i)=><tr className="border-t" key={i}><td className="p-2 font-semibold">{s.name} {hasMismatch(s)&&'⚠'}</td>{[s.a,s.u,s.c,captured(s)].map((v,j)=><td key={j} className="p-2">{int(v)}</td>)}<td className={'p-2 font-bold '+(conversion(s)>=MESA_TARGET?'text-teal-700':'text-amber-700')}>{pct(conversion(s))}</td><td className="p-2">{pct(MESA_TARGET)}</td></tr>)}</tbody></table></div></section>
        <section className="rounded-xl border bg-white p-4">
          <h2 className="text-lg font-bold">Ranking de vendedores</h2>
          <div className="capture-no-print mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-bold text-slate-700">Filtrar por loja
              <select aria-label="Filtrar ranking por loja" className={input+' mt-1 w-full'} value={rankingStore} onChange={e=>{setRankingStore(e.target.value);setRankingSeller('');}}>
                <option value="">Todas as lojas</option>{rankingStores.map((name,i)=><option key={i} value={name}>{name}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-700">Filtrar por vendedor
              <select aria-label="Filtrar ranking por vendedor" className={input+' mt-1 w-full'} value={sellerNames.includes(rankingSeller)?rankingSeller:''} onChange={e=>setRankingSeller(e.target.value)}>
                <option value="">Todos os vendedores</option>{sellerNames.map(name=><option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          <p className="mt-3 text-xs text-slate-600">{filteredSellers.length} vendedor(es) · {int(filteredSellers.reduce((a,p)=>a+p.a,0))} avaliações · {int(filteredSellers.reduce((a,p)=>a+captured(p),0))} captados</p>
          {!!sellerChart.length&&<div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <h3 className="text-sm font-bold text-slate-800">{rankingSeller?'Desempenho do vendedor':'Top 10 vendedores por captação'}</h3>
            <p className="mb-3 text-xs text-slate-500">Comparativo de avaliados e captados na seleção atual</p>
            <div className="h-72 w-full" role="img" aria-label="Gráfico de avaliações e captações dos vendedores filtrados">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sellerChart} margin={{top:5,right:8,bottom:65,left:0}}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false}/>
                  <XAxis dataKey="name" angle={-35} textAnchor="end" interval={0} height={80} tick={{fontSize:10}} tickFormatter={name=>String(name).length>18?String(name).slice(0,18)+'…':name}/>
                  <YAxis allowDecimals={false} tick={{fontSize:11}} width={35}/>
                  <Tooltip formatter={(value,name)=>[int(Number(value)),name]} labelFormatter={(_,payload)=>payload?.[0]?.payload?.name||''}/>
                  <Legend verticalAlign="top" height={28}/>
                  <Bar name="Avaliados" dataKey="avaliados" fill="#2563eb" radius={[4,4,0,0]}/>
                  <Bar name="Captados" dataKey="captados" fill="#0f766e" radius={[4,4,0,0]}/>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>}
          <div className="overflow-x-auto"><table className="mt-3 w-full text-left text-sm">
            <thead><tr>{['Loja / Vendedor','Avaliados','Captados','Captação'].map(label=><th key={label} className="p-2 text-xs text-slate-500">{label}</th>)}</tr></thead>
            <tbody>{rankingGroups.map(({store,people})=><React.Fragment key={store.name}>
              <tr className="border-t-2 border-slate-300 bg-slate-100">
                <th scope="rowgroup" className="p-3 text-left text-sm font-black text-[#153f51]">{store.name}</th>
                <td className="p-3 font-bold">{int(people.reduce((sum,p)=>sum+p.a,0))}</td>
                <td className="p-3 font-bold">{int(people.reduce((sum,p)=>sum+captured(p),0))}</td>
                <td className="p-3 font-bold">{pct(people.reduce((sum,p)=>sum+captured(p),0)/Math.max(1,people.reduce((sum,p)=>sum+p.a,0)))}</td>
              </tr>
              {people.map((person,index)=><tr className="border-t border-slate-100" key={person.name+'-'+index}>
                <td className="py-2 pl-6 pr-2 text-sm"><span className="mr-3 inline-block w-6 text-right font-bold text-slate-500">{index+1}º</span>{person.name}</td>
                <td className="p-2">{int(person.a)}</td>
                <td className="p-2">{int(captured(person))}</td>
                <td className="p-2">{pct(conversion(person))}</td>
              </tr>)}
            </React.Fragment>)}</tbody>
          </table>{!rankingGroups.length&&<p className="p-4 text-sm text-slate-500">Nenhum vendedor encontrado para o filtro selecionado.</p>}</div>
        </section>
      </>}
      {tab==='edit'&&<section className="space-y-3"><button className={btn} disabled={locked} onClick={()=>{changeStores([...month.stores,{...newRecord(),people:[]}]);setExpanded(month.stores.length);}}><Plus size={14} className="inline"/> Nova unidade</button>{month.stores.map((s,i)=><div key={i} className="rounded-xl border bg-white p-4"><button className="w-full text-left font-bold" onClick={()=>setExpanded(expanded===i?null:i)}>{s.name||'Nova unidade'} · {int(captured(s))} captados · {s.people.length} vendedores</button>{expanded===i&&<div className="mt-4 space-y-3"><RecordEditor record={s} disabled={locked} change={r=>editStore(i,{...r,people:s.people})}/><button className={btn} disabled={locked} onClick={()=>{if(window.confirm('Remover esta unidade?')){changeStores(month.stores.filter((_,j)=>i!==j));setExpanded(null);}}}>Excluir unidade</button><h3 className="font-bold">Vendedores</h3>{s.people.map((p,j)=><div key={j} className="rounded-lg bg-slate-50 p-2"><RecordEditor record={p} disabled={locked} change={r=>editStore(i,{...s,people:s.people.map((old,k)=>k===j?r:old)})}/><button className={btn+' mt-2'} disabled={locked} onClick={()=>editStore(i,{...s,people:s.people.filter((_,k)=>k!==j)})}>Remover vendedor</button></div>)}<button className={btn} disabled={locked} onClick={()=>editStore(i,{...s,people:[...s.people,newRecord()]})}>Adicionar vendedor</button></div>}</div>)}</section>}
      {tab==='history'&&<section className="rounded-xl border bg-white p-4"><h2 className="text-lg font-bold">Evolução mensal</h2>{months.map(m=>{const v=totals(m.stores);return <button key={m.period} className="block w-full border-t p-3 text-left" onClick={()=>{select(m.period);setTab('report');}}><span className="font-bold">{m.period}</span> · {int(v.a)} avaliações · {int(captured(v))} captados · {pct(conversion(v))}<span className="ml-2 text-xs text-slate-500">{m.status==='closed'?'Fechado':'Aberto'}</span></button>;})}</section>}
    </main>
  </div>;
}
