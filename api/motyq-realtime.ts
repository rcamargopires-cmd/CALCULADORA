/**
 * MOTYQ Voice live pilot. WebRTC SDP exchange happens only after Firebase auth;
 * the OpenAI API key never reaches the browser.
 */
import {createHash} from 'node:crypto';
import {verifyFirebaseToken} from './motyq-voice';

const ownerEmail='reinaldo.ribas@abraoreze.com.br';
const model='gpt-realtime-2.1';

const instructions=[
 'Você é o MOTYQ VOICE, assistente automotivo desenvolvido pelo Rei.',
 'Converse em português brasileiro, voz masculina natural, de forma próxima, rápida e profissional.',
 'Não narre processos internos. Não peça palavra de ativação. Aceite interrupções.',
 'Atue exclusivamente na operação automotiva MOTYQ: precificação, estoque e avaliações.',
 'Faça perguntas de acompanhamento curtas e retenha versão, ano, quilometragem e destino do carro durante a conversa.',
 'Nunca invente FIPE, anúncios Webmotors, estoque, preço de lojistas, disponibilidade ou valores pagos.',
 'Para números de estoque, use sempre a ferramenta consultar_estoque. Se ela não encontrar informação, diga que não conseguiu confirmar.',
 'Para teto de compra, exija preço de anúncio informado e use sempre a ferramenta calcular_compra.',
 'Regra showroom: 15% abaixo da referência e deduzir gastos. Regra repasse: subtrair R$ 8.000 da referência e depois 15% do saldo; informar gastos sem deduzi-los.',
 'Veículos com câmbio automatizado são repasse, nunca showroom; quilometragem muito alta normalmente indica repasse.',
 'A referência de mercado precisa ser o menor anúncio válido e comparável, de lojas/concessionárias no estado de São Paulo; não invente pesquisa.',
 'Somente informar preço de compra como simulação se o anúncio não tiver sido confirmado; responsável humano decide.',
 'Mantenha respostas orais geralmente em duas ou três frases, oferecendo detalhes apenas quando solicitado.'
].join(' ');

const tools=[
 {
  type:'function',name:'consultar_estoque',
  description:'Consulta quantidade, capital, idade média e itens acima de 90 dias de uma família de veículos no estoque Dealer autorizado.',
  parameters:{type:'object',additionalProperties:false,properties:{
   modelo:{type:'string',description:'Nome completo da família (ex.: Creta, Corolla). Em branco para resumo total.'}
  },required:['modelo']}
 },
 {
  type:'function',name:'calcular_compra',
  description:'Calcula teto de compra determinístico para showroom ou repasse a partir de um preço de anúncio informado pelo operador. Não pesquisa Webmotors.',
  parameters:{type:'object',additionalProperties:false,properties:{
   referencia:{type:'number',description:'Preço de anúncio em reais, confirmado ou informado pelo operador.'},
   destino:{type:'string',enum:['showroom','repasse']},
   gastos:{type:'number',description:'Gastos previstos em reais; para repasse informar sem descontar.'}
  },required:['referencia','destino','gastos']}
 }
];

export default async function handler(req:any,res:any){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'});
 const bearer=String(req.headers?.authorization||'');
 const token=bearer.startsWith('Bearer ')?bearer.slice(7):'';
 const user=token?await verifyFirebaseToken(token).catch(()=>null):null;
 if(!user)return res.status(401).json({error:'unauthorized'});
 if(String(user.email||'').trim().toLowerCase()!==ownerEmail)return res.status(403).json({error:'restricted_pilot'});
 const key=String(process.env.OPENAI_API_KEY||'').trim();
 if(!key)return res.status(503).json({error:'realtime_not_configured'});
 const sdp=Buffer.isBuffer(req.body)?req.body.toString('utf8'):String(req.body||'');
 if(!sdp.startsWith('v=0')||sdp.length>100000)return res.status(400).json({error:'invalid_sdp'});
 const body=new FormData();
 body.set('sdp',sdp);
 body.set('session',JSON.stringify({
  type:'realtime',
  model,
  instructions,
  output_modalities:['audio'],
  audio:{
   input:{turn_detection:{type:'semantic_vad',create_response:true,interrupt_response:true}},
   output:{voice:'cedar'}
  },
  tools,
  tool_choice:'auto'
 }));
 const safetyId=createHash('sha256').update(String(user.localId||user.email||'motyq')).digest('hex');
 try{
  const response=await fetch('https://api.openai.com/v1/realtime/calls',{
   method:'POST',
   headers:{Authorization:'Bearer '+key,'OpenAI-Safety-Identifier':safetyId},
   body,
   signal:AbortSignal.timeout(15000)
  });
  const payload=await response.text();
  if(!response.ok)return res.status(502).json({error:'realtime_upstream_unavailable',upstreamStatus:response.status});
  res.setHeader('Content-Type','application/sdp');
  return res.status(200).send(payload);
 }catch{
  return res.status(502).json({error:'realtime_connection_failed'});
 }
}
