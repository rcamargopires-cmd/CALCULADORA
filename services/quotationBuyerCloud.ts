import {collection, doc, onSnapshot, runTransaction, serverTimestamp} from 'firebase/firestore';
import {db} from '../firebase';

export type QuotationBuyer={
 id:string;name:string;store:string;phone:string;city:string;interests:string;notes:string;active:boolean;
 revision?:number;
};
export const buyerNameKey=(name:string)=>name.trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
export const buyerDocumentId=(name:string)=>encodeURIComponent(buyerNameKey(name));
const registry=(company:string)=>collection(db,'capture_companies',company,'buyers');
export function watchQuotationBuyers(company:string,onData:(records:QuotationBuyer[])=>void,onError:(error:Error)=>void){
 return onSnapshot(registry(company),snap=>{
  const records=snap.docs.map(d=>{
   const x=d.data();return {id:d.id,name:String(x.name||''),store:String(x.store||''),
    phone:String(x.phone||''),city:String(x.city||''),interests:String(x.interests||''),
    notes:String(x.notes||''),active:x.active!==false,revision:Number(x.revision||0)};
  }).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  onData(records);
 },err=>onError(err));
}
export async function saveQuotationBuyer(company:string,record:QuotationBuyer,email:string,expectedRevision?:number){
 const clean={name:record.name.trim().replace(/\s+/g,' '),store:record.store.trim(),phone:record.phone.trim(),
  city:record.city.trim(),interests:record.interests.trim(),notes:record.notes.trim(),active:record.active===true};
 if(!company||!email||!clean.name||clean.name.length>120||clean.store.length>120||clean.phone.length>40||
  clean.city.length>120||clean.interests.length>200||clean.notes.length>500)throw Error('Verifique os campos do lojista.');
 const id=expectedRevision!==undefined?record.id:buyerDocumentId(clean.name);
 if(id.length>450||id.includes('/'))throw Error('Nome de lojista inválido.');
 const ref=doc(registry(company),id);
 await runTransaction(db,async tx=>{
  const old=await tx.get(ref);
  if(expectedRevision===undefined&&old.exists())throw Error('Este lojista já está cadastrado. Atualize a lista.');
  if(expectedRevision!==undefined&&(!old.exists()||Number(old.data().revision)!==expectedRevision))
   throw Error('Este lojista foi alterado por outra pessoa. Atualize a lista antes de editar.');
  tx.set(ref,{id,companyId:company,...clean,revision:(old.exists()?Number(old.data().revision||0):0)+1,
   updatedBy:email,updatedAt:serverTimestamp()});
 });
}
export async function importQuotationBuyers(company:string,local:QuotationBuyer[],remote:QuotationBuyer[],email:string){
 const existing=new Set(remote.map(r=>buyerNameKey(r.name)));
 let imported=0,skipped=0,failed=0;
 for(const record of local){
  if(!record.name.trim()||existing.has(buyerNameKey(record.name))){skipped++;continue;}
  try{await saveQuotationBuyer(company,record,email);existing.add(buyerNameKey(record.name));imported++;}
  catch(e){if(e instanceof Error&&e.message.includes('já está cadastrado'))skipped++;else failed++;}
 }
 return {imported,skipped,failed};
}
