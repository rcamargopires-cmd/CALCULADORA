import {collection,doc,getDocs,onSnapshot,runTransaction,serverTimestamp} from 'firebase/firestore';
import {db} from '../firebase';

export type SharedQuotation={
 id:string;date:string;plate:string;model:string;year:string;km:number;
 paid:number;quoted:number;fipe:number;buyer:string;company:string;appraiser:string;
 days:string;status:string;delivery:string;tax:number;gross:number;repasseMargin:number;
 rate:number;commission:number;invoicedAt:string;invoiced:string;
};
export type QuotationTasks=Partial<Record<'entry'|'contact'|'reassess',string>>;
export type QuotationRecord=SharedQuotation&{revision:number;checks:QuotationTasks};
export type QuotationPeriods={entry:number;contact:number;reassess:number};
export const INITIAL_PERIODS:QuotationPeriods={entry:2,contact:3,reassess:7};
const collectionFor=(company:string)=>collection(db,'capture_companies',company,'quotations');
const settingsFor=(company:string)=>doc(db,'capture_companies',company,'quotation_settings','followups');
export const quoteFingerprint=(r:SharedQuotation)=>{
 const source=[r.date,r.plate.trim().toUpperCase(),r.model.trim().toLowerCase(),r.year,r.km,r.buyer.trim().toLowerCase(),r.appraiser.trim().toLowerCase(),r.paid,r.quoted].join('|');
 let a=2166136261,b=0x811c9dc7;
 for(let i=0;i<source.length;i++){a=Math.imul(a^source.charCodeAt(i),16777619);b=Math.imul(b^source.charCodeAt(i),2246822519);}
 return 'sheet-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};
const normalize=(r:SharedQuotation):SharedQuotation=>({
 id:String(r.id||''),date:String(r.date||''),plate:String(r.plate||''),model:String(r.model||''),year:String(r.year||''),
 km:Number(r.km||0),paid:Number(r.paid||0),quoted:Number(r.quoted||0),fipe:Number(r.fipe||0),
 buyer:String(r.buyer||''),company:String(r.company||''),appraiser:String(r.appraiser||''),days:String(r.days||''),
 status:String(r.status||''),delivery:String(r.delivery||''),tax:Number(r.tax||0),gross:Number(r.gross||0),
 repasseMargin:Number(r.repasseMargin||0),rate:Number(r.rate||0),commission:Number(r.commission||0),
 invoicedAt:String(r.invoicedAt||''),invoiced:String(r.invoiced||'')
});
/** Only clearly empty drafts can be hidden from day-to-day operations.
 * We keep documents (and revision history) because Firestore intentionally denies deletes.
 * Buyer/appraiser text alone may be present on accidental placeholder rows. */
export const isBlankQuotation=(r:SharedQuotation):boolean=>
 !String(r.plate||'').trim()&&!String(r.model||'').trim()&&!String(r.year||'').trim()&&
 !String(r.delivery||'').trim()&&!String(r.invoicedAt||'').trim()&&!String(r.invoiced||'').trim()&&
 ['','Pendente'].includes(String(r.status||'').trim())&&
 [r.km,r.paid,r.quoted,r.fipe,r.tax,r.gross,r.repasseMargin,r.rate,r.commission]
  .every(n=>Number(n||0)===0);

export const quotationArchived=(r:SharedQuotation)=>String(r.status||'').trim()==='Excluído';

/** Concurrency-safe archive, not a physical delete. No actual business quotations may be archived
 * by the quick cleanup action. Existing Firestore write permission and revision guard apply. */
export async function archiveBlankQuotation(company:string,row:QuotationRecord,email:string){
 if(!isBlankQuotation(row))throw Error('Somente registros vazios, sem placa, veículo ou valores, podem ser excluídos aqui.');
 await writeQuotation(company,{...row,status:'Excluído'},email,row.revision);
}
/** Explicit, one-time company-scoped fetch for the PRIME briefing.
 * No additional realtime listener, upload, polling, or permission bypass. */
export async function readQuotationsForBriefing(company:string):Promise<QuotationRecord[]>{
 const snap=await getDocs(collectionFor(company));
 return snap.docs.map(d=>{
  const raw=d.data();
  return {...normalize(raw as SharedQuotation),id:d.id,
   revision:Number(raw.revision||0),checks:(raw.checks||{}) as QuotationTasks};
 }).filter(r=>!quotationArchived(r));
}
export function listenQuotations(company:string,received:(rows:QuotationRecord[])=>void,failed:(err:Error)=>void){
 return onSnapshot(collectionFor(company),snap=>received(snap.docs.map(d=>{
  const raw=d.data();return {...normalize(raw as SharedQuotation),id:d.id,revision:Number(raw.revision||0),checks:(raw.checks||{}) as QuotationTasks};
 }).filter(r=>!quotationArchived(r))),failed);
}
export async function writeQuotation(company:string,raw:SharedQuotation,email:string,revision?:number,checks?:QuotationTasks){
 const r=normalize(raw);
 if(!company||!email||!r.id||r.id.length>170||r.id.includes('/')||!r.date||
  [r.km,r.paid,r.quoted,r.fipe,r.tax,r.gross,r.repasseMargin,r.rate,r.commission].some(v=>!Number.isFinite(v))||
  [r.date,r.plate,r.model,r.year,r.buyer,r.company,r.appraiser,r.status,r.delivery,r.invoicedAt,r.invoiced,r.days].some(v=>v.length>300))
  throw Error('Dados da cotação inválidos. Confira os campos.');
 const ref=doc(collectionFor(company),r.id);
 await runTransaction(db,async tx=>{
  const current=await tx.get(ref);
  if(revision===undefined&&current.exists())throw Error('DUPLICATE_QUOTATION');
  if(revision!==undefined&&(!current.exists()||Number(current.data().revision)!==revision))
   throw Error('Cotação alterada por outro usuário. Atualize a tela e refaça a edição.');
  tx.set(ref,{...r,companyId:company,revision:(current.exists()?Number(current.data().revision):0)+1,
    checks:checks??(current.exists()?current.data().checks||{}:{}),updatedBy:email,updatedAt:serverTimestamp()});
 });
}
export async function updateQuotationTasks(company:string,r:QuotationRecord,email:string,checks:QuotationTasks){
 return writeQuotation(company,r,email,r.revision,checks);
}
export async function migrateQuotations(company:string,rows:SharedQuotation[],existing:QuotationRecord[],email:string,onProgress?:(done:number,total:number)=>void,localChecks?:Record<string,QuotationTasks>){
 const occupied=new Set(existing.map(r=>r.id));let imported=0,skipped=0,failed=0;
 for(const original of rows){
  const r={...original,id:original.id.startsWith('manual-')?original.id:quoteFingerprint(original)};
  if(occupied.has(r.id)){skipped++;continue;}
  try{await writeQuotation(company,r,email,undefined,localChecks?.[original.id]);occupied.add(r.id);imported++;}
  catch(e){if(e instanceof Error&&e.message==='DUPLICATE_QUOTATION'){skipped++;occupied.add(r.id);}else failed++;}
  onProgress?.(imported+skipped+failed,rows.length);
 }
 return {imported,skipped,failed};
}
export function listenQuotationPeriods(company:string,received:(periods:QuotationPeriods)=>void,failed:(err:Error)=>void){
 return onSnapshot(settingsFor(company),snap=>{
  const v=snap.data()||{};received({
   entry:Number(v.entry||INITIAL_PERIODS.entry),
   contact:Number(v.contact||INITIAL_PERIODS.contact),
   reassess:Number(v.reassess||INITIAL_PERIODS.reassess)
  });
 },failed);
}
export async function setQuotationPeriod(company:string,email:string,kind:keyof QuotationPeriods,value:number){
 if(!Number.isInteger(value)||value<1||value>365)throw Error('Prazo deve ser de 1 a 365 dias.');
 const ref=settingsFor(company);
 await runTransaction(db,async tx=>{
  const current=await tx.get(ref);
  const prior:QuotationPeriods&{revision?:number}=current.exists()?(current.data() as QuotationPeriods&{revision?:number}):INITIAL_PERIODS;
  tx.set(ref,{companyId:company,entry:Number(prior.entry),contact:Number(prior.contact),reassess:Number(prior.reassess),
    [kind]:value,revision:(Number(prior.revision)||0)+1,updatedBy:email,updatedAt:serverTimestamp()});
 });
}
