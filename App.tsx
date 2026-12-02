
import React, { useState, useMemo, useEffect } from 'react';
import { Calculator, RefreshCw, Sparkles, AlertTriangle, Building2, Save, History, CarFront, Clock, AlertOctagon, Percent, LogOut, ShieldCheck, FolderOpen, Coins, Wallet, User as UserIcon, CheckCircle, Gift, FileText, Check, Calendar, LayoutDashboard, Calculator as CalcIcon, Trash2, AlertCircle } from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { onSnapshot, doc } from 'firebase/firestore';
import { auth, db } from './firebase';
import CurrencyInput from './components/CurrencyInput';
import TextInput from './components/TextInput';
import NumberInput from './components/NumberInput';
import SectionHeader from './components/SectionHeader';
import RateCalculatorModal from './components/RateCalculatorModal';
import FinancingSimulator from './components/FinancingSimulator';
import LoginScreen from './components/LoginScreen';
import AdminPanel from './components/AdminPanel';
import CommissionModal from './components/CommissionModal';
import Dashboard from './components/Dashboard';
import { DealData, CalculationResult, SavedCalculation, BankType, User, FieldVisibility, CommissionConfig, BankRates } from './types';
import { formatCurrency, formatPercentage } from './utils/currency';
import { analyzeDeal } from './services/geminiService';
import { useBankCalculator } from './hooks/useBankCalculator';
import { userService } from './services/userService';
import { configService } from './services/configService';
import { calculateCommission } from './utils/commission';
import { dealTenantService } from './services/dealTenantService';
import MotyqShell from './components/MotyqShell';
import ManualPricingWorkspace from './components/ManualPricingWorkspace';
import CaptureManagerModule from './components/CaptureManagerModule';
import MarketIqCotacaoControl from './components/MarketIqCotacaoControl';
import ModuleErrorBoundary from './components/ModuleErrorBoundary';
import { dmsPermissions } from './services/dmsPermissions';
import { currentStockService } from './services/currentStockService';
import { companyIdForUser } from './services/companyService';
import { storeIdForUser } from './services/storeService';
import { iqExclusiveUser } from './services/marketIqExclusiveAccess';

const getInitialData = (): DealData => ({
  licensePlate: '',
  fipeValue: 0,
  stockDays: 0,
  invoiceValue: 0,
  vehicleCost: 0,
  bankReturn: 0,
  payments: { entry: 0, financing: 0, tradeIn: 0 },
  costs: { documentation: 0, accessories: 0, payoff: 0, debts: 0, others: 0 },
  dealStatus: 'open' as const,
  closingType: 'standard' as const
});

/**
 * IQ is a separate workflow. Do not subscribe to the CRM, sales deals,
 * user directory or billing configuration while a Mesa user only needs IQ.
 * This saves potentially thousands of unnecessary Firestore reads per day.
 */
const isMotyqIqWorkspace = (user:User):boolean => {
  const email=String(user.email||'').trim().toLowerCase();
  const allowed=companyIdForUser(user)==='abrao-reze'&&(
    ['pricing','manager','admin'].includes(user.role)||Boolean(user.pricingDeskOnly)||
    Boolean(user.pricingDeskAccess)||email==='reinaldo.ribas@abraoreze.com.br'
  );
  const params=new URLSearchParams(window.location.search);
  return allowed&&(params.get('iq')==='1'||user.role==='pricing'||
    Boolean(user.pricingDeskOnly)||(email==='reinaldo.ribas@abraoreze.com.br'&&params.get('go')!=='1'));
};

