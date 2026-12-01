import { collection, doc, getDocs, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { CaptureMonth, CaptureStore, validPeriod, validateStores } from './captureReport';

const months=(company:string)=>collection(db,'capture_companies',company,'months');
export async function listCaptureMonths(company:string):Promise<CaptureMonth[]>{
  const snap=await getDocs(months(company));
  return snap.docs.map(d=>({period:d.id,stores:d.data().stores as CaptureStore[],status:d.data().status as CaptureMonth['status'],revision:Number(d.data().revision)})).sort((a,b)=>b.period.localeCompare(a.period));
}
export async function writeCaptureMonth(company:string,month:CaptureMonth,action:'save'|'close'|'reopen',email:string){
  if(!company||!validPeriod(month.period))throw Error('Competência inválida.');
  validateStores(month.stores);
  if(action==='close'&&!month.stores.length)throw Error('Inclua os dados antes de fechar.');
  const ref=doc(months(company),month.period);
  await runTransaction(db,async tx=>{
    const snap=await tx.get(ref); const old=snap.data();
    if((old?.revision??0)!==month.revision)throw Error('Outra pessoa alterou o mês. Atualize a tela antes de continuar.');
    if(action==='reopen'){
      if(!old||old.status!=='closed')throw Error('Competência não está fechada.');
      tx.update(ref,{status:'open',revision:month.revision+1,updatedAt:serverTimestamp(),updatedBy:email});return;
    }
    if(old?.status==='closed')throw Error('Competência fechada.');
    tx.set(ref,{period:month.period,companyId:company,stores:month.stores,status:action==='close'?'closed':'open',revision:month.revision+1,updatedAt:serverTimestamp(),updatedBy:email});
  });
}
