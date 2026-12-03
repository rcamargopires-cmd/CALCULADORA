import {cleanExpressVehicle,type ExpressVehicleExtract} from './marketIqExpress';

export const AUTOAVALIAR_FAVORITE_HASH_KEY='motyq-autoavaliar';

/** Runs only when the operator clicks their favorite INSIDE the authenticated
 * AutoAvaliar page. No APIs, scraping endpoints, cookies, storage or network.
 * Only explicit vehicle-card fields are sent after on-screen confirmation.
 * This function must remain self-contained: toString() becomes a bookmarklet.
 */
function captureVisibleAutoAvaliarCard(targetOrigin:string,forCotacao:boolean|null=null){
 try{
  const host=String(location.hostname||'').toLowerCase();
  if(host!=='autoavaliar.com.br'&&!host.endsWith('.autoavaliar.com.br')){
   alert('Abra uma avaliação na plataforma AutoAvaliar antes de clicar em Enviar ao Motyq.');
   return;
  }
  const text=String(document.body?.innerText||'').slice(0,110000);
  const lines=text.split(/\r?\n/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const normalize=(s:string)=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  const lineNorm=lines.map(normalize);
  // AutoAvaliar can render each field as two separate spans or two table
  // columns. body.innerText may also prefix labels with icon glyphs, so
  // matching only "^Placa"/"^Ano" discards otherwise visible vehicle data.
  const cleanLabel=(s:string)=>normalize(s).replace(/^[^A-Z0-9]{0,18}/,'').trim();
  const firstOrigin=lineNorm.findIndex(s=>/^ORIGEM(?:\s|$)/.test(cleanLabel(s)));
  if(firstOrigin<1){
   alert('Não encontrei o quadro Origem / Placa / Ano. Abra uma avaliação completa no AutoAvaliar.');
   return;
  }
  const cardEnd=Math.min(lines.length,firstOrigin+75);
  const validValue=(key:string,value:string):boolean=>{
   const v=normalize(value).trim();
   if(key==='PLACA')return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v.replace(/[\s-]/g,''));
   if(key==='ANO')return /\b(?:19|20)\d{2}\s*[/\-]\s*(?:19|20)\d{2}\b/.test(v);
   if(key==='KM')return /^\d{1,3}(?:[.,]\d{3}){0,2}$/.test(v)||/^\d{4,6}$/.test(v);
   return Boolean(v)&&v.length<75;
  };
  const labelPattern=(key:string)=>new RegExp('^'+key+'(?:\\b|[:=|])\\s*[:=|]?\\s*(.*)$','i');
  const takeFromRow=(key:string,raw:string):string=>{
   const value=cleanLabel(raw);
   const match=value.match(labelPattern(key));
   if(!match)return '';
   // Keep only the value, and never the following field (e.g. RENAVAM).
   const tail=match[1].trim().replace(/^[:=|]\s*/,'');
   const found=key==='PLACA'?tail.match(/^([A-Z]{3}[0-9][A-Z0-9][0-9]{2})\b/):
    key==='ANO'?tail.match(/^((?:19|20)\d{2}\s*[/\-]\s*(?:19|20)\d{2})\b/):
    key==='KM'?tail.match(/^(\d{1,3}(?:[.,]\d{3}){0,2}|\d{4,6})\b/):
    null;
   const candidate=found?found[1]:(key==='PLACA'||key==='ANO'||key==='KM'?'':tail);
   return validValue(key,candidate)?candidate:'';
  };
  // Fallback reads *only* small parents of exact vehicle-card labels.
  // No names, phone numbers, notes, VIN, Renavam or hidden fields.
  const domField=(key:string):string=>{
   const els=Array.from(document.querySelectorAll?.('span,td,th,label,small,b,strong,div')||[]).slice(0,10000);
   for(const el of els){
    if(el.children.length>1)continue;
    const label=cleanLabel(String((el as HTMLElement).innerText||''));
    if(label!==key&&label!==key+':')continue;
    let current:Element|null=el;
    for(let depth=0;current&&depth<4;current=current.parentElement,depth++){
     const row=String((current as HTMLElement).innerText||'').replace(/\s+/g,' ').trim();
     if(!row||row.length>150)break;
     const candidate=takeFromRow(key,row);
     if(candidate)return candidate;
    }
    // Some AutoAvaliar layouts keep the label and its value in sibling spans.
    const sibling=String((el.nextElementSibling as HTMLElement|null)?.innerText||'').trim();
    if(validValue(key,sibling))return sibling;
   }
   return '';
  };
  // AutoAvaliar's card can render each label/value in different layout
  // branches. In those cases even innerText and nearest-parent traversal
  // omit the value, although it is visible in the same on-screen row.
  // A text-node geometry read matches ONLY the whitelist labels below with
  // adjacent values on the same rendered row. No image/OCR/network access.
  let visibleNodes:null|Array<{value:string;rect:{left:number;right:number;top:number;bottom:number;height:number}}>=null;
  const getVisibleNodes=()=>{
   if(visibleNodes)return visibleNodes;
   visibleNodes=[];
   if(!document.createTreeWalker||!document.createRange)return visibleNodes;
   try{
    const walker=document.createTreeWalker(document.body,typeof NodeFilter!=='undefined'?NodeFilter.SHOW_TEXT:4);
    let node:Node|null,count=0;
    while((node=walker.nextNode())&&count++<18000){
     const raw=String(node.nodeValue||'').replace(/\s+/g,' ').trim();
     if(!raw||raw.length>90)continue;
     const owner=node.parentElement;
     if(!owner||/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT)$/i.test(owner.tagName||''))continue;
     const range=document.createRange();range.selectNodeContents(node);
     const rect=range.getBoundingClientRect();
     if(!rect||rect.right-rect.left<1||rect.bottom-rect.top<1)continue;
     // Only visible card text is eligible. Hidden/off-screen content does
     // not become a substitute vehicle record.
     if(rect.top<0||rect.left<0||rect.top>10000)continue;
     visibleNodes.push({value:raw,rect:{
      left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,height:rect.height||rect.bottom-rect.top
     }});
    }
   }catch{/* A failed layout probe is never a reason to transfer guesses. */}
   return visibleNodes;
  };
  const geometryField=(key:string):string=>{
   const nodes=getVisibleNodes();
   const exact=(value:string)=>cleanLabel(value).replace(/[:=|]\s*$/,'').trim()===key;
   const origins=nodes.filter(n=>/^ORIGEM(?:\s+NACIONAL)?\s*:?$/.test(cleanLabel(n.value)));
   const labels=nodes.filter(n=>exact(n.value)&&
    (key==='ORIGEM'||!origins.length||origins.some(origin=>
      Math.abs(n.rect.left-origin.rect.left)<115&&
      n.rect.top>origin.rect.top-50&&n.rect.top<origin.rect.top+680)));
   let best:{value:string;score:number}|null=null;
   for(const label of labels){
    const center=(label.rect.top+label.rect.bottom)/2;
    for(const candidate of nodes){
     if(candidate===label||!validValue(key,candidate.value))continue;
     const candidateCenter=(candidate.rect.top+candidate.rect.bottom)/2;
     const dy=Math.abs(candidateCenter-center);
     const maxDy=Math.max(14,label.rect.height,candidate.rect.height)*0.95;
     if(dy>maxDy||candidate.rect.left<label.rect.right+4||
      candidate.rect.left>label.rect.left+680)continue;
     const score=dy*20+Math.abs(candidate.rect.left-label.rect.right);
     if(!best||score<best.score)best={value:candidate.value,score};
    }
   }
   return best?.value||'';
  };
  const field=(key:string):string=>{
   const normalizedKey=normalize(key);
   // KM can be misread as "4" from the Portas row. Prefer the value
   // visually aligned with the KM label, and accept unaligned text only
   // when it is a confidently formatted 4-6 digit reading.
   if(normalizedKey==='KM'){
    const strongKm=(v:string)=>/^(?:\d{1,3}(?:[.,]\d{3}){1,2}|\d{4,6})$/.test(v.trim());
    for(let i=firstOrigin;i<cardEnd;i++){
     const inline=takeFromRow('KM',lines[i]);
     if(inline&&strongKm(inline))return inline;
    }
    const positioned=geometryField('KM');
    if(positioned)return positioned;
    const fromDom=domField('KM');
    if(fromDom&&strongKm(fromDom))return fromDom;
    for(let i=firstOrigin;i<cardEnd;i++){
     if(!/^KM\s*:?$/.test(cleanLabel(lines[i])))continue;
     const next=String(lines[i+1]||'').trim();
     if(strongKm(next))return next;
    }
    // Short numbers (e.g. 4 doors) are never silently used as mileage.
    // Truly low-mileage cars can be confirmed by aligned DOM or manually.
    return '';
   }
   for(let i=firstOrigin;i<cardEnd;i++){
    const candidate=takeFromRow(normalizedKey,lines[i]);
    if(candidate)return candidate;
    const label=cleanLabel(lines[i]);
    if(label===normalizedKey||label===normalizedKey+':'){
     const next=String(lines[i+1]||'').trim();
     if(validValue(normalizedKey,next))return next;
    }
   }
   return domField(normalizedKey)||geometryField(normalizedKey);
  };
  const head=lines.slice(Math.max(0,firstOrigin-12),firstOrigin);
  const title=head.filter(line=>{
   const n=normalize(line);
   return n.length>=11&&n.length<=130&&/\b(?:\d[.,]\d|TFSI|MPI|TURBO|XEI|AUTOMATICO|MANUAL)\b/.test(n)&&
    !/^(?:ANO|PLACA|ORIGEM|FIPE|REFERENCIAS|STATUS|AVALIACAO|COTACAO|COMB)/.test(n)&&
    !/R\$\s*\d/.test(n)&&!n.includes('@');
  }).pop()||'';
  if(!title){
   alert('Não consegui localizar o nome do carro na ficha. Deixe visível o cabeçalho, a placa e o ano.');
   return;
  }
  const model=title.replace(/\s+(?:[|=«»<&()]+|R\$)\s*$/gi,'').slice(0,140).trim();
  const upper=normalize(model);
  let brand='';
  const brands=[
   [/^(?:TERA|POLO|T-CROSS|NIVUS|VIRTUS|GOL|SAVEIRO|JETTA|TAOS|AMAROK)\b/,'VOLKSWAGEN'],
   [/^(?:COROLLA|YARIS|HILUX|ETIOS|SW4)\b/,'TOYOTA'],
   [/^(?:ARGO|TORO|MOBI|CRONOS|STRADA|PULSE|FASTBACK)\b/,'FIAT'],
   [/^(?:(?:GM[\s/-]*)?CHEVROLET\s+)?(?:ONIX|PRISMA|TRACKER|SPIN|S10|MONTANA|CRUZE|COBALT|EQUINOX|CAPTIVA|CAMARO|TRAILBLAZER|BLAZER|CELTA|CORSA|CLASSIC|ASTRA|VECTRA|SONIC|AGILE|MERIVA|ZAFIRA|OMEGA)\b/,'GM - Chevrolet'],
   [/^(?:Q2|Q3|Q5|Q7|Q8|A3|A4|A5|A6|TT)\b/,'AUDI'],
   [/^(?:CRETA|HB20|TUCSON)\b/,'HYUNDAI'],
   [/^(?:COMPASS|RENEGADE|COMMANDER)\b/,'JEEP'],
   [/^(?:KICKS|VERSA|SENTRA)\b/,'NISSAN'],
   [/^(?:DUSTER|KWID|SANDERO|LOGAN|KARDIAN)\b/,'RENAULT'],
   [/^(?:CIVIC|CITY|HR-V|FIT|WR-V)\b/,'HONDA'],
   [/^(?:ECOSPORT|RANGER|TERRITORY|FIESTA|KA)\b/,'FORD']
  ];
  for(const [pattern,make] of brands){if((pattern as RegExp).test(upper)){brand=make as string;break;}}
  const plateRaw=normalize(field('PLACA')).replace(/[^A-Z0-9]/g,'');
  const plate=/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(plateRaw)?plateRaw:'';
  const years=field('ANO').match(/\b((?:19|20)\d{2})\s*[/\-]\s*((?:19|20)\d{2})\b/);
  const yearManufacture=years?years[1]:'';
  const yearModel=years?years[2]:'';
  const kmText=field('KM').trim();
  const kmField=kmText.match(/^(?:\d{1,3}(?:[.,]\d{3}){1,2}|\d{4,6}|\d{1,3})$/);
  const kmValue=kmField?Number(kmField[0].replace(/[.,]/g,'')):NaN;
  const km=Number.isInteger(kmValue)&&kmValue>=0&&kmValue<=999999?kmValue:null;
  // FIPE and condition score are optional observations, not current values
  // or purchase approvals. Never read customer names, chassis or RENAVAM.
  let fipeReference:null|number=null;
  const refIndex=lineNorm.findIndex((s,i)=>i>firstOrigin&&/^REFERENCIAS\b/.test(s));
  const refStart=refIndex>=0?refIndex:firstOrigin;
  const fipeLine=lineNorm.findIndex((s,i)=>i>=refStart&&i<refStart+75&&/^FIPE(?:\s|$)/.test(s)&&!/^FIPE\s*0\s*KM\b/.test(s));
  if(fipeLine>=0){
   const nearby=lines.slice(fipeLine,Math.min(lines.length,fipeLine+4)).join(' ');
   const m=nearby.match(/R\$\s*([\d.]+,\d{2})/i);
   if(m){const n=Number(m[1].replace(/\./g,'').replace(',','.'));if(n>0&&n<=20000000)fipeReference=n;}
  }
  const scores=text.match(/\b(\d{1,2}(?:[,.]\d)?)\s*\/\s*10\b/);
  const score=scores?Number(scores[1].replace(',','.')):NaN;
  const conditionScore=Number.isFinite(score)&&score>=0&&score<=10?score:null;
  const missing=[!yearModel?'ano/modelo':'',!plate?'placa':'',km===null?'KM':''].filter(Boolean);
  if(!yearModel&&!plate&&km===null){
   alert('Não foi possível identificar nenhum dado básico da ficha (placa, ano ou KM). Nenhum dado foi enviado.');
   return;
  }
  if(forCotacao===null){
   const destination=prompt('Enviar ao MOTYQ:\n1 - Nova avaliação IQ\n2 - Controle de Cotações\nDigite 1 ou 2.','1');
   if(destination===null)return;
   if(destination.trim()!=='1'&&destination.trim()!=='2'){alert('Destino inválido. Nenhum dado foi enviado.');return;}
   forCotacao=destination.trim()==='2';
  }
  // Explicit quotation-only staff fields; never use customer or requester labels.
  const staffField=(key:string):string=>{
   const pattern=new RegExp('^[^\\p{L}\\p{N}]*'+key+'(?:\\s*[:=|]\\s*|\\s+|$)(.*)$','iu');
   const valid=(v:string)=>v.length>=3&&v.length<=100&&/^[\p{L}\p{M}][\p{L}\p{M} .&'-]*$/u.test(v)&&
    !/\b(?:AVALIACAO|PRECIFICADOR|SOLICITANTE|CLIENTE|EMPRESA|AVALIADOR|DATA|STATUS|TELEFONE)\b/.test(normalize(v));
   const read=(raw:string)=>{const m=raw.match(pattern);return m?m[1].trim():'';};
   const values=new Set<string>();
   for(let i=0;i<lines.length;i++){
    if(!pattern.test(lines[i]))continue;
    const v=read(lines[i])||String(lines[i+1]||'').trim();
    if(valid(v))values.add(v);
   }
   // Conflicting values require manual review, not a guess.
   if(values.size===1)return Array.from(values)[0];
   if(values.size>1)return '';
   const els=Array.from(document.querySelectorAll?.('span,td,th,label,small,b,strong,div')||[]).slice(0,10000);
   for(const el of els){
    const label=String((el as HTMLElement).innerText||'').trim();
    if(!pattern.test(label)||read(label))continue;
    const sibling=String((el.nextElementSibling as HTMLElement|null)?.innerText||'').trim();
    if(valid(sibling))values.add(sibling);
    const row=String((el.parentElement as HTMLElement|null)?.innerText||'').replace(/\s+/g,' ').trim();
    const v=read(row);if(valid(v))values.add(v);
   }
   return values.size===1?Array.from(values)[0]:'';
  };
  const company=forCotacao?staffField('EMPRESA'):'';
  const appraiser=forCotacao?staffField('AVALIADOR'):'';
  const vehicle={
   brand,model,plate,yearManufacture,yearModel,km,fipeReference,conditionScore,
   ...(forCotacao?{company,appraiser}:{})
  };
  if(!confirm('Enviar somente os dados deste veículo ao Motyq?\n'+
   (brand||'Marca a conferir')+' '+model+'\n'+
   'Placa: '+(plate||'não identificada')+'  Ano: '+yearManufacture+'/'+yearModel+
   '  KM: '+(km===null?'a conferir':km)+
   (forCotacao?'\nEmpresa: '+(company||'a conferir')+'\nAvaliador: '+(appraiser||'a conferir'):'')+
   (missing.length?'\nATENÇÃO: preencher no Motyq: '+missing.join(', ')+'.':'')+
   '\nNão envia nome do cliente, telefone, chassi, Renavam, login ou fotos.'))return;
  const payload=encodeURIComponent(JSON.stringify({kind:'motyq-autoavaliar-favorite-v1',vehicle,sourceHost:host}));
  if(payload.length>3000){alert('A captura ficou muito grande. Nenhum dado foi enviado.');return;}
  const url=targetOrigin+(forCotacao?'/?iq=1&cotacaoExpress=1#motyq-autoavaliar=':'/?iq=1#motyq-autoavaliar=')+payload;
  const tab=window.open(url,'_blank');
  if(!tab){alert('O navegador bloqueou a nova aba. Libere pop-ups para o AutoAvaliar e clique novamente.');return;}
  try{tab.opener=null;}catch{}
 }catch{
  alert('Não consegui capturar esta página. Verifique se a ficha do AutoAvaliar está aberta. Nenhum dado foi enviado.');
 }
}