const App: React.FC<{resolvedUser?:User|null}> = ({resolvedUser}) => {
  const [user, setUser] = useState<User | null>(resolvedUser ?? null);
  const [iqCaptureActive,setIqCaptureActive]=useState(false);
  const [iqQuotationActive,setIqQuotationActive]=useState(false);
  useEffect(()=>{setIqCaptureActive(false);setIqQuotationActive(false);},[user?.email]);
  const [isAuthLoading, setIsAuthLoading] = useState(resolvedUser === undefined);
  const [authError, setAuthError] = useState('');
  const [fieldConfig, setFieldConfig] = useState<FieldVisibility | null>(null);
  const [commissionConfig, setCommissionConfig] = useState<CommissionConfig | null>(null);
  const [bankRates, setBankRates] = useState<BankRates | null>(null);
  const [data, setData] = useState<DealData>(getInitialData());
  const { bankType, setBankType, getReturnAmount } = useBankCalculator(bankRates || { volks: 10, others: 3.6 }, 'volks');
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRateModalOpen, setIsRateModalOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isCommissionModalOpen, setIsCommissionModalOpen] = useState(false);
  const [duplicateDeal, setDuplicateDeal] = useState<{ id: string, status: 'open' | 'closed' } | null>(null);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [activeView, setActiveView] = useState<'dashboard' | 'calculator'>('dashboard');
  const [history, setHistory] = useState<SavedCalculation[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [selectedSeller, setSelectedSeller] = useState<string>('all');

  const availableSellers = useMemo(() => {
    const sellersMap = new Map<string, string>();
    history.forEach(item => { if (item.userId && item.userName) sellersMap.set(item.userId, item.userName); });
    return Array.from(sellersMap.entries()).map(([id, name]) => ({ id, name }));
  }, [history]);

  const availableMonths = useMemo(() => {
    const monthsSet = new Set<string>();
    const now = new Date();
    monthsSet.add(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
    history.forEach(item => {
      if (item.timestamp) {
        const monthPart = item.timestamp.substring(0, 7);
        if (/^\d{4}-\d{2}$/.test(monthPart)) monthsSet.add(monthPart);
      }
    });
    return Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
  }, [history]);

  const formatMonthLabel = (monthStr: string) => {
    if (monthStr === 'all') return 'Todos os Meses';
    try {
      const [year, month] = monthStr.split('-');
      const monthNames = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
      return `${monthNames[Number(month) - 1]} de ${year}`;
    } catch { return monthStr; }
  };

  const filteredHistory = useMemo(() => {
    let result = history;
    if (selectedMonth !== 'all') result = result.filter(item => item.timestamp.startsWith(selectedMonth));
    if (selectedSeller !== 'all') result = result.filter(item => item.userId === selectedSeller);
    return result;
  }, [history, selectedMonth, selectedSeller]);

  useEffect(() => { if (selectedSeller !== 'all' && !availableSellers.some(item => item.id === selectedSeller)) setSelectedSeller('all'); }, [availableSellers, selectedSeller]);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(null), 3000); return () => clearTimeout(timer); } }, [toast]);

  useEffect(() => {
    // RoleAwareRoot has already authenticated and subscribed to the user's
    // live authorization profile. Do NOT repeat Firestore reads or listeners
    // inside App. Standalone App still retains its existing legacy flow.
    if(resolvedUser !== undefined){
      setUser(resolvedUser);
      setAuthError('');
      setIsAuthLoading(false);
      return;
    }
    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser && firebaseUser.email) {
        try {
          const normalizedEmail = firebaseUser.email.trim().toLowerCase();
          // O administrador master não deve depender de uma leitura do Firestore para entrar.
          // Isso mantém o acesso de recuperação disponível mesmo quando o Firestore está
          // temporariamente limitado (HTTP 429) ou com regras em propagação.
          if (normalizedEmail === 'r.camargo.pires@gmail.com') {
            const adminUser: User = {
              id: normalizedEmail,
              email: normalizedEmail,
              name: firebaseUser.displayName || 'Reinaldo',
              role: 'admin',
              status: 'active',
              createdAt: new Date().toISOString(),
              companyId: 'abrao-reze',
              storeId: 'outlet-sorocaba',
            };
            setUser(adminUser);
            setAuthError('');
          } else {
            const dbUser = await userService.getUser(normalizedEmail);
            if (dbUser && dbUser.status === 'active') { setUser(iqExclusiveUser({...dbUser,email:normalizedEmail})); setAuthError(''); }
            else { setUser(null); setAuthError('Acesso negado. Sua conta não está ativa ou não possui permissão.'); await signOut(auth); }
          }
        } catch (error) { console.error('Error fetching user:', error); setAuthError('Erro ao verificar permissões.'); setUser(null); }
      } else setUser(null);
      setIsAuthLoading(false);
    });
    return () => unsubscribeAuth();
  }, [resolvedUser]);

  useEffect(() => {
    // The user and authorization profile are already verified by
    // RoleAwareRoot. IQ has its own scoped data and must not open three
    // additional CRM/sales subscriptions at startup.
    if (!user || isMotyqIqWorkspace(user)) return;
    const loadInitialConfig = async () => { const config = await configService.loadConfig(); setFieldConfig(config.visibility); setCommissionConfig(config.commission); setBankRates(config.bankRates); };
    // QA cleanup must never run on every production login. It scans the
    // tenant deals collection and was useful only during the final checklist.
    // Keep production startup read-light; diagnostics/cleanup are explicit.
    loadInitialConfig();
    const unsubscribeConfig = onSnapshot(doc(db, 'config/main'), (docSnap) => {
      if (docSnap.exists()) {
        const config = docSnap.data();
        if (config.visibility) setFieldConfig(config.visibility);
        if (config.commission) setCommissionConfig(config.commission);
        if (config.bankRates) setBankRates(config.bankRates);
      }
    });
    const unsubscribeUsers = dealTenantService.subscribeDirectory(user, setUsers, error => { console.error('Erro ao carregar equipe da unidade:', error); setUsers([]); });
    const unsubscribeDeals = dealTenantService.subscribeDeals(user, setHistory, error => { console.error('Erro ao carregar histórico tenant-aware:', error); setHistory([]); });
    return () => { unsubscribeConfig(); unsubscribeUsers(); unsubscribeDeals(); };
  }, [user]);

  const handleConfigUpdate = async () => { const config = await configService.loadConfig(); setFieldConfig(config.visibility); setCommissionConfig(config.commission); setBankRates(config.bankRates); };

  const results: CalculationResult = useMemo(() => {
    const totalPayment = data.payments.entry + data.payments.financing + data.payments.tradeIn;
    const totalCosts = data.costs.documentation + data.costs.accessories + data.costs.payoff + data.costs.debts + data.costs.others;
    const netRevenue = totalPayment - totalCosts;
    const profit = netRevenue - data.vehicleCost;
    const marginPercent = data.invoiceValue > 0 ? (profit / data.invoiceValue) * 100 : 0;
    const profitWithBank = profit + data.bankReturn;
    const marginPercentWithBank = data.invoiceValue > 0 ? (profitWithBank / data.invoiceValue) * 100 : 0;
    return { totalPayment, totalCosts, netRevenue, profit, marginPercent, profitWithBank, marginPercentWithBank };
  }, [data]);

  const commissionBreakdown = useMemo(() => {
    if (!commissionConfig) return null;
    const activeProfit = data.closingType === 'banking' ? results.profitWithBank : results.profit;
    return calculateCommission(data, activeProfit, commissionConfig);
  }, [data, results.profit, results.profitWithBank, commissionConfig]);

  const isPlateValid = useMemo(() => {
    const plate = data.licensePlate;
    if (!plate) return null;
    const clean = plate.replace(/[^A-Z0-9]/g, '');
    if (clean.length < 7) return null;
    return /^[A-Z]{3}\d{4}$/.test(clean) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(clean);
  }, [data.licensePlate]);

  useEffect(() => {
    if(!user)return;
    const plate=String(data.licensePlate||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
    if(plate.length!==7)return;
    let active=true;
    void currentStockService.getCurrent(companyIdForUser(user),storeIdForUser(user)).then(rows=>{
      if(!active)return;
      const item=rows.find(row=>String(row.plate||'').toUpperCase().replace(/[^A-Z0-9]/g,'')===plate);
      if(!item)return;
      setData(prev=>{
        const currentPlate=String(prev.licensePlate||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        if(currentPlate!==plate)return prev;
        return{
          ...prev,
          stockDays:Number(item.stockDays)||0,
          vehicleCost:Number(item.cost)||Number(item.purchaseCost)||0,
          fipeValue:Number(item.fipe)||prev.fipeValue||0,
        };
      });
    }).catch(error=>console.warn('Motyq: não foi possível preencher a negociação pelo estoque.',error));
    return()=>{active=false;};
  },[data.licensePlate,user]);

  const getStockStatus = (days: number) => {
    const safeDays = Number(days) || 0;
    if (safeDays >= 120) return { label: 'SUPER VELHO', color: 'bg-purple-600', textColor: 'text-white', icon: <AlertOctagon size={16} className="animate-pulse" /> };
    if (safeDays >= 90) return { label: 'VELHO', color: 'bg-red-600', textColor: 'text-white', icon: <AlertTriangle size={16} /> };
    if (safeDays >= 61) return { label: 'ENVELHECIDO', color: 'bg-orange-500', textColor: 'text-white', icon: <AlertTriangle size={16} /> };
    if (safeDays >= 31) return { label: 'MÉDIO', color: 'bg-yellow-500', textColor: 'text-black', icon: <Clock size={16} /> };
    return { label: 'RECENTE', color: 'bg-green-600', textColor: 'text-white', icon: <Sparkles size={16} /> };
  };
  const stockStatus = getStockStatus(data.stockDays);

  const handleLogout = async () => {
    try {
      // End the Firebase session first; never display another user's workspace
      // until authentication re-runs. Preserve company data and scoped drafts.
      await signOut(auth);
      try { sessionStorage.removeItem('motyq-iq-active-desk-tab'); } catch {}
      setUser(null);
      setAuthError('');
      handleResetNoConfirm();
    } catch(error) {
      console.error('Erro ao sair do Motyq:',error);
      setToast({message:'Não foi possível encerrar a sessão. Tente novamente.',type:'error'});
    }
  };
  const updatePayment = (field: keyof typeof data.payments, value: number) => setData(prev => { const newData = { ...prev, payments: { ...prev.payments, [field]: value } }; if (field === 'financing') newData.bankReturn = getReturnAmount(value); return newData; });
  const handleBankTypeChange = (type: BankType) => { setBankType(type); setData(prev => ({ ...prev, bankReturn: getReturnAmount(prev.payments.financing, type) })); };
  const updateCost = (field: keyof typeof data.costs, value: number) => setData(prev => ({ ...prev, costs: { ...prev.costs, [field]: value } }));

  const handleAnalyze = async () => {
    setIsAnalyzing(true); setAnalysis(null); const result = await analyzeDeal(data, results); setAnalysis(result); setIsAnalyzing(false);
  };

  const handleSave = async (status: 'open' | 'closed' = 'open', forceUpdateId?: string, skipDuplicateCheck: boolean = false) => {
    if (!user || isSaving) return;
    if (activeView === 'dashboard') setActiveView('calculator');
    const plate = String(data.licensePlate||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
    if(!/^[A-Z0-9]{7}$/.test(plate)){
      setToast({message:'Informe uma placa válida antes de salvar a negociação.',type:'error'});return;
    }
    if(Number(data.invoiceValue)<=0){setToast({message:'Informe um valor de venda maior que zero.',type:'error'});return;}
    if(Number(data.vehicleCost)<0){setToast({message:'O custo do veículo não pode ser negativo.',type:'error'});return;}
    if(status==='closed'&&!String(user?.name||'').trim()){
      setToast({message:'Não foi possível identificar o vendedor responsável.',type:'error'});return;
    }
    if(status==='closed'){
      if(results.totalPayment<=0){setToast({message:'Informe as formas de pagamento antes de fechar a venda.',type:'error'});return;}
      if(Math.abs(results.totalPayment-Number(data.invoiceValue))>1){
        setToast({message:'O total das formas de pagamento deve conferir com o valor da venda.',type:'error'});return;
      }
      if(!window.confirm(`Confirmar fechamento da venda ${plate} por ${formatCurrency(Number(data.invoiceValue))}?`))return;
    }
    if (!forceUpdateId && !skipDuplicateCheck && data.licensePlate && data.licensePlate.trim() !== '') {
      const existing = history.find(h => h.data.licensePlate && h.data.licensePlate.toUpperCase() === data.licensePlate.toUpperCase());
      if (existing) { setDuplicateDeal({ id: existing.id, status }); return; }
    }
    setIsSaving(true);
    const dataSnapshot = JSON.parse(JSON.stringify(data)); dataSnapshot.dealStatus = status;
    const newItem: Omit<SavedCalculation, 'id'> = { timestamp: new Date().toISOString(), data: dataSnapshot, bankType, summary: { profit: results.profit, marginPercent: results.marginPercent }, userId: user.id, userName: user.name };
    try {
      await dealTenantService.save(user, newItem, forceUpdateId); setDuplicateDeal(null); setToast({ message: status === 'closed' ? 'Venda fechada e registrada!' : 'Negócio salvo no histórico.', type: 'success' }); if (status === 'closed') handleResetNoConfirm();
    } catch (error) { console.error('Erro ao salvar negócio:', error); setToast({ message: 'Erro ao salvar negociação.', type: 'error' }); }
    finally { setIsSaving(false); }
  };

  const handleResetNoConfirm = () => { setData(getInitialData()); setBankType('volks'); setAnalysis(null); };
  const handleReset = () => setItemToDelete('FORM_RESET');
  const restoreCalculation = (item: SavedCalculation) => {
    const restoredData: DealData = { ...getInitialData(), ...item.data, stockDays: Number(item.data.stockDays) || 0, invoiceValue: Number(item.data.invoiceValue) || 0, vehicleCost: Number(item.data.vehicleCost) || 0, closingType: item.data.closingType || 'standard' };
    setBankType(item.bankType || 'volks'); setData(restoredData); setAnalysis(null); setActiveView('calculator'); window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const handleDeleteDeal = async (id: string) => { if (!user || user.role !== 'admin') { setToast({ message: 'Apenas administradores podem arquivar negociações.', type: 'error' }); return; } setItemToDelete(id); };
  const confirmDeleteDeal = async () => {
    if (!itemToDelete) return;
    if (itemToDelete === 'FORM_RESET') { handleResetNoConfirm(); setActiveView('calculator'); window.scrollTo({ top: 0, behavior: 'smooth' }); setItemToDelete(null); setToast({ message: 'Formulário limpo!', type: 'success' }); return; }
    try { if (!user) throw new Error('Usuário não autenticado.'); await dealTenantService.remove(user, itemToDelete); setToast({ message: 'Negociação arquivada com histórico preservado.', type: 'success' }); setItemToDelete(null); }
    catch (error) { console.error('Erro ao arquivar negociação:', error); setToast({ message: 'Erro ao arquivar: ' + (error instanceof Error ? error.message : 'Erro desconhecido'), type: 'error' }); }
  };

  if (isAuthLoading) return <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-white">Carregando...</div>;
  if (!user) return <>{authError && <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-red-900/90 text-white px-4 py-2 rounded-lg shadow-lg">{authError}</div>}<LoginScreen onLoginSuccess={() => {}} /></>;

  // Authorized IQ access on the official Motyq site, keeping the user's stored role.
  const iqEmail=String(user.email||'').trim().toLowerCase();
  const iqAllowed=companyIdForUser(user)==='abrao-reze' &&
    (['pricing','manager','admin'].includes(user.role)||Boolean(user.pricingDeskOnly)||
     Boolean(user.pricingDeskAccess)||iqEmail==='reinaldo.ribas@abraoreze.com.br');
  // Capture is independently accessible to explicitly authorized users on mobile.
  // Keep the actual Firestore authorization in force; this controls navigation only.
  const captureAllowed=dmsPermissions(user).captureManage&&companyIdForUser(user)==='abrao-reze'&&
    (user.role==='admin'||user.role==='manager'||user.role==='pricing'||
      ((user.role==='seller'||user.role==='user')&&user.pricingDeskAccess===true));
  const captureSelected=new URLSearchParams(window.location.search).get('capture')==='1';
  if(captureSelected&&captureAllowed)return <div className="motyq-capture-workspace min-h-screen bg-[#f4f7fb] text-slate-900">
    <ModuleErrorBoundary name="CAPTURE Mobile">
      <CaptureManagerModule user={user} embedded backLabel="Voltar ao MOTYQ" onExit={()=>window.location.assign(window.location.pathname)}/>
    </ModuleErrorBoundary>
  </div>;
  const iqSelected=new URLSearchParams(window.location.search).get('iq')==='1';
  const goSelected=new URLSearchParams(window.location.search).get('go')==='1';
  if(iqAllowed&&(iqSelected||user.role==='pricing'||user.pricingDeskOnly||(iqEmail==='reinaldo.ribas@abraoreze.com.br'&&!goSelected)))return (
    <div className="motyq-iq-workspace min-h-screen bg-[#f4f7fb] text-slate-900">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#112d3d] px-4 py-3 text-white lg:hidden">
        <div className="min-w-0"><strong className="text-base font-black text-white">Motyq IQ</strong>
         <p className="truncate text-xs text-slate-200">{user.name}</p></div>
        <button type="button" onClick={handleLogout} aria-label="Sair do Motyq e trocar usuário"
         className="shrink-0 rounded-lg border border-cyan-300 bg-white px-4 py-2 text-sm font-black text-[#10364a]">Sair</button>
      </div>
      <header className="hidden flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#112d3d] px-5 py-4 text-white lg:flex">
        <div><strong className="text-xl text-white">Motyq IQ</strong><p className="text-xs text-slate-200">Inteligência de seminovos · {user.name}</p></div>
        <div className="flex items-center gap-2">
          {user.role!=='pricing'&&!user.pricingDeskOnly&&<a href={window.location.pathname+(iqEmail==='reinaldo.ribas@abraoreze.com.br'?'?go=1':'')} className="rounded-lg border border-white/20 px-4 py-2 text-sm text-white">Voltar ao Motyq GO</a>}
          <button type="button" onClick={handleLogout} aria-label="Sair do Motyq e trocar usuário" className="rounded-lg border border-cyan-300 bg-white px-4 py-2 text-sm font-black text-[#10364a] shadow-sm hover:bg-cyan-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300">Sair</button>
        </div>
      </header>
      <main className="mx-auto hidden max-w-7xl px-5 pt-6 lg:block">
        <h1 className="text-2xl font-black tracking-tight text-slate-900">Motyq IQ · Inteligência de Seminovos</h1>
        <p className="mt-1 text-sm text-slate-600">Painel gerencial, precificação e repasses em versão piloto.</p>
      </main>
      {dmsPermissions(user).captureManage&&<nav aria-label="Módulos Motyq IQ" className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 pt-4">
        <button type="button" aria-pressed={!iqCaptureActive&&!iqQuotationActive} onClick={()=>{if(iqCaptureActive&&!window.confirm('Voltar à mesa? Alterações não salvas no CAPTURE serão descartadas.'))return;setIqCaptureActive(false);setIqQuotationActive(false);}} className={'rounded-xl border px-4 py-2 text-sm font-bold '+(!iqCaptureActive&&!iqQuotationActive?'bg-[#153d4c] text-white':'bg-white text-slate-700')}>Mesa IQ</button>
        <button type="button" aria-pressed={iqCaptureActive} onClick={()=>{setIqQuotationActive(false);setIqCaptureActive(true);}} className={'rounded-xl border px-4 py-2 text-sm font-bold '+(iqCaptureActive?'bg-[#153d4c] text-white':'bg-white text-teal-700')}>CAPTURE · Captação</button>
        <button type="button" aria-pressed={iqQuotationActive} onClick={()=>{if(iqCaptureActive&&!window.confirm('Abrir cotações? Alterações não salvas no CAPTURE serão descartadas.'))return;setIqCaptureActive(false);setIqQuotationActive(true);}} className={'rounded-xl border px-4 py-2 text-sm font-bold '+(iqQuotationActive?'bg-[#153d4c] text-white':'bg-white text-teal-700')}>Controle de Cotações e Repasses</button>
      </nav>}
      <div hidden={(iqCaptureActive||iqQuotationActive)&&dmsPermissions(user).captureManage}><ManualPricingWorkspace user={user}/></div>
      {iqCaptureActive&&dmsPermissions(user).captureManage&&<ModuleErrorBoundary name="CAPTURE IQ"><CaptureManagerModule user={user} embedded onExit={()=>setIqCaptureActive(false)}/></ModuleErrorBoundary>}
      {iqQuotationActive&&dmsPermissions(user).captureManage&&<main className="mx-auto max-w-7xl p-3 md:p-6"><ModuleErrorBoundary name="Controle de Cotações e Repasses"><MarketIqCotacaoControl user={user}/></ModuleErrorBoundary></main>}
    </div>
  );
  if (!fieldConfig || !commissionConfig || !bankRates) return <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-white">Carregando configurações...</div>;

  return (
    <div className={`motyq-app-shell min-h-screen font-sans ${user.role === 'seller' || user.role === 'user' ? 'motyq-seller-shell' : ''}`}>
      <RateCalculatorModal isOpen={isRateModalOpen} onClose={() => setIsRateModalOpen(false)} initialFinancedAmount={data.payments.financing} />
      <AdminPanel isOpen={isAdminPanelOpen} onClose={() => setIsAdminPanelOpen(false)} currentUser={user} onConfigUpdate={handleConfigUpdate} setToast={setToast} />
      {toast && <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] px-6 py-3 rounded-full shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-300 ${toast.type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>{toast.type === 'success' ? <CheckCircle size={20} /> : <AlertCircle size={20} />}<span className="text-sm font-bold uppercase tracking-wider">{toast.message}</span></div>}
      {itemToDelete && <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"><div className="bg-zinc-900 border border-zinc-800 rounded-xl p-6 max-w-sm w-full shadow-2xl animate-in zoom-in-95 duration-200"><div className={`flex items-center gap-3 mb-4 ${itemToDelete === 'FORM_RESET' ? 'text-amber-400' : 'text-red-400'}`}>{itemToDelete === 'FORM_RESET' ? <RefreshCw size={24} /> : <AlertTriangle size={24} />}<h3 className="text-lg font-bold">{itemToDelete === 'FORM_RESET' ? 'Limpar Formulário' : 'Arquivar negociação'}</h3></div><p className="text-zinc-400 text-sm mb-6">{itemToDelete === 'FORM_RESET' ? 'Tem certeza que deseja limpar todos os dados preenchidos? Esta ação não pode ser desfeita.' : 'Arquivar esta negociação? Ela sairá da lista ativa, mas o histórico, usuário e data do arquivamento serão preservados.'}</p><div className="flex gap-3"><button onClick={() => setItemToDelete(null)} className="flex-1 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white rounded-lg transition-colors text-sm font-bold">CANCELAR</button><button onClick={confirmDeleteDeal} className={`flex-1 px-4 py-2 text-white rounded-lg transition-colors text-sm font-bold ${itemToDelete === 'FORM_RESET' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-red-600 hover:bg-red-700'}`}>{itemToDelete === 'FORM_RESET' ? 'LIMPAR' : 'ARQUIVAR'}</button></div></div></div>}
      <CommissionModal isOpen={isCommissionModalOpen} onClose={() => setIsCommissionModalOpen(false)} currentDeal={data} currentProfit={data.closingType === 'banking' ? results.profitWithBank : results.profit} commissionConfig={commissionConfig} history={user.role === 'admin' ? history : history.filter(h => h.userId === user.id)} selectedMonth={selectedMonth} onMonthChange={setSelectedMonth} onDelete={handleDeleteDeal} currentUserRole={user.role} />

      <div className="motyq-main-wrap">
        <MotyqShell
          user={user}
          activeView={activeView}
          onDashboard={() => setActiveView('dashboard')}
          onCalculator={() => { handleResetNoConfirm(); setActiveView('calculator'); }}
          onLogout={handleLogout}
          onAdmin={() => setIsAdminPanelOpen(true)}
          onReset={handleReset}
          onSaveOpen={() => handleSave('open')}
          onSaveClosed={() => handleSave('closed')}
          onAnalyze={handleAnalyze}
          isAnalyzing={isAnalyzing}
          commissionsEnabled={Boolean(commissionConfig.enabled)}
          onCommissions={() => setIsCommissionModalOpen(true)}
        >
        {activeView === 'dashboard' ? <Dashboard history={history} users={users} currentUser={user} commissionConfig={commissionConfig} onStartNewCalculation={() => { handleResetNoConfirm(); setActiveView('calculator'); }} onDelete={handleDeleteDeal} /> : <>
          <div className="bg-zinc-900 p-6 rounded-lg shadow-sm border border-zinc-800 mb-6 relative overflow-hidden">
            {data.stockDays >= 31 && <div className={`absolute top-0 left-0 right-0 h-1 ${stockStatus.color}`}></div>}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {fieldConfig.licensePlate && <div className="md:col-span-1 relative"><TextInput label="Placa do Veículo" value={data.licensePlate || ''} onChange={(v) => setData(prev => ({...prev, licensePlate: v.toUpperCase()}))} placeholder="ABC-1234" maxLength={8} isValid={isPlateValid} /></div>}
              {fieldConfig.stockDays && <div className="md:col-span-1 relative"><NumberInput label="Dias de Estoque" value={data.stockDays || 0} onChange={(v) => setData(prev => ({...prev, stockDays: v}))} placeholder="0" />{(data.stockDays || 0) >= 0 && <div className={`absolute -top-2 right-0 flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold shadow-sm ${stockStatus.color} ${stockStatus.textColor} transition-colors`}>{stockStatus.icon}{stockStatus.label}</div>}</div>}
              {fieldConfig.invoiceValue && <CurrencyInput label="Valor da Nota Fiscal" value={data.invoiceValue} onChange={(v) => setData(prev => ({...prev, invoiceValue: v}))} className="md:col-span-1" />}
              <div className="md:col-span-1 flex flex-col justify-end"><div className="bg-zinc-800/50 border border-zinc-700 rounded-lg p-3 h-[68px] flex flex-col justify-center"><div className="flex items-center justify-between mb-1"><label className="text-[10px] font-bold text-zinc-500 uppercase flex items-center gap-1"><Sparkles size={10} className="text-amber-400" /> Venda Web / Divisão</label><label className="relative inline-flex items-center cursor-pointer scale-75"><input type="checkbox" className="sr-only peer" checked={data.isWebLead || false} onChange={(e) => setData(prev => ({ ...prev, isWebLead: e.target.checked, splitWithUserId: e.target.checked ? prev.splitWithUserId : undefined, splitWithUserName: e.target.checked ? prev.splitWithUserName : undefined }))}/><div className="w-11 h-6 bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-500"></div></label></div>{data.isWebLead && <select value={data.splitWithUserId || ''} onChange={(e) => { const selectedUser = users.find(u => u.id === e.target.value); setData(prev => ({ ...prev, splitWithUserId: e.target.value, splitWithUserName: selectedUser?.name })); }} className="bg-transparent text-[10px] font-bold text-amber-400 focus:outline-none w-full border-t border-zinc-700 mt-1 pt-1"><option value="" className="bg-zinc-900 text-zinc-500">SELECIONAR VENDEDOR (40%)</option>{users.filter(u => u.id !== user.id).map(u => <option key={u.id} value={u.id} className="bg-zinc-900 text-white">{u.name}</option>)}</select>}{!data.isWebLead && <span className="text-[10px] text-zinc-600 italic">Venda Direta</span>}</div></div>
              {fieldConfig.vehicleCost && <CurrencyInput label="Custo do Veículo" value={data.vehicleCost} onChange={(v) => setData(prev => ({...prev, vehicleCost: v}))} className="md:col-span-1" />}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 space-y-8">
              <section><SectionHeader title="Forma de Pagamento" /><div className="bg-zinc-900 p-6 rounded-lg shadow-sm border border-zinc-800 space-y-4">{fieldConfig.entry && <CurrencyInput label="Entrada" value={data.payments.entry} onChange={(v) => updatePayment('entry', v)} />}{fieldConfig.financing && <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end"><div className="sm:col-span-7 relative"><CurrencyInput label="Financiamento" value={data.payments.financing} onChange={(v) => updatePayment('financing', v)} /><button onClick={() => setIsRateModalOpen(true)} className="absolute top-0 right-0 text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded hover:bg-amber-500/20 transition-colors flex items-center gap-1"><Percent size={10} /> Calc. Taxa</button></div><div className="sm:col-span-5 flex flex-col"><label className="text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1 flex items-center gap-1"><Building2 size={14} /> Instituição</label><select value={bankType} onChange={(e) => handleBankTypeChange(e.target.value as BankType)} className="w-full h-[42px] border border-zinc-700 bg-zinc-800 rounded px-3 text-white focus:outline-none focus:ring-2 focus:ring-amber-400"><option value="volks">Banco Volks ({bankRates.volks.toFixed(1)}%)</option><option value="others">Outros Bancos ({bankRates.others.toFixed(1)}%)</option></select></div></div>}{fieldConfig.tradeIn && <CurrencyInput label="Carro na Troca" value={data.payments.tradeIn} onChange={(v) => updatePayment('tradeIn', v)} />}<div className="pt-4 mt-4 border-t border-zinc-800 flex justify-between items-end"><span className="font-bold text-white text-lg">TOTAL RECEBIDO</span><span className="font-bold text-2xl text-blue-400 font-mono">{formatCurrency(results.totalPayment)}</span></div></div></section>
              <section><SectionHeader title="Custos da Operação" /><div className="bg-zinc-900 p-6 rounded-lg shadow-sm border border-zinc-800 space-y-4"><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{fieldConfig.documentation && <CurrencyInput label="Documentação" value={data.costs.documentation} onChange={(v) => updateCost('documentation', v)} />}{fieldConfig.accessories && <CurrencyInput label="Acessórios" value={data.costs.accessories} onChange={(v) => updateCost('accessories', v)} />}{fieldConfig.payoff && <CurrencyInput label="Quitação (Troca)" value={data.costs.payoff} onChange={(v) => updateCost('payoff', v)} />}{fieldConfig.debts && <CurrencyInput label="Débitos (Troca)" value={data.costs.debts} onChange={(v) => updateCost('debts', v)} />}{fieldConfig.others && <CurrencyInput label="Outros / Despachante" value={data.costs.others} onChange={(v) => updateCost('others', v)} />}</div><div className="pt-4 mt-4 border-t border-zinc-800 flex justify-between items-end"><span className="font-bold text-white text-lg">TOTAL CUSTOS</span><span className="font-bold text-2xl text-red-400 font-mono">{formatCurrency(results.totalCosts)}</span></div></div></section>
            </div>

            <div className="lg:col-span-5 space-y-8"><section className="sticky top-8"><SectionHeader title="Margem & Resultados" /><div className="bg-zinc-900 rounded-lg shadow-lg border border-zinc-800 overflow-hidden"><div className="p-6 bg-zinc-950/50 border-b border-zinc-800"><div className="flex justify-between mb-2"><span className="text-zinc-400">Receita Líquida (Pagto - Custos)</span><span className="font-mono font-bold text-white">{formatCurrency(results.netRevenue)}</span></div><div className="flex justify-between mb-4"><span className="text-zinc-400">(-) Custo Veículo</span><span className="font-mono text-red-400">{formatCurrency(data.vehicleCost)}</span></div></div><div className="divide-y divide-zinc-800"><div onClick={() => setData(prev => ({...prev, closingType: 'standard'}))} className={`p-4 flex items-stretch cursor-pointer transition-all hover:bg-zinc-800/50 relative border-l-4 ${data.closingType === 'standard' ? 'bg-zinc-800 border-l-amber-500' : 'border-l-transparent'}`}>{data.closingType === 'standard' && <div className="absolute right-2 top-2 text-amber-500"><Check size={16} /></div>}<div className="flex-1 flex flex-col justify-center"><span className={`font-bold uppercase text-sm ${data.closingType === 'standard' ? 'text-amber-400' : 'text-zinc-300'}`}>Sem Banco / Padrão</span><span className="text-2xl font-bold text-white font-mono mt-1">{formatCurrency(results.profit)}</span></div><div className={`w-32 flex items-center justify-center font-bold text-2xl font-mono rounded-lg ml-4 shadow-sm ${results.marginPercent > 8 ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>{formatPercentage(results.marginPercent)}</div></div><div onClick={() => setData(prev => ({...prev, closingType: 'banking'}))} className={`p-4 flex items-stretch cursor-pointer transition-all hover:bg-blue-900/30 relative border-l-4 ${data.closingType === 'banking' ? 'bg-blue-900/20 border-l-blue-500' : 'bg-blue-900/10 border-l-transparent'}`}>{data.closingType === 'banking' && <div className="absolute right-2 top-2 text-blue-500"><Check size={16} /></div>}<div className="flex-1 flex flex-col justify-center"><span className={`font-bold uppercase text-sm flex items-center gap-2 ${data.closingType === 'banking' ? 'text-blue-300' : 'text-zinc-400'}`}>Com Banco (Bônus)</span><span className="text-2xl font-bold text-blue-200 font-mono mt-1">{formatCurrency(results.profitWithBank)}</span><span className="text-xs text-blue-400/60 mt-1">(+ {formatCurrency(data.bankReturn)} via {bankType === 'volks' ? 'Volks' : 'Outros'})</span></div><div className={`w-32 flex items-center justify-center text-white font-bold text-2xl font-mono rounded-lg ml-4 shadow-sm ${results.marginPercentWithBank > 8 ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>{formatPercentage(results.marginPercentWithBank)}</div></div>{commissionConfig.enabled && commissionBreakdown && <div className="p-4 flex flex-col gap-2 bg-amber-900/10 border-t border-amber-900/30"><div className="flex items-center justify-between"><div className="flex items-center gap-3"><div className="p-2 rounded-full bg-amber-400/20 text-amber-400"><Wallet size={20} /></div><div className="flex flex-col"><span className="font-bold text-amber-200 text-sm uppercase">Comissão Estimada</span><span className="text-xs text-amber-400/60">Sobre opção: <strong className="text-amber-200">{data.closingType === 'standard' ? 'Sem Banco' : 'Com Banco'}</strong></span></div></div><div className="text-xl font-bold font-mono text-amber-400">{formatCurrency(commissionBreakdown.total)}</div></div>{commissionBreakdown.stockPrize > 0 && <div className="flex justify-between items-center text-xs text-purple-300 bg-purple-900/30 px-3 py-1.5 rounded border border-purple-500/30 mt-1 animate-fade-in"><span className="flex items-center gap-1.5 font-bold"><Gift size={12} className="text-purple-400" /> Premiação Estoque ({data.stockDays}d)</span><span className="font-mono font-bold text-purple-200">+ {formatCurrency(commissionBreakdown.stockPrize)}</span></div>}{commissionBreakdown.docPrize > 0 && <div className="flex justify-between items-center text-xs text-cyan-300 bg-cyan-900/30 px-3 py-1.5 rounded border border-cyan-500/30 mt-1 animate-fade-in"><span className="flex items-center gap-1.5 font-bold"><FileText size={12} className="text-cyan-400" /> Bônus Documentação</span><span className="font-mono font-bold text-cyan-200">+ {formatCurrency(commissionBreakdown.docPrize)}</span></div>}</div>}</div>{results.profit < 0 && <div className="bg-red-900/20 border border-red-500/50 p-4 flex items-center gap-3 text-red-200 animate-fade-in rounded-md m-4 shadow-[0_0_15px_rgba(220,38,38,0.15)]"><AlertTriangle className="w-6 h-6 text-red-500 animate-pulse flex-shrink-0" /><div className="flex flex-col"><span className="font-bold text-red-100">Atenção: Prejuízo Operacional!</span><span className="text-xs text-red-300/80">A venda depende do retorno bancário para ser positiva.</span></div></div>}</div>
              <FinancingSimulator initialVehicleValue={data.invoiceValue} />
              {analysis && <div className="mt-6 bg-indigo-900/20 border border-indigo-800/50 rounded-lg p-6 animate-fade-in"><div className="flex items-center gap-2 mb-4 text-indigo-300"><Sparkles className="w-5 h-5" /><h3 className="font-bold text-lg">Análise Inteligente</h3></div><div className="prose prose-sm text-zinc-300 font-medium leading-relaxed"><div dangerouslySetInnerHTML={{ __html: analysis.replace(/\n/g, '<br/>').replace(/\*\*(.*?)\*\*/g, '<strong class="text-white">$1</strong>') }} /></div></div>}
              {history.length > 0 && <div className="mt-8"><div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4"><div className="flex items-center gap-2 text-zinc-400"><History className="w-5 h-5" /><h3 className="font-bold text-sm uppercase tracking-wider">Histórico de Negócios</h3></div><div className="flex flex-wrap gap-2"><div className="flex items-center gap-2 bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-lg"><UserIcon size={14} className="text-zinc-500" /><select value={selectedSeller} onChange={(e) => setSelectedSeller(e.target.value)} className="bg-transparent text-xs font-black text-amber-400 focus:outline-none cursor-pointer uppercase border-none py-0.5 font-sans"><option value="all" className="bg-zinc-900 text-white font-bold">Todos os Vendedores</option>{availableSellers.map(seller => <option key={seller.id} value={seller.id} className="bg-zinc-900 text-white font-bold">{seller.name}</option>)}</select></div><div className="flex items-center gap-2 bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-lg"><Calendar size={14} className="text-zinc-500" /><select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className="bg-transparent text-xs font-black text-amber-400 focus:outline-none cursor-pointer uppercase border-none py-0.5 font-sans"><option value="all" className="bg-zinc-900 text-white font-bold">Todos os Meses</option>{availableMonths.map(monthStr => <option key={monthStr} value={monthStr} className="bg-zinc-900 text-white font-bold">{formatMonthLabel(monthStr)}</option>)}</select></div></div></div>{filteredHistory.length === 0 ? <div className="bg-zinc-900/50 border border-zinc-800 border-dashed rounded-lg p-8 text-center"><Clock className="w-8 h-8 text-zinc-700 mx-auto mb-2" /><p className="text-zinc-500 text-sm">Nenhum negócio encontrado para os filtros selecionados.</p></div> : <div className="space-y-3">{filteredHistory.map(item => <div key={item.id} className={`group bg-zinc-900 border ${item.data.dealStatus === 'closed' ? 'border-green-800/50 bg-green-900/10' : 'border-zinc-800'} rounded-lg p-3 flex justify-between items-center transition-all hover:border-amber-400/30`}><div className="flex flex-col flex-1 mr-4"><div className="flex justify-between items-baseline mb-1"><span className="text-xs text-zinc-500 font-mono">{item.timestamp}</span><div className="flex items-center gap-2">{item.data.dealStatus === 'closed' && <span className="text-[9px] font-black uppercase bg-green-600 text-white px-1.5 py-0.5 rounded tracking-wide">FECHADA</span>}{item.data.licensePlate ? <span className="flex items-center gap-1 text-xs font-bold text-amber-300 bg-amber-900/30 px-1.5 py-0.5 rounded border border-amber-800/50"><CarFront size={10} />{item.data.licensePlate}</span> : <span className="text-[10px] text-zinc-700 uppercase">Sem placa</span>}</div></div>{item.userName && <div className="flex items-center gap-1 mt-0.5 mb-1 text-zinc-500"><UserIcon size={10} /><span className="text-[10px] font-bold uppercase">{item.userName}</span></div>}<div className="flex items-center gap-2 mt-1"><span className="text-zinc-300 font-bold font-mono text-lg">{formatCurrency(item.data.closingType === 'banking' ? item.summary.profit + item.data.bankReturn : item.summary.profit)}</span>{item.data.closingType === 'banking' && <span className="text-[9px] font-bold text-blue-400 uppercase bg-blue-900/20 px-1 rounded">COM BANCO</span>}</div></div><div className="flex items-center gap-2"><button onClick={() => restoreCalculation(item)} className="flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-white text-xs font-bold px-3 py-2 rounded transition-colors"><FolderOpen size={14} className="text-amber-400" /> ABRIR</button>{user.role === 'admin' && <button onClick={() => handleDeleteDeal(item.id)} className="p-2 bg-zinc-800 hover:bg-red-900/30 border border-zinc-700 hover:border-red-500/30 text-zinc-500 hover:text-red-400 rounded transition-colors"><Trash2 size={14} /></button>}</div></div>)}</div>}</div>}
            </section></div>
          </div>
        </>}
        </MotyqShell>
      </div>

      {duplicateDeal && <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4"><div className="bg-zinc-900 border border-zinc-800 rounded-xl max-w-md w-full p-6 shadow-2xl animate-in fade-in zoom-in duration-200"><div className="flex items-center gap-3 text-amber-400 mb-4"><AlertOctagon size={24} /><h3 className="text-lg font-bold text-white">Placa Duplicada</h3></div><p className="text-zinc-400 text-sm mb-6 leading-relaxed">Já existe uma negociação registrada com a placa <strong className="text-amber-300">{data.licensePlate}</strong> nesta unidade. Deseja atualizar o registro existente ou criar um novo?</p><div className="flex flex-col gap-3"><button onClick={() => handleSave(duplicateDeal.status, duplicateDeal.id)} disabled={isSaving} className="w-full py-3 bg-amber-400 hover:bg-amber-500 text-black font-bold rounded-lg transition-colors flex items-center justify-center gap-2"><RefreshCw size={18} className={isSaving ? 'animate-spin' : ''} /> ATUALIZAR EXISTENTE</button><button onClick={() => handleSave(duplicateDeal.status, undefined, true)} disabled={isSaving} className="w-full py-3 bg-zinc-800 hover:bg-zinc-700 text-white font-bold rounded-lg transition-colors flex items-center justify-center gap-2">CRIAR NOVO MESMO ASSIM</button><button onClick={() => setDuplicateDeal(null)} disabled={isSaving} className="w-full py-3 bg-transparent hover:bg-zinc-800 text-zinc-500 font-bold rounded-lg transition-colors">CANCELAR</button></div></div></div>}
    </div>
  );
};

export default App;
