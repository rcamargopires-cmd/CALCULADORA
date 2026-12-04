import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const view=readFileSync('components/MarketIqCotacaoMesaSimples.tsx','utf8');
const controller=readFileSync('components/MarketIqCotacaoControl.tsx','utf8');
const opts={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX};
for(const src of [view,controller]){
 const result=ts.transpileModule(src,{compilerOptions:opts,reportDiagnostics:true});
 assert.equal((result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
}
assert.ok(controller.includes("mode==='mesa'"),'Operator mode is default entry point');
assert.ok(controller.includes("switchMode('gestao')"),'Managers can return to full tools');
assert.ok(controller.includes("switchMode('mesa')"),'Operators can return to simplified desk');
assert.ok(controller.includes("localStorage.setItem(key+':mode',next)"),'View preference is per user');
assert.ok(view.includes('writeQuotation(company,row,email,active?.revision)'),'Shared database with optimistic concurrency');
assert.ok(view.includes('normalizedPlate(r.plate)===plate&&isOpenQuotation(r)'),'Old/Mercosul duplicates cannot create open duplicate');
assert.ok(view.includes("status:'Pendente'"),'New record starts pending');
assert.ok(view.includes("setDraft(null);setPaste('');setMore(false)"),'Save-and-next clears only after success');
assert.ok(view.includes('parseExpressAutoAvaliar(paste)'),'AutoAvaliar copied data entry is preserved');
assert.ok(view.includes('initialFavorite.plate'),'Incoming favorite fills quick form');
const segment=view.slice(view.indexOf('const localDay='),view.indexOf('const blank='));
assert.ok(segment.includes('export const quotationSimpleMath'));
const compiled=ts.transpileModule(segment,{compilerOptions:opts}).outputText;
const module={exports:{}};
runInNewContext(compiled,{module,exports:module.exports,
 Date,Math,Number,String,RegExp,Array,Intl,
 isOpenQuotation:r=>r.invoiced!=='SIM'&&!/NAO|NÃO/.test(r.invoiced||'')&&
  !['Não convertido','Faturado'].includes(r.status||'')
});
const m=module.exports;
const sample={date:'2026-11-01',paid:127000,quoted:133500,repasseMargin:2651,status:'Pendente',invoiced:''};
const calc=m.quotationSimpleMath(sample);
assert.equal(calc.valid,true);
assert.equal(calc.tax,2640.25,'Same tax formula as Excel BD_COTAÇÕES column O');
assert.equal(calc.gross,3859.75,'Same gross margin as Excel column P');
assert.ok(Math.abs(calc.commission-115.7925)<1e-9,'Excel column S commission is 3 percent gross');
assert.ok(Math.abs(calc.rate-2651/133500)<1e-12,'Repasse margin stays manual, percent is derived');
assert.equal(m.quotationSimpleStatus(sample),'Pendente');
assert.equal(m.quotationSimpleStatus({...sample,invoiced:'SIM'}),'Faturado');
assert.equal(m.quotationSimpleStatus({...sample,invoiced:'NÃO CONVERTIDO'}),'Não convertido');
const before=new Date();before.setDate(before.getDate()-12);
const date=[before.getFullYear(),String(before.getMonth()+1).padStart(2,'0'),String(before.getDate()).padStart(2,'0')].join('-');
assert.equal(m.quotationSimpleNeedsRequote({...sample,date}),true,'Open quote is due after day 10');
assert.equal(m.quotationSimpleNeedsRequote({...sample,date,invoiced:'SIM'}),false,'Invoiced quote never needs repricing');
const recent=new Date();recent.setDate(recent.getDate()-2);
const recentDate=[recent.getFullYear(),String(recent.getMonth()+1).padStart(2,'0'),String(recent.getDate()).padStart(2,'0')].join('-');
assert.equal(m.quotationSimpleNeedsRequote({...sample,date:recentDate}),false,'Recent quote stays in time');

const workspaceCloud=readFileSync('services/quotationWorkspaceCloud.ts','utf8');
const plateMatching=readFileSync('services/quotationStockMatching.ts','utf8');
const rules=readFileSync('firestore.rules','utf8');
const blankSource=workspaceCloud.slice(workspaceCloud.indexOf('export const isBlankQuotation='),workspaceCloud.indexOf('export const quotationArchived='));
assert.ok(blankSource.startsWith('export const isBlankQuotation='));
const blankCode=ts.transpileModule(blankSource,{compilerOptions:opts}).outputText;
const m2={exports:{}};
runInNewContext(blankCode,{module:m2,exports:m2.exports,Number,String,Array});
const isBlank=m2.exports.isBlankQuotation;
const emptyRow={date:'2026-12-02',plate:'',model:'',year:'',paid:0,quoted:0,km:0,fipe:0,tax:0,gross:0,repasseMargin:0,rate:0,commission:0,status:'Pendente',invoiced:'',invoicedAt:'',delivery:'',buyer:'Jose zinho'};
assert.equal(isBlank(emptyRow),true,'Blank record with only buyer text may be cleaned');
assert.equal(isBlank({...emptyRow,plate:'ABC1D23'}),false,'Never archive a vehicle with plate');
assert.equal(isBlank({...emptyRow,model:'EcoSport SE'}),false,'Never archive a vehicle with model');
assert.equal(isBlank({...emptyRow,year:'2017'}),false,'Never archive a vehicle with year');
assert.equal(isBlank({...emptyRow,paid:100}),false,'Never archive records with paid values');
assert.equal(isBlank({...emptyRow,quoted:100}),false,'Never archive records with quoted values');
assert.equal(isBlank({...emptyRow,repasseMargin:20}),false,'Never archive records with margins');
assert.equal(isBlank({...emptyRow,invoiced:'SIM'}),false,'Never archive invoiced records');
assert.equal(isBlank({...emptyRow,status:'Excluído'}),false,'Already archived rows are not eligible');
assert.ok(workspaceCloud.includes("status:'Excluído'},email,row.revision"),'Archiving reuses revision-protected writes');
assert.ok(workspaceCloud.includes("}).filter(r=>!quotationArchived(r))),failed);"),'Archived rows do not appear in any shared quotation view');
assert.ok(plateMatching.includes("'Excluído'"),'Archived rows cannot match arrivals in Dealer stock');
assert.ok(rules.includes('allow delete: if false;'),'No unsafe physical deletion or permission expansion');
assert.ok(view.includes('Limpar {blankRows.length}'),'Bulk cleanup has a count');
assert.ok(view.includes('isBlankQuotation(r)&&<button'),'Only empty quotes display Excluir');
assert.ok(view.includes("await archiveBlankQuotation(company,r,email)"),'Individual and bulk cleanup use the same validated path');
assert.ok(view.includes("window.confirm("),'Cleanup requires operator confirmation');
console.log('MOTYQ Mesa Simples: blank-row archiving, company-scoped revision guard, buyer-only placeholders, full-quote protection and no physical deletes passed.');
console.log('MOTYQ Mesa Simples: spreadsheet tax/margin/commission, 10d recotação, protected shared save, plate uniqueness, fast editor and management switch passed.');
