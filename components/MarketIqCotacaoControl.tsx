import React,{useEffect,useMemo,useState} from 'react';
import * as XLSX from 'xlsx';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import type {User} from '../types';
import {companyIdForUser} from '../services/companyService';
import {buyerNameKey,importQuotationBuyers,saveQuotationBuyer,watchQuotationBuyers} from '../services/quotationBuyerCloud';
import type {QuotationBuyer} from '../services/quotationBuyerCloud';

type BuyerRecord=QuotationBuyer;
const freshBuyer=():BuyerRecord=>({id:'lojista-'+Date.now()+'-'+Math.random().toString(36).slice(2),name:'',store:'',phone:'',city:'',interests:'',notes:'',active:true});
const normalizeBuyer=(name:string)=>name.trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
const whatsappHref=(phone:string)=>{
 const digits=phone.replace(/\D/g,'');
 if(digits.length===10||digits.length===11)return 'https://wa.me/55'+digits;
 if((digits.length===12||digits.length===13)&&digits.startsWith('55'))return 'https://wa.me/'+digits;
 return '';
};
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
// Regras reproduzidas de BD_COTAÇÕES: colunas O, P, R e S.
// Margem Repasse (Q) é entrada manual na planilha, não fórmula calculada.
const spreadsheetCalculation=(r:Quotation)=>{
 const valid=r.quoted>0&&r.paid>0&&Number.isFinite(r.quoted)&&Number.isFinite(r.paid);
 const tax=valid?r.quoted*0.018+(r.quoted-r.paid)*0.0365:0;
 const gross=valid?r.quoted-r.paid-tax:0;
 const commission=valid?gross*0.03:0;
 const rate=r.quoted>0?r.repasseMargin/r.quoted:0;
 return {valid,tax,gross,commission,rate,days:daysSince(r.date)};
};
type FollowupKind='reassess'|'entry'|'contact';
type FollowupChecks=Partial<Record<FollowupKind,string>>;
type FollowupPeriods=Record<FollowupKind,number>;
const FOLLOWUP_LABELS:Record<FollowupKind,string>={reassess:'Reavaliar veículo',entry:'Verificar entrada',contact:'Contatar cliente'};
const FOLLOWUP_DEFAULTS:FollowupPeriods={reassess:7,entry:2,contact:3};
const FOLLOWUP_KINDS:FollowupKind[]=['entry','contact','reassess'];
const todayLocal=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const daysSince=(start:string)=>{
 if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(start))return null;
 const [y,m,d]=start.split('-').map(Number);
 const startTime=Date.UTC(y,m-1,d),test=new Date(startTime);
 if(test.getUTCFullYear()!==y||test.getUTCMonth()!==m-1||test.getUTCDate()!==d)return null;
 const [ty,tm,td]=todayLocal().split('-').map(Number);
 return Math.floor((Date.UTC(ty,tm-1,td)-startTime)/86400000);
};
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
 const company=companyIdForUser(user);
 const email=String(user.email||'').toLowerCase();
 const buyerKey=key+':buyers';
 // Snapshot local remains untouched until the operator explicitly migrates it.
 const [legacyBuyers]=useState<BuyerRecord[]>(()=>{
   try{const data=JSON.parse(localStorage.getItem(buyerKey)||'[]');return Array.isArray(data)?data:[];}catch{return [];}
 });
 const [directory,setDirectory]=useState<BuyerRecord[]>([]);
 const [cloudStatus,setCloudStatus]=useState<'loading'|'ready'|'error'>('loading');
 const [cloudError,setCloudError]=useState('');
 const [buyerBusy,setBuyerBusy]=useState(false);
 const [directoryOpen,setDirectoryOpen]=useState(false);
 const [buyerSearch,setBuyerSearch]=useState('');
 const [buyerForm,setBuyerForm]=useState<BuyerRecord>(freshBuyer);
 const [editingBuyer,setEditingBuyer]=useState('');
 useEffect(()=>{
   setCloudStatus('loading');setCloudError('');
   return watchQuotationBuyers(company,records=>{setDirectory(records);setCloudStatus('ready');setCloudError('');},
     err=>{setCloudStatus('error');setCloudError((err as Error & {code?:string}).code==='permission-denied'?'Acesso ao cadastro compartilhado negado. Verifique a permissão CAPTURE e as regras do Firebase.':'Falha na sincronização do cadastro compartilhado.');});
 },[company,email]);
 const saveBuyerRecord=async()=>{
   if(cloudStatus!=='ready'||buyerBusy)return;
   const cleaned={...buyerForm,name:buyerForm.name.trim().replace(/\s+/g,' '),store:buyerForm.store.trim(),phone:buyerForm.phone.trim(),city:buyerForm.city.trim(),interests:buyerForm.interests.trim(),notes:buyerForm.notes.trim()};
   if(!cleaned.name){setNotice('Informe o nome do lojista.');return;}
   if(directory.some(r=>r.id!==cleaned.id&&buyerNameKey(r.name)===buyerNameKey(cleaned.name))){
     setNotice('Já existe um lojista com esse nome. Edite o cadastro existente para evitar duplicidade.');return;
   }
   setBuyerBusy(true);
   try{
     const existing=editingBuyer?directory.find(r=>r.id===editingBuyer):undefined;
     await saveQuotationBuyer(company,cleaned,email,existing?.revision);
     setBuyerForm(freshBuyer());setEditingBuyer('');
     setNotice(existing?'Lojista atualizado para toda a equipe.':'Lojista cadastrado para toda a equipe.');
   }catch(e){setNotice(e instanceof Error?e.message:'Não foi possível salvar no banco compartilhado.');}
   finally{setBuyerBusy(false);}
 };
 const toggleBuyer=async(r:BuyerRecord)=>{
   if(cloudStatus!=='ready'||buyerBusy)return;
   setBuyerBusy(true);
   try{await saveQuotationBuyer(company,{...r,active:!r.active},email,r.revision);
     setNotice(r.active?'Lojista desativado. Histórico preservado.':'Lojista reativado.');}
   catch(e){setNotice(e instanceof Error?e.message:'Não foi possível alterar o lojista.');}
   finally{setBuyerBusy(false);}
 };
 const migrateLocalBuyers=async()=>{
   if(cloudStatus!=='ready'||buyerBusy)return;
   const pending=legacyBuyers.filter(r=>r.name.trim()&&!directory.some(x=>buyerNameKey(x.name)===buyerNameKey(r.name)));
   if(!pending.length){setNotice('Os lojistas deste navegador já estão no cadastro compartilhado.');return;}
   if(!window.confirm('Migrar '+pending.length+' lojistas deste navegador para o banco compartilhado? Cadastros existentes não serão sobrescritos.'))return;
   setBuyerBusy(true);
   try{const result=await importQuotationBuyers(company,pending,directory,email);
    setNotice(result.imported+' lojistas migrados, '+result.skipped+' já cadastrados, '+result.failed+' com erro. Backup local preservado.');}
   catch(e){setNotice(e instanceof Error?e.message:'Falha na migração. Os dados locais foram preservados.');}
   finally{setBuyerBusy(false);}
 };
 const importBuyersFromQuotes=async()=>{
   if(cloudStatus!=='ready'||buyerBusy)return;
   const names=[...new Set(items.map(r=>r.buyer.trim()).filter(Boolean))];
   const extra=names.filter(name=>!directory.some(r=>buyerNameKey(r.name)===buyerNameKey(name)));
   if(!extra.length){setNotice('Todos os lojistas presentes nas cotações já estão cadastrados.');return;}
   if(!window.confirm('Cadastrar '+extra.length+' lojistas a partir dos nomes do histórico? Telefones e outros dados permanecerão em branco.'))return;
   setBuyerBusy(true);
   try{const result=await importQuotationBuyers(company,extra.map(name=>({...freshBuyer(),name})),directory,email);
     setNotice(result.imported+' lojistas cadastrados, '+result.skipped+' já existentes, '+result.failed+' com erro.');}
   catch(e){setNotice(e instanceof Error?e.message:'Falha na importação dos nomes.');}
   finally{setBuyerBusy(false);}
 };
 const directoryMatches=directory.filter(r=>[r.name,r.store,r.city,r.phone,r.interests].join(' ').toLocaleLowerCase('pt-BR').includes(buyerSearch.toLocaleLowerCase('pt-BR'))).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
 const legacyPendingCount=legacyBuyers.filter(r=>r.name.trim()&&!directory.some(x=>buyerNameKey(x.name)===buyerNameKey(r.name))).length;
 const followupKey=key+':followups';
 const settingsKey=key+':followup-settings';
 const [periods,setPeriods]=useState<FollowupPeriods>(()=>{
   try{const v=JSON.parse(localStorage.getItem(settingsKey)||'{}');return {...FOLLOWUP_DEFAULTS,...v};}
   catch{return {...FOLLOWUP_DEFAULTS};}
 });
 const [checks,setChecks]=useState<Record<string,FollowupChecks>>(()=>{
   try{return JSON.parse(localStorage.getItem(followupKey)||'{}') as Record<string,FollowupChecks>;}
   catch{return {};}
 });
 const [attentionOnly,setAttentionOnly]=useState(false);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const setPeriod=(kind:FollowupKind,value:number)=>{
   if(!Number.isSafeInteger(value)||value<1||value>365){setNotice('Escolha um prazo inteiro entre 1 e 365 dias.');return;}
   const next={...periods,[kind]:value};setPeriods(next);
   try{localStorage.setItem(settingsKey,JSON.stringify(next));setNotice('Prazos de acompanhamento salvos neste navegador.');}
   catch{setNotice('Não foi possível salvar os prazos neste navegador.');}
 };
 const setCheck=(id:string,kind:FollowupKind,done:boolean)=>{
   const next={...checks,[id]:{...checks[id],[kind]:done?todayLocal():''}};
   try{localStorage.setItem(followupKey,JSON.stringify(next));setChecks(next);setNotice(done?'Ação concluída e registrada.':'Ação reaberta.');}
   catch{setNotice('Não foi possível salvar a conclusão da ação.');}
 };
 const attentionFor=(r:Quotation):FollowupKind[]=>{
   if(['Faturado','Não convertido'].includes(statusOf(r)))return [];
   const days=daysSince(r.date);
   if(days===null||days<0)return [];
   return FOLLOWUP_KINDS.filter(kind=>days>=periods[kind]&&!checks[r.id]?.[kind]);
 };
  const [query,setQuery]=useState(''),[buyer,setBuyer]=useState(''),[stage,setStage]=useState(''),[selected,setSelected]=useState(''),[notice,setNotice]=useState('');
 const save=(next:Quotation[])=>{setItems(next);try{localStorage.setItem(key,JSON.stringify(next));setNotice('Alterações salvas neste navegador.');}catch{setNotice('Sem espaço local para salvar; exporte uma cópia CSV.');}};
 const change=(id:string,patch:Partial<Quotation>)=>save(items.map(r=>{
   if(r.id!==id)return r;
   const updated={...r,...patch};
   // Somente novas cotações digitadas aqui recebem cálculo automático.
   // Linhas importadas nunca são recalculadas implicitamente.
   if(r.id.startsWith('manual-')&&('paid' in patch||'quoted' in patch||'repasseMargin' in patch)){
     const calc=spreadsheetCalculation(updated);
     return {...updated,tax:calc.tax,gross:calc.gross,commission:calc.commission,rate:calc.rate};
   }
   return updated;
 }));
 const applySheetCalculation=(r:Quotation)=>{
   const calc=spreadsheetCalculation(r);
   if(!calc.valid){setNotice('Informe valor pago e valor calçado maiores que zero para calcular.');return;}
   if(!window.confirm('Aplicar imposto, margem bruta, comissão e percentual usando a matemática da planilha? O valor da Margem Repasse será preservado.'))return;
   save(items.map(item=>item.id===r.id?{...item,tax:calc.tax,gross:calc.gross,commission:calc.commission,rate:calc.rate}:item));
   setNotice('Cálculos aplicados segundo BD_COTAÇÕES. Margem Repasse preservada.');
 };
 const active=items.find(x=>x.id===selected);
 const buyers=useMemo(()=>[...new Set([...items.map(r=>r.buyer),...directory.map(r=>r.name)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR')),[items,directory]);
 const rows=items.filter(r=>(!buyer||r.buyer===buyer)&&(!stage||statusOf(r)===stage)&&(!query||[r.plate,r.model,r.appraiser,r.company,r.buyer].join(' ').toLowerCase().includes(query.toLowerCase()))&&(!attentionOnly||attentionFor(r).length>0)).sort((a,b)=>attentionFor(b).length-attentionFor(a).length||b.date.localeCompare(a.date));
 const attentionRows=items.filter(r=>attentionFor(r).length>0).sort((a,b)=>b.date.localeCompare(a.date));
 const attentionCount=attentionRows.reduce((sum,r)=>sum+attentionFor(r).length,0);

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
    <button type="button" className="rounded-lg border border-teal-700 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900" onClick={()=>setDirectoryOpen(v=>!v)} aria-expanded={directoryOpen}>Cadastro de Lojistas ({directory.length})</button>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" onClick={csv}>Exportar CSV</button>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" onClick={()=>{const r=empty();save([r,...items]);setSelected(r.id);}}>Nova cotação</button>
   </div>
  </div>
  {notice&&<p role="status" className="rounded-lg bg-cyan-50 p-3 text-sm text-cyan-900">{notice}</p>}
  {directoryOpen&&<section className="space-y-3 rounded-xl border-2 border-teal-200 bg-teal-50/50 p-4" aria-label="Cadastro de lojistas">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-lg font-black text-teal-950">Cadastro de Lojistas</h3><p className="text-xs text-slate-600">Dados de contato, interesse de compra e seleção direta nas cotações.</p></div>
      <button type="button" disabled={cloudStatus!=='ready'||buyerBusy} className="rounded-lg border border-teal-300 bg-white px-3 py-2 text-xs font-bold text-teal-900 disabled:opacity-50" onClick={()=>{void importBuyersFromQuotes();}}>Cadastrar nomes do histórico</button>
    </div>
    <div className="rounded-lg border border-teal-200 bg-white p-3 text-xs font-semibold">
      {cloudStatus==='loading'?'Conectando ao cadastro compartilhado...':cloudStatus==='error'?cloudError:'Cadastro compartilhado ativo · '+directory.length+' lojista(s) visíveis para a equipe autorizada.'}
      {legacyPendingCount>0&&cloudStatus==='ready'&&<button type="button" disabled={buyerBusy} onClick={()=>{void migrateLocalBuyers();}} className="ml-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-bold text-amber-900 disabled:opacity-50">Migrar {legacyPendingCount} cadastro(s) deste navegador</button>}
    </div>
    <div className="grid gap-3 rounded-xl border bg-white p-3 sm:grid-cols-2 lg:grid-cols-3">
      {([['name','Nome do lojista *'],['store','Loja / empresa'],['phone','WhatsApp / telefone'],['city','Cidade'],['interests','Modelos / veículos de interesse'],['notes','Observações']] as const).map(([field,label])=><label key={field} className="text-xs font-bold text-slate-700">{label}
        <input className={control+' mt-1'} value={buyerForm[field]} maxLength={field==='notes'?500:field==='interests'?200:120} onChange={e=>setBuyerForm(b=>({...b,[field]:e.target.value}))}/>
      </label>)}
      <label className="flex items-center gap-2 text-xs font-bold text-slate-700"><input type="checkbox" checked={buyerForm.active} onChange={e=>setBuyerForm(b=>({...b,active:e.target.checked}))}/> Lojista ativo</label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
        <button type="button" disabled={cloudStatus!=='ready'||buyerBusy} className="rounded-lg bg-[#153f51] px-4 py-2 text-xs font-bold text-white disabled:opacity-50" onClick={()=>{void saveBuyerRecord();}}>{editingBuyer?'Salvar alterações':'Cadastrar lojista'}</button>
        {editingBuyer&&<button type="button" className="rounded-lg border px-3 py-2 text-xs font-bold" onClick={()=>{setBuyerForm(freshBuyer());setEditingBuyer('');}}>Cancelar edição</button>}
      </div>
    </div>
    <input className={control} aria-label="Pesquisar lojistas cadastrados" placeholder="Pesquisar lojista, loja, telefone, cidade, interesses..." value={buyerSearch} onChange={e=>setBuyerSearch(e.target.value)}/>
    <div className="max-h-80 space-y-2 overflow-auto">
      {directoryMatches.map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-3">
        <div className="min-w-0"><p className="text-sm font-bold">{r.name}{!r.active&&<span className="ml-2 text-xs text-slate-500">(inativo)</span>}</p>
          <p className="text-xs text-slate-600">{[r.store,r.city,r.phone].filter(Boolean).join(' · ')||'Contato não preenchido'}</p>
          {r.interests&&<p className="text-xs text-slate-600">Interesses: {r.interests}</p>}
          {r.notes&&<p className="text-xs text-slate-500">Observações: {r.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {whatsappHref(r.phone)&&<a href={whatsappHref(r.phone)} target="_blank" rel="noreferrer" className="rounded-lg border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-800">WhatsApp</a>}
          <button type="button" className="rounded-lg border px-3 py-2 text-xs font-bold" onClick={()=>{setEditingBuyer(r.id);setBuyerForm({...r});}}>Editar</button>
          <button type="button" disabled={cloudStatus!=='ready'||buyerBusy} className="rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50" onClick={()=>{void toggleBuyer(r);}}>{r.active?'Desativar':'Reativar'}</button>
        </div>
      </div>)}
      {!directoryMatches.length&&<p className="rounded-lg border bg-white p-3 text-sm text-slate-600">Nenhum lojista cadastrado neste filtro.</p>}
    </div>
    <p className="text-xs font-semibold text-amber-900">O cadastro de lojistas é compartilhado pelo Firebase entre usuários autorizados da empresa. Cotações e pendências ainda são locais. O backup anterior do cadastro permanece no navegador até migração confirmada.</p>
  </section>}
  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Cotações, cálculos salvos e pendências continuam locais neste navegador. Somente o Cadastro de Lojistas é compartilhado no Firebase. Valores fiscais e margens históricos permanecem preservados.</p>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
   {([['Cotações',int(summary.count)],['Faturados',int(summary.invoiced)],['Pendentes',int(summary.pending)],['Margem bruta registrada',money(summary.gross)],['Margem repasse registrada',money(summary.margin)]] as const).map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-[11px] text-slate-600">{label}</p><p className="mt-1 text-lg font-black">{value}</p></div>)}
  </div>
  <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3" aria-label="Atenção e acompanhamento de cotações">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-base font-black text-amber-950">Atenção · Acompanhamento da mesa</h3>
        <p className="text-xs text-amber-900">Prazos contados da data de cotação. Alertas aparecem nesta tela quando você a abre.</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={control+' !w-auto !border-amber-300 !font-bold'} onClick={()=>setAttentionOnly(v=>!v)} aria-pressed={attentionOnly}>{attentionOnly?'Exibir todos':'Filtrar atenção'}</button>
        <button type="button" className={control+' !w-auto !border-amber-300 !font-bold'} onClick={()=>setSettingsOpen(v=>!v)} aria-expanded={settingsOpen}>Configurar prazos</button>
      </div>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([['Veículos em atenção',attentionRows.length],['Ações vencidas',attentionCount],['Reavaliar',items.filter(r=>attentionFor(r).includes('reassess')).length],['Verificar entrada',items.filter(r=>attentionFor(r).includes('entry')).length]] as const).map(([label,value])=><div key={label} className="rounded-lg border border-amber-200 bg-white p-3"><p className="text-xs text-slate-600">{label}</p><p className="text-2xl font-black text-amber-900">{int(value)}</p></div>)}
    </div>
    {settingsOpen&&<div className="grid gap-3 rounded-lg border bg-white p-3 sm:grid-cols-3">
      {FOLLOWUP_KINDS.map(kind=><label key={kind} className="text-xs font-bold text-slate-700">{FOLLOWUP_LABELS[kind]} · após X dias
        <input className={control+' mt-1'} min="1" max="365" step="1" type="number" value={periods[kind]} onChange={e=>{const n=Number(e.target.value);if(n>=1&&n<=365)setPeriod(kind,n);}}/>
      </label>)}
      <p className="text-xs text-slate-600 sm:col-span-3">Os prazos e as ações concluídas ficam salvos apenas neste navegador e usuário. Não há envio automático de WhatsApp, push ou e-mail. Uma cotação faturada ou marcada como não convertida deixa de gerar avisos.</p>
    </div>}
    {attentionRows.length>0?<div className="max-h-72 space-y-2 overflow-auto">
      {attentionRows.slice(0,25).map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white p-3">
        <div className="min-w-0"><p className="text-sm font-bold text-slate-900">{r.plate||'Sem placa'} · {r.model||'Veículo sem modelo'}</p>
          <p className="text-xs text-slate-600">{r.date||'Data não informada'} · {r.buyer||'Lojista não informado'}</p>
          <p className="text-xs font-semibold text-amber-800">{attentionFor(r).map(k=>FOLLOWUP_LABELS[k]).join(' · ')}</p></div>
        <button type="button" className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-950" onClick={()=>{setSelected(r.id);setAttentionOnly(false);}}>Tratar pendência</button>
      </div>)}
      {attentionRows.length>25&&<p className="text-xs text-amber-900">Exibindo 25 de {attentionRows.length} veículos. Use “Filtrar atenção” para ver todos na tabela.</p>}
    </div>:<p className="rounded-lg border border-emerald-200 bg-white p-3 text-sm font-semibold text-emerald-800">Nenhuma pendência vencida entre as cotações com data válida e status pendente.</p>}
  </section>
  <div className="grid gap-2 sm:grid-cols-3">
   <input aria-label="Buscar placa, modelo ou avaliador" className={control} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar placa, modelo, avaliador..."/>
   <select aria-label="Filtrar por lojista" className={control} value={buyer} onChange={e=>setBuyer(e.target.value)}><option value="">Todos os lojistas</option>{buyers.map(b=><option key={b}>{b}</option>)}</select>
   <select aria-label="Filtrar por situação" className={control} value={stage} onChange={e=>setStage(e.target.value)}><option value="">Todas as situações</option>{['Pendente','Faturado','Não convertido'].map(s=><option key={s}>{s}</option>)}</select>
  </div>
  {!!byBuyer.length&&<div className="rounded-xl border border-slate-200 p-3"><h3 className="text-sm font-bold">Cotações por lojista (até 8)</h3><div className="mt-2 h-56"><ResponsiveContainer width="100%" height="100%"><BarChart data={byBuyer} margin={{top:8,right:8,bottom:50,left:0}}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="name" angle={-30} textAnchor="end" interval={0} height={60} tick={{fontSize:10}}/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="count" name="Cotações" fill="#0f766e" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div></div>}
  <div className="max-h-96 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[980px] text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-slate-700"><tr>{['Data','Placa','Modelo','Lojista','Pago','Calçado','Margem repasse','Situação','Atenção','Ação'].map(s=><th key={s} className="p-3">{s}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t"><td className="p-2">{r.date}</td><td className="p-2 font-bold">{r.plate}</td><td className="max-w-52 truncate p-2">{r.model}</td><td className="p-2">{r.buyer}</td><td className="p-2">{money(r.paid)}</td><td className="p-2">{money(r.quoted)}</td><td className="p-2">{money(r.repasseMargin)}</td><td className="p-2">{statusOf(r)}</td><td className="p-2">{attentionFor(r).length?<span className="rounded-md bg-amber-100 px-2 py-1 font-bold text-amber-900">{attentionFor(r).length} pendência(s)</span>:<span className="text-slate-500">—</span>}</td><td className="p-2"><button type="button" className="font-bold text-cyan-800 underline" onClick={()=>setSelected(r.id)}>Detalhes</button></td></tr>)}</tbody></table>{!rows.length&&<p className="p-4 text-sm text-slate-500">Nenhuma cotação neste filtro.</p>}</div>
  {active&&<div className="rounded-xl border-2 border-cyan-200 p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-bold">Detalhes da cotação</h3><button type="button" className="text-xs font-bold underline" onClick={()=>setSelected('')}>Fechar</button></div>
   <section className="mt-3 rounded-xl border border-cyan-200 bg-cyan-50 p-3">
     <div className="flex flex-wrap items-center justify-between gap-2">
       <div><h4 className="text-sm font-black text-cyan-950">Cálculo automático · matemática da planilha</h4>
         <p className="text-xs text-cyan-900">1,8% sobre calçado + 3,65% sobre diferença · comissão 3% da margem bruta</p></div>
       <button type="button" className="rounded-lg border border-cyan-700 bg-white px-3 py-2 text-xs font-bold text-cyan-900" onClick={()=>applySheetCalculation(active)}>Aplicar cálculos</button>
     </div>
     {spreadsheetCalculation(active).valid?<div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
       {([['Imposto estimado',money(spreadsheetCalculation(active).tax)],['Margem bruta estimada',money(spreadsheetCalculation(active).gross)],['Comissão estimada',money(spreadsheetCalculation(active).commission)],['% sobre margem repasse',(spreadsheetCalculation(active).rate*100).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%']] as const).map(([label,value])=><div key={label} className="rounded-lg bg-white p-2"><p className="text-xs text-slate-600">{label}</p><p className="text-base font-black text-slate-900">{value}</p></div>)}
     </div>:<p className="mt-2 text-xs font-semibold text-amber-900">Informe valor pago e calçado para visualizar os cálculos.</p>}
     <p className="mt-2 text-xs text-cyan-900">{active.id.startsWith('manual-')?'Para novas cotações, imposto, margem bruta, percentual e comissão são atualizados ao alterar os valores.':'Valores importados não são sobrescritos automaticamente. Clique em Aplicar cálculos somente após conferência.'}</p>
     <p className="mt-1 text-xs text-slate-600">A Margem Repasse não é calculada automaticamente porque a coluna correspondente na planilha é informada manualmente. O percentual é derivado dela. Imposto aqui é uma reprodução operacional da planilha, não uma validação fiscal.</p>
     <p className="mt-1 text-xs text-slate-600">Dias desde a cotação: <strong>{spreadsheetCalculation(active).days===null?'Data não reconhecida':spreadsheetCalculation(active).days+' dia(s)'}</strong> · Regra histórica: {spreadsheetCalculation(active).days===null?'Indisponível':spreadsheetCalculation(active).days>=10?'Calçar novamente':'No prazo'} (apenas referência; confira o status de faturamento)</p>
   </section>
   <div className="mt-3 grid gap-3 sm:grid-cols-3">
    <label className="text-xs font-semibold">Lojista cadastrado
      <select className={control+' mt-1'} value={directory.some(r=>r.name===active.buyer)?active.buyer:''} onChange={e=>{if(e.target.value)change(active.id,{buyer:e.target.value});}}>
        <option value="">Selecione um lojista</option>
        {directory.filter(r=>r.active||r.name===active.buyer).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(r=><option key={r.id} value={r.name}>{r.name}{r.store?' · '+r.store:''}</option>)}
      </select>
      <span className="mt-1 block font-normal text-slate-500">Também é possível digitar um nome manualmente no campo abaixo.</span>
    </label>
    {([['Placa','plate'],['Modelo','model'],['Ano','year'],['Lojista','buyer'],['Empresa','company'],['Avaliador','appraiser'],['Previsão entrega','delivery'],['Data faturado','invoicedAt']] as const).map(([title,key])=><label key={key} className="text-xs font-semibold">{title}<input className={control+' mt-1'} value={active[key]} onChange={e=>change(active.id,{[key]:e.target.value})}/></label>)}
    {([['KM','km'],['Valor pago','paid'],['Valor calçado','quoted'],['FIPE','fipe'],['Imposto (planilha)','tax'],['Margem bruta (planilha)','gross'],['Margem repasse (planilha)','repasseMargin'],['Comissão (planilha)','commission']] as const).map(([title,key])=><label key={key} className="text-xs font-semibold">{title}<input type="number" className={control+' mt-1'} value={active[key]} onChange={e=>change(active.id,{[key]:Number(e.target.value)||0})}/></label>)}
    <label className="text-xs font-semibold">Situação<select className={control+' mt-1'} value={statusOf(active)} onChange={e=>{const status=e.target.value;change(active.id,{invoiced:status==='Faturado'?'SIM':status==='Não convertido'?'NÃO CONVERTIDO':'',status:status==='Pendente'?'Pendente':''});}}>{['Pendente','Faturado','Não convertido'].map(s=><option key={s}>{s}</option>)}</select></label>
   </div>
   {directory.some(r=>normalizeBuyer(r.name)===normalizeBuyer(active.buyer))&&<div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
      <span className="font-bold">Lojista:</span>
      <span>{directory.find(r=>normalizeBuyer(r.name)===normalizeBuyer(active.buyer))?.store||active.buyer}</span>
      <span>{directory.find(r=>normalizeBuyer(r.name)===normalizeBuyer(active.buyer))?.phone||'Telefone não informado'}</span>
      {whatsappHref(directory.find(r=>normalizeBuyer(r.name)===normalizeBuyer(active.buyer))?.phone||'')&&<a className="font-bold text-emerald-800 underline" target="_blank" rel="noreferrer" href={whatsappHref(directory.find(r=>normalizeBuyer(r.name)===normalizeBuyer(active.buyer))?.phone||'')}>Abrir WhatsApp</a>}
    </div>}
   <section className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
     <h4 className="font-bold text-amber-950">Acompanhamento deste veículo</h4>
     <p className="mb-3 text-xs text-amber-900">Marque as ações concluídas manualmente. Para registrar novas pendências, desmarque a ação.</p>
     <div className="grid gap-2 sm:grid-cols-3">
       {FOLLOWUP_KINDS.map(kind=><label key={kind} className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-white p-3 text-sm font-semibold">
         <input type="checkbox" checked={!!checks[active.id]?.[kind]} onChange={e=>setCheck(active.id,kind,e.target.checked)} />
         <span>{FOLLOWUP_LABELS[kind]}<small className="block text-xs font-normal text-slate-600">{checks[active.id]?.[kind]?'Concluído em '+checks[active.id][kind]:'Prazo: '+periods[kind]+' dias desde a cotação'}</small></span>
       </label>)}
     </div>
     <p className="mt-3 text-xs font-semibold text-amber-900">Status de atenção: {attentionFor(active).length?attentionFor(active).length+' ação(ões) vencida(s)':'Sem pendência vencida'}</p>
   </section>
   <p className="mt-3 text-xs text-slate-600">Diferença bruta entre calçado e pago: <strong>{money(active.quoted-active.paid)}</strong>. Não confundir com margem líquida ou margem de repasse da planilha.</p>
  </div>}
 </section>;

}
