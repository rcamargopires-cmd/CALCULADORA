import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const favorite=readFileSync('services/marketIqAutoAvaliarFavorite.ts','utf8');
const ui=readFileSync('components/MarketIqCotacaoControl.tsx','utf8');
const parent=readFileSync('components/ManualPricingWorkspace.tsx','utf8');
const opts={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX};
for(const src of [favorite,ui,parent]){
 const result=ts.transpileModule(src,{compilerOptions:opts,reportDiagnostics:true});
 assert.equal(result.diagnostics?.filter(x=>x.category===ts.DiagnosticCategory.Error).length||0,0);
}
const out=ts.transpileModule(favorite,{compilerOptions:opts}).outputText;
const module={exports:{}};
runInNewContext(out,{
 module,exports:module.exports,URL,
 require:()=>({cleanExpressVehicle:()=>({model:'Polo',yearModel:'2025',plate:'ABC1C34'})}),
 Number,String,Array,JSON,RegExp,Set,Math,Error
});
const code=module.exports.getAutoAvaliarCotacaoBookmarklet('https://app.motyq.com.br');
assert.ok(code.startsWith('javascript:(function captureVisibleAutoAvaliarCard('));
assert.ok(!code.includes('fetch(')&&!code.includes('document.cookie')&&!code.includes('localStorage'));
assert.ok(code.includes('autoavaliar.com.br')&&code.includes('confirm('));
assert.throws(()=>module.exports.getAutoAvaliarCotacaoBookmarklet('https://evil.example'));
let opened='',alerts=[];
const sample=['Avaliações','POLO 1.0 MPI TRACK MANUAL','Origem','NACIONAL','Placa','ABC1C34','Ano','2025/2025','Km','39.318','REFERÊNCIAS','FIPE','Valor','R$ 73.315,00'].join('\n');
runInNewContext(code.slice('javascript:'.length),{
 location:{hostname:'portal.autoavaliar.com.br'},
 document:{body:{innerText:sample},querySelectorAll:()=>[]},
 window:{open:url=>{opened=url;return {opener:{}}}},
 confirm:()=>true,alert:x=>alerts.push(x),
 Number,String,Math,JSON,RegExp,Array,Set,Error,encodeURIComponent
});
assert.ok(opened.startsWith('https://app.motyq.com.br/?iq=1&cotacaoExpress=1#motyq-autoavaliar='));
assert.ok(opened.includes('ABC1C34'));
assert.equal(alerts.length,0);
assert.ok(ui.includes('getAutoAvaliarCotacaoBookmarklet(window.location.origin)'));
assert.ok(ui.includes('initialFavorite?:ExpressVehicleExtract|null'));
assert.ok(ui.includes('setExpressDraft({...empty()'));
assert.ok(ui.includes('setExpressOpen(true)'));
assert.ok(parent.includes("get('cotacaoExpress')==='1'"));
assert.ok(parent.includes('<MarketIqCotacaoControl user={user} initialFavorite={favoriteCotacaoIncoming}'), 'AutoAvaliar one-click handoff remains mounted on quotations route');
assert.ok(parent.includes('setFavoriteCotacaoIncoming(captured)'));
console.log('One-click Cotação Expressa favorite: restricted visible capture, review, route and prefill passed.');
