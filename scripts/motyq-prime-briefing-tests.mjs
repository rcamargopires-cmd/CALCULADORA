import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const service=readFileSync('services/motyqPrimeBriefing.ts','utf8');
const ui=readFileSync('components/MotyqPrimeBriefing.tsx','utf8');
const parent=readFileSync('components/ManualPricingWorkspace.tsx','utf8');
const quoteService=readFileSync('services/quotationWorkspaceCloud.ts','utf8');
const quoteUI=readFileSync('components/MarketIqCotacaoControl.tsx','utf8');
const operator=readFileSync('components/MarketIqCotacaoMesaSimples.tsx','utf8');
const opts={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX};
for(const [name,src] of [['service',service],['UI',ui],['parent',parent],['quotations',quoteService],['quoteUI',quoteUI],['mesa',operator]]){
 const result=ts.transpileModule(src,{compilerOptions:opts,reportDiagnostics:true});
 assert.equal((result.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,name+' syntax errors');
}
assert.ok(parent.includes('<MotyqPrimeBriefing companyId={dealerCompanyId}'),'PRIME scoped by active company');
assert.ok(parent.includes("radarCloudState==='shared'?'shared'"),'Only confirmed stock is actionable');
assert.ok(parent.includes('setQuickStockRequest(previous=>'),'Radar action reuses existing stock search');
assert.ok(parent.includes('focusPlate={primeQuoteFocus.plate}'),'Quote action focuses exact vehicle');
assert.ok(operator.includes("setFilter('all');setQuery(focusPlate)"),'Filtered quote list routes to a specific plate');
assert.ok(quoteService.includes('getDocs(collectionFor(company))'),'Quote read is one-time and company scoped');
assert.ok(!ui.includes('setInterval('),'No extra polling or always-on reads');
assert.ok(ui.includes('onClick={()=>{void analyze();}}'),'User explicitly initiates cross-system scan');
assert.ok(ui.includes('onClick={()=>{void copy();}}'),'Clipboard only via user action');
assert.ok(ui.includes('Não consegui confirmar as cotações'),'Unavailable quotes never appear as 0');
const from=ts.transpileModule(service,{compilerOptions:opts}).outputText;
const mod={exports:{}};
const normalizedPlate=(raw)=>{
 const p=String(raw||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(/^[A-Z]{3}[0-9]{4}$/.test(p))return p.slice(0,4)+String.fromCharCode(65+Number(p[4]))+p.slice(5);
 return /^[A-Z]{3}[0-9][A-J][0-9]{2}$/.test(p)?p:'';
};
runInNewContext(from,{module:mod,exports:mod.exports,
 require:name=>name.includes('quotationStockMatching')?{
  normalizedPlate,isOpenQuotation:r=>String(r.invoiced||'').toUpperCase()!=='SIM'&&
   !/NÃO|NAO/.test(String(r.invoiced||'').toUpperCase())&&
   !['Faturado','Não convertido','Excluído'].includes(r.status||'')
 }:({}),
 Map,Set,Date,Number,String,Math,Array,RegExp,Intl});
const {buildPrimeBriefing,primeCopyBriefing}=mod.exports;
const v=(plate,model,days,cost,price,familyKey)=>({vehicleType:'car',plate,brand:'Fiat',model,days,cost,price,familyKey,store:'Sorocaba'});
const current={reportDate:'2026-12-04',vehicles:[
 v('ABC1C34','Toro Ranch',110,110000,97000,'FIAT|TORO'),
 v('DEF1A23','Toro Endurance',45,100000,117000,'FIAT|TORO'),
 v('KLM1A23','Creta Limited',98,92000,98000,'HYUNDAI|CRETA'),
 v('TUV1A23','Creta Platinum',46,95000,103000,'HYUNDAI|CRETA'),
 v('TUV1B23','Creta',48,98000,105000,'HYUNDAI|CRETA'),
 v('TUV1C23','Creta',44,93000,101000,'HYUNDAI|CRETA')
]};
const prior={reportDate:'2026-12-03',vehicles:[current.vehicles[1]]};
const q=(plate,date,invoiced='',status='Pendente')=>({plate,date,invoiced,status,paid:50000,quoted:60000});
const quotes=[q('ABC-1234','2026-11-20'),q('NOO1A23','2026-11-01'),q('DEF1A23','2026-12-01','SIM')];
const complete=buildPrimeBriefing({current,previous:prior,quotes,stockSource:'shared',today:'2026-12-05'});
assert.equal(complete.totalVehicles,6);
assert.equal(complete.ageDays,1);
assert.equal(complete.agedCount,2);
assert.equal(complete.agedCapital,202000);
assert.equal(complete.quoteMatches,1,'Legacy and Mercosul plate format must match');
assert.equal(complete.actions[0].id,'quote-stock','Matching open quote is top action');
assert.ok(complete.actions[0].title.includes('recém-identificados'),'Arrival must be based on prior published snapshot');
assert.equal(complete.actions.find(a=>a.id==='price-below-cost').amount,13000);
assert.equal(complete.actions.find(a=>a.id==='requote').count,2);
assert.equal(complete.actions.find(a=>a.id==='model-pressure').count,4);
assert.ok(complete.actions.find(a=>a.id==='model-pressure').detail.includes('CRETA'),'Family grouping remains exact');
const copy=primeCopyBriefing(complete);
assert.ok(copy.includes('R$')&&copy.toLowerCase().includes('não')&&copy.includes('MOTYQ PRIME'));
const noPrior=buildPrimeBriefing({...{current,quotes,stockSource:'shared',today:'2026-12-05'},previous:null});
assert.ok(!noPrior.actions[0].title.includes('recém-identificados'),'No false stock entry claims without previous snapshot');
const missingQuotes=buildPrimeBriefing({current,previous:prior,quotes:null,stockSource:'shared',today:'2026-12-05'});
assert.equal(missingQuotes.quoteCount,null);
assert.equal(missingQuotes.quoteMatches,null);
assert.ok(!missingQuotes.actions.some(a=>a.kind==='quotations'));
const offline=buildPrimeBriefing({current,previous:prior,quotes,stockSource:'cache',today:'2026-12-05'});
assert.equal(offline.totalVehicles,null,'Local cache is not verified for executive decisions');
assert.equal(offline.agedCapital,null);
assert.equal(offline.quoteMatches,null);
assert.ok(offline.actions.every(a=>a.kind==='quotations'));
const invalid=buildPrimeBriefing({current:{...current,reportDate:'not-a-date'},previous:null,quotes:[],stockSource:'shared',today:'2026-12-05'});
assert.equal(invalid.ageDays,null,'Bad report dates cannot claim freshness');
const closed=buildPrimeBriefing({current,previous:prior,quotes:[q('ABC-1234','2026-11-11','SIM')],stockSource:'shared',today:'2026-12-05'});
assert.equal(closed.quoteMatches,0,'Faturado is not a pending sale');
assert.ok(!closed.actions.some(a=>a.kind==='quotations'));
console.log('MOTYQ PRIME: cross-module matches, truthful Dealer freshness, stock aging, price/cost, concentration, open quote, export, privacy and explicit read passed.');
)&&copy.toLowerCase().includes('não')&&copy.includes('MOTYQ PRIME'));
const noPrior=buildPrimeBriefing({...{current,quotes,stockSource:'shared',today:'2026-12-05'},previous:null});
assert.ok(!noPrior.actions[0].title.includes('recém-identificados'),'No false stock entry claims without previous snapshot');
const missingQuotes=buildPrimeBriefing({current,previous:prior,quotes:null,stockSource:'shared',today:'2026-12-05'});
assert.equal(missingQuotes.quoteCount,null);
assert.equal(missingQuotes.quoteMatches,null);
assert.ok(!missingQuotes.actions.some(a=>a.kind==='quotations'));
const offline=buildPrimeBriefing({current,previous:prior,quotes,stockSource:'cache',today:'2026-12-05'});
assert.equal(offline.totalVehicles,null,'Local cache is not verified for executive decisions');
assert.equal(offline.agedCapital,null);
assert.equal(offline.quoteMatches,null);
assert.ok(offline.actions.every(a=>a.kind==='quotations'));
const invalid=buildPrimeBriefing({current:{...current,reportDate:'not-a-date'},previous:null,quotes:[],stockSource:'shared',today:'2026-12-05'});
assert.equal(invalid.ageDays,null,'Bad report dates cannot claim freshness');
const closed=buildPrimeBriefing({current,previous:prior,quotes:[q('ABC-1234','2026-11-11','SIM')],stockSource:'shared',today:'2026-12-05'});
assert.equal(closed.quoteMatches,0,'Faturado is not a pending sale');
assert.ok(!closed.actions.some(a=>a.kind==='quotations'));
console.log('MOTYQ PRIME: cross-module matches, truthful Dealer freshness, stock aging, price/cost, concentration, open quote, export, privacy and explicit read passed.');
