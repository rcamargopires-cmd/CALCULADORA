import { GoogleGenAI } from '@google/genai';
import { motyqFirestore } from '../server/motyqFirestore.js';
import motyqAquaGateway from '../server/motyqAquaGateway.js';
import motyqDealerSharedGateway from '../server/motyqDealerSharedGateway.js';
import {analyzeIqExpressPrint} from '../server/motyqIqExpressPrint.js';

// Per-function-instance circuit breaker to stop a burst of failed Firestore
// profile reads after quota exhaustion. Does not cache roles or authorize users.
// Multi-instance coordination remains a separate infrastructure concern.
let currentUserQuotaBlockedUntil=0;

const FIREBASE_API_KEY = 'AIzaSyAZ5AjBE71pZOcCtKE7ZM8V14I7DNnf0-Q';

const verifyFirebaseToken = async (idToken: string) => {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) return null;
  const data = await response.json() as any;
  return data?.users?.[0] || null;
};

const firestoreFieldsToObject=(fields:any):any=>{
  const fromValue=(value:any):any=>{
    if(!value||typeof value!=='object')return null;
    if('nullValue' in value)return null;
    if('stringValue' in value)return String(value.stringValue);
    if('booleanValue' in value)return Boolean(value.booleanValue);
    if('integerValue' in value)return Number(value.integerValue);
    if('doubleValue' in value)return Number(value.doubleValue);
    if('timestampValue' in value)return String(value.timestampValue);
    if('arrayValue' in value)return (value.arrayValue?.values||[]).map(fromValue);
    if('mapValue' in value)return firestoreFieldsToObject(value.mapValue?.fields||{});
    return null;
  };
  return Object.fromEntries(Object.entries(fields||{}).map(([key,value])=>[key,fromValue(value)]));
};

const currentUserProfileWithIdToken=async(idToken:string,email:string)=>{
  const projectId='gen-lang-client-0531247430';
  const databaseId='ai-studio-447676b4-da38-4e69-b22f-6aa10f85367b';
  const url=`https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/users/${encodeURIComponent(email)}`;
  const response=await fetch(url,{headers:{authorization:`Bearer ${idToken}`}});
  if(response.status===404)return null;
  const body:any=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(`current_user_firestore_${response.status}`);
  return {id:email,...firestoreFieldsToObject(body?.fields||{})};
};

const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
const pct = (value: number) => `${(Number(value) || 0).toFixed(2).replace('.', ',')}%`;

const OWNER_ADMIN = 'r.camargo.pires@gmail.com';
const EVANDRO_IQ_ONLY='evandro.bergara@abraoreze.com.br';
const REINALDO_DESK_ACCESS='reinaldo.ribas@abraoreze.com.br';
const evandroIqOverrides=Object.fromEntries([
  'crmView','evaluationsView','proposalsView','purchasesView','salesView',
  'stockView','stockWrite','prepView','prepRequest','prepApprove',
  'financeView','financeCreate','financeSettle','documentsView','afterSalesView',
  'workshopView','assetsView','reportsView','diagnostics','usersManage'
].map((key)=>[key,key==='evaluationsView']));

const MANAGER_ALLOWED_ROLES = new Set(['manager','seller','user','reception','evaluator']);
const DMS_ACCESS_PROFILES = new Set(['management','preparation','finance']);
const DMS_PERMISSION_KEYS = new Set([
  'crmView','evaluationsView','proposalsView','purchasesView','salesView',
  'stockView','stockWrite','prepView','prepRequest','prepApprove',
  'financeView','financeCreate','financeSettle','documentsView','afterSalesView','workshopView',
  'assetsView','reportsView','diagnostics','usersManage','captureManage'
]);
const cleanDmsPermissionOverrides=(raw:any)=>{
  const out:any={};
  if(!raw||typeof raw!=='object')return out;
  for(const [key,value] of Object.entries(raw)){
    if(DMS_PERMISSION_KEYS.has(key)&&typeof value==='boolean')out[key]=value;
  }
  return out;
};
const emailOf=(value:any)=>String(value||'').trim().toLowerCase();
const companyOf=(value:any)=>String(value?.companyId||'abrao-reze').trim()||'abrao-reze';
const roleOf=(value:any)=>String(value?.role||'').trim();
const cleanManagedUser=(raw:any)=>{
  const requestedRole=String(raw?.role||'seller').trim();
  const pricingDeskOnly=requestedRole==='pricing'||raw?.pricingDeskOnly===true;
  const role=pricingDeskOnly?'manager':requestedRole;
  // The pricing desk is allowed to receive CAPTURE explicitly, but it must
  // never inherit arbitrary DMS management privileges from this form.
  const requestedOverrides=cleanDmsPermissionOverrides(raw?.dmsPermissionOverrides);
  const overrides=pricingDeskOnly?
    (typeof requestedOverrides.captureManage==='boolean'?{captureManage:requestedOverrides.captureManage}:{})
    :requestedOverrides;
  return {
    id:emailOf(raw?.email||raw?.id),
    email:emailOf(raw?.email||raw?.id),
    name:String(raw?.name||'').trim(),
    role,
    status:raw?.status==='inactive'?'inactive':'active',
    createdAt:String(raw?.createdAt||new Date().toISOString()),
    companyId:String(raw?.companyId||'abrao-reze').trim()||'abrao-reze',
    storeId:String(raw?.storeId||'').trim(),
    storeIds:Array.from(new Set([
      ...(Array.isArray(raw?.storeIds)?raw.storeIds:[]),
      raw?.storeId,
    ].map((value:any)=>String(value||'').trim()).filter(Boolean))),
    ...(role==='manager'&&DMS_ACCESS_PROFILES.has(String(raw?.dmsAccessProfile||''))?{dmsAccessProfile:String(raw.dmsAccessProfile)}:{}),
    ...(pricingDeskOnly?{pricingDeskOnly:true}:{}),
    ...(Object.keys(overrides).length?{dmsPermissionOverrides:overrides}:{}),
    ...(raw?.goals?{goals:raw.goals}:{}),
    ...(raw?.companyPlan?{companyPlan:raw.companyPlan}:{}),
    ...(raw?.companyStatus?{companyStatus:raw.companyStatus}:{}),
    ...(raw?.companyBilling?{companyBilling:raw.companyBilling}:{}),
    ...(raw?.companyFiscal?{companyFiscal:raw.companyFiscal}:{}),
    ...(raw?.companyModuleOverrides?{companyModuleOverrides:raw.companyModuleOverrides}:{}),
  };
};