/** The current Motyq origin is embedded at copy time. Preview remains Preview. */
export function getAutoAvaliarFavoriteBookmarklet(origin:string):string{
 const url=new URL(origin);
 if(url.protocol!=='https:'||
   (url.hostname!=='app.motyq.com.br'&&!/^dealmaster-[a-z0-9-]+\.vercel\.app$/.test(url.hostname)))
  throw new Error('Abra o Motyq oficial ou seu Preview seguro para copiar o atalho.');
 return 'javascript:('+captureVisibleAutoAvaliarCard.toString()+')('+JSON.stringify(url.origin)+')';
}

/** One-click transfer to Cotação Expressa, reusing the audited visible-card capture.
 * The user clicks this saved favorite from their open AutoAvaliar evaluation.
 */
export function getAutoAvaliarCotacaoBookmarklet(origin:string):string{
 const url=new URL(origin);
 if(url.protocol!=='https:'||
   (url.hostname!=='app.motyq.com.br'&&!/^dealmaster-[a-z0-9-]+\.vercel\.app$/.test(url.hostname)))
  throw new Error('Abra o MOTYQ oficial ou seu Preview seguro para copiar o atalho.');
 return 'javascript:('+captureVisibleAutoAvaliarCard.toString()+')('+JSON.stringify(url.origin)+',true)';
}

