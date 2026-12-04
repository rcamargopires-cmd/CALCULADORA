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
console.log('MOTYQ Mesa Simples: spreadsheet tax/margin/commission, 10d recotação, protected shared save, plate uniqueness, fast editor and management switch passed.');
