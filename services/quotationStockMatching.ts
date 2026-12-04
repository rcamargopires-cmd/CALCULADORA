import {getDocs,collection} from 'firebase/firestore';
import {db} from '../firebase';
import type {DealerStockSnapshot,DealerStockVehicle} from './marketIqDealerRadar';
import type {SharedQuotation} from './quotationWorkspaceCloud';

// Use a Mercosul plate as the comparison key for both historical formats.
// Old plate digit 5 maps 0=A, 1=B, ..., 9=J. Keep originals untouched in records.
export const normalizedPlate=(value:string)=>{
 const plate=String(value||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(/^[A-Z]{3}[0-9]{4}$/.test(plate)){
  return plate.slice(0,4)+String.fromCharCode(65+Number(plate[4]))+plate.slice(5);
 }
 return /^[A-Z]{3}[0-9][A-J][0-9]{2}$/.test(plate)?plate:'';
};
export type StockQuotationMatch={plate:string;model:string;store:string;stockDays:number};
export function indexStockByPlate(snapshot:DealerStockSnapshot|null|undefined){
 const result=new Map<string,StockQuotationMatch>();
 for(const vehicle of snapshot?.vehicles||[]){
  const plate=normalizedPlate(vehicle.plate);
  if(plate&&!result.has(plate))result.set(plate,{plate,model:vehicle.model,store:vehicle.store,stockDays:vehicle.days});
 }
 return result;
}
export const isOpenQuotation=(r:SharedQuotation)=>
 String(r.invoiced||'').trim().toUpperCase()!=='SIM'&&
 !/NÃO|NAO/.test(String(r.invoiced||'').toUpperCase())&&
 !['Faturado','Não convertido','Excluído'].includes(String(r.status||''));
export function matchOpenQuotations(rows:SharedQuotation[],current:DealerStockSnapshot|null,previous?:DealerStockSnapshot|null){
 const indexed=indexStockByPlate(current),previousPlates=indexStockByPlate(previous);
 const byPlate=new Map<string,{vehicle:StockQuotationMatch;newlyEntered:boolean;count:number}>();
 for(const r of rows){
  const plate=normalizedPlate(r.plate),vehicle=indexed.get(plate);
  if(!plate||!vehicle||!isOpenQuotation(r))continue;
  const prior=byPlate.get(plate);
  if(prior){prior.count++;continue;}
  byPlate.set(plate,{vehicle,newlyEntered:!previousPlates.has(plate),count:1});
 }
 return [...byPlate.values()];
}
export async function findArrivalsOnStockPublish(company:string,current:DealerStockSnapshot,previous?:DealerStockSnapshot|null){
 const snapshot=await getDocs(collection(db,'capture_companies',company,'quotations'));
 const rows=snapshot.docs.map(d=>d.data() as SharedQuotation);
 return matchOpenQuotations(rows,current,previous);
}