/** Returns only allowed fields, discarding all unexpected page content. */
export function decodeAutoAvaliarFavoriteHash(hash:string):ExpressVehicleExtract|null{
 const raw=String(hash||'');
 if(!raw.startsWith('#'+AUTOAVALIAR_FAVORITE_HASH_KEY+'='))return null;
 if(raw.length>4000)throw new Error('Captura muito grande. Volte ao AutoAvaliar e tente novamente.');
 const encoded=raw.slice(('#'+AUTOAVALIAR_FAVORITE_HASH_KEY+'=').length);
 let value:any;
 try{value=JSON.parse(decodeURIComponent(encoded));}catch{
  throw new Error('O navegador retornou dados inválidos. Capture novamente.');
 }
 if(value?.kind!=='motyq-autoavaliar-favorite-v1'||
  (String(value.sourceHost||'')!=='autoavaliar.com.br'&&
   !String(value.sourceHost||'').endsWith('.autoavaliar.com.br')))
  throw new Error('Esta captura não foi identificada como uma avaliação do AutoAvaliar.');
 const v=value.vehicle;
 if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Dados da avaliação ausentes.');
 const clean=cleanExpressVehicle({
  brand:v.brand,model:v.model,plate:v.plate,
  yearManufacture:v.yearManufacture,yearModel:v.yearModel,km:v.km,
  fipeReference:v.fipeReference,conditionScore:v.conditionScore,
  repairTotal:null,repairDetails:[],
  warnings:['Captura pelo favorito do Chrome: confira placa, versão, KM e FIPE antes de transferir para a Mesa.']
 });
 if(!clean.model||(!clean.yearModel&&clean.km===null&&!clean.plate))
  throw new Error('A avaliação veio sem identificação suficiente. Confira o AutoAvaliar.');
 if(!clean.plate||!clean.yearModel||clean.km===null)
  clean.warnings.push('Faltaram campos no botão do navegador. Preencha placa, ano e KM manualmente antes de consultar a FIPE.');
 const staff=(x:unknown)=>typeof x==='string'&&x.length<=100&&/^[\p{L}\p{M}][\p{L}\p{M} .&'-]*$/u.test(x)?x.trim():'';
 return {...clean,company:staff(v.company),appraiser:staff(v.appraiser)};
}