const managementActor=async(req:any)=>{
  const authHeader=String(req.headers?.authorization||'');
  const token=authHeader.startsWith('Bearer ')?authHeader.slice(7):'';
  if(!token)return null;
  const firebaseUser=await verifyFirebaseToken(token);
  const email=emailOf(firebaseUser?.email);
  if(!email)return null;
  if(email===OWNER_ADMIN){
    const profile=await motyqFirestore.get('users',email).catch(()=>null);
    return profile?{...profile,email,role:'admin',status:'active'}:{email,id:email,name:'Admin',role:'admin',status:'active',companyId:'abrao-reze',storeId:'outlet-sorocaba'};
  }
  const profile:any=await motyqFirestore.get('users',email);
  if(!profile||profile.status!=='active')return null;
  return {...profile,email};
};


/** Restrict this existing Abrão Reze manager to the pricing desk without
 * creating a new account or touching their password, identity or store. */
const ensureEvandroIqOnly=async(email:string,profile:any)=>{
  if(email!==EVANDRO_IQ_ONLY||!profile||profile.status!=='active'||
     companyOf(profile)!=='abrao-reze'||!['manager','pricing'].includes(roleOf(profile)))return profile;
  const expected={role:'manager',pricingDeskOnly:true,dmsPermissionOverrides:evandroIqOverrides};
  const current=profile.dmsPermissionOverrides||{};
  const upToDate=profile.role==='manager'&&profile.pricingDeskOnly===true&&
    Object.entries(evandroIqOverrides).every(([key,value])=>current[key]===value);
  if(upToDate)return profile;
  if(!motyqFirestore.configured())throw new Error('pricing_desk_profile_sync_unavailable');
  await motyqFirestore.patch('users',email,expected);
  const next={...profile,...expected};
  await userAudit({email,id:email,...profile},next,'pricing_desk_only','Acesso exclusivo ao Motyq IQ','Perfis operacionais desativados; avaliações da mesa preservadas.');
  return next;
};
/** Grant the existing account additive desk access. Preserve its role,
 * stock/CRM permissions and other module entitlements. */
const ensureReinaldoDeskAccess=async(email:string,profile:any)=>{
  if(email!==REINALDO_DESK_ACCESS||!profile||profile.status!=='active'||
     companyOf(profile)!=='abrao-reze')return profile;
  if(profile.pricingDeskAccess===true)return profile;
  if(!motyqFirestore.configured())throw new Error('pricing_desk_access_sync_unavailable');
  await motyqFirestore.patch('users',email,{pricingDeskAccess:true});
  const next={...profile,pricingDeskAccess:true};
  await userAudit({email,id:email,...profile},next,'pricing_desk_access',
     'Acesso adicional à Mesa de Precificação',
     'Permissão de Mesa habilitada sem modificar cargo, empresa, unidade nem outros módulos.');
  return next;
};
const ensureManagementScope=(actor:any,targetCompany:string)=>{
  const role=roleOf(actor);
  if(role!=='admin'&&role!=='manager')throw Object.assign(new Error('forbidden'),{status:403});
  if(role==='manager'&&targetCompany!==companyOf(actor))throw Object.assign(new Error('cross_company_forbidden'),{status:403});
};

const safeDocId=(value:any)=>String(value||'').replace(/[^a-zA-Z0-9_-]/g,'-').replace(/-+/g,'-').slice(0,120);
const managerPermission=(actor:any,key:string,managementDefault:boolean)=>{
  if(roleOf(actor)==='admin')return true;
  if(roleOf(actor)!=='manager')return false;
  if(actor?.pricingDeskOnly===true||emailOf(actor?.email)===EVANDRO_IQ_ONLY)return false;
  const overrides=actor?.dmsPermissionOverrides&&typeof actor.dmsPermissionOverrides==='object'?actor.dmsPermissionOverrides:{};
  if(typeof overrides?.[key]==='boolean')return overrides[key]===true;
  const profile=String(actor?.dmsAccessProfile||'');
  if(!profile)return true; // gestor legado
  if(profile==='management')return managementDefault;
  return false;
};
const userAudit=async(actor:any,target:any,action:string,label:string,details='')=>{
  const companyId=companyOf(target)||companyOf(actor);
  const storeId=String(target?.storeId||actor?.storeId||'outlet-sorocaba');
  const at=new Date().toISOString();
  const id=safeDocId(`audit_user_${companyId}_${emailOf(target?.email||target?.id)}_${Date.now()}`);
  await motyqFirestore.patch('operational_meta',id,{
    id,kind:'audit_event',companyId,storeId,entityType:'user',
    entityId:emailOf(target?.email||target?.id),action,label,details,at,
    actorEmail:emailOf(actor?.email),actorName:String(actor?.name||actor?.email||''),
  }).catch(()=>undefined);
};
const sellerKeyOf=(value:any)=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const uniqueEmails=(items:any[])=>Array.from(new Set(items.map(item=>emailOf(item)).filter(Boolean)));
const zeroPerformanceSeller=(name:string)=>({
  seller:name,
  sellerKey:sellerKeyOf(name),
  passages:0,
  orders:0,
  flowTotal:0,
  orderPercent:0,
  workInPeriod:0,
  avgContactsPerDay:0,
  evaluations:0,
  evaluationRate:0,
  closing:0,
  syonetSales:0,
  closingPercent:0,
  marginPerCar:0,
  marginTotal:0,
  marginPercent:0,
  captureQty:0,
  capturePercent:0,
  pipeline:0,
  projection:0,
  additionalPurchase:0,
});

