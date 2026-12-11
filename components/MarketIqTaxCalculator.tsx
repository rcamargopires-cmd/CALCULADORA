import React,{useState,useMemo,useCallback,useEffect,useRef} from 'react';
import {Building2,Calculator,ExternalLink,Search,ShieldAlert} from 'lucide-react';
import {calculateTaxScenario,classifySellerFromCnpj,isValidCnpj,normalizeCnpj,type CnpjPublicData,type SellerTaxProfile} from '../services/marketIqTaxSimulator';

const fmt=(number:number)=>number.toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:2});
const n=(v:string)=>{const value=Number(v.replace(',','.'));return Number.isFinite(value)?Math.max(0,value):0;};
const field='mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-950 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-200';
const labels:Record<SellerTaxProfile,string>={
 individual:'Pessoa física (CPF)',mei:'MEI',regular:'PJ fora do Simples (regime regular a confirmar)',
 simples:'PJ Simples, CBS no DAS (hipótese)',undocumented:'Sem documento fiscal',unknown:'Não identificado'
};
export default function MarketIqTaxCalculator(){
 const [cnpj,setCnpj]=useState('');
 const [company,setCompany]=useState<CnpjPublicData|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [checkedAt,setCheckedAt]=useState<number|null>(null);
 const lookupController=useRef<AbortController|null>(null);
 const lookupSeq=useRef(0),lastFetchedCnpj=useRef(''),inFlightCnpj=useRef('');
 const [seller,setSeller]=useState<SellerTaxProfile>('individual');
 const [sale,setSale]=useState('105060'),[purchase,setPurchase]=useState('92000');
 const [prep,setPrep]=useState('2000'),[other,setOther]=useState('0');
 const [desired,setDesired]=useState('10'),[cbs,setCbs]=useState('10.5'),[simplesCredit,setSimplesCredit]=useState('1');
 const [documented,setDocumented]=useState(false);
 const [taxParametersConfirmed,setTaxParametersConfirmed]=useState(false);
 const result=useMemo(()=>calculateTaxScenario({
  salePrice:n(sale),purchasePrice:n(purchase),preparation:n(prep),otherCosts:n(other),
  desiredMarginPercent:n(desired),cbsRatePercent:n(cbs),simplesCreditPercent:n(simplesCredit),seller
 }),[sale,purchase,prep,other,desired,cbs,simplesCredit,seller]);
 const lookup=useCallback(async(clean:string)=>{
  if(lastFetchedCnpj.current===clean||inFlightCnpj.current===clean)return;
  lookupController.current?.abort();
  const controller=new AbortController(),id=++lookupSeq.current;
  lookupController.current=controller;inFlightCnpj.current=clean;
  setError('');setCompany(null);setCheckedAt(null);setBusy(true);
  setSeller('unknown');setTaxParametersConfirmed(false);setDocumented(false);
  const timeout=window.setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch('https://brasilapi.com.br/api/cnpj/v1/'+encodeURIComponent(clean),{signal:controller.signal,cache:'no-store'});
   if(!response.ok)throw new Error(response.status===404?'CNPJ não localizado.':'Consulta pública indisponível ('+response.status+').');
   const body:CnpjPublicData=await response.json();
   if(normalizeCnpj(body.cnpj)!==clean||!body.razao_social)throw new Error('Dados inconsistentes. Consulte o cadastro oficial.');
   if(id!==lookupSeq.current)return;
   lastFetchedCnpj.current=clean;setCompany(body);setCheckedAt(Date.now());
   setSeller(classifySellerFromCnpj(body));
  }catch(e:any){
   if(id!==lookupSeq.current)return;
   setError(e?.name==='AbortError'?'Consulta demorou demais. Confirme pelo portal oficial.':String(e?.message||'Não foi possível consultar este CNPJ.'));
  }finally{
   window.clearTimeout(timeout);
   if(id===lookupSeq.current){inFlightCnpj.current='';lookupController.current=null;setBusy(false);}
  }
 },[]);
 useEffect(()=>{
  const clean=normalizeCnpj(cnpj);
  if(!isValidCnpj(clean))return;
  const timer=window.setTimeout(()=>{void lookup(clean);},650);
  return ()=>window.clearTimeout(timer);
 },[cnpj,lookup]);
 useEffect(()=>()=>{lookupSeq.current++;lookupController.current?.abort();},[]);
 const consult=(event:React.FormEvent)=>{
  event.preventDefault();
  const clean=normalizeCnpj(cnpj);
  if(!isValidCnpj(clean)){setError('Informe um CNPJ válido, com 14 caracteres.');return;}
  lastFetchedCnpj.current='';void lookup(clean);
 };
 const copySummary=()=>{
  if(!result)return;
  const data=[
   'MOTYQ IQ · SIMULAÇÃO DIDÁTICA CBS 2027',
   company?'Empresa: '+company.razao_social+' · CNPJ '+company.cnpj:'Origem: '+labels[seller],
   'Cenário fiscal selecionado (pendente de validação): '+labels[seller],
   'Venda: '+fmt(n(sale)),'Compra: '+fmt(n(purchase)),
   'CBS demonstrativa sobre venda: '+fmt(result.saleDebit),
   'Crédito hipotético: '+fmt(result.purchaseCredit),
   'CBS líquida estimada: '+fmt(result.netCbs),
   'Margem após CBS e custos informados: '+fmt(result.commercialMargin),
   'Teto hipotético de compra: '+(result.maxPurchase===null?'Indisponível':fmt(result.maxPurchase)),
   'SIMULAÇÃO: não inclui IBS, ICMS, IRPJ, CSLL, PIS/Cofins de transição ou demais custos. Depende de documento fiscal e validação contábil.'
  ].join('\n');
  void navigator.clipboard?.writeText(data);
 };
 return <section className="space-y-5" aria-label="Calculadora tributária de compra 2027">
  <header className="rounded-2xl bg-[#153f51] p-5 text-white">
   <p className="text-xs font-black uppercase tracking-[.15em] text-cyan-200">MOTYQ IQ · LABORATÓRIO 2027</p>
   <h2 className="mt-1 flex items-center gap-2 text-2xl font-black"><Calculator size={25}/>Calculadora Tributária de Compra</h2>
   <p className="mt-2 text-sm text-cyan-50">Digite o CNPJ para consultar automaticamente a empresa e sugerir um cenário fiscal. Não altera a sugestão oficial da Mesa.</p>
  </header>
  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
   <h3 className="flex items-center gap-2 font-black text-slate-950"><Building2 size={20}/>Quem está vendendo o carro?</h3>
   <p className="mt-1 text-xs text-slate-600">A busca começa automaticamente após um CNPJ válido de 14 caracteres. Para pessoa física, selecione CPF sem informar dados pessoais.</p>
   <form onSubmit={consult} className="mt-4 flex flex-col gap-2 sm:flex-row">
    <label className="flex-1 text-sm font-semibold text-slate-800">CNPJ do vendedor
     <input aria-label="CNPJ do vendedor" inputMode="text" maxLength={18} autoComplete="off"
      placeholder="00.000.000/0001-00" className={field} value={cnpj}
      onChange={e=>{lookupSeq.current++;lookupController.current?.abort();lookupController.current=null;inFlightCnpj.current='';lastFetchedCnpj.current='';setBusy(false);setCnpj(e.target.value);setCompany(null);setCheckedAt(null);setSeller('unknown');setDocumented(false);setTaxParametersConfirmed(false);setError('');}}/>
    </label>
    <button disabled={busy} type="submit" className="self-end rounded-xl bg-[#0b7199] px-5 py-3 font-black text-white disabled:opacity-60"><Search size={17} className="mr-1 inline"/>{busy?'Consultando...':'Consultar novamente'}</button>
   </form>
   {busy&&<p role="status" className="mt-3 text-sm font-semibold text-cyan-800">Pesquisando empresa e enquadramento cadastral…</p>}
   {error&&<p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-900">{error}</p>}
   {company&&<div className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50 p-4">
    <p className="font-black text-slate-950">{company.razao_social}</p>
    {company.nome_fantasia&&<p className="text-sm text-slate-800">{company.nome_fantasia}</p>}
    <p className="mt-2 text-sm text-slate-800">{company.municipio||'Cidade não informada'}{company.uf?' / '+company.uf:''} · Situação: {company.descricao_situacao_cadastral||'não informada'}</p>
    <p className="mt-1 text-xs text-slate-700">MEI: {company.opcao_pelo_mei===null||company.opcao_pelo_mei===undefined?'não informado':company.opcao_pelo_mei?'sim':'não'} · Simples: {company.opcao_pelo_simples===null||company.opcao_pelo_simples===undefined?'não informado':company.opcao_pelo_simples?'sim':'não'}</p>
    <p className="mt-2 text-xs text-slate-700">Consulta pública automática (BrasilAPI){checkedAt?' em '+new Date(checkedAt).toLocaleString('pt-BR'):''}. Sugestão de regime preenchida abaixo: confirme a opção de IBS/CBS em 2027 e a documentação fiscal antes de usar os valores.</p>
    {company.descricao_situacao_cadastral&&company.descricao_situacao_cadastral.toUpperCase()!=='ATIVA'&&<p className="mt-2 text-sm font-bold text-amber-900">Situação cadastral não ativa. Enquadramento fiscal exige análise manual.</p>}
    {(company.opcao_pelo_mei==null||company.opcao_pelo_simples==null)&&<p className="mt-2 text-sm font-bold text-amber-900">Consulta sem todos os indicadores de Simples/MEI. O MOTYQ não presume enquadramento.</p>}
   </div>}
   <div className="mt-4 flex flex-wrap gap-4 text-xs font-bold">
    <a className="inline-flex items-center gap-1 text-cyan-800 underline" href="https://www.gov.br/pt-br/servicos/consultar-cadastro-nacional-de-pessoas-juridicas" target="_blank" rel="noopener noreferrer">Confirmar CNPJ na Receita <ExternalLink size={13}/></a>
    <a className="inline-flex items-center gap-1 text-cyan-800 underline" href="https://www8.receita.fazenda.gov.br/simplesnacional/aplicacoes.aspx?id=21" target="_blank" rel="noopener noreferrer">Consultar optante Simples <ExternalLink size={13}/></a>
   </div>
   <label className="mt-4 block text-sm font-semibold text-slate-800">Origem fiscal sugerida pelo CNPJ (confirme antes de calcular)
    <select className={field} value={seller} onChange={e=>{setSeller(e.target.value as SellerTaxProfile);setDocumented(false);}}>
     {Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select>
   </label>
   <label className="mt-3 flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" checked={documented} onChange={e=>setDocumented(e.target.checked)} className="mt-1"/>Documento de aquisição e elegibilidade do crédito conferidos pela mesa/contabilidade</label>
  </div>
  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
   <h3 className="font-black text-slate-950">Valores para simular</h3>
   <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {([
     ['Preço estimado de venda (R$)',sale,setSale],
     ['Valor proposto de compra (R$)',purchase,setPurchase],
     ['Preparação (R$)',prep,setPrep],
     ['Outros custos (R$)',other,setOther],
     ['Margem desejada sobre venda (%)',desired,setDesired],
     ['CBS estimada (%)',cbs,setCbs],
     ['Crédito Simples hipotético (%)',simplesCredit,setSimplesCredit]
    ] as [string,string,React.Dispatch<React.SetStateAction<string>>][]).map(([label,value,update])=>
      <label key={label} className="text-sm font-semibold text-slate-800">{label}
       <input className={field} type="number" min="0" step="0.01" value={value} onChange={e=>{update(e.target.value);setTaxParametersConfirmed(false);}}/>
      </label>)}
   </div>
   <label className="mt-4 flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" checked={taxParametersConfirmed} onChange={e=>setTaxParametersConfirmed(e.target.checked)} className="mt-1"/>
    Taxas e regime tributário da operação conferidos com a contabilidade (sem transformar a simulação em apuração oficial).
   </label>
   <p className="mt-3 text-xs leading-5 text-amber-900">Percentuais iniciais reproduzem o exemplo didático da palestra e podem não ser os aplicáveis à operação. Crédito de empresas do Simples não é fixo em 1%. Esta prévia considera somente a CBS, sem IBS, ICMS e demais tributos.</p>
  </div>
  {result?<div className="rounded-2xl border border-cyan-200 bg-[#f3fafb] p-5">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
     {([
      ['CBS estimada na venda',fmt(result.saleDebit)],
      ['Crédito simulado na compra',fmt(result.purchaseCredit)],
      ['CBS líquida estimada',fmt(result.netCbs)],
      ['Margem estimada após CBS',fmt(result.commercialMargin)]
     ] as const).map(([label,value])=>
      <div key={label} className="rounded-xl bg-white p-4"><p className="text-xs font-semibold text-slate-700">{label}</p><p className="mt-2 text-xl font-black text-[#10394b]">{value}</p></div>)}
    </div>
    <div className="mt-4 rounded-xl border border-cyan-300 bg-white p-5">
     <p className="text-sm font-bold text-slate-700">Teto de compra para a margem informada (hipótese CBS)</p>
     <p className="mt-1 text-3xl font-black text-[#0b7199]">{result.maxPurchase===null?'Não viável':fmt(result.maxPurchase)}</p>
     <p className="mt-2 text-sm text-slate-800">Margem projetada: {result.marginPercent.toFixed(2).replace('.',',')}% · Sem consideração da regra comercial de 15% e dos R$ 8 mil de repasse.</p>
     {(!documented||!taxParametersConfirmed)&&<p className="mt-3 flex items-start gap-2 text-sm font-bold text-amber-900"><ShieldAlert size={18} className="shrink-0"/>Resultado provisório: confirme origem, nota fiscal e parâmetros antes de utilizar em decisão.</p>}
     <button type="button" onClick={copySummary} className="mt-4 rounded-lg border border-cyan-400 px-4 py-2 text-sm font-black text-cyan-900">Copiar resumo da simulação</button>
    </div>
   </div>:<p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 font-semibold text-amber-950">Selecione o enquadramento fiscal do vendedor para visualizar uma hipótese de cálculo. O CNPJ isolado não determina o imposto da operação.</p>}
  <p className="text-xs leading-5 text-slate-600">Base legal a confirmar para cada operação: LC 214/2025, art. 171, e regulamentação vigente. Simulação informativa e não vinculante. Não grava dados fiscais nem altera avaliações existentes.</p>
 </section>;

}
