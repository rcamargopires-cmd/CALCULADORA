import React,{useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import * as XLSX from 'xlsx';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import type {User} from '../types';
import {companyIdForUser} from '../services/companyService';
import {buyerNameKey,importQuotationBuyers,saveQuotationBuyer,watchQuotationBuyers} from '../services/quotationBuyerCloud';
import type {QuotationBuyer} from '../services/quotationBuyerCloud';
import {INITIAL_PERIODS,listenQuotations,listenQuotationPeriods,migrateQuotations,quoteFingerprint,setQuotationPeriod,updateQuotationTasks,writeQuotation} from '../services/quotationWorkspaceCloud';
import type {SharedQuotation,QuotationRecord,QuotationTasks} from '../services/quotationWorkspaceCloud';
import {getDealerCloudArchive} from '../services/marketIqDealerCloudClient';
import type {DealerStockSnapshot} from '../services/marketIqDealerRadar';
import {indexStockByPlate,normalizedPlate,isOpenQuotation} from '../services/quotationStockMatching';
import {parseExpressAutoAvaliar} from '../services/quotationExpressCapture';
import MarketIqCotacaoMesaSimples from './MarketIqCotacaoMesaSimples';
import {getAutoAvaliarCotacaoBookmarklet} from '../services/marketIqAutoAvaliarFavorite';
import type {ExpressVehicleExtract} from '../services/marketIqExpress';

type BuyerRecord=QuotationBuyer;
const freshBuyer=():BuyerRecord=>({id:'lojista-'+Date.now()+'-'+Math.random().toString(36).slice(2),name:'',store:'',phone:'',city:'',interests:'',notes:'',active:true});
const normalizeBuyer=(name:string)=>name.trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
const whatsappHref=(phone:string)=>{
 const digits=phone.replace(/\D/g,'');
 if(digits.length===10||digits.length===11)return 'https://wa.me/55'+digits;
 if((digits.length===12||digits.length===13)&&digits.startsWith('55'))return 'https://wa.me/'+digits;
 return '';
};
type Quotation=SharedQuotation;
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
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start))return null;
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
export default function MarketIqCotacaoControl({user,initialFavorite=null,focusPlate='',focusToken=0}:{user:User;initialFavorite?:ExpressVehicleExtract|null;focusPlate?:string;focusToken?:number}){
 const key='motyq:cotacao-control:v1:'+companyIdForUser(user)+':'+String(user.email||'').toLowerCase();
 const [mode,setMode]=useState<'mesa'|'gestao'>(()=>{
  try{return localStorage.getItem(key+':mode')==='gestao'?'gestao':'mesa';}catch{return 'mesa';}
 });
 useEffect(()=>{if(focusToken>0&&focusPlate)setMode('mesa');},[focusPlate,focusToken]);
 const switchMode=(next:'mesa'|'gestao')=>{
  setMode(next);
  try{localStorage.setItem(key+':mode',next);}catch{/* Storage unavailable */}
 };
 const [localBackup]=useState<Quotation[]>(()=>{
   try{const data=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(data)?data:[];}catch{return [];}
 });
 const [stockSnapshot,setStockSnapshot]=useState<DealerStockSnapshot|null>(null);
 const [priorStockSnapshot,setPriorStockSnapshot]=useState<DealerStockSnapshot|null>(null);
 const [stockState,setStockState]=useState<'loading'|'ready'|'error'>('loading');
 const [stockPublishedAt,setStockPublishedAt]=useState('');
 const stockByPlate=useMemo(()=>indexStockByPlate(stockSnapshot),[stockSnapshot]);
 const priorStockByPlate=useMemo(()=>indexStockByPlate(priorStockSnapshot),[priorStockSnapshot]);
 const newInStock=(r:Quotation)=>!!priorStockSnapshot&&!!arrivedStock(r)&&!priorStockByPlate.has(normalizedPlate(r.plate));
 const arrivedStock=(r:Quotation)=>isOpenQuotation(r)?stockByPlate.get(normalizedPlate(r.plate)):undefined;
  const [items,setItems]=useState<QuotationRecord[]>([]);
 const [quoteStatus,setQuoteStatus]=useState<'loading'|'ready'|'error'>('loading');
 const [quoteError,setQuoteError]=useState('');
 const [quoteBusy,setQuoteBusy]=useState(false);
 const [progress,setProgress]=useState('');
 const [draft,setDraft]=useState<Quotation|null>(null);
 const [expressOpen,setExpressOpen]=useState(false);
 const [expressText,setExpressText]=useState('');
 const [expressDraft,setExpressDraft]=useState<Quotation>(empty);
 const [expressEditId,setExpressEditId]=useState('');
 const [expressShortcutNotice,setExpressShortcutNotice]=useState('');
 useEffect(()=>{
  if(!initialFavorite)return;
  setExpressDraft({...empty(),
   plate:initialFavorite.plate||'',
   model:[initialFavorite.brand,initialFavorite.model].filter(Boolean).join(' ').trim().slice(0,200),
   year:[initialFavorite.yearManufacture,initialFavorite.yearModel].filter(Boolean).join('/'),
   km:initialFavorite.km??0,
   fipe:initialFavorite.fipeReference??0,
   company:initialFavorite.company||'',appraiser:initialFavorite.appraiser||''
  });
  setExpressText('');
  setExpressEditId('');
  setExpressOpen(true);
  setNotice('Avaliação recebida do AutoAvaliar. Confira placa, modelo, ano, KM e FIPE. Complete pago, calçado e lojista para salvar.');
 },[initialFavorite]);
 const copyExpressShortcut=async()=>{
  try{
   const code=getAutoAvaliarCotacaoBookmarklet(window.location.origin);
   if(!navigator.clipboard?.writeText)throw Error('Seu navegador não permitiu copiar o atalho.');
   await navigator.clipboard.writeText(code);
   setExpressShortcutNotice('Atalho copiado. No Chrome, crie um favorito chamado Enviar Cotação MOTYQ, edite o endereço desse favorito e cole o código. Depois, clique nele com a ficha aberta no AutoAvaliar.');
  }catch(error){setExpressShortcutNotice(error instanceof Error?error.message:'Não foi possível copiar o atalho.');}
 };
 const company=companyIdForUser(user);
 const email=String(user.email||'').toLowerCase();
 useEffect(()=>{
  let mounted=true;
  const refresh=async()=>{
   try{
    const archive=await getDealerCloudArchive(company);
    if(!mounted)return;
    setStockSnapshot(archive?.current||null);
    setPriorStockSnapshot(archive?.previous||null);
    setStockPublishedAt(archive?.publishedAt||'');
    setStockState('ready');
   }catch{
    if(mounted){setStockState('error');setStockSnapshot(null);setPriorStockSnapshot(null);}
   }
  };
  void refresh();
  const onFocus=()=>{if(document.visibilityState==='visible')void refresh();};
  window.addEventListener('focus',onFocus);
  return ()=>{mounted=false;window.removeEventListener('focus',onFocus);};
 },[company]);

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
 const [localChecks]=useState<Record<string,QuotationTasks>>(()=>{
   try{return JSON.parse(localStorage.getItem(followupKey)||'{}');}catch{return {};}
 });
 const [periods,setPeriods]=useState<FollowupPeriods>({...FOLLOWUP_DEFAULTS});
 const [periodStatus,setPeriodStatus]=useState<'loading'|'ready'|'error'>('loading');
 const [attentionOnly,setAttentionOnly]=useState(false);
 const [settingsOpen,setSettingsOpen]=useState(false);
 useEffect(()=>{
  setQuoteStatus('loading');
  return listenQuotations(company,rows=>{setItems(rows);setQuoteStatus('ready');setQuoteError('');},
    err=>{setQuoteStatus('error');setQuoteError((err as Error & {code?:string}).code==='permission-denied'?'Permissão CAPTURE negada no Firebase.':'Não foi possível sincronizar as cotações.');});
 },[company,email]);
 useEffect(()=>{
  setPeriodStatus('loading');
  return listenQuotationPeriods(company,v=>{setPeriods(v);setPeriodStatus('ready');},
   ()=>setPeriodStatus('error'));
 },[company,email]);
 const setPeriod=async(kind:FollowupKind,value:number)=>{
  if(periodStatus!=='ready')return;
  try{await setQuotationPeriod(company,email,kind,value);setNotice('Prazo salvo para a equipe.');}
  catch(e){setNotice(e instanceof Error?e.message:'Não foi possível atualizar o prazo.');}
 };
 const checks=Object.fromEntries(items.map(r=>[r.id,r.checks||{}])) as Record<string,QuotationTasks>;
 const setCheck=async(id:string,kind:FollowupKind,done:boolean)=>{
  if(quoteStatus!=='ready'||quoteBusy)return;
  const record=items.find(r=>r.id===id);if(!record)return;
  setQuoteBusy(true);
  try{await updateQuotationTasks(company,record,email,{...record.checks,[kind]:done?todayLocal():''});
   setNotice(done?'Ação concluída para toda a equipe.':'Ação reaberta para toda a equipe.');}
  catch(e){setNotice(e instanceof Error?e.message:'Não foi possível atualizar a pendência.');}
  finally{setQuoteBusy(false);}
 };
 const pendingQuotationMigrationCount=localBackup.filter(r=>!items.some(x=>x.id===(r.id.startsWith('manual-')?r.id:quoteFingerprint(r)))).length;
 const migrateLegacy=async()=>{
  if(quoteStatus!=='ready'||quoteBusy)return;
  if(!pendingQuotationMigrationCount){setNotice('Todos os registros deste navegador já estão compartilhados.');return;}
  if(!window.confirm('Enviar '+pendingQuotationMigrationCount+' cotação(ões) do histórico deste navegador para a carteira compartilhada? Nenhum registro existente será substituído. Backup local preservado.'))return;
  setQuoteBusy(true);setProgress('Migrando registros...');
  try{const result=await migrateQuotations(company,localBackup,items,email,(n,total)=>setProgress(n+' de '+total+' processados'),localChecks);
   setNotice(result.imported+' cotações migradas, '+result.skipped+' já existentes, '+result.failed+' falharam. Backup preservado.');}
  catch(e){setNotice(e instanceof Error?e.message:'Migração falhou. Backup preservado.');}
  finally{setQuoteBusy(false);setProgress('');}
 };
 const attentionFor=(r:Quotation):FollowupKind[]=>{
   if(['Faturado','Não convertido'].includes(statusOf(r)))return [];
   const days=daysSince(r.date);
   if(days===null||days<0)return [];
   return FOLLOWUP_KINDS.filter(kind=>days>=periods[kind]&&!checks[r.id]?.[kind]&&!(kind==='entry'&&arrivedStock(r)));
 };
  const [query,setQuery]=useState(''),[buyer,setBuyer]=useState(''),[stage,setStage]=useState(''),[selected,setSelected]=useState(''),[notice,setNotice]=useState('');
 const openQuote=(r:Quotation)=>{setNotice('');setSelected(r.id);setDraft({...r});};
 const change=(id:string,patch:Partial<Quotation>)=>{
  if(!draft||draft.id!==id)return;
  const updated={...draft,...patch};
  if(id.startsWith('manual-')&&('paid' in patch||'quoted' in patch||'repasseMargin' in patch)){
   const calc=spreadsheetCalculation(updated);
   setDraft({...updated,tax:calc.tax,gross:calc.gross,commission:calc.commission,rate:calc.rate});
  }else setDraft(updated);
 };
 const saveDraft=async()=>{
  if(!draft||quoteStatus!=='ready'||quoteBusy)return;
  const record=items.find(x=>x.id===draft.id);
  if(!record){setNotice('A cotação não está mais disponível. Atualize a tela.');return;}
  setQuoteBusy(true);
  try{await writeQuotation(company,draft,email,record.revision);
   setSelected('');setDraft(null);setNotice('Cotação salva e compartilhada com a equipe.');}
  catch(e){setNotice(e instanceof Error?e.message:'Erro ao salvar a cotação.');}
  finally{setQuoteBusy(false);}
 };
 const createQuote=async()=>{
  if(quoteStatus!=='ready'||quoteBusy)return;
  const row=empty();setQuoteBusy(true);
  try{await writeQuotation(company,row,email);openQuote(row);setNotice('Nova cotação criada no banco compartilhado. Preencha e salve os dados.');}
  catch(e){setNotice(e instanceof Error?e.message:'Erro ao criar a cotação.');}
  finally{setQuoteBusy(false);}
 };
 const applySheetCalculation=(r:Quotation)=>{
  const calc=spreadsheetCalculation(r);
  if(!calc.valid){setNotice('Informe valor pago e valor calçado maiores que zero para calcular.');return;}
  if(!window.confirm('Aplicar os cálculos no formulário? A Margem Repasse será preservada. Clique em Salvar alterações depois de conferir.'))return;
  setDraft({...r,tax:calc.tax,gross:calc.gross,commission:calc.commission,rate:calc.rate});
  setNotice('Cálculos aplicados no formulário. Confirme em Salvar alterações.');
 };
 const active=draft&&selected===draft.id?draft:items.find(x=>x.id===selected);
 const buyers=useMemo(()=>[...new Set([...items.map(r=>r.buyer),...directory.map(r=>r.name)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR')),[items,directory]);
 const rows=items.filter(r=>(!buyer||r.buyer===buyer)&&(!stage||statusOf(r)===stage)&&(!query||[r.plate,r.model,r.appraiser,r.company,r.buyer].join(' ').toLowerCase().includes(query.toLowerCase()))&&(!attentionOnly||attentionFor(r).length>0)).sort((a,b)=>attentionFor(b).length-attentionFor(a).length||b.date.localeCompare(a.date));
 const attentionRows=items.filter(r=>attentionFor(r).length>0).sort((a,b)=>b.date.localeCompare(a.date));
 const attentionCount=attentionRows.reduce((sum,r)=>sum+attentionFor(r).length,0);
 const arrivedQuotations=items.filter(r=>!!arrivedStock(r));
 const arrivedPlates=new Set(arrivedQuotations.map(r=>normalizedPlate(r.plate))).size;
 const newArrivalPlates=new Set(arrivedQuotations.filter(newInStock).map(r=>normalizedPlate(r.plate))).size;


 const summary=useMemo(()=>({count:rows.length,invoiced:rows.filter(r=>statusOf(r)==='Faturado').length,pending:rows.filter(r=>statusOf(r)==='Pendente').length,gross:rows.reduce((a,r)=>a+r.gross,0),margin:rows.reduce((a,r)=>a+r.repasseMargin,0)}),[rows]);
 const byBuyer=useMemo(()=>Object.entries(rows.reduce<Record<string,number>>((a,r)=>{if(r.buyer)a[r.buyer]=(a[r.buyer]||0)+1;return a;},{})).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,count])=>({name,count})),[rows]);
 const expressPlate=normalizedPlate(expressDraft.plate);
 const expressDuplicates=expressPlate?items.filter(r=>normalizedPlate(r.plate)===expressPlate&&r.id!==expressEditId&&isOpenQuotation(r)):[];
 const expressStock=expressPlate?stockSnapshot?.vehicles.find(v=>normalizedPlate(v.plate)===expressPlate):undefined;
 const expressCalc=spreadsheetCalculation(expressDraft);
 const applyExpressCapture=()=>{
  const captured=parseExpressAutoAvaliar(expressText);
  if(!captured.plate&&!captured.model){setNotice('Não encontrei placa nem modelo identificados. Cole os campos com seus rótulos ou preencha manualmente.');return;}
  setExpressDraft(old=>({...old,...Object.fromEntries(Object.entries(captured).filter(([,value])=>Boolean(value))),
   model:captured.model||old.model,plate:captured.plate||old.plate,
   year:captured.year||old.year,km:captured.km||old.km,
   fipe:captured.fipe||old.fipe,company:captured.company||old.company,appraiser:captured.appraiser||old.appraiser
  }));
  setExpressEditId('');
  setNotice('Dados extraídos do texto. Confira placa, modelo e ano antes de salvar.');
 };
 const loadExpressExisting=(r:QuotationRecord)=>{
  setExpressDraft({...r});setExpressEditId(r.id);
  setNotice('Cotação existente carregada. Os valores atuais foram preservados até você salvar.');
 };
 const saveExpress=async()=>{
  if(quoteStatus!=='ready'||quoteBusy)return;
  const key=normalizedPlate(expressDraft.plate);
  if(!key){setNotice('Informe uma placa brasileira válida para salvar.');return;}
  if(!expressDraft.model.trim()){setNotice('Informe ou confirme o modelo do veículo.');return;}
  if(!expressDraft.year.trim()){setNotice('Informe ou confirme o ano/modelo do veículo.');return;}
  if(!expressDraft.buyer.trim()||!Number.isFinite(expressDraft.paid)||expressDraft.paid<=0||
     !Number.isFinite(expressDraft.quoted)||expressDraft.quoted<=0){
   setNotice('Preencha os três campos: valor pago, valor calçado e lojista.');return;
  }
  if(expressDuplicates.length){setNotice('Esta placa já tem cotação aberta. Abra o registro existente antes de salvar, para evitar duplicidade.');return;}
  const existing=expressEditId?items.find(r=>r.id===expressEditId):undefined;
  if(expressEditId&&!existing){setNotice('A cotação existente foi modificada. Atualize os dados antes de salvar.');return;}
  const {tax,gross,commission,rate}=spreadsheetCalculation(expressDraft);
  const ready={...expressDraft,date:expressDraft.date||todayLocal(),plate:expressDraft.plate.trim().toUpperCase(),tax,gross,commission,rate};
  setQuoteBusy(true);
  try{
   await writeQuotation(company,ready,email,existing?.revision);
   setExpressDraft(empty());setExpressText('');setExpressEditId('');
   setNotice('Cotação salva e compartilhada. Pronto para o próximo veículo.');
  }catch(e){setNotice(e instanceof Error?e.message:'Falha ao salvar. Os dados foram mantidos para nova tentativa.');}
  finally{setQuoteBusy(false);}
 };
 const upload=async(file:File|undefined)=>{
  if(!file||quoteStatus!=='ready'||quoteBusy)return;
  try{
   if(file.size>10000000)throw Error('O arquivo ultrapassa 10 MB.');
   const parsed=parse(await file.arrayBuffer());
   if(!parsed.length)throw Error('Nenhuma cotação válida encontrada.');
   if(!window.confirm('Importar '+parsed.length+' linhas para a carteira compartilhada? Registros já existentes serão ignorados e nenhuma cotação será apagada.'))return;
   setQuoteBusy(true);setProgress('Importando cotações...');
   const result=await migrateQuotations(company,parsed,items,email,(n,total)=>setProgress(n+' de '+total+' processados'));
   setSelected('');setDraft(null);
   setNotice(result.imported+' novas cotações, '+result.skipped+' duplicadas ignoradas, '+result.failed+' falharam. Todos os dados atuais foram preservados.');
  }catch(e){setNotice(e instanceof Error?e.message:'Não foi possível importar.');}
  finally{setQuoteBusy(false);setProgress('');}
 };
 const csv=()=>{
  const data=[columns, ...rows.map(r=>[r.date,r.plate,r.model,r.year,r.km,r.paid,r.quoted,r.fipe,r.buyer,r.company,r.appraiser,r.days,r.status,r.delivery,r.tax,r.gross,r.repasseMargin,r.rate,r.commission,r.invoicedAt,r.invoiced])];
  const text=data.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
  const blob=new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='motyq-controle-cotacoes.csv';a.click();URL.revokeObjectURL(url);
 };
 if(mode==='mesa')return <MarketIqCotacaoMesaSimples
  company={company} email={email} rows={items} buyers={buyers}
  ready={quoteStatus==='ready'} error={quoteError}
  initialFavorite={initialFavorite} focusPlate={focusPlate} focusToken={focusToken} onOpenManagement={()=>switchMode('gestao')}/>;
 return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm" aria-label="Controle histórico de cotações">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="text-xl font-black text-slate-950">Controle de cotações e repasses</h2>
    <p className="mt-1 text-xs text-slate-600">Histórico da mesa, lojistas, faturamento e margens importadas.</p></div>
   <div className="flex flex-wrap gap-2">
    <button type="button" className="rounded-lg border-2 border-cyan-700 bg-cyan-50 px-3 py-2 text-xs font-extrabold text-cyan-950" onClick={()=>switchMode('mesa')}>← Voltar à Mesa Simples</button>
    <label style={{backgroundColor:'#153f51',color:'#ffffff'}} className={'rounded-lg px-4 py-2 text-xs font-bold '+(quoteBusy||quoteStatus!=='ready'?'cursor-not-allowed opacity-50':'cursor-pointer')}>Importar Excel<input disabled={quoteBusy||quoteStatus!=='ready'} type="file" accept=".xlsx,.xls" className="sr-only" onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}}/></label>
    <button type="button" className="rounded-lg border border-teal-700 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900" onClick={()=>setDirectoryOpen(v=>!v)} aria-expanded={directoryOpen}>Cadastro de Lojistas ({directory.length})</button>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" onClick={csv}>Exportar CSV</button>
    <button type="button" style={{backgroundColor:"#0f766e",color:"#ffffff"}} className="rounded-lg px-3 py-2 text-xs font-black disabled:opacity-50" disabled={quoteBusy||quoteStatus!=='ready'} onClick={()=>{setExpressOpen(v=>!v);setSelected('');setDraft(null);}}>Cotação Expressa</button>
    <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold" disabled={quoteBusy||quoteStatus!=='ready'} onClick={()=>{void createQuote();}}>Nova cotação</button>
   </div>
  </div>
  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs font-semibold text-teal-950">
   {quoteStatus==='loading'?'Conectando à carteira compartilhada...':quoteStatus==='error'?quoteError:'Carteira compartilhada ativa · '+items.length+' cotações visíveis para a equipe autorizada.'}
   {quoteStatus==='ready'&&pendingQuotationMigrationCount>0&&<button disabled={quoteBusy} className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-bold text-amber-950 disabled:opacity-50" onClick={()=>{void migrateLegacy();}}>Migrar {pendingQuotationMigrationCount} cotação(ões) deste navegador</button>}
   {progress&&<span role="status">{progress}</span>}
  </div>
  {notice&&<p role="status" className="rounded-lg bg-cyan-50 p-3 text-sm text-cyan-900">{notice}</p>}
  {expressOpen&&<section className="space-y-3 rounded-xl border-2 border-teal-400 bg-teal-50 p-4" aria-label="Cotação Expressa">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><h3 className="text-lg font-black text-teal-950">Cotação Expressa · AutoAvaliar</h3>
     <p className="text-xs text-teal-900">Um clique na avaliação do AutoAvaliar preenche o veículo; confirme e complete os três campos.</p></div>
    <button type="button" className="text-xs font-bold text-teal-900 underline" onClick={()=>setExpressOpen(false)}>Fechar</button>
   </div>
   <div className="rounded-lg border border-teal-300 bg-white p-3 text-xs text-teal-950">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div><p className="font-black">Enviar do AutoAvaliar com um clique</p><p>Configure uma vez o favorito no Chrome do analista. Na ficha aberta no AutoAvaliar, clique em “Enviar Cotação MOTYQ”. A página do MOTYQ abre com os dados para conferência. Nenhuma cotação é salva sem confirmação.</p></div>
     <button type="button" className="rounded-lg bg-teal-700 px-3 py-2 font-bold text-white" onClick={()=>{void copyExpressShortcut();}}>Copiar botão para favoritos</button>
    </div>
    {expressShortcutNotice&&<p role="status" className="mt-2 rounded bg-teal-50 p-2">{expressShortcutNotice}</p>}
   </div>
   <label className="block text-xs font-semibold text-slate-800">Alternativa: texto copiado do AutoAvaliar
    <textarea className={control+' mt-1 min-h-24'} value={expressText} onChange={e=>setExpressText(e.target.value)} placeholder={'Placa: ABC-1234\nMarca: Hyundai\nModelo: Creta Limited\nAno Fab/Mod: 2023/2024\nKM: 48000\nFIPE: R$ 110.000'}/>
   </label>
   <button type="button" className="rounded-lg bg-[#153f51] px-4 py-2 text-xs font-bold text-white" onClick={applyExpressCapture}>Preencher dados copiados</button>
   <div className="grid gap-3 rounded-lg bg-white p-3 sm:grid-cols-4">
    {([['Placa','plate'],['Modelo','model'],['Ano/modelo','year']] as const).map(([label,key])=>
     <label key={key} className="text-xs font-semibold">{label}
      <input className={control+' mt-1'} value={expressDraft[key]} onChange={e=>{setExpressDraft(p=>({...p,[key]:e.target.value}));setExpressEditId('');}}/>
     </label>)}
    <label className="text-xs font-semibold">KM <input type="number" min="0" className={control+' mt-1'} value={expressDraft.km||''} onChange={e=>setExpressDraft(p=>({...p,km:Number(e.target.value)||0}))}/></label>
    <label className="text-xs font-semibold">FIPE <input type="number" min="0" className={control+' mt-1'} value={expressDraft.fipe||''} onChange={e=>setExpressDraft(p=>({...p,fipe:Number(e.target.value)||0}))}/></label>
    <label className="text-xs font-semibold">Empresa <input className={control+' mt-1'} value={expressDraft.company} onChange={e=>setExpressDraft(p=>({...p,company:e.target.value}))}/></label>
    <label className="text-xs font-semibold">Avaliador <input className={control+' mt-1'} value={expressDraft.appraiser} onChange={e=>setExpressDraft(p=>({...p,appraiser:e.target.value}))}/></label>
   </div>
   {expressStock&&<p className="rounded-lg border border-blue-200 bg-blue-50 p-2 text-xs font-bold text-blue-950">Veículo localizado no Dealer: {expressStock.plate} · {expressStock.model} · {expressStock.store}. Confira se os dados correspondem à avaliação.</p>}
   {expressDuplicates.length>0&&<div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
    <p>Já existe cotação aberta para essa placa (inclusive equivalência antiga/Mercosul). Não será criada outra automaticamente.</p>
    <div className="mt-2 flex flex-wrap gap-2">{expressDuplicates.slice(0,5).map(r=><button type="button" key={r.id} className="rounded-lg border border-amber-600 bg-white px-3 py-2 font-bold" onClick={()=>loadExpressExisting(r)}>Carregar {r.plate} · {r.model||'veículo'} · {r.date}</button>)}</div>
   </div>}
   <div className="grid gap-3 rounded-lg border border-teal-300 bg-white p-3 sm:grid-cols-3">
    <label className="text-xs font-black">Valor pago (R$)
     <input type="number" min="0" className={control+' mt-1'} value={expressDraft.paid||''} onChange={e=>setExpressDraft(p=>({...p,paid:Number(e.target.value)||0}))}/>
    </label>
    <label className="text-xs font-black">Valor calçado (R$)
     <input type="number" min="0" className={control+' mt-1'} value={expressDraft.quoted||''} onChange={e=>setExpressDraft(p=>({...p,quoted:Number(e.target.value)||0}))}/>
    </label>
    <label className="text-xs font-black">Lojista
     <input className={control+' mt-1'} list="motyq-express-buyers" value={expressDraft.buyer} onChange={e=>setExpressDraft(p=>({...p,buyer:e.target.value}))} placeholder="Escolher ou digitar"/>
     <datalist id="motyq-express-buyers">{directory.filter(r=>r.active).map(r=><option key={r.id} value={r.name}/>)}</datalist>
    </label>
   </div>
   <div className="flex flex-wrap items-center justify-between gap-3">
    <div className="text-xs text-slate-700">Diferença simples: <strong>{money(expressDraft.quoted-expressDraft.paid)}</strong> · Margem bruta estimada: <strong>{expressCalc.valid?money(expressCalc.gross):'Preencha os valores'}</strong><p>Impostos e comissão seguem as regras atuais; margem de repasse manual preservada.</p></div>
    <button type="button" disabled={quoteBusy||quoteStatus!=='ready'||expressDuplicates.length>0} className="rounded-lg bg-emerald-700 px-5 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={()=>{void saveExpress();}}>{quoteBusy?'Salvando...':expressEditId?'Atualizar e próximo':'Salvar e próximo'}</button>
   </div>
  </section>}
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
    <p className="text-xs font-semibold text-amber-900">O cadastro de lojistas é compartilhado pelo Firebase entre usuários autorizados da empresa. Cotações e pendências também são compartilhadas. O backup anterior permanece no navegador.</p>
  </section>}
  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Cotações, lojistas, prazos e pendências agora são compartilhados no Firebase. Importe ou migre registros antigos sem sobrescrever o histórico. Valores fiscais e margens históricos permanecem preservados.</p>
  <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-3" aria-label="Entrada no estoque por placa">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><h3 className="text-base font-black text-emerald-950">Entradas identificadas no Dealer</h3>
     <p className="text-xs text-emerald-900">{stockState==='loading'?'Conferindo estoque compartilhado...':stockState==='error'?'Não foi possível confirmar o estoque neste momento.':'Conferência automática de placas das cotações abertas com o estoque publicado.'}</p></div>
    {stockState==='ready'&&<div className="rounded-lg bg-white px-4 py-2 text-center"><p className="text-xs font-bold text-slate-700">Placas localizadas</p><p className="text-2xl font-black text-emerald-900">{arrivedPlates}</p>{priorStockSnapshot&&<p className="text-xs text-emerald-800">{newArrivalPlates} nova(s) desde o estoque anterior</p>}</div>}
   </div>
   {stockState==='ready'&&arrivedQuotations.length>0&&<div className="mt-3 flex flex-wrap gap-2">
    {arrivedQuotations.slice(0,16).map(r=><button key={r.id} type="button" className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-left text-xs font-bold text-emerald-950" onClick={()=>openQuote(r)}>
     {newInStock(r)?'✅ Entrou':'✓ Consta'} · {normalizedPlate(r.plate)} · {r.model||'Veículo'} · {arrivedStock(r)?.store||'Estoque'}
    </button>)}
    {arrivedQuotations.length>16&&<span className="self-center text-xs text-emerald-900">+ {arrivedQuotations.length-16} cotações identificadas na tabela</span>}
   </div>}
   {stockState==='ready'&&<p className="mt-2 text-xs text-emerald-900">{arrivedQuotations.length?'A pendência “Verificar entrada” fica resolvida por conferência de estoque enquanto a placa permanecer na base publicada.':'Nenhuma placa de cotação aberta localizada na base publicada.'} O vínculo confirma presença no Dealer, não faturamento ou conclusão de venda.{stockPublishedAt?' Estoque publicado em '+new Date(stockPublishedAt).toLocaleString('pt-BR')+'.':''}</p>}
  </section>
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
        <input className={control+' mt-1'} min="1" max="365" step="1" type="number" value={periods[kind]} disabled={periodStatus!=='ready'} onChange={e=>{const n=Number(e.target.value);if(n>=1&&n<=365)void setPeriod(kind,n);}}/>
      </label>)}
      <p className="text-xs text-slate-600 sm:col-span-3">Prazos e conclusões ficam compartilhados no Firebase com a equipe autorizada. Não há envio automático de WhatsApp, push ou e-mail. Uma cotação faturada ou marcada como não convertida deixa de gerar avisos.</p>
    </div>}
    {attentionRows.length>0?<div className="max-h-72 space-y-2 overflow-auto">
      {attentionRows.slice(0,25).map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white p-3">
        <div className="min-w-0"><p className="text-sm font-bold text-slate-900">{r.plate||'Sem placa'} · {r.model||'Veículo sem modelo'}</p>
          <p className="text-xs text-slate-600">{r.date||'Data não informada'} · {r.buyer||'Lojista não informado'}</p>
          <p className="text-xs font-semibold text-amber-800">{attentionFor(r).map(k=>FOLLOWUP_LABELS[k]).join(' · ')}</p></div>
        <button type="button" className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-950" onClick={()=>{openQuote(r);setAttentionOnly(false);}}>Tratar pendência</button>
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
  <div className="max-h-96 overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[980px] text-left text-xs"><thead className="sticky top-0 bg-slate-100 text-slate-700"><tr>{['Data','Placa','Modelo','Lojista','Pago','Calçado','Margem repasse','Situação','Atenção','Ação'].map(s=><th key={s} className="p-3">{s}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t"><td className="p-2">{r.date}</td><td className="p-2 font-bold">{r.plate}</td><td className="max-w-52 truncate p-2">{r.model}</td><td className="p-2">{r.buyer}</td><td className="p-2">{money(r.paid)}</td><td className="p-2">{money(r.quoted)}</td><td className="p-2">{money(r.repasseMargin)}</td><td className="p-2">{arrivedStock(r)?<span className="font-bold text-emerald-800">{newInStock(r)?'✅ Entrou no estoque':'✓ Consta no estoque'} · {arrivedStock(r)?.store||'Dealer'}</span>:statusOf(r)}</td><td className="p-2">{attentionFor(r).length?<span className="rounded-md bg-amber-100 px-2 py-1 font-bold text-amber-900">{attentionFor(r).length} pendência(s)</span>:<span className="text-slate-500">—</span>}</td><td className="p-2"><button type="button" className="font-bold text-cyan-800 underline" onClick={()=>openQuote(r)}>Detalhes</button></td></tr>)}</tbody></table>{!rows.length&&<p className="p-4 text-sm text-slate-500">Nenhuma cotação neste filtro.</p>}</div>
  {active&&createPortal(<div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/65 p-2 sm:p-5">
 <div role="dialog" aria-modal="true" aria-labelledby="quotation-detail-title" className="flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cyan-200 bg-white text-slate-900 shadow-2xl">
 <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
 <div><h3 id="quotation-detail-title" className="text-lg font-bold">Detalhes da cotação</h3><p className="text-xs text-slate-600">{active.plate} · {active.model}</p></div>
 <div className="flex items-center gap-2"><button type="button" disabled={quoteBusy} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold disabled:opacity-50" onClick={()=>{setSelected('');setDraft(null);}}>Cancelar</button><button type="button" disabled={quoteBusy||quoteStatus!=='ready'} style={{backgroundColor:"#047857",color:"#ffffff"}} className="rounded-lg px-4 py-2 text-xs font-bold hover:brightness-110 disabled:opacity-50" onClick={()=>{void saveDraft();}}>{quoteBusy?'Aguarde...':'Salvar alterações'}</button></div>
 </header>
 {notice&&<p role="status" className="shrink-0 bg-cyan-50 px-4 py-2 text-sm text-cyan-900">{notice}</p>}
 <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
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
     {arrivedStock(active)&&<p className="mt-2 rounded-lg border border-emerald-300 bg-emerald-100 p-2 text-xs font-bold text-emerald-950">{newInStock(active)?'✅ Entrada nova identificada:':'✓ Consta no Dealer:'} placa {normalizedPlate(active.plate)} · {arrivedStock(active)?.store||'Unidade não informada'}. Entrada confirmada pela base publicada, sem alterar o status de faturamento.</p>}

     <p className="mb-3 text-xs text-amber-900">Marque as ações concluídas manualmente. A entrada pode ser confirmada automaticamente pela placa no estoque publicado; outras ações continuam manuais.</p>
     <div className="grid gap-2 sm:grid-cols-3">
       {FOLLOWUP_KINDS.map(kind=><label key={kind} className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-white p-3 text-sm font-semibold">
         <input type="checkbox" checked={!!checks[active.id]?.[kind]||(kind==='entry'&&!!arrivedStock(active))} disabled={quoteBusy||quoteStatus!=='ready'||(kind==='entry'&&!!arrivedStock(active))} onChange={e=>{void setCheck(active.id,kind,e.target.checked);}} />
         <span>{FOLLOWUP_LABELS[kind]}<small className="block text-xs font-normal text-slate-600">{kind==='entry'&&arrivedStock(active)?'Confirmado no estoque publicado':checks[active.id]?.[kind]?'Concluído em '+checks[active.id][kind]:'Prazo: '+periods[kind]+' dias desde a cotação'}</small></span>
       </label>)}
     </div>
     <p className="mt-3 text-xs font-semibold text-amber-900">Status de atenção: {attentionFor(active).length?attentionFor(active).length+' ação(ões) vencida(s)':'Sem pendência vencida'}</p>
   </section>
   <p className="mt-3 text-xs text-slate-600">Diferença bruta entre calçado e pago: <strong>{money(active.quoted-active.paid)}</strong>. Não confundir com margem líquida ou margem de repasse da planilha.</p>
  </div></div></div>,document.body)}
 </section>;

}