const reconcileOperationalSellers=async(companyId:string,users:any[],stores:any[])=>{
  const activeSellers=users.filter((user:any)=>
    user?.status==='active' &&
    (user?.role==='seller'||user?.role==='user') &&
    emailOf(user?.email)
  );
  if(!activeSellers.length)return;

  for(const store of stores){
    const storeId=String(store?.id||'').trim();
    if(!storeId)continue;
    const storeSellers=activeSellers.filter((user:any)=>String(user?.storeId||'').trim()===storeId);
    if(!storeSellers.length)continue;

    const queueDocId=safeDocId(`${companyId}_${storeId}`);
    const queue:any=await motyqFirestore.get('showroom_queue',queueDocId).catch(()=>null);
    const excluded=new Set((Array.isArray(queue?.excludedSellerEmails)?queue.excludedSellerEmails:[]).map(emailOf));
    const existingSellers=Array.isArray(queue?.sellers)?queue.sellers:[];
    const existingEmails=new Set(existingSellers.map((item:any)=>emailOf(item?.email)));
    const additions=storeSellers
      .filter((user:any)=>!existingEmails.has(emailOf(user.email))&&!excluded.has(emailOf(user.email)))
      .map((user:any)=>({id:user.id||user.email,email:emailOf(user.email),name:String(user.name||user.email),available:true}));
    if(additions.length){
      const sellers=[...existingSellers,...additions];
      const turnOrder=uniqueEmails([
        ...(Array.isArray(queue?.turnOrder)?queue.turnOrder:[]),
        ...sellers.map((item:any)=>item.email),
      ]);
      await motyqFirestore.patch('showroom_queue',queueDocId,{
        id:queueDocId,
        companyId,
        storeId,
        sellers,
        nextIndex:Number(queue?.nextIndex||0),
        turnOrder,
        pausedSellers:Array.isArray(queue?.pausedSellers)?queue.pausedSellers:[],
        excludedSellerEmails:Array.isArray(queue?.excludedSellerEmails)?queue.excludedSellerEmails:[],
        auditLog:Array.isArray(queue?.auditLog)?queue.auditLog:[],
        updatedAt:new Date().toISOString(),
      });
    }
  }

  const current:any=await motyqFirestore.get('operational_meta','current').catch(()=>null);
  const latestDate=String(current?.latestPerformanceDate||'').trim();
  if(!latestDate)return;
  const performanceId=`performance_${safeDocId(latestDate)}`;
  const snapshot:any=await motyqFirestore.get('operational_meta',performanceId).catch(()=>null);
  if(!snapshot||!Array.isArray(snapshot?.sellers))return;

  const snapshotCompany=String(snapshot?.companyId||'').trim();
  if(snapshotCompany&&snapshotCompany!==companyId)return;
  const snapshotStore=String(snapshot?.storeId||'').trim();
  const relevantSellers=activeSellers.filter((user:any)=>!snapshotStore||String(user?.storeId||'').trim()===snapshotStore);
  const firstNameCounts=new Map<string,number>();
  relevantSellers.forEach((user:any)=>{
    const first=sellerKeyOf(user?.name).split(' ')[0]||'';
    if(first)firstNameCounts.set(first,(firstNameCounts.get(first)||0)+1);
  });
  const matchesUser=(sellerName:any,userName:any)=>{
    const seller=sellerKeyOf(sellerName);
    const user=sellerKeyOf(userName);
    if(!seller||!user)return false;
    if(seller===user)return true;
    const sellerParts=seller.split(' ').filter(Boolean);
    const userParts=user.split(' ').filter(Boolean);
    return sellerParts.length===1&&sellerParts[0]===userParts[0]&&firstNameCounts.get(sellerParts[0])===1;
  };
  const hasPerformanceData=(row:any)=>
    Number(row?.closing||0)!==0||
    Number(row?.flowTotal||0)!==0||
    Number(row?.marginPercent||0)!==0||
    Number(row?.capturePercent||0)!==0||
    Number(row?.projection||0)!==0;

  const cleanedSellers=snapshot.sellers.filter((row:any)=>{
    const user=relevantSellers.find((candidate:any)=>matchesUser(row?.seller,candidate?.name));
    if(!user)return true;
    const siblings=snapshot.sellers.filter((candidate:any)=>matchesUser(candidate?.seller,user?.name));
    if(siblings.length<2)return true;
    const dataRow=siblings.find((candidate:any)=>hasPerformanceData(candidate));
    return !(dataRow&&dataRow!==row&&!hasPerformanceData(row));
  });

  const missing=relevantSellers
    .filter((user:any)=>!cleanedSellers.some((row:any)=>matchesUser(row?.seller,user?.name)))
    .map((user:any)=>zeroPerformanceSeller(String(user.name||user.email)));
  const nextSellers=[...cleanedSellers,...missing];
  const changed=nextSellers.length!==snapshot.sellers.length||missing.length>0;
  if(changed){
    await motyqFirestore.patch('operational_meta',performanceId,{
      sellers:nextSellers,
      updatedAt:new Date().toISOString(),
    });
  }
};

const managementContext=async(actor:any,companyId:string)=>{
  ensureManagementScope(actor,companyId);
  const actorRole=roleOf(actor);
  let users:any[]=[];
  if(actorRole==='admin'){
    const allUsers=await motyqFirestore.query('users',[],500);
    users=allUsers.filter((user:any)=>{
      const rawCompany=String(user?.companyId||'').trim();
      return rawCompany===companyId || !rawCompany;
    });
  }else{
    users=await motyqFirestore.query('users',[{field:'companyId',value:companyId}],250);
  }
  const scope:any=await motyqFirestore.get('director_scope',companyId).catch(()=>null);
  let stores=Array.isArray(scope?.stores)?scope.stores.filter((item:any)=>String(item?.companyId||companyId)===companyId&&item?.active!==false):[];
  if(!stores.length){
    const multistore:any=await motyqFirestore.get('config','multistore').catch(()=>null);
    stores=Array.isArray(multistore?.stores)
      ? multistore.stores.filter((item:any)=>String(item?.companyId||'abrao-reze')===companyId&&item?.active!==false)
      : [];
  }
  if(!stores.length && companyId==='abrao-reze'){
    stores=[{
      id:'outlet-sorocaba',
      code:'OUTLET',
      name:'Outlet Sorocaba',
      active:true,
      companyId:'abrao-reze',
    }];
  }
  if(!stores.length && actor?.storeId){
    stores=[{
      id:String(actor.storeId),
      code:'ATUAL',
      name:String(actor.storeName||actor.unitName||'Unidade atual'),
      active:true,
      companyId,
    }];
  }
  if(actorRole==='manager'){
    const authorized=new Set(
      (Array.isArray(actor?.storeIds)&&actor.storeIds.length?actor.storeIds:[actor?.storeId])
        .map((value:any)=>String(value||'').trim()).filter(Boolean)
    );
    if(authorized.size)stores=stores.filter((store:any)=>authorized.has(String(store?.id||'')));
  }
  await reconcileOperationalSellers(companyId,users,stores);
  return {companyId,users,stores};
};

