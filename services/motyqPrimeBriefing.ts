import type {DealerStockSnapshot,DealerStockVehicle} from './marketIqDealerRadar';
import type {QuotationRecord} from './quotationWorkspaceCloud';
import {isOpenQuotation,normalizedPlate} from './quotationStockMatching';

export type PrimeStockSource='shared'|'cache'|'unavailable';
export type PrimeAction={
 id:string;kind:'stock'|'quotations';search:string;
 title:string;detail:string;priority:'high'|'medium'|'low';count:number;
 amount:number|null;amountLabel:string;
};
export type PrimeBriefing={
 reportDate:string|null;ageDays:number|null;stockSource:PrimeStockSource;
 totalVehicles:number|null;quoteCount:number|null;
 agedCapital:number|null;agedCount:number|null;
 quoteMatches:number|null;actions:PrimeAction[];
};
const numeric=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?n:0;
const dateDays=(date:string,now:string):number|null=>{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{4}-\d{2}-\d{2}$/.test(now))return null;
 const a=new Date(date+'T00:00:00Z'),b=new Date(now+'T00:00:00Z');
 if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||
  a.toISOString().slice(0,10)!==date||b.toISOString().slice(0,10)!==now)return null;
 return Math.floor((b.getTime()-a.getTime())/86400000);
};
const brazil=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(n);
const name=(v:DealerStockVehicle)=>[v.brand,v.model].filter(Boolean).join(' ').trim().slice(0,110);
const family=(v:DealerStockVehicle)=>{
 const group=String(v.familyKey||'').split('|').slice(1).join(' ').trim();
 return group||v.model.trim().split(/\s+/).slice(0,2).join(' ')||v.brand;
};
export function buildPrimeBriefing(input:{
 current:DealerStockSnapshot|null;previous:DealerStockSnapshot|null;
 quotes:QuotationRecord[]|null;stockSource:PrimeStockSource;today:string
}):PrimeBriefing{
 const {current,previous,quotes,stockSource,today}=input;
 const trusted=stockSource==='shared'&&Boolean(current);
 const stock=trusted?current!:null;
 const availableQuotes=quotes===null?null:quotes.filter(r=>r.status!=='Excluído');
 const openQuotes=availableQuotes?.filter(r=>isOpenQuotation(r)&&Boolean(normalizedPlate(r.plate)))||[];
 const actions:PrimeAction[]=[];
 const add=(v:PrimeAction)=>actions.push(v);
 const cars=stock?.vehicles.filter(v=>v.vehicleType==='car')||[];
 const ageDays=stock?dateDays(stock.reportDate,today):null;
 const old=cars.filter(v=>numeric(v.days)>90);
 const agedCapital=old.reduce((sum,v)=>sum+Math.max(0,numeric(v.cost)),0);
 const matched:Array<{vehicle:DealerStockVehicle;quote:QuotationRecord;newArrival:boolean}>=[];
 if(stock&&availableQuotes){
  const byPlate=new Map<string,DealerStockVehicle>();
  for(const v of cars){const p=normalizedPlate(v.plate);if(p&&!byPlate.has(p))byPlate.set(p,v);}
  const priorPlates=previous&&previous.reportDate<stock.reportDate?
   new Set(previous.vehicles.map(v=>normalizedPlate(v.plate)).filter(Boolean)):null;
  const encountered=new Set<string>();
  for(const quote of openQuotes){
   const plate=normalizedPlate(quote.plate);
   if(!plate||encountered.has(plate))continue;
   const vehicle=byPlate.get(plate);
   if(!vehicle)continue;
   encountered.add(plate);
   matched.push({vehicle,quote,newArrival:Boolean(priorPlates&&!priorPlates.has(plate))});
  }
  matched.sort((a,b)=>Number(b.newArrival)-Number(a.newArrival)||b.vehicle.days-a.vehicle.days);
  if(matched.length){
   const top=matched[0];
   const namedNew=matched.filter(x=>x.newArrival).length;
   add({id:'quote-stock',kind:'quotations',search:top.quote.plate,
    title:namedNew?namedNew+' cotação(ões) de veículos recém-identificados no estoque':'Cotações pendentes com veículo no estoque',
    detail:matched.length+' placa(s) com cotação ainda aberta aparecem no Dealer. Ex.: '+top.quote.plate+
     ' · '+name(top.vehicle)+'. Confira o andamento, sem presumir faturamento.',
    priority:'high',count:matched.length,amount:null,amountLabel:'Conferir status'});
  }
 }
 if(stock){
  const below=cars.filter(v=>numeric(v.cost)>0&&numeric(v.price)>0&&v.price<v.cost)
   .sort((a,b)=>(b.cost-b.price)-(a.cost-a.price));
  if(below.length){
   const top=below[0];
   const delta=below.reduce((sum,v)=>sum+(v.cost-v.price),0);
   add({id:'price-below-cost',kind:'stock',search:family(top),
    title:'Preço cadastrado abaixo do custo',
    detail:below.length+' veículo(s) com preço sugerido menor que custo registrado. Maior diferença: '+
     name(top)+' ('+brazil(top.cost-top.price)+'). Confira os valores antes de agir.',
    priority:'high',count:below.length,amount:delta,amountLabel:'Diferença cadastrada'});
  }
  if(old.length){
   const ranked=[...old].sort((a,b)=>numeric(b.cost)-numeric(a.cost)||b.days-a.days);
   const top=ranked[0];
   add({id:'aging-capital',kind:'stock',search:family(top),
    title:'Capital acima de 90 dias',
    detail:old.length+' veículo(s) com mais de 90 dias. '+name(top)+
     ' está há '+top.days+' dias. Analise giro e custo antes da próxima compra.',
    priority:'high',count:old.length,amount:agedCapital,amountLabel:'Capital registrado'});
  }
 }
 if(availableQuotes){
  const overdue=openQuotes.filter(r=>{
   const days=dateDays(String(r.date||''),today);
   return days!==null&&days>=10;
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if(overdue.length){
   const top=overdue[0],days=dateDays(top.date,today)!;
   add({id:'requote',kind:'quotations',search:top.plate,
    title:'Cotações aguardando nova abordagem',
    detail:overdue.length+' cotação(ões) abertas há pelo menos 10 dias. A mais antiga identificada: '+
     top.plate+' ('+days+' dias). Reavalie com o lojista.',
    priority:'medium',count:overdue.length,amount:null,amountLabel:'Calçar novamente'});
  }
 }
 if(stock){
  const groups=new Map<string,{label:string;count:number;capital:number;age:number;over90:number}>();
  for(const v of cars){
   const key=v.familyKey||v.brand+'|'+family(v);
   if(!key)continue;
   const prev=groups.get(key)||{label:family(v),count:0,capital:0,age:0,over90:0};
   prev.count++;prev.capital+=Math.max(0,numeric(v.cost));prev.age+=numeric(v.days);
   if(v.days>90)prev.over90++;
   groups.set(key,prev);
  }
  const concentrated=[...groups.values()].filter(x=>x.count>=4&&(x.over90>0||x.age/x.count>=45))
   .sort((a,b)=>b.over90-a.over90||b.capital-a.capital);
  if(concentrated.length){
   const top=concentrated[0];
   add({id:'model-pressure',kind:'stock',search:top.label,
    title:'Modelo com concentração de capital',
    detail:top.label+': '+top.count+' unidades, média de '+Math.round(top.age/top.count)+
     ' dias e '+top.over90+' acima de 90 dias. Confira o estoque antes de comprar outra unidade.',
    priority:'medium',count:top.count,amount:top.capital,amountLabel:'Capital registrado'});
  }
 }
 const order=(p:PrimeAction)=>p.priority==='high'?0:p.priority==='medium'?1:2;
 actions.sort((a,b)=>order(a)-order(b)||['quote-stock','price-below-cost','aging-capital','requote','model-pressure'].indexOf(a.id)-
  ['quote-stock','price-below-cost','aging-capital','requote','model-pressure'].indexOf(b.id));
 return {reportDate:stock?.reportDate||null,ageDays,
  stockSource:trusted?'shared':stockSource,totalVehicles:stock?.vehicles.length??null,
  quoteCount:availableQuotes?.length??null,
  agedCapital:stock?agedCapital:null,agedCount:stock?old.length:null,
  quoteMatches:availableQuotes&&stock?matched.length:null,actions};
}
export function primeCopyBriefing(briefing:PrimeBriefing):string{
 const base=briefing.reportDate?
  'Estoque Dealer: '+briefing.reportDate+' ('+(briefing.totalVehicles??'indisponível')+' veículos).':
  'Estoque Dealer: não confirmado.';
 const quotes=briefing.quoteCount===null?'Cotações: não confirmadas.':
  'Cotações: '+briefing.quoteCount+' registros consultados.';
 const list=briefing.actions.length?
  briefing.actions.map((a,i)=>(i+1)+'. '+a.title+'. '+a.detail+
   (a.amount===null?'':' '+a.amountLabel+': '+brazil(a.amount))).join('\n'):
  'Nenhuma prioridade automática identificada nas bases disponíveis.';
 return 'MOTYQ PRIME | Resumo operacional\n'+base+'\n'+quotes+'\n'+list+
  '\nIndicadores de conferência. Não são previsão de venda nem autorização de compra.';
}
