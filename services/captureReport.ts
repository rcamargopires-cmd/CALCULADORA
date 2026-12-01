import * as XLSX from 'xlsx';

export const MESA_TARGET = 0.20;
export type CaptureRecord = { name:string; a:number; u:number; c:number; target:number };
export type CaptureStore = CaptureRecord & {people:CaptureRecord[]};
export type CaptureMonth = {period:string; stores:CaptureStore[]; status:'open'|'closed'; revision:number};
export const captured=(r:CaptureRecord)=>r.u+r.c;
export const conversion=(r:CaptureRecord)=>r.a?captured(r)/r.a:0;
export const totals=(stores:CaptureRecord[])=>stores.reduce((t,r)=>({a:t.a+r.a,u:t.u+r.u,c:t.c+r.c,name:'Total',target:0}),{name:'Total',a:0,u:0,c:0,target:0});
export const hasMismatch=(s:CaptureStore)=>{const t=totals(s.people);return !!s.people.length&&(t.a!==s.a||t.u!==s.u||t.c!==s.c)};
export const validPeriod=(v:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const newRecord=(name=''):CaptureRecord=>({name,a:0,u:0,c:0,target:MESA_TARGET});
export const zeroStores=(stores:CaptureStore[]):CaptureStore[]=>stores.map(s=>({...newRecord(s.name),target:MESA_TARGET,people:s.people.map(p=>({...newRecord(p.name),target:MESA_TARGET}))}));
export function validateStores(stores:CaptureStore[]){
  const valid=(r:CaptureRecord)=>typeof r.name==='string'&&r.name.trim().length>0&&r.name.length<=200&&[r.a,r.u,r.c].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)&&Number.isFinite(r.target)&&r.target>=0&&r.target<=1;
  if(!Array.isArray(stores)||stores.length>200||stores.some(s=>!valid(s)||!Array.isArray(s.people)||s.people.some(p=>!valid(p)))||stores.reduce((n,s)=>n+s.people.length,0)>3000)throw Error('Revise os dados: nomes, números inteiros não negativos, metas de 0 a 100% e limite de 200 lojas/3.000 vendedores.');
  if(new TextEncoder().encode(JSON.stringify(stores)).length>700000)throw Error('Relatório muito grande para uma competência.');
}
const norm=(v:unknown)=>String(v??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export async function importCaptureWorkbook(file:File):Promise<CaptureStore[]> {
  if(file.size>10000000)throw Error('Use um arquivo de até 10 MB.');
  const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
  if(!book.SheetNames.length)throw Error('Planilha vazia.');
  const rows=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]],{header:1,raw:true,blankrows:true,defval:null});
  const headers=rows.findIndex(r=>norm(r[0]).includes('loja')&&norm(r[1])==='avaliados'&&norm(r[2])==='utilizados'&&norm(r[3])==='comprados'&&norm(r[4])==='captacao'&&norm(r[5])==='meta');
  if(headers<0)throw Error('Cabeçalho incompatível com o modelo de captação.');
  let group:CaptureStore|undefined;let blank=true;const result:CaptureStore[]=[];
  for(let i=headers+1;i<rows.length;i++){
    const r=rows[i]; if(!String(r[0]??'').trim()){blank=true;continue;}
    const counts=r.slice(1,4); const m=r[5]; const target=typeof m==='string'&&m.includes('%')?Number(m.replace('%','').replace(',','.'))/100:Number(m);
    if(counts.length!==3||counts.some(v=>v===null||v===undefined||v===''||!Number.isSafeInteger(Number(v))||Number(v)<0)||m===null||m===undefined||m===''||!Number.isFinite(target)||target<0||target>1)throw Error('Dados inválidos na linha '+(i+1)+'.');
    const record={name:String(r[0]).trim(),a:Number(r[1]),u:Number(r[2]),c:Number(r[3]),target:MESA_TARGET};
    if(blank||!group){group={...record,people:[]};result.push(group);}else group.people.push(record);
    blank=false;
  }
  if(!result.length)throw Error('Não há registros para importar.');
  validateStores(result);return result;
}