const handleUserManagement=async(req:any,res:any)=>{
  if(!['GET','POST','DELETE'].includes(req.method))return res.status(405).json({error:'method_not_allowed'});
  if(!motyqFirestore.configured())return res.status(503).json({error:'server_firestore_not_configured'});
  try{
    const actor:any=await managementActor(req);
    if(!actor)return res.status(401).json({error:'not_authenticated'});
    const actorRole=roleOf(actor);
    if(actorRole!=='admin'&&actorRole!=='manager')return res.status(403).json({error:'forbidden'});
    if(actorRole==='manager'&&!managerPermission(actor,'usersManage',true))return res.status(403).json({error:'permission_forbidden'});

    if(req.method==='GET'){
      const requested=String(req.query?.companyId||'').trim();
      const companyId=actorRole==='admin'?(requested||companyOf(actor)):companyOf(actor);
      return res.status(200).json(await managementContext(actor,companyId));
    }

    if(req.method==='POST'){
      const input:any=cleanManagedUser(req.body?.user||{});
      if(!input.email||!input.name||!input.storeId)return res.status(400).json({error:'invalid_user'});
      const companyId=actorRole==='admin'?input.companyId:companyOf(actor);
      ensureManagementScope(actor,companyId);
      input.companyId=companyId;
      const existing:any=await motyqFirestore.get('users',input.email).catch(()=>null);
      if(actorRole==='manager'){
        if(!MANAGER_ALLOWED_ROLES.has(input.role))return res.status(403).json({error:'role_forbidden'});
        const managerContext=await managementContext(actor,companyId);
        const allowedStoreIds=new Set((managerContext.stores||[]).map((store:any)=>String(store?.id||'')).filter(Boolean));
        const targetStores=Array.isArray(input.storeIds)&&input.storeIds.length?input.storeIds:[input.storeId];
        if(!targetStores.length||targetStores.some((id:any)=>!allowedStoreIds.has(String(id||''))))return res.status(403).json({error:'store_forbidden'});
        if(existing){
          if(companyOf(existing)!==companyId)return res.status(403).json({error:'cross_company_forbidden'});
          if(!MANAGER_ALLOWED_ROLES.has(roleOf(existing)))return res.status(403).json({error:'protected_user'});
        }
      }
      const saved=await motyqFirestore.patch('users',input.email,input);
      const beforeSummary=existing?JSON.stringify({
        role:existing.role,status:existing.status,storeId:existing.storeId,
        dmsAccessProfile:existing.dmsAccessProfile,dmsPermissionOverrides:existing.dmsPermissionOverrides||{}
      }):'novo usuário';
      const afterSummary=JSON.stringify({
        role:input.role,status:input.status,storeId:input.storeId,
        dmsAccessProfile:input.dmsAccessProfile,dmsPermissionOverrides:input.dmsPermissionOverrides||{}
      });
      await userAudit(actor,input,existing?'user_updated':'user_created',existing?'Usuário e permissões atualizados':'Usuário criado',`${beforeSummary} → ${afterSummary}`);
      if(input.role==='seller'||input.role==='user'){
        const context=await managementContext(actor,companyId);
        await reconcileOperationalSellers(companyId,context.users,context.stores);
      }
      return res.status(200).json({user:saved});
    }

    const targetEmail=emailOf(req.body?.email);
    if(!targetEmail)return res.status(400).json({error:'email_required'});
    if(targetEmail===emailOf(actor.email))return res.status(400).json({error:'cannot_delete_self'});
    const target:any=await motyqFirestore.get('users',targetEmail);
    if(!target)return res.status(404).json({error:'user_not_found'});
    if(actorRole==='manager'){
      if(companyOf(target)!==companyOf(actor))return res.status(403).json({error:'cross_company_forbidden'});
      if(!MANAGER_ALLOWED_ROLES.has(roleOf(target)))return res.status(403).json({error:'protected_user'});
    }
    await motyqFirestore.delete('users',targetEmail);
    await userAudit(actor,target,'user_deleted','Usuário removido',JSON.stringify({role:target.role,storeId:target.storeId,status:target.status}));
    return res.status(200).json({ok:true});
  }catch(error:any){
    const status=Number(error?.status)||500;
    console.error('User management failed',error?.message||error);
    return res.status(status).json({error:String(error?.message||'user_management_failed')});
  }
};

