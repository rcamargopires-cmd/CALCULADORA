/** Text pasted by an operator from an AutoAvaliar appraisal, never a live integration.
 * Only clearly labelled fields are accepted; missing or ambiguous data stays editable.
 */
export type ExpressVehicleData={plate:string;model:string;year:string;km:number;fipe:number;appraiser:string;company:string};
const normalize=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim();
const clean=(v:string)=>v.replace(/^[\s:;=\-–]+/,'').trim().slice(0,200);
const extract=(lines:string[],labels:string[]):string=>{
 for(const line of lines){
  for(const label of labels){
   const re=new RegExp('^\\s*'+label+'\\s*(?:[:=\\t\\-–]\\s*|\\s{2,})(.+?)\\s*$','i');
   const m=line.match(re);
   if(m&&clean(m[1]))return clean(m[1]);
  }
 }
 return '';
};
const moneyNumber=(v:string)=>{
 const cleaned=v.replace(/R\$/gi,'').replace(/\s/g,'');
 if(!cleaned)return 0;
 const normalized=cleaned.includes(',')?cleaned.replace(/\./g,'').replace(',','.'):
  /^\d{1,3}(?:\.\d{3})+$/.test(cleaned)?cleaned.replace(/\./g,''):cleaned;
 const n=Number(normalized);
 return Number.isFinite(n)&&n>0&&n<10000000?n:0;
};
export function parseExpressAutoAvaliar(raw:string):ExpressVehicleData{
 const lines=String(raw||'').slice(0,16000).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const plateInput=extract(lines,['PLACA(?: DO VEICULO)?','VEICULO\\s*[-/]\\s*PLACA']);
 const plateMatch=plateInput.match(/\b[A-Z]{3}[-\s]?[0-9][A-Z0-9][0-9]{2}\b/i);
 const model=extract(lines,['MODELO(?: DO VEICULO)?','VEICULO','DESCRICAO(?: DO VEICULO)?','VERSAO']);
 const brand=extract(lines,['MARCA','FABRICANTE']);
 const yearText=extract(lines,['ANO\\s*(?:FAB\\.?\\s*[/\\-]\\s*MOD\\.?|FABRICACAO\\s*[/\\-]\\s*MODELO|MODELO)','ANO\\s*[/\\-]\\s*MODELO','ANO']);
 const yearMatch=yearText.match(/(?:19|20)\d{2}(?:\s*[/\\-]\s*(?:19|20)\d{2})?/);
 const mileage=moneyNumber(extract(lines,['QUILOMETRAGEM','KM(?: ATUAL)?']));
 const fipe=moneyNumber(extract(lines,['VALOR\\s*(?:DA\\s*)?FIPE','FIPE']));
 return {plate:plateMatch?.[0]?.replace(/[^A-Z0-9]/gi,'').toUpperCase()||'',
  model:([brand,model].filter(Boolean).join(' ')).slice(0,200),
  year:yearMatch?.[0]?.replace(/\s/g,'')||'',
  km:mileage>0&&mileage<=999999?Math.round(mileage):0,
  fipe,appraiser:extract(lines,['AVALIADOR','RESPONSAVEL PELA AVALIACAO']),
  company:extract(lines,['EMPRESA','LOJA','UNIDADE'])};
}
