/**
 * Same-origin authenticated client for the company's shared Dealer snapshots.
 * The local cache is only a fallback, not the canonical company inventory.
 */
import {auth} from '../firebase';
import type {DealerStockSnapshot} from './marketIqDealerRadar';
export type DealerQuickFamily={familyKey:string;brand:string;model:string;count:number;capital:number;daysTotal:number;over90:number};
export type DealerQuickIndex={reportDate:string;count:number;families:DealerQuickFamily[]};
export type DealerQuickResult={reportDate:string;count:number;capital:number;averageDays:number;over90:number};
const compact=(text:string)=>String(text||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')
 .toUpperCase().replace(/[^A-Z0-9]+/g,'');
/** This lookup is only for full model family names; ambiguous/unknown models
 * are never silently reported as zero or merged into a different vehicle. */
export function findDealerQuickModel(index:DealerQuickIndex|null,model:string):DealerQuickResult|null{
 if(!index||!model.trim())return null;
 const key=compact(model);
 const families=index.families.filter(family=>compact(family.model)===key);
 if(!families.length)return null;
 const count=families.reduce((total,family)=>total+family.count,0);
 return {reportDate:index.reportDate,count,
  capital:families.reduce((total,family)=>total+family.capital,0),
  averageDays:count?Math.round(families.reduce((total,family)=>total+family.daysTotal,0)/count):0,
  over90:families.reduce((total,family)=>total+family.over90,0)};
}
export type DealerCloudArchive={
 current:DealerStockSnapshot;previous:DealerStockSnapshot|null;
 publishedAt:string;revision:string;publishedBy:string;
};
const URL='/api/analyze-deal?action=dealer-stock';
const message=(code:string)=>({
 not_authenticated_or_inactive:'Sua sessão Firebase não foi reconhecida. Entre novamente no Motyq.',
 not_authenticated:'Sua sessão Firebase expirou ou não está ativa. Entre novamente no Motyq.',
 inactive_or_missing_user:'Seu usuário não possui cadastro ativo na empresa. Peça ao gestor para conferir seu acesso.',
 profile_verification_unavailable:'O servidor não conseguiu verificar seu perfil. Seus dados locais foram preservados.',
 not_authorized_for_iq_stock:'Seu perfil não tem acesso ao estoque da Mesa.',
 not_authorized_to_publish_stock:'Seu perfil pode consultar, mas não publicar o estoque compartilhado.',
 company_scope_forbidden:'Não é permitido consultar o estoque de outra empresa.',
 older_report_rejected:'Este arquivo é anterior à fotografia publicada. O estoque compartilhado não foi substituído.',
 stock_cloud_quota_exceeded:'O banco de dados atingiu temporariamente o limite de consultas.',
 stock_cloud_unavailable:'O compartilhamento está temporariamente indisponível.',
 stock_cloud_temporarily_unavailable:'Não foi possível consultar o estoque compartilhado agora.',
 stock_too_large:'O relatório é grande demais para publicação. Gere uma planilha menor.'
} as Record<string,string>)[code]||'A sincronização do estoque não foi concluída.';
async function request<T>(companyId:string,method:'GET'|'POST',snapshot?:DealerStockSnapshot):Promise<T>{
 await auth.authStateReady();
 const user=auth.currentUser;
 if(!user)throw Error('Entre na sua conta para sincronizar o estoque Dealer.');
 const token=await user.getIdToken();
 const params=method==='GET'?'&companyId='+encodeURIComponent(companyId):'';
 const response=await fetch(URL+params,{
  method,cache:'no-store',signal:AbortSignal.timeout(15000),
  headers:{Authorization:'Bearer '+token,...(method==='POST'?{'Content-Type':'application/json'}:{})},
  ...(method==='POST'?{body:JSON.stringify({companyId,snapshot})}:{})
 });
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw Object.assign(new Error(message(String(payload?.error||''))),{status:response.status});
 return payload as T;
}
export async function getDealerCloudArchive(companyId:string):Promise<DealerCloudArchive|null>{
 const response=await request<{shared:DealerCloudArchive|null}>(companyId,'GET');
 return response.shared||null;
}
export async function publishDealerCloudArchive(
 companyId:string,snapshot:DealerStockSnapshot
):Promise<{revision:string;publishedAt:string;count:number;reportDate:string}>{
 return request(companyId,'POST',snapshot);
}

/** One authorized Firestore manifest read instead of 10s of chunk reads.
 * Null indicates the latest published stock has not yet been indexed. */
export async function getDealerQuickIndex(companyId:string):Promise<DealerQuickIndex|null>{
 await auth.authStateReady();
 const user=auth.currentUser;
 if(!user)throw Error('Entre na sua conta para consultar o estoque Dealer.');
 const token=await user.getIdToken();
 const response=await fetch(URL+'&view=quick&companyId='+encodeURIComponent(companyId),{
  method:'GET',cache:'no-store',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+token}
 });
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw Object.assign(new Error(message(String(payload?.error||''))),{status:response.status});
 return payload.quick||null;
}