export const config={api:{bodyParser:{sizeLimit:'4mb'}}};
export default async function handler(req: any, res: any) {
  if(String(req.query?.action||'').startsWith('aqua-'))return motyqAquaGateway(req,res);
  if(String(req.query?.action||'')==='dealer-stock'){
    const authHeader=String(req.headers?.authorization||'');
    const token=authHeader.startsWith('Bearer ')?authHeader.slice(7):'';
    if(!token)return res.status(401).json({error:'not_authenticated'});
    try{
      const firebaseUser=await verifyFirebaseToken(token);
      const email=emailOf(firebaseUser?.email);
      if(!email)return res.status(401).json({error:'not_authenticated'});
      // Use the same authoritative profile as the normal Motyq current-user route:
      // Firebase identity token + Firestore profile in the configured auth database.
      let actor:any;
      if(email===OWNER_ADMIN){
        const profile=await currentUserProfileWithIdToken(token,email).catch(()=>null);
        actor=profile?{...profile,email,role:'admin',status:'active'}:
          {email,id:email,name:'Admin',role:'admin',status:'active',companyId:'abrao-reze'};
      }else{
        const profile:any=await currentUserProfileWithIdToken(token,email);
        if(!profile||profile.status!=='active')
          return res.status(403).json({error:'inactive_or_missing_user'});
        actor=await ensureReinaldoDeskAccess(email,await ensureEvandroIqOnly(email,profile));
      }
      return motyqDealerSharedGateway(req,res,actor);
    }catch(error:any){
      const reason=String(error?.message||error||'');
      console.error('dealer_actor_lookup_failed',reason.slice(0,90));
      if(/_429|resource.exhausted|quota/i.test(reason)){
        res.setHeader('Retry-After','180');
        return res.status(503).json({error:'stock_cloud_quota_exceeded'});
      }
      if(/current_user_firestore_5\d\d|current_user_firestore_403|firebase_oauth_failed|access_sync_unavailable/i.test(reason))
        return res.status(503).json({error:'profile_verification_unavailable'});
      return res.status(503).json({error:'stock_cloud_temporarily_unavailable'});
    }
  }
  if(String(req.query?.action||'')==='iq-chat'){
    res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST')return res.status(405).json({error:'Método não permitido.'});
    try{
      const bearer=String(req.headers?.authorization||'');
      const idToken=bearer.startsWith('Bearer ')?bearer.slice(7):'';
      if(!idToken)return res.status(401).json({error:'Faça login no MOTYQ para conversar.'});
      const identity=await verifyFirebaseToken(idToken);
      const email=emailOf(identity?.email);
      if(!email)return res.status(401).json({error:'Sessão expirada. Entre novamente no MOTYQ.'});
      // Use the signed-in user's Firestore REST permissions. The Preview
      // environment does not carry the Firebase admin service-account secret.
      // Never grant Mesa access merely because the ID token is valid.
      let actor:any;
      if(email===OWNER_ADMIN)actor={email,role:'admin',status:'active',companyId:'abrao-reze'};
      else{
        const profile=await currentUserProfileWithIdToken(idToken,email);
        if(!profile||profile.status!=='active')
          return res.status(403).json({error:'Usuário sem acesso ativo à Mesa.'});
        actor={...profile,email};
      }
      if(!(roleOf(actor)==='admin'||roleOf(actor)==='manager'||roleOf(actor)==='pricing'||
        actor.pricingDeskAccess===true||actor.pricingDeskOnly===true))
        return res.status(403).json({error:'Conversa restrita a usuários autorizados da Mesa.'});
      const key=process.env.GEMINI_API_KEY;
      if(!key)return res.status(503).json({error:'A IA do MOTYQ não está configurada no servidor.'});
      if(JSON.stringify(req.body||{}).length>18000)return res.status(413).json({error:'Mensagem muito grande.'});
      const v=req.body?.vehicle||{};
      const clean=(value:any,max=120)=>String(value??'').slice(0,max);
      const vehicle={
        brand:clean(v.brand,60),model:clean(v.model,140),
        yearManufacture:clean(v.yearManufacture,4),yearModel:clean(v.yearModel,4),
        km:v.km!==null&&v.km!==undefined&&Number.isFinite(Number(v.km))?Number(v.km):null,
        fipeReference:v.fipeReference!==null&&v.fipeReference!==undefined&&Number.isFinite(Number(v.fipeReference))?Number(v.fipeReference):null,
        conditionScore:v.conditionScore!==null&&v.conditionScore!==undefined&&Number.isFinite(Number(v.conditionScore))?Number(v.conditionScore):null,
        repairTotal:v.repairTotal!==null&&v.repairTotal!==undefined&&Number.isFinite(Number(v.repairTotal))?Number(v.repairTotal):null,
        repairDetails:Array.isArray(v.repairDetails)?v.repairDetails.slice(0,12).map((x:any)=>clean(x,100)):[]
      };
      const question=clean(req.body?.question,800);
      const history=Array.isArray(req.body?.history)?req.body.history.slice(-6).map((m:any)=>({
        role:m.role==='assistant'?'assistant':'user',text:clean(m.text,700)
      })):[];
      const kind=['CPF','CNPJ'].includes(req.body?.ownerType)?req.body.ownerType:'unknown';
      const origin=['standard','simples'].includes(req.body?.origin)?req.body.origin:'unknown';
      // Keep all monetary calculations deterministic. The model must not
      // interpolate numbers from earlier examples or mix FIPE and user quotes.
      const brl=(value:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value);
      const fipe=vehicle.fipeReference!==null&&vehicle.fipeReference>0?vehicle.fipeReference:null;
      // The FIPE is not an achievable resale price for extreme mileage.
      // Never turn FIPE into a provisional purchase ceiling in that case.
      const repasseByMileage=vehicle.km!==null&&vehicle.km>70000;
      const criticalMileage=vehicle.km!==null&&vehicle.km>120000;
      const highMileage=repasseByMileage;
      // No credible car appraisal when screenshot OCR missed model or mileage.
      // A FIPE amount on its own does not establish identity or usability.
      const carIdentityReady=Boolean(
        vehicle.brand.trim().length>=2&&vehicle.model.trim().length>=3&&
        /^(?:19|20)\d{2}$/.test(vehicle.yearModel)&&
        vehicle.km!==null&&Number.isInteger(vehicle.km)&&vehicle.km>=0&&vehicle.km<=999999
      );
      const missingVehicleFields=[
        ...(!vehicle.brand.trim()||vehicle.brand.trim().length<2?['marca']:[]),
        ...(!vehicle.model.trim()||vehicle.model.trim().length<3?['modelo/versão']:[]),
        ...(!/^(?:19|20)\d{2}$/.test(vehicle.yearModel)?['ano-modelo']:[]),
        ...(vehicle.km===null?['quilometragem']:[])
      ];
      // Operator-reported values are suggestions, not verified Webmotors listings.
      const userTexts=[...history.filter(x=>x.role==='user').map(x=>x.text),question].join('\n');
      const refs=[...userTexts.matchAll(/(?:m[eé]dia(?: de mercado)?|mercado|refer[eê]ncia|venda estimada)[^\n]{0,65}?R\$\s*([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{2})?|[0-9]{4,6}(?:,[0-9]{2})?)/gi)];
      const parseBr=(raw:string)=>Number(raw.replace(/\./g,'').replace(',','.'));
      const informed=refs.length?parseBr(refs[refs.length-1][1]):null;
      const validInformed=informed!==null&&Number.isFinite(informed)&&informed>=1000&&informed<=3000000?informed:null;
      const makeScenario=(base:number,kind:string)=>({
        fonte:kind,referencia:brl(base),
        desconto26:brl(base*.74),desconto15:brl(base*.85),
        repasse15menos8mil:brl(base*.85-8000)
      });
      const scenarios=[
        ...(carIdentityReady&&validInformed!==null?[makeScenario(validInformed,'Preço/média informado pelo operador, NÃO verificado')]:[]),
        ...(carIdentityReady&&!repasseByMileage&&fipe!==null?[makeScenario(fipe,'FIPE do print, referência secundária')]:[])
      ];
      // Unverified public index is supplementary evidence, never a live quotation.
      // Only allow individual Webmotors links; never trust client-supplied data as verified.
      const marketCandidates=(Array.isArray(req.body?.marketCandidates)?req.body.marketCandidates:[])
        .slice(0,5).flatMap((candidate:any)=>{
          try{
            const url=new URL(String(candidate?.url||''));
            const parts=url.pathname.split('/').filter(Boolean);
            if(url.protocol!=='https:'||!['webmotors.com.br','www.webmotors.com.br'].includes(url.hostname)||
              parts[0]!=='comprar'||parts.length<5||!/^\d{7,}$/.test(parts[parts.length-1]))return [];
            const price=Number(candidate.price),km=Number(candidate.km),year=Number(candidate.year);
            if(!Number.isFinite(price)||price<1000||price>2000000||!Number.isFinite(km)||km<1||km>999999||
              !Number.isInteger(year)||year!==Number(vehicle.yearModel))return [];
            return [{title:clean(candidate.title,110),price,km,year,url:url.origin+url.pathname,status:'INDEXADO / NÃO VERIFICADO'}];
          }catch{return [];}
        });
      const marketIndicative=(Array.isArray(req.body?.marketIndicative)?req.body.marketIndicative:[])
        .slice(0,5).flatMap((row:any)=>{
          try{
            const url=new URL(String(row?.pageUrl||''));
            const price=Number(row?.price),km=Number(row?.km),year=Number(row?.year);
            if(url.protocol!=='https:'||
              !['www.webmotors.com.br','webmotors.com.br'].includes(url.hostname)||
              !url.pathname.startsWith('/carros')||
              !Number.isFinite(price)||price<15000||price>2000000||
              !Number.isFinite(km)||km<1||km>999999||
              !Number.isInteger(year)||year!==Number(vehicle.yearModel)||
              vehicle.km===null||Math.abs(km-vehicle.km)>(vehicle.km>=150000?60000:30000))return [];
            return [{price,km,year,source:'Vitrine indexada Webmotors',status:'PRELIMINAR, NÃO É ANÚNCIO INDIVIDUAL OU ATIVO'}];
          }catch{return [];}
        }).sort((a:any,b:any)=>a.price-b.price);
      const marketStatus=clean(req.body?.marketStatus,160);
      // Never pass CPF/CNPJ, owner name, document image, plate or raw OCR to the model.
      const prompt=[
       'Você é o MOTYQ IQ, assistente conversacional da Mesa de Avaliações automotivas.',
       'Responda em português brasileiro como um avaliador experiente, diretamente, sem abertura repetitiva, sem textos burocráticos e sem finalizar com pergunta genérica. Não exponha nomes de variáveis, JSON, campos internos, highMileage, servidor, API ou termos de programação. Traga decisão comercial, base de preço verificada ou pendente, motivo e próximo passo concreto.',
       'Analise somente dados confirmados abaixo. Não finja ter pesquisado anúncios, estoque, histórico de compras ou FIPE atual.',
       'A FIPE extraída do print é apenas secundária; menor anúncio comparável válido Webmotors SP é referência principal, mas NÃO está disponível nesta conversa.',
       'Para cotação futura, excluir locadoras, leilão, sinistro, blindados, anúncios vencidos e versões/anos incomparáveis.',
       'Não invente menor preço de mercado, disponibilidade, fonte ou valor pago. Sem anúncio confirmado, não apresente teto de compra como DEFINITIVO. Pode calcular cenário provisório se o usuário informar o preço de venda estimado, ou se FIPE estiver disponível, deixando muito explícito que FIPE não valida liquidez.',
       'Regras internas de 18% para PF/PJ fora do Simples e 26% para PJ Simples não são impostos legais. NUNCA mostre o cenário de 26% como apropriado se a titularidade fiscal ainda é desconhecida. Não confundir critério interno de compra com tributação CBS/IBS. A relação dos 18%/26% com os 15% operacionais continua pendente de definição comercial.',
       'Não classificar uma PJ sem consulta oficial do Simples. Não afirmar confirmação fiscal se o status estiver pendente.',
       'Transmissão não inclui documentos do proprietário. Não solicite CPF em texto nem repita informações pessoais.',
       'Regra comercial operacional: câmbio automatizado (Dualogic, I-Motion, Easytronic, Powershift) e quilometragem muito alta apontam para REPASSE, nunca confundir com automático convencional ou CVT.',
       'Nunca trate MÉDIA de anúncios como se fosse o MENOR anúncio comparável e validado. Quando o usuário informar uma média, identifique claramente como média não verificada, mostre cálculos apenas ilustrativos e não recomende preço máximo definitivo.',
       'CRÍTICO: 18%/26% são critérios internos de compra, não impostos legais. Se a regra do Simples for informada, não apresente somente o desconto de 15% como recomendação. Se os critérios 15% e 26% não estiverem conciliados, explique conflito e peça confirmação sobre qual governa a operação. Não some percentuais por conta própria.',
       'O desconto comercial histórico showroom é 15% da referência e depois custos de preparo. No repasse histórico, é 15% da referência e R$ 8.000 fixos, com os gastos apenas informados, não subtraídos. Mostre essas contas somente como CENÁRIOS, jamais como recomendação final quando houver regra fiscal interna diferente ou conflito. Nunca misture descontos na mesma fórmula sem definição explícita da Mesa.',
       'Se referência de mercado exceder a FIPE, sinalize a regra da Mesa de considerar a FIPE; se menor, priorize o menor anúncio verificável, não a média. Informe se os gastos de preparação ainda não foram confirmados.',
       'Se o operador informar preço de venda e custo, calcular margem aritmética e alertar se custos não foram informados. Sempre indicar premissas, sem inventar preço de anúncio.',
       'Forneça resumo do veículo, possíveis riscos, tipo fiscal se confirmado e quais evidências faltam. Evite longa lista de campos e jargão de OCR.',
       'NUNCA calcule valores monetários por sua conta: utilize SOMENTE os cenários exatos no objeto CÁLCULOS DO SERVIDOR. Se citar algum valor de desconto, cite sempre no mesmo trecho a BASE e a FONTE a que ele corresponde. Não confunda base FIPE com média informada. Se não há cenário ou faltam gastos, diga o que falta sem inventar números.',
       'IDENTIFICAÇÃO DO VEÍCULO PARA PREÇO: '+JSON.stringify({carIdentityReady,missingVehicleFields}),
       'REGRA OBRIGATÓRIA: se carIdentityReady=false, NÃO apresente nenhum cenário de compra, repasse ou desconto em reais, mesmo com FIPE presente. Diga explicitamente quais dados estão ausentes e solicite um print mais completo do Auto Avaliar, ou que o operador informe modelo, ano e KM. Não infira modelo do histórico nem da FIPE. Essa limitação não impede responder perguntas gerais sem veículo.',
       'CÁLCULOS DO SERVIDOR: '+JSON.stringify(scenarios),
       'DIRETRIZ DA FROTA: '+JSON.stringify({repasseByMileage,criticalMileage,km:vehicle.km,fipeOnlyContext:fipe,marketStatus}),
       'REGRA DA FROTA: até 70.000 km a classe inicial pode ser SHOWROOM; de 70.001 a 120.000 km é classe D e indicação REPASSE; acima de 120.000 km é classe E e indicação REPASSE crítico. Se repasseByMileage=true, nunca mostre valores de compra calculados somente pela FIPE, inclusive quando KM for 144.837. Só calcule cenário de repasse sobre preço realista de revenda explicitamente informado pelo operador. Não expose flags internas ou JSON. Gastos de repasse são informados, não subtraídos. Primeiro relate o resultado real da pesquisa, sem inventar anúncios.',
       'ANÚNCIOS CANDIDATOS INDEXADOS (NÃO VERIFICADOS): '+JSON.stringify(marketCandidates),
       'PREÇOS INDICATIVOS DE VITRINES INDEXADAS, NÃO VERIFICADOS: '+JSON.stringify(marketIndicative),
       'Se houver preços indicativos de vitrines, cite apenas como faixa preliminar e nunca como preço realizável ou teto de compra; estão sujeitos a anúncios vencidos e inconsistências. Não afirme que a pesquisa retornou vazia se houver referências indicativas. Oriente cotar repasse com lojistas antes de concluir o valor.',
       'Se houver anúncios individuais indexados ou referências de vitrine indicativas, explique a faixa observada com o status claro de NÃO CONFIRMADO, e peça conferência da disponibilidade, versão, quilometragem, condição e origem paulista. Não transforme referência indicativa em teto. Se nenhum candidato aparecer, a interface oferece busca Webmotors SP ordenada pelo menor preço. Evite repassar todo o trabalho de pesquisa ao operador e não exponha termos internos do sistema.',
       'A pesquisa do componente fornece candidatos INDEXADOS, não confirmação em tempo real. Se a pesquisa retornar vazia, não diga que a Webmotors inteira está sem anúncios, diga que a busca automatizada não encontrou candidato seguro. Indique a pesquisa Webmotors SP por menor preço disponível como link na interface. Nunca trate link de busca como anúncio individual. O modelo de IA nesta chamada não fez pesquisas independentes na Webmotors.',
       'Veículo: '+JSON.stringify(vehicle),
       'Titular identificado localmente: '+kind+'. Situação fiscal: '+clean(req.body?.fiscalStatus,120)+'. Categoria fiscal: '+origin,
       'Conversa recente: '+JSON.stringify(history),
       'Mensagem atual: '+question,
       'Responda com no máximo 250 palavras, a menos que o usuário peça detalhes.'
      ].join('\n');
      const ai=new GoogleGenAI({apiKey:key});
      const result=await ai.models.generateContent({model:'gemini-2.5-flash',contents:prompt});
      return res.status(200).json({text:String(result.text||'Não consegui gerar a análise agora.').slice(0,5000)});
    }catch(e:any){
      console.error('iq_chat_error',String(e?.message||e).slice(0,100));
      return res.status(503).json({error:'Não foi possível gerar a resposta agora. Tente novamente.'});
    }
  }
  if(String(req.query?.action||'')==='iq-express-print'){
    res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST')return res.status(405).json({error:'Método não permitido.'});
    try{
      const actor=await managementActor(req);
      if(!actor||actor.status!=='active'||!(
        roleOf(actor)==='admin'||roleOf(actor)==='manager'||roleOf(actor)==='pricing'||
        actor.pricingDeskAccess===true||actor.pricingDeskOnly===true
      ))return res.status(403).json({error:'A leitura de print é restrita aos usuários autorizados da Mesa.'});
      const result=await analyzeIqExpressPrint(req.body);
      return res.status(200).json(result);
    }catch(error:any){
      const status=[400,403,413,422,503].includes(Number(error?.status))?Number(error.status):500;
      console.error('iq_express_print',status,String(error?.message||'error').slice(0,120));
      return res.status(status).json({error:status===500?'Não foi possível ler o print agora. Tente novamente.':String(error?.message||'Falha ao ler print.')});
    }
  }
  if (String(req.query?.action || '') === 'current-user') {
    try {
      const authHeader=String(req.headers?.authorization||'');
      const token=authHeader.startsWith('Bearer ')?authHeader.slice(7):'';
      if(!token)return res.status(401).json({error:'not_authenticated'});
      const firebaseUser=await verifyFirebaseToken(token);
      const email=emailOf(firebaseUser?.email);
      if(!email)return res.status(401).json({error:'not_authenticated'});
      if(email!==OWNER_ADMIN&&Date.now()<currentUserQuotaBlockedUntil){
        res.setHeader('Retry-After',String(Math.ceil((currentUserQuotaBlockedUntil-Date.now())/1000)));
        res.setHeader('Cache-Control','no-store');
        return res.status(503).json({error:'firestore_quota_exceeded'});
      }
      if(email===OWNER_ADMIN){
        const profile=await currentUserProfileWithIdToken(token,email).catch(()=>null);
        return res.status(200).json({user:profile?{...profile,email,role:'admin',status:'active'}:{email,id:email,name:'Admin',role:'admin',status:'active',companyId:'abrao-reze',storeId:'outlet-sorocaba'}});
      }
      const profile:any=await currentUserProfileWithIdToken(token,email);
      if(!profile||profile.status!=='active')return res.status(403).json({error:'inactive_or_missing_user'});
      const scoped=await ensureReinaldoDeskAccess(email,await ensureEvandroIqOnly(email,profile));
      return res.status(200).json({user:{...scoped,email}});
    } catch (error:any) {
      const reason=String(error?.message||error||'');
      console.error('Current-user lookup failed',reason);
      // Firestore quota and upstream availability are not authentication failures.
      // Returning 401 made legitimate users repeatedly sign in, multiplying
      // the exact reads that had already exhausted the quota.
      if(/current_user_firestore_429|resource.exhausted|quota/i.test(reason)){
        currentUserQuotaBlockedUntil=Date.now()+5*60*1000;
        res.setHeader('Retry-After','300');
        res.setHeader('Cache-Control','no-store');
        return res.status(503).json({error:'firestore_quota_exceeded'});
      }
      if(/current_user_firestore_5\d\d|current_user_firestore_403|firebase_oauth_failed/i.test(reason))
        return res.status(503).json({error:'profile_verification_unavailable'});
      return res.status(401).json({error:'not_authenticated'});
    }
  }

  if (String(req.query?.action || '') === 'user-management-health') {
    if (!motyqFirestore.configured()) return res.status(503).json({ configured: false, firestore: 'not_configured' });
    try {
      await motyqFirestore.get('config','companies');
      return res.status(200).json({ configured: true, firestore: 'ok' });
    } catch (error:any) {
      return res.status(500).json({ configured: true, firestore: 'error', code: String(error?.message || 'unknown').slice(0,120) });
    }
  }

  if (String(req.query?.action || '') === 'user-management') {
    return handleUserManagement(req, res);
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  try {
    const authHeader = String(req.headers?.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'Sessão do Motyq não encontrada.' });

    const firebaseUser = await verifyFirebaseToken(token);
    if (!firebaseUser?.email) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'A inteligência do Motyq ainda não está configurada no servidor.' });

    const data = req.body?.data || {};
    const results = req.body?.results || {};
    const vehicleInfo = data.licensePlate ? `Veículo Placa: ${data.licensePlate}` : 'Veículo sem placa informada';

    let stockAlert = '';
    const days = Number(data.stockDays) || 0;
    if (days >= 120) stockAlert = `CRÍTICO: Veículo "SUPER VELHO" (${days} dias). Prioridade TOTAL é LIQUIDEZ. Aceite qualquer proposta que não dê prejuízo absurdo.`;
    else if (days >= 90) stockAlert = `ALERTA VERMELHO: Veículo "VELHO" (${days} dias). Margem é secundária, o foco é girar o estoque urgentemente.`;
    else if (days >= 61) stockAlert = `ATENÇÃO: Veículo "ENVELHECIDO" (${days} dias). Comece a flexibilizar a negociação para evitar que vire um carro de 90 dias.`;
    else if (days >= 31) stockAlert = `ALERTA AMARELO: Veículo "MÉDIO" (${days} dias). Monitore. Ainda saudável, mas não deixe a venda esfriar por detalhes pequenos.`;
    else stockAlert = `Estoque Saudável (Recente): ${days} dias. Busque a margem cheia e maximize o lucro.`;

    const prompt = `
Atue como um Gerente Financeiro de Concessionária Volkswagen Sênior. Analise os dados desta venda de veículo (${vehicleInfo}) e forneça um parecer curto e estratégico (máximo 3 parágrafos).

CONTEXTO IMPORTANTE: Nesta operação, o "Retorno Bancário" (BV) é considerado parte fundamental da receita (Inside Profit). É comum que o Lucro Operacional do carro seja baixo ou negativo, sendo compensado pelo ganho financeiro.

CONTEXTO DE ESTOQUE: ${stockAlert}

Dados da Negociação:
- Valor da Nota Fiscal: ${money(data.invoiceValue)}
- Custo do Veículo: ${money(data.vehicleCost)}
- Total Recebido (Entrada + Financiamento + Troca): ${money(results.totalPayment)}
- Custos Operacionais (Doc, Acessórios, etc): ${money(results.totalCosts)}

COMPOSIÇÃO DO RESULTADO:
1. Lucro Operacional (Lataria): ${money(results.profit)} (${pct(results.marginPercent)})
2. Retorno Bancário (BV): ${money(data.bankReturn)}

>>> RESULTADO FINAL (INDICADOR CHAVE DE SUCESSO) <<<
- Lucro Líquido Total (Soma): ${money(results.profitWithBank)}
- Margem Total sobre NF: ${pct(results.marginPercentWithBank)}

Diretrizes da Análise:
1. FOCO NA MARGEM TOTAL: Ignore prejuízo operacional se a Margem Total for saudável. O sucesso da venda depende do resultado COM O BANCO.
2. FATOR IDADE DE ESTOQUE: Aja estritamente de acordo com o nível de alerta informado acima.
3. Se a Margem Total estiver abaixo de 4%, alerte risco (exceto se for carro velho de estoque). Entre 4% e 8% é aceitável. Acima de 8% é excelente.
4. Valide se o retorno bancário está ajudando a salvar a operação.

Responda em Português do Brasil. Use Markdown. Seja direto, profissional e focado no resultado final combinado.`;

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({ model: 'gemini-2.5-flash', contents: prompt });
    return res.status(200).json({ text: response.text || 'Não foi possível gerar a análise no momento.' });
  } catch (error: any) {
    console.error('Motyq analyze-deal error:', error?.message || error);
    return res.status(500).json({ error: 'Não foi possível gerar a análise agora. Tente novamente.' });
  }
}
