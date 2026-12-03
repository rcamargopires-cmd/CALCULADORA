import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const source=readFileSync('services/quotationStockMatching.ts','utf8')
 .replace("import {getDocs,collection} from 'firebase/firestore';","")
 .replace("import {db} from '../firebase';","");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
assert.equal((compiled.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const m=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputText).toString('base64'));
assert.equal(m.normalizedPlate('ABC-1234'),'ABC1C34');
assert.equal(m.normalizedPlate('abc1c34'),'ABC1C34');
assert.equal(m.normalizedPlate('ABC-1034'),'ABC1A34');
assert.equal(m.normalizedPlate('ABC-1934'),'ABC1J34');
assert.equal(m.normalizedPlate('ABC1K34'),'');
assert.equal(m.normalizedPlate('ABC123'),'');
assert.equal(m.normalizedPlate('TRACKER'),'');
assert.equal(m.normalizedPlate(''),'');
const stock=plates=>({vehicles:plates.map((plate,i)=>({plate,model:'CRETA',store:'SOROCABA',days:i+2}))});
const quote=plate=>({plate,status:'Pendente',invoiced:''});
const oldQuote=quote('ABC-1234'),mercosulQuote=quote('abc1c34');
assert.equal(m.indexStockByPlate(stock(['ABC1C34'])).get('ABC1C34')?.model,'CRETA');
assert.equal(m.indexStockByPlate(stock(['ABC-1234'])).get('ABC1C34')?.model,'CRETA');
const current=stock(['ABC1C34']);
const matched=m.matchOpenQuotations([oldQuote,mercosulQuote],current,stock([]));
assert.equal(matched.length,1,'Two representations are one vehicle, no duplicate alert');
assert.equal(matched[0].count,2);
assert.equal(matched[0].newlyEntered,true);
assert.equal(m.matchOpenQuotations([oldQuote],current,stock(['ABC-1234']))[0].newlyEntered,false,
 'Format conversion is not a new inventory arrival');
assert.equal(m.matchOpenQuotations([oldQuote],stock(['ABC-1234']),stock(['ABC1C34']))[0].newlyEntered,false);
assert.equal(m.matchOpenQuotations([{...oldQuote,status:'Faturado'}],current).length,0);
assert.equal(m.matchOpenQuotations([{...oldQuote,invoiced:'SIM'}],current).length,0);
assert.equal(m.matchOpenQuotations([quote('ABC-9999')],current).length,0);
console.log('Plate equivalence old/Mercosul, duplicate prevention, false arrivals and open-quotation checks passed.');
