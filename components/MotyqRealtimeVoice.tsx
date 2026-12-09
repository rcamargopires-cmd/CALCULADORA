import React,{useCallback,useEffect,useRef,useState} from 'react';
import {auth} from '../firebase';
import {Mic,MicOff,PhoneOff,Radio,Volume2,X} from 'lucide-react';
import {findDealerQuickModel,getDealerQuickIndex} from '../services/marketIqDealerCloudClient';

type Status='idle'|'connecting'|'connected'|'failed';
type Props={companyId:string;onClose:()=>void};
type Turn={speaker:'motyq'|'voce';text:string};
const brl=(value:number)=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});

export default function MotyqRealtimeVoice({companyId,onClose}:Props){
 const [status,setStatus]=useState<Status>('idle');
 const [notice,setNotice]=useState('');
 const [muted,setMuted]=useState(false);
 const [turns,setTurns]=useState<Turn[]>([]);
 const pcRef=useRef<RTCPeerConnection|null>(null);
 const channelRef=useRef<RTCDataChannel|null>(null);
 const streamRef=useRef<MediaStream|null>(null);
 const playerRef=useRef<HTMLAudioElement|null>(null);
 const timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const sessionRef=useRef(0);

 const cleanup=useCallback(()=>{
  sessionRef.current++;
  if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}
  try{channelRef.current?.close();}catch{}
  try{pcRef.current?.close();}catch{}
  streamRef.current?.getTracks().forEach(track=>track.stop());
  if(playerRef.current){playerRef.current.pause();playerRef.current.srcObject=null;}
  channelRef.current=null;pcRef.current=null;streamRef.current=null;playerRef.current=null;
 },[]);
 useEffect(()=>()=>cleanup(),[cleanup]);

 const calculate=(input:any)=>{
  const referencia=Number(input?.referencia),gastos=Number(input?.gastos);
  const destino=String(input?.destino||'');
  if(!Number.isFinite(referencia)||referencia<1000||referencia>2000000||
   !Number.isFinite(gastos)||gastos<0||gastos>1000000||
   !['showroom','repasse'].includes(destino)){
    return {error:'Informe referência, destino e gastos válidos antes de calcular.'};
  }
  const teto=destino==='repasse'
   ?Math.max(0,(referencia-8000)*0.85)
   :Math.max(0,referencia*0.85-gastos);
  return {referencia,destino,teto:Math.round(teto*100)/100,
   valorFormatado:brl(teto),gastosInformados:gastos,
   gastosDescontados:destino==='showroom',
   observacao:destino==='repasse'?'Gastos somente informativos. Não foram descontados.':
    'Gastos de preparação descontados do teto.',
   mercadoConfirmado:false};
 };

 const executeTool=async(name:string,args:any)=>{
  if(name==='calcular_compra')return calculate(args);
  if(name==='consultar_estoque'){
   const modelo=String(args?.modelo||'').trim().slice(0,80);
   try{
    const index=await getDealerQuickIndex(companyId);
    if(!index)return {error:'Não consegui confirmar a posição do estoque neste momento.'};
    if(!modelo)return {quantidadeTotal:index.count,relatorio:index.reportDate,
     observacao:'Resumo geral: não deduza capital total pela quantidade.'};
    const result=findDealerQuickModel(index,modelo);
    return result?{modelo,...result}:
     {error:'Modelo não identificado de forma inequívoca no índice Dealer. Confirme a família exata.'};
   }catch{return {error:'Não consegui confirmar a posição do estoque neste momento.'};}
  }
  return {error:'Ferramenta não permitida.'};
 };
 const send=(event:unknown)=>{
  const channel=channelRef.current;
  if(channel?.readyState==='open')channel.send(JSON.stringify(event));
 };
 const handleEvent=async(event:any,session:number)=>{
  if(session!==sessionRef.current)return;
  if(event?.type==='error'){
   setNotice('O serviço de voz retornou um erro. Você pode encerrar e tentar novamente.');return;
  }
  if(event?.type==='conversation.item.input_audio_transcription.completed'&&event.transcript){
   setTurns(old=>[...old,{speaker:'voce' as const,text:String(event.transcript)}].slice(-20));
  }
  if(event?.type==='response.output_audio_transcript.done'&&event.transcript){
   setTurns(old=>[...old,{speaker:'motyq' as const,text:String(event.transcript)}].slice(-20));
  }
  if(event?.type!=='response.done')return;
  const calls=(event.response?.output||[]).filter((item:any)=>item?.type==='function_call');
  if(!calls.length)return;
  for(const call of calls){
   let args:any={};
   try{args=JSON.parse(String(call.arguments||'{}'));}catch{}
   const result=await executeTool(String(call.name||''),args);
   if(session!==sessionRef.current)return;
   send({type:'conversation.item.create',item:{
    type:'function_call_output',call_id:call.call_id,
    output:JSON.stringify(result)
   }});
  }
  if(session===sessionRef.current)send({type:'response.create'});
 };

 const stop=()=>{
  cleanup();setStatus('idle');setNotice('Conversa encerrada. O microfone foi desligado.');
  setMuted(false);
 };
 const start=async()=>{
  if(status==='connecting'||status==='connected')return;
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||typeof RTCPeerConnection==='undefined'){
   setNotice('Este navegador precisa de HTTPS e suporte a WebRTC.');setStatus('failed');return;
  }
  cleanup();
  const session=sessionRef.current;
  setTurns([]);setNotice('Solicitando acesso ao microfone...');setStatus('connecting');
  let pc:RTCPeerConnection|null=null;
  try{
   await auth.authStateReady();
   const current=auth.currentUser;
   if(!current)throw Error('Entre na sua conta do MOTYQ.');
   const token=await current.getIdToken();
   const stream=await navigator.mediaDevices.getUserMedia({
    audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}
   });
   if(session!==sessionRef.current){stream.getTracks().forEach(track=>track.stop());return;}
   streamRef.current=stream;
   pc=new RTCPeerConnection();
   pcRef.current=pc;
   stream.getTracks().forEach(track=>pc!.addTrack(track,stream));
   const player=new Audio();player.autoplay=true;
   playerRef.current=player;
   pc.ontrack=e=>{if(session===sessionRef.current&&e.streams[0]){
    player.srcObject=e.streams[0];
    void player.play().catch(()=>setNotice('Toque na tela para liberar o áudio do navegador.'));
   }};
   pc.onconnectionstatechange=()=>{
    if(session===sessionRef.current&&['disconnected','failed'].includes(pc!.connectionState)){
     setNotice('A conexão de voz foi interrompida. Encerre e inicie novamente.');
    }
   };
   const channel=pc.createDataChannel('oai-events');
   channelRef.current=channel;
   channel.onopen=()=>{
    if(session!==sessionRef.current)return;
    setStatus('connected');setNotice('Conversa ao vivo. Fale naturalmente, sem palavra de ativação.');
    timerRef.current=setTimeout(()=>{
     if(session===sessionRef.current){stop();setNotice('Sessão de teste encerrada após 12 minutos para controlar o custo.');}
    },12*60*1000);
   };
   channel.onmessage=event=>{
    try{void handleEvent(JSON.parse(event.data),session);}catch{}
   };
   const offer=await pc.createOffer();
   await pc.setLocalDescription(offer);
   const response=await fetch('/api/motyq-voice?action=realtime',{
    method:'POST',headers:{
     'Content-Type':'text/plain','Authorization':'Bearer '+token
    },body:offer.sdp||'',signal:AbortSignal.timeout(20000)
   });
   if(!response.ok){
    let error='';
    try{error=String((await response.json()).error||'');}catch{}
    if(error==='realtime_not_configured')throw Error('Falta configurar OPENAI_API_KEY na Vercel para ativar o modo ao vivo.');
    throw Error('Não foi possível estabelecer a sessão de voz ('+response.status+').');
   }
   const sdp=await response.text();
   if(session!==sessionRef.current)return;
   await pc.setRemoteDescription({type:'answer',sdp});
  }catch(e:any){
   if(session!==sessionRef.current)return;
   cleanup();setStatus('failed');
   setNotice(String(e?.message||'Não foi possível ativar o modo ao vivo.'));
  }
 };
 const toggleMic=()=>{
  const next=!muted;
  streamRef.current?.getAudioTracks().forEach(track=>{track.enabled=!next;});
  setMuted(next);
 };

 return <section className="rounded-2xl border border-cyan-400/50 bg-[#071a2e] p-4 text-white shadow-xl sm:p-6" aria-label="MOTYQ Voice ao vivo">
  <header className="mb-4 flex items-center justify-between gap-3">
   <div><h2 className="flex items-center gap-2 text-xl font-black"><Radio size={20}/> MOTYQ VOICE AO VIVO</h2>
    <p className="mt-1 text-xs text-cyan-100">Beta exclusivo • conversa natural por WebRTC</p></div>
   <button type="button" onClick={()=>{stop();onClose();}} aria-label="Voltar à voz clássica"
    className="rounded-lg border border-white/30 p-2"><X size={20}/></button>
  </header>
  <div className="flex flex-col items-center gap-3 rounded-2xl border border-cyan-500/30 bg-[#10304c] p-6">
   <div className={status==='connected'?'animate-pulse text-cyan-200':'text-cyan-400'}>
    {status==='connected'?<Volume2 size={52}/>:<Mic size={52}/>}
   </div>
   <strong className="text-center text-lg">{status==='connected'?'Conversa ativa':status==='connecting'?'Conectando...':'Conversa contínua'}</strong>
   <p className="max-w-md text-center text-sm text-cyan-100">{notice||'Toque em Iniciar uma vez e fale normalmente. Você pode interromper minhas respostas.'}</p>
   <div className="mt-2 flex flex-wrap justify-center gap-3">
    {status==='connected'?<button type="button" onClick={toggleMic} className="flex items-center gap-2 rounded-xl border border-cyan-300/50 px-4 py-3">
     {muted?<MicOff size={18}/>:<Mic size={18}/>} {muted?'Ativar microfone':'Silenciar'}</button>:null}
    {status==='connected'||status==='connecting'
     ?<button type="button" onClick={stop} className="flex items-center gap-2 rounded-xl bg-red-700 px-4 py-3 font-bold"><PhoneOff size={18}/> Encerrar</button>
     :<button type="button" onClick={()=>void start()} className="rounded-xl bg-cyan-300 px-6 py-3 font-black text-slate-950">Iniciar conversa</button>}
   </div>
  </div>
  {turns.length>0&&<div role="log" aria-live="polite" className="mt-4 max-h-64 space-y-2 overflow-auto rounded-xl bg-[#112b43] p-3">
   {turns.map((turn,i)=><div key={i} className="rounded-lg bg-white/10 p-2 text-sm">
    <strong>{turn.speaker==='motyq'?'MOTYQ':'Você'}:</strong> {turn.text}
   </div>)}
  </div>}
  <p className="mt-4 text-xs leading-5 text-cyan-100">Sessão limitada a 12 minutos. O áudio é transmitido ao serviço de IA durante a conversa. Este modo não altera avaliações, negociações ou o estoque. Consulta de estoque apenas quando os dados autorizados estiverem disponíveis. Anúncios Webmotors não são pesquisados automaticamente neste beta.</p>
 </section>;
}
