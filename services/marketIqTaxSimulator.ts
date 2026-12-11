/** MOTYQ IQ · prévia didática de CBS. Não substitui apuração fiscal. */
export type SellerTaxProfile='individual'|'mei'|'regular'|'simples'|'undocumented'|'unknown';
export type TaxScenarioInput={
  salePrice:number; purchasePrice:number; preparation:number; otherCosts:number;
  desiredMarginPercent:number; cbsRatePercent:number; simplesCreditPercent:number;
  seller:SellerTaxProfile;
};
export type TaxScenarioResult={
  saleDebit:number; purchaseCredit:number; netCbs:number; commercialMargin:number;
  marginPercent:number; maxPurchase:number|null;
};
const positive=(n:number)=>Number.isFinite(n)?Math.max(0,n):0;
const percent=(n:number)=>Math.min(100,positive(n));
export function calculateTaxScenario(input:TaxScenarioInput):TaxScenarioResult|null{
  if(input.seller==='unknown'||input.seller==='undocumented'&&input.salePrice<=0)return null;
  const sale=positive(input.salePrice),purchase=positive(input.purchasePrice);
  if(sale===0)return null;
  const cbs=percent(input.cbsRatePercent)/100;
  const simples=percent(input.simplesCreditPercent)/100;
  const prep=positive(input.preparation)+positive(input.otherCosts);
  // Fórmula financeira demonstrativa da palestra, sobre preço bruto "por dentro".
  // A legislação/documentação pode determinar outra base efetiva para a operação.
  const saleDebit=sale*cbs/(1+cbs);
  const credit=(amount:number)=>{
    if(input.seller==='individual'||input.seller==='mei')return amount*cbs;
    if(input.seller==='regular')return amount*cbs/(1+cbs);
    if(input.seller==='simples')return amount*simples;
    return 0;
  };
  const net=(amount:number)=>Math.max(0,saleDebit-credit(amount));
  const margin=(amount:number)=>sale-amount-prep-net(amount);
  const desired=sale*percent(input.desiredMarginPercent)/100;
  let maxPurchase:number|null=null;
  if(margin(0)>=desired){
    let low=0,high=sale;
    for(let i=0;i<55;i++){const mid=(low+high)/2; if(margin(mid)>=desired)low=mid;else high=mid;}
    maxPurchase=Math.floor(low*100)/100;
  }
  return {
    saleDebit,purchaseCredit:credit(purchase),netCbs:net(purchase),
    commercialMargin:margin(purchase),marginPercent:100*margin(purchase)/sale,
    maxPurchase
  };
}
export function normalizeCnpj(raw:string):string{
  return String(raw||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,14);
}
export function isValidCnpj(raw:string):boolean{
  const cnpj=normalizeCnpj(raw);
  if(!/^[A-Z0-9]{12}[0-9]{2}$/.test(cnpj))return false;
  if(!/^\d{14}$/.test(cnpj))return true; // CNPJs alfanuméricos: validação completa pelo provedor.
  if(/^(.)\1{13}$/.test(cnpj))return false;
  const digit=(base:string,weights:number[])=>{
    const sum=weights.reduce((total,w,i)=>total+Number(base[i])*w,0);
    const rem=sum%11;return rem<2?0:11-rem;
  };
  const d1=digit(cnpj,[5,4,3,2,9,8,7,6,5,4,3,2]);
  const d2=digit(cnpj,[6,5,4,3,2,9,8,7,6,5,4,3,2]);
  return d1===Number(cnpj[12])&&d2===Number(cnpj[13]);
}
export type CnpjPublicData={
 cnpj:string;razao_social:string;nome_fantasia?:string;
 municipio?:string;uf?:string;descricao_situacao_cadastral?:string;
 opcao_pelo_mei?:boolean|null;opcao_pelo_simples?:boolean|null;
};

/** Sugestão inicial da origem. 'regular' indica apenas não optante; não certifica IBS/CBS. */
export function classifySellerFromCnpj(data:CnpjPublicData):SellerTaxProfile {
 const status=(data.descricao_situacao_cadastral||'').trim().toUpperCase();
 if(status&&status!=='ATIVA')return 'unknown';
 if(data.opcao_pelo_mei===true)return 'mei';
 if(data.opcao_pelo_simples===true)return 'simples';
 if(data.opcao_pelo_simples===false&&data.opcao_pelo_mei===false)return 'regular';
 return 'unknown';
}
