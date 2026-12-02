import React,{useMemo,useState} from 'react';
import * as XLSX from 'xlsx';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import type {User} from '../types';
import {companyIdForUser} from '../services/companyService';

type Quotation = {
 id:string; date:string; plate:string; model:string; year:string; km:number;
 paid:number; quoted:number; fipe:number; buyer:string; company:string; appraiser:string;
 days:string; status:string; delivery:string; tax:number; gross:number; repasseMargin:number;
 rate:number; commission:number; invoicedAt:string; invoiced:string;
};
const columns=['DATA','PLACA','MODELO','ANO/MOD','KM','VALOR PAGO','VALOR CALÇADO','FIPE','LOJISTA','EMPRESA','AVALIADOR','DIAS CALÇADOS','STATUS','Previsão de entrega','Imposto','Margem Bruta','Margem Repasse','%','Comissão','Data Faturado','Faturado'];
const number=(x:unknown):number=>{if(typeof x==='number')return Number.isFinite(x)?x:0;const s=String(x??'').trim().replace(/R\$|\s/g,'');if(!s)return 0;const normalized=s.includes(',')?s.replace(/\./g,'').replace(',','.'):s;return Number(normalized)||0;};
const asText=(x:unknown)=>String(x??'').trim();
const dateText=(x:unknown):string=>{
 if(typeof x==='number'&&x>10000&&x<100000){const d=XLSX.SSF.parse_date_code(x);if(d)return String(d.y).padStart(4,'0')+'-'+String(d.m).padStart(2,'0')+'-'+String(d.d).padStart(2,'0');}
 const s=asText(x);if(/^\d{4}-\d\d-\d\d/.test(s))return s.slice(0,10);
 if(/^\d\d\/\d\d\/\d{4}/.test(s)){const [d,m,y]=s.split('/');return y+'-'+m+'-'+d;}return s;
};
const money=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(n);
const int=(n:number)=>new Intl.NumberFormat('pt-BR').format(n);
const control='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const statusOf=(r:Quotation)=>r.invoiced.toUpperCase()==='SIM'?'Faturado':r.invoiced.toUpperCase().includes('NÃO')||r.invoiced.toUpperCase().includes('NAO')?'Não convertido':r.status||'Pendente';
const empty=():Quotation=>({id:'manual-'+Date.now()+'-'+Math.random().toString(36).slice(2),date:new Date().toISOString().slice(0,10),plate:'',model:'',year:'',km:0,paid:0,quoted:0,fipe:0,buyer:'',company:'',appraiser:'',days:'',status:'Pendente',delivery:'',tax:0,gross:0,repasseMargin:0,rate:0,commission:0,invoicedAt:'',invoiced:''});
const parse=(buffer:ArrayBuffer):Quotation[]=>{
 const book=XLSX.read(buffer,{type:'array'}),tab=book.SheetNames.find(x=>x.trim().toUpperCase()==='BD_COTAÇÕES')||book.SheetNames[0];
 if(!tab)throw Error('Não há abas no arquivo.');
 const raw=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[tab],{header:1,raw:true,defval:null});
 const head=raw.findIndex(row=>asText(row[0]).toUpperCase()==='DATA'&&asText(row[1]).toUpperCase()==='PLACA');
 if(head<0)throw Error('Cabeçalho incompatível: esperado BD_COTAÇÕES com DATA e PLACA.');
 const header=raw[head].map(x=>asText(x).toUpperCase());
 const ix=columns.map(k=>header.indexOf(k.toUpperCase()));
 if(ix.some(i=>i<0))throw Error('Colunas ausentes: '+columns.filter((_,i)=>ix[i]<0).join(', '));
 const get=(row:unknown[],i:number)=>row[ix[i]];
 return raw.slice(head+1).filter(row=>asText(get(row,1))||asText(get(row,2))).map((row,i)=>({
  id:'import-'+i+'-'+asText(get(row,1)).toUpperCase()+'-'+dateText(get(row,0)),
  date:dateText(get(row,0)),plate:asText(get(row,1)).toUpperCase(),model:asText(get(row,2)),year:asText(get(row,3)),km:number(get(row,4)),
  paid:number(get(row,5)),quoted:number(get(row,6)),fipe:number(get(row,7)),buyer:asText(get(row,8)),
  company:asText(get(row,9)),appraiser:asText(get(row,10)),days:asText(get(row,11)),status:asText(get(row,12)),
  delivery:dateText(get(row,13)),tax:number(get(row,14)),gross:number(get(row,15)),repasseMargin:number(get(row,16)),
  rate:number(get(row,17)),commission:number(get(row,18)),invoicedAt:dateText(get(row,19)),invoiced:asText(get(row,20))
 }));
};
export default function MarketIqCotacaoControl({user}:{user:User}){
 const key='motyq:cotacao-control:v1:'+companyIdForUser(user)+':'+String(user.email||'').toLowerCase();
 const [items,setItems]=useState<Quotation[]>(()=>{
  try{return JSON.parse(localStorage.getItem(key)||'[]') as Quotation[];}catch{return [];}
 });
 const [query,setQuery]=useState(''),[buyer,setBuyer]=useState(''),[stage,setStage]=useState(''),[selected,setSelected]=useState(''),[notice,setNotice]=useState('');
 const save=(next:Quotation[])=>{setItems(next);try{localStorage.setItem(key,JSON.stringify(next));setNotice('Alterações salvas neste navegador.');}catch{setNotice('Sem espaço local para salvar; exporte uma cópia CSV.');}};
 const change=(id:string,patch:Partial<Quotation>)=>save(items.map(r=>r.id===id?{...r,...patch}:r));
 const active=items.find(x=>x.id===selected);
 const buyers=useMemo(()=>[...new Set(items.map(r=>r.buyer).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR')),[items]);
 const rows=useMemo(()=>items.filter(r=>(!buyer||r.buyer===buyer)&&(!stage||statusOf(r)===stage)&&(!query||[r.plate,r.model,r.appraiser,r.company,r.buyer].join(' ').toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.date.localeCompare(a.date)),[items,buyer,stage,query]);
 const summary=useMemo(()=>({count:rows.length,invoiced:rows.filter(r=>statusOf(r)==='Faturado').length,pending:rows.filter(r=>statusOf(r)==='Pendente').length,gross:rows.reduce((a,r)=>a+r.gross,0),margin:rows.reduce((a,r)=>a+r.repasseMargin,0)}),[rows]);
 const byBuyer=useMemo(()=>Object.entries(rows.reduce<Record<string,number>>((a,r)=>{if(r.buyer)a[r.buyer]=(a[r.buyer]||0)+1;return a;},{})).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,count])=>({name,count})),[rows]);
 const upload=async(file:File|undefined)=>{
  if(!file)return;
  try{
   if(file.size>10000000)throw Error('O arquivo ultrapassa 10 MB.');
   const parsed=parse(await file.arrayBuffer());
   if(!parsed.length)throw Error('Nenhuma cotação válida encontrada.');
   if(items.length&&!window.confirm('Substituir o histórico local atual pelas '+parsed.length+' linhas desta planilha? Exporte um backup antes, se necessário.'))return;
   save(parsed);setSelected('');setNotice(parsed.length+' cotações importadas da aba BD_COTAÇÕES. Confira antes de usar.');
  }catch(e){setNotice(e instanceof Error?e.message:'Não foi possível importar.');}
 };
 const csv=()=>{
  const data=[columns, ...rows.map(r=>[r.date,r.plate,r.model,r.year,r.km,r.paid,r.quoted,r.fipe,r.buyer,r.company,r.appraiser,r.days,r.status,r.delivery,r.tax,r.gross,r.repasseMargin,r.rate,r.commission,r.invoicedAt,r.invoiced])];
  const text=data.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
  const blob=new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='motyq-controle-cotacoes.csv';a.click();URL.revokeObjectURL(url);
 };
 return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm" aria-label="Controle histórico de cotações">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="text-xl font-black text-slate-950">Controle de cotações e repasses</h2>
    <p className="mt-1 text-xs text-slate-600">Histórico da mesa, lojistas, faturamento e margens importadas.</p></div>
   <div className="flex flex-wrap gap-2">
    <label className="cursor-pointer rounded-lg bg-[#153f51] px-4 py-2 text-xs font-bold text-white">Importar Excel<input type="file" accept=".xlsx,.xls" className="sr-only" onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}}/></label>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" onClick={csv}>Exportar CSV</button>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" onClick={()=>{const r=empty();save([r,...items]);setSelected(r.id);}}>Nova cotação</button>
   </div>
  </div>
  {notice&&<p role="status" className="rounded-lg bg-cyan-50 p-3 text-sm text-cyan-900">{notice}</p>}
  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Versão piloto: dados salvos somente neste navegador e usuário. Ainda não são compartilhados automaticamente entre funcionários. Os valores fiscais e margens históricos são preservados conforme a planilha, sem recálculo automático.</p>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
   {([['Cotações',int(summary.count)],['Faturados',int(summary.invoiced)],['Pendentes',int(summary.pending)],['Margem bruta registrada',money(summary.gross)],['Margem repasse registrada',money(summary.margin)]] as const).map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-[11px] text-slate-600">{label}</p><p className="mt-1 text-lg font-black">{value}</p></div>)}
  </div>
  <div className="grid gap-2 sm:grid-cols-3">
   <input aria-label="Buscar placa, modelo ou avaliador" className={control} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar placa, modelo, avaliador..."/>
   <select aria-label="Filtrar por lojista" className={control} value={buyer} onChange={e=>setBuyer(e.target.value)}><option value="">Todos os lojistas</option>{buyers.map(b=><option key={b}>{b}</option>)}</select>
   <select aria-label="Filtrar por situação" className={control} value={stage} onChange={e=>setStage(e.target.value)}><option value="">Todas as situações</option>{['Pendente','Faturado','Não convertido'].map(s=><option key={s}>{s}</option>)}</select>
  </div>
  {!!byBuyer.length&&<div className="rounded-xl border border-slate-200 p-3"><h3 className="text-sm font-bold">Cotações por lojista (até 8)</h3><div className="mt-2 h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={byBuyer} margin={{top:8,right:8,bottom:50,left:0}}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name" angle={-30} textAnchor="end" interval={0} height={60} tick={{fontSize:10}}/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="count" name="Cotações" fill="#0f766e" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div></div>}
  <div className="max-h-96 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[980px] text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-slate-700"><tr>{['Data','Placa','Modelo','Lojista','Pago','Calçado','Margem repasse','Situação','Ação'].map(s=><th key={s} className="p-3">{s}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t"><td className="p-2">{r.date}</td><td className="p-2 font-bold">{r.plate}</td><td className="max-w-52 truncate p-2">{r.model}</td><td className="p-2">{r.buyer}</td><td className="p-2">{money(r.paid)}</td><td className="p-2">{money(r.quoted)}</td><td className="p-2">{money(r.repasseMargin)}</td><td className="p-2">{statusOf(r)}</td><td className="p-2"><button type="button" className="font-bold text-cyan-800 underline" onClick={()=>setSelected(r.id)}>Detalhes</button></td></tr>)}</tbody></table>{!rows.length&&<p className="p-4 text-sm text-slate-500">Nenhuma cotação neste filtro.</p>}</div>
  {active&&<div className="rounded-xl border-2 border-cyan-200 p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-bold">Detalhes da cotação</h3><button type="button" className="text-xs font-bold underline" onClick={()=>setSelected('')}>Fechar</button></div>
   <div className="mt-3 grid gap-3 sm:grid-cols-3">
    {([['Placa','plate'],['Modelo','model'],['Ano','year'],['Lojista','buyer'],['Empresa','company'],['Avaliador','appraiser'],['Previsão entrega','delivery'],['Data faturado','invoicedAt']] as const).map(([title,key])=><label key={key} className="text-xs font-semibold">{title}<input className={control+' mt-1'} value={active[key]} onChange={e=>change(active.id,{[key]:e.target.value})}/></label>)}
    {([['KM','km'],['Valor pago','paid'],['Valor calçado','quoted'],['FIPE','fipe'],['Imposto (planilha)','tax'],['Margem bruta (planilha)','gross'],['Margem repasse (planilha)','repasseMargin'],['Comissão (planilha)','commission']] as const).map(([title,key])=><label key={key} className="text-xs font-semibold">{title}<input type="number" className={control+' mt-1'} value={active[key]} onChange={e=>change(active.id,{[key]:Number(e.target.value)||0})}/></label>)}
    <label className="text-xs font-semibold">Situação<select className={control+' mt-1'} value={statusOf(active)} onChange={e=>{const status=e.target.value;change(active.id,{invoiced:status==='Faturado'?'SIM':status==='Não convertido'?'NÃO CONVERTIDO':'',status:status==='Pendente'?'Pendente':''});}}>{['Pendente','Faturado','Não convertido'].map(s=><option key={s}>{s}</option>)}</select></label>
   </div>
   <p className="mt-3 text-xs text-slate-600">Diferença bruta entre calçado e pago: <strong>{money(active.quoted-active.paid)}</strong>. Não confundir com margem líquida ou margem de repasse da planilha.</p>
  </div>}
 </section>;

}
