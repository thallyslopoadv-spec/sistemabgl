// ═══════════════════════════════════════════════════════════
//  ROTINA — QUADRO DE TRABALHO (Kanban)
// ═══════════════════════════════════════════════════════════
//  A aba volta a ser um quadro: cada tarefa aberta fica visível na coluna
//  da ETAPA em que está, qualquer que seja o prazo. Nada some por "não ser
//  para hoje". O prazo aparece no cartão, com cor de urgência, e o painel
//  da direita acompanha os prazos fatais em ordem cronológica.
//
//  Visualizações (todas leem DB.tarefas — não existe outra base):
//    · Quadro       Kanban completo (padrão)
//    · Minha mesa   o mesmo quadro, só com o que é do usuário logado
//                   (inclui o que espera a revisão dele)
//    · Lista        tabela ordenável por prazo, com as concluídas sob demanda
//    · Calendário   mês e semana, com prazo interno e prazo fatal
//  E os painéis que já existiam: Projetos, Cumprimento de prazos e Recados.
//
//  ETAPA (coluna) de uma tarefa — derivada dos campos que já existiam:
//    concluída ............................ status 'concluido'
//    em revisão ........................... revPede + revEnviado (fluxo entre os sócios)
//    aguardando retorno ................... t.aguardando = {desde, por, motivo}   (campo novo)
//    coluna criada pelo escritório ........ t.coluna = chave da coluna             (campo novo)
//    em andamento / a fazer ............... status 'andamento' / 'pendente'
//  Assim, o que as outras telas leem (t.status, t.prazo, t.prazoFatal, o
//  fluxo de revisão) continua exatamente igual.
//
//  Prazos: t.prazo é o PRAZO INTERNO (data de entrega combinada no
//  escritório); t.prazoFatal é o PRAZO FATAL (limite processual). São
//  campos independentes. Data de criação (criadoEm) e de início
//  (iniciadoEm) são outra coisa e só aparecem no histórico.
// ═══════════════════════════════════════════════════════════

const LS_ROTINA_PREF='bgl_rotina_pref';
// Preferências da tela (escopo, visualização, ordem, painéis, colunas
// recolhidas) guardadas POR USUÁRIO neste navegador: o que Thallys muda
// não altera a tela de abertura de Cecília, e vice-versa.
let rotinaPref={}, __rkPrefUsuario=null;
let rotinaBusca='', rotSel=null;
// filtros: valem só enquanto a página está aberta, de propósito — um filtro
// esquecido de ontem não pode esconder tarefa hoje
const RK_FILTRO_VAZIO={resp:'',cli:'',proc:'',tipo:'',etapa:'',prio:'',periodo:'',atrasadas:false,fatais:false,semResp:false,semPrazo:false,conferir:false};
let rkF={...RK_FILTRO_VAZIO};
let rkCalRef='', rkFatalDias=30, rkListaLimite=200, rkColLimite={}, rkAddCol=null, rkFocoChecklist=false, rkFocoComentario=false, rkDrag=null;
const RK_CONCL_DIAS=14;     // concluídas recentes que ficam visíveis no quadro
const RK_COL_LIMITE=80;     // cartões desenhados por coluna antes do "mostrar mais"

function rkChaveUsuario(){return EU&&EU.user?String(EU.user).toLowerCase():'anonimo'}
function rkCarregarPref(){
  const u=rkChaveUsuario();
  if(u===__rkPrefUsuario)return;
  __rkPrefUsuario=u;
  try{const v=JSON.parse(localStorage.getItem(LS_ROTINA_PREF+':'+u)||'{}');rotinaPref=v&&typeof v==='object'?v:{};}catch(e){rotinaPref={};}
  // outro usuário entrou nesta mesma janela: nada do anterior permanece
  rkF={...RK_FILTRO_VAZIO};rotinaBusca='';rotSel=null;rkAddCol=null;rkFatalDias=30;
  const b=document.getElementById('rot-busca');if(b)b.value='';
}
function salvarPrefRotina(){try{localStorage.setItem(LS_ROTINA_PREF+':'+rkChaveUsuario(),JSON.stringify(rotinaPref))}catch(e){}}
// visualização (modo de exibição) e escopo (de quem são as tarefas) são
// escolhas independentes: Minha mesa/Todas vale para quadro, lista e calendário
const RK_ABAS=['quadro','lista','calendario','projetos','desempenho','recados'];
function rkAba(){return RK_ABAS.includes(rotinaPref.aba)?rotinaPref.aba:'quadro'}
function rkEhSocio(){return !!(EU&&RESP.includes(EU.nome))}
// padrão: cada sócio abre na própria mesa; quem não é sócio, em todas
function rkEscopoAtual(){
  const e=rotinaPref.escopo;
  if(e==='todas')return 'todas';
  if(e==='mesa')return rkEhSocio()?'mesa':'todas';
  return rkEhSocio()?'mesa':'todas';
}
function rkMudarEscopo(e){
  rotinaPref.escopo=e==='todas'?'todas':'mesa';salvarPrefRotina();
  rkColLimite={};rkAnimar='filtro';
  if(!['quadro','lista','calendario'].includes(rkAba()))rotinaPref.aba='quadro';
  renderRotina();
}
// papel do usuário na tarefa: executa (responsável) ou revisa (revisor com
// revisão/aprovação ainda pendente, enviada ou não)
function rkPapel(t,eu){
  if(!eu)return '';
  if(t.resp===eu||(t.resp===RESP_DUPLA&&RESP.includes(eu)))return 'executa';
  if(t.revPede&&t.resp&&revisorDa(t)===eu&&revProximaAcao(t))return 'revisa';
  return '';
}
function rkOrdem(){return ['prazo','fatal','prioridade','recentes','titulo'].includes(rotinaPref.ordem)?rotinaPref.ordem:'prazo'}
// painel de prazos fatais: retrátil e fechado por padrão (o quadro usa a largura toda)
function rkLateral(){return rotinaPref.fatais===true}
function rkCalModo(){const m=rotinaPref.calModo;return m==='semana'||m==='mes'?m:(window.innerWidth<760?'semana':'mes')}

// ─── COLUNAS ──────────────────────────────────────────────
// As cinco colunas do sistema podem ser renomeadas, recoloridas e
// reordenadas; o escritório também pode criar colunas próprias (cada uma
// equivale a "a fazer" ou "em andamento" para o resto do sistema).
// A configuração fica em DB.rotinaColunas, compartilhada entre os sócios.
const RK_COLUNAS_SISTEMA=[
  {key:'afazer',lbl:'A fazer',cor:'#5b6b82',base:'pendente',dica:'Entrada: o que ainda não começou'},
  {key:'andamento',lbl:'Em andamento',cor:'#2f6bd0',base:'andamento',dica:'Em execução'},
  {key:'revisao',lbl:'Em revisão',cor:'#7650c4',base:'revisao',dica:'Enviada ao outro sócio para revisar ou aprovar'},
  {key:'aguardando',lbl:'Aguardando retorno',cor:'#bd7a12',base:'aguardando',dica:'Pendências externas: cliente, cartório, tribunal, terceiros'},
  {key:'concluido',lbl:'Concluídas',cor:'#2e8a4a',base:'concluido',dica:'Concluídas nos últimos '+RK_CONCL_DIAS+' dias'},
];
// cores-padrão da versão anterior: se a configuração salva ainda as usa,
// vale a nova identidade (cor escolhida à mão continua valendo)
const RK_CORES_ANTIGAS=['#7d8594','#2f5d94','#6b4f9e','#a9741b','#2f7d3f'];
function colunasRotina(){
  const salvas=Array.isArray(DB.rotinaColunas)?DB.rotinaColunas:[];
  const out=[];
  salvas.forEach(c=>{
    if(!c||!c.key||out.some(x=>x.key===c.key))return;
    const sis=RK_COLUNAS_SISTEMA.find(x=>x.key===c.key);
    if(sis)out.push({...sis,lbl:c.lbl||sis.lbl,cor:c.cor&&!RK_CORES_ANTIGAS.includes(String(c.cor).toLowerCase())?c.cor:sis.cor,sis:true});
    else if(c.base==='pendente'||c.base==='andamento')out.push({key:c.key,lbl:c.lbl||'Coluna',cor:c.cor||'#8a93a6',base:c.base,sis:false});
  });
  RK_COLUNAS_SISTEMA.forEach(s=>{if(!out.some(x=>x.key===s.key))out.push({...s,sis:true})});
  // concluídas sempre por último
  return out.filter(c=>c.key!=='concluido').concat(out.filter(c=>c.key==='concluido'));
}
function colunaInfo(k){return colunasRotina().find(c=>c.key===k)||RK_COLUNAS_SISTEMA[0]}
function colunaDaTarefa(t){
  if(t.status==='concluido')return 'concluido';
  if(t.revPede&&t.revEnviado)return 'revisao';
  if(t.aguardando)return 'aguardando';
  if(t.coluna&&colunasRotina().some(c=>c.key===t.coluna&&!c.sis))return t.coluna;
  return t.status==='andamento'?'andamento':'afazer';
}

// ─── URGÊNCIA DOS PRAZOS ─────────────────────────────────
// atrasado e hoje: vermelho · amanhã: laranja · até 7 dias: amarelo · resto: neutro
function urgDe(iso){
  if(!iso)return '';
  const d=diasEntreISO(hojeISO(),iso);
  return d<0?'atrasado':d===0?'hoje':d===1?'amanha':d<=7?'semana':'neutro';
}
const URG_RANK={atrasado:0,hoje:1,amanha:2,semana:3,neutro:4,'':5};
function urgTarefa(t){
  if(t.status==='concluido')return '';
  const a=urgDe(t.prazo),b=urgDe(t.prazoFatal);
  return URG_RANK[a]<=URG_RANK[b]?a:b;
}
// data que manda na ordenação: a mais próxima entre interno e fatal
function dataChave(t){
  const ds=[t.prazo,t.prazoFatal].filter(Boolean).sort();
  return ds[0]||'';
}
function rotuloDia(iso){
  if(!iso)return '';
  const d=diasEntreISO(hojeISO(),iso);
  if(d===0)return 'Hoje';
  if(d===1)return 'Amanhã';
  if(d===-1)return 'Ontem';
  if(d<0)return 'há '+(-d)+' dias';
  if(d<7)return diaSemanaCurto(iso)+' '+fmtDataCurta(iso);
  return fmtDataCurta(iso)+(iso.slice(0,4)!==hojeISO().slice(0,4)?'/'+iso.slice(2,4):'');
}
function diasRestantesTxt(iso){
  const d=diasEntreISO(hojeISO(),iso);
  if(d<0)return 'vencido há '+plural(-d);
  if(d===0)return 'vence hoje';
  if(d===1)return 'vence amanhã';
  return 'em '+plural(d);
}
function tarefaAtrasada(t){
  if(t.status==='concluido')return false;
  const h=hojeISO();
  return !!((t.prazo&&t.prazo<h)||(t.prazoFatal&&t.prazoFatal<h));
}
// mantida para quem chama de fora
function rotuloPrazoAgenda(t){return rotuloDia(t.prazo)}

// ─── BASE E FILTROS ──────────────────────────────────────
function tarefaDaPessoa(t,p){
  if(p==='todos'||t.resp===p)return true;
  if(t.resp===RESP_DUPLA&&(p==='Cecília'||p==='Thallys'))return true;  // dados legados
  if(revPendenteRevisor(t)&&revisorDa(t)===p)return true;              // enviada para a revisão dele
  return false;
}
function tarefaCasaBusca(t,q){
  if(!q)return true;
  const p=processoPorId(t.pid);
  return [t.titulo,t.descricao,nomeCliente(t.cid),t.resp,tipoInfo(t.tipo).lbl,p&&p.num,p&&p.numCNJ,p&&p.ativo,p&&p.passivo,
    t.aguardando&&t.aguardando.motivo].some(x=>semAcento(x).includes(q));
}
// escopo: "Minha mesa" (o que o usuário executa ou revisa) ou "Todas"
function rkEscopo(){
  const eu=EU&&EU.nome, mesa=rkEscopoAtual()==='mesa';
  return DB.tarefas.filter(t=>t.tipo!=='followup'&&(!mesa||rkPapel(t,eu)));
}
const RK_PERIODOS=[
  {k:'hoje',lbl:'Vence hoje',dias:0},
  {k:'amanha',lbl:'Até amanhã',dias:1},
  {k:'7',lbl:'Próximos 7 dias',dias:7},
  {k:'30',lbl:'Próximos 30 dias',dias:30},
  {k:'mes',lbl:'Este mês'},
];
function rkPeriodoFaixa(k){
  const h=hojeISO();
  if(k==='mes'){const ini=h.slice(0,8)+'01';const [y,m]=h.split('-').map(Number);const fim=new Date(y,m,0).getDate();return [ini,h.slice(0,8)+String(fim).padStart(2,'0')];}
  const p=RK_PERIODOS.find(x=>x.k===k);
  return p?[h,isoAdd(h,p.dias)]:null;
}
// etapa: '' = abertas · 'todas' = abertas + concluídas · chave de coluna
function rkPassaFiltros(t,q,ignorar){
  const f=rkF;
  if(ignorar!=='etapa'){
    const col=colunaDaTarefa(t);
    if(f.etapa==='todas'){/* tudo */}
    else if(f.etapa){if(col!==f.etapa)return false;}
    else if(col==='concluido'&&ignorar!=='concluidas')return false;
  }
  if(f.resp&&!tarefaDaPessoa(t,f.resp))return false;
  if(f.semResp&&t.resp)return false;
  if(f.cli&&t.cid!==f.cli)return false;
  if(f.proc&&t.pid!==f.proc)return false;
  if(f.tipo&&t.tipo!==f.tipo)return false;
  if(f.prio!==''&&f.prio!==undefined&&f.prio!==null){
    if(f.prio==='normal'?!!t.prioridade:(t.prioridade||'')!==f.prio)return false;
  }
  if(f.atrasadas&&!tarefaAtrasada(t))return false;
  if(f.fatais&&!t.prazoFatal)return false;
  if(f.semPrazo&&(t.prazo||t.prazoFatal))return false;
  if(f.conferir&&!t.conferir)return false;
  if(f.periodo){
    const fx=rkPeriodoFaixa(f.periodo);
    const datas=f.fatais?[t.prazoFatal]:[t.prazo,t.prazoFatal];
    if(fx&&!datas.some(d=>d&&d>=fx[0]&&d<=fx[1]))return false;
  }
  return tarefaCasaBusca(t,q);
}
function rkFiltrosAtivos(){
  const out=[];
  const f=rkF;
  if(f.resp)out.push(['resp','Responsável: '+f.resp]);
  if(f.semResp)out.push(['semResp','Sem responsável']);
  if(f.cli)out.push(['cli','Cliente: '+(nomeCliente(f.cli)||'—')]);
  if(f.proc){const p=processoPorId(f.proc);out.push(['proc','Processo: '+(p?(p.numCNJ||p.num):'—')]);}
  if(f.tipo)out.push(['tipo','Categoria: '+tipoInfo(f.tipo).lbl]);
  if(f.etapa)out.push(['etapa','Etapa: '+(f.etapa==='todas'?'todas, inclusive concluídas':colunaInfo(f.etapa).lbl)]);
  if(f.prio)out.push(['prio','Prioridade: '+(f.prio==='normal'?'Normal':prioInfo(f.prio).lbl)]);
  if(f.periodo){const p=RK_PERIODOS.find(x=>x.k===f.periodo);out.push(['periodo',(f.fatais?'Fatal · ':'')+(p?p.lbl:f.periodo)]);}
  if(f.atrasadas)out.push(['atrasadas','Atrasadas']);
  if(f.fatais)out.push(['fatais','Com prazo fatal']);
  if(f.semPrazo)out.push(['semPrazo','Sem prazo']);
  if(f.conferir)out.push(['conferir','A conferir (DJEN)']);
  return out;
}
function rkSetFiltro(k,v){
  if(typeof RK_FILTRO_VAZIO[k]==='boolean')rkF[k]=v===undefined?!rkF[k]:!!v;
  else rkF[k]=v||'';
  if(k==='cli'&&v&&rkF.proc){const p=processoPorId(rkF.proc);if(p&&p.cid!==v)rkF.proc='';}
  rkColLimite={};rkListaLimite=200;rkAnimar='filtro';
  renderRotina();
}
function rkLimparFiltro(k){rkF[k]=RK_FILTRO_VAZIO[k];renderRotina();}
function rkLimparTudo(){rkF={...RK_FILTRO_VAZIO};rotinaBusca='';const b=document.getElementById('rot-busca');if(b)b.value='';renderRotina();}
// indicadores: atalhos que aplicam um recorte (clicar de novo desfaz)
function rkAtalho(k){
  const ativo=rkAtalhoAtivo(k);
  const novo={...RK_FILTRO_VAZIO,resp:rkF.resp};
  if(!ativo){
    if(k==='atrasadas')novo.atrasadas=true;
    else if(k==='andamento')novo.etapa='andamento';
    else if(k==='revisao')novo.etapa='revisao';
    else if(k==='fatais'){novo.fatais=true;novo.periodo='7';}
  }
  rkF=novo;
  rkAnimar='filtro';
  if(!['quadro','lista','calendario'].includes(rkAba()))mudarAbaRotina('quadro');
  else renderRotina();
}
function rkAtalhoAtivo(k){
  const f=rkF;
  if(k==='atrasadas')return f.atrasadas&&!f.etapa&&!f.fatais;
  if(k==='andamento')return f.etapa==='andamento'&&!f.atrasadas;
  if(k==='revisao')return f.etapa==='revisao'&&!f.atrasadas;
  if(k==='fatais')return f.fatais&&f.periodo==='7';
  return false;
}

// ─── ORDENAÇÃO ───────────────────────────────────────────
function rkComparador(modo){
  const pr=t=>prioInfo(t.prioridade).rank;
  const dt=t=>dataChave(t)||'9999-99-99';
  if(modo==='prioridade')return (a,b)=>pr(a)-pr(b)||(dt(a)<dt(b)?-1:dt(a)>dt(b)?1:0);
  if(modo==='fatal')return (a,b)=>{const fa=a.prazoFatal||'9999',fb=b.prazoFatal||'9999';return fa<fb?-1:fa>fb?1:(dt(a)<dt(b)?-1:dt(a)>dt(b)?1:pr(a)-pr(b));};
  if(modo==='recentes')return (a,b)=>(b.criadoEm||0)-(a.criadoEm||0);
  if(modo==='titulo')return (a,b)=>String(a.titulo).localeCompare(String(b.titulo),'pt-BR');
  // padrão: o que vence primeiro; empate decide a prioridade e depois a hora
  return (a,b)=>{const da=dt(a),db=dt(b);if(da!==db)return da<db?-1:1;return pr(a)-pr(b)||((a.hora||'99')<(b.hora||'99')?-1:1);};
}

// ─── NAVEGAÇÃO ENTRE ABAS ─────────────────────────────────
function mudarAbaRotina(a){
  // compatibilidade: "mesa" deixou de ser visualização e virou escopo
  if(a==='mesa'){rotinaPref.escopo='mesa';a='quadro';}
  if(!RK_ABAS.includes(a))a='quadro';
  // o recorte "só concluídas" é da lista; no quadro ele esconderia as abertas
  if(a==='quadro'&&(rkF.etapa==='concluido'||rkF.etapa==='todas'))rkF.etapa='';
  rotinaPref.aba=a;salvarPrefRotina();
  if(a==='projetos'){
    blocosRecolhidos['projetos:painel']=false;
    try{localStorage.setItem(LS_RECOLHIDAS,JSON.stringify(blocosRecolhidos))}catch(e){}
  }
  rkColLimite={};rkFecharMenu();
  renderRotina();
}
// compatibilidade com quem chamava as "visões" da versão anterior
function mudarVisaoRotina(k){
  const mapa={mesa:'mesa',projetos:'projetos',desempenho:'desempenho',recados:'recados',concluidas:'lista'};
  if(k==='djen'){abrirPainelPublicacoes('revisar');return;}
  if(k==='concluidas'){rkF={...RK_FILTRO_VAZIO,etapa:'concluido'};}
  else if(k==='atrasadas'){rkF={...RK_FILTRO_VAZIO,atrasadas:true};}
  else if(k==='fatais'){rkF={...RK_FILTRO_VAZIO,fatais:true};}
  else if(k==='semprazo'){rkF={...RK_FILTRO_VAZIO,semPrazo:true};}
  else if(k==='revmim'){rkF={...RK_FILTRO_VAZIO,etapa:'revisao'};}
  mudarAbaRotina(mapa[k]||'quadro');
}
function filtroHorizonte(h){mudarVisaoRotina(h)}
function irParaDesempenho(){mudarAbaRotina('desempenho')}
let __rkBuscaT=null;
function buscaRotina(v){rotinaBusca=v;rkColLimite={};clearTimeout(__rkBuscaT);__rkBuscaT=setTimeout(renderRotina,90);}
function rkOrdenar(v){rotinaPref.ordem=v;salvarPrefRotina();renderRotina();}
function rkAlternarLateral(){rotinaPref.fatais=!rkLateral();salvarPrefRotina();renderRotina();}
function abrirConcluidasRotina(){rkF={...RK_FILTRO_VAZIO,etapa:'concluido'};mudarAbaRotina('lista');}

// abre um lead diretamente a partir de uma tarefa
function abrirLeadDeTarefa(leadId,leadMod){
  navegarPara('trab');
  mudarTipoTriagem(leadMod);
  if(leadMod==='civel')abrirLeadCivel(leadId);else abrirLead(leadId);
}

// ─── RENDER PRINCIPAL ─────────────────────────────────────
// Acima do quadro, só duas faixas finas: (1) título, escopo (Minha mesa /
// Todas as tarefas), visualização (Quadro, Lista, Calendário), busca e nova
// tarefa; (2) indicadores-atalho e, à direita, Filtros, ordenação e o painel
// de prazos fatais. Etiquetas de filtro só aparecem quando há recorte.
let rkPopFiltros=false, rkAnimar='', rkFlip=null, rkPulso='';
function renderRotina(){
  const view=document.getElementById('view-rotina');
  if(!view||!DB)return;
  rkCarregarPref();
  const aba=rkAba();
  const escopo=rkEscopo();
  const q=semAcento(rotinaBusca.trim());
  const ehTarefas=['quadro','lista','calendario'].includes(aba);
  view.dataset.escopo=rkEscopoAtual();

  renderCabecalhoRotina(aba);
  renderBarraRotina(escopo,q,ehTarefas);

  const areas={quadro:'rk-area-quadro',lista:'rk-area-lista',calendario:'rk-area-cal'};
  Object.entries(areas).forEach(([k,id])=>{const el=document.getElementById(id);if(el)el.style.display=k===aba?'':'none';});
  const pan=document.getElementById('rotina-painel');
  if(pan){
    pan.classList.toggle('on',!ehTarefas);
    ['desempenho','projetos','recados'].forEach(k=>{const el=document.getElementById('painel-'+k);if(el)el.classList.toggle('on',k===aba);});
  }
  if(aba==='quadro')renderQuadroRotina(escopo,q);
  else if(aba==='lista')renderListaRotina(escopo,q);
  else if(aba==='calendario')renderCalendarioRotina(escopo,q);
  if(rkAnimar==='filtro'&&aba!=='quadro'){
    const a=document.getElementById(areas[aba]);
    if(a){a.classList.remove('rk-entra');void a.offsetWidth;a.classList.add('rk-entra');}
  }
  rkAnimar='';

  renderGavetaRotina();
  renderChatGeral();
  renderProjetos();
  renderDesempenhoRotina();
}

const RK_PAINEIS={projetos:{lbl:'Projetos em andamento',ico:'rocket'},desempenho:{lbl:'Cumprimento de prazos',ico:'trending-up'},recados:{lbl:'Recados do escritório',ico:'message-2'}};
function renderCabecalhoRotina(aba){
  const esc_=document.getElementById('rk-escopo');
  const el=document.getElementById('rk-abas');
  const eu=EU&&EU.nome;
  if(esc_){
    const e=rkEscopoAtual();
    const base=DB.tarefas.filter(t=>t.tipo!=='followup'&&t.status!=='concluido');
    const nMesa=eu?base.filter(t=>rkPapel(t,eu)).length:0;
    const nTodas=base.length;
    const socio=rkEhSocio();
    esc_.innerHTML=`<button type="button" role="radio" aria-checked="${e==='mesa'}" class="${e==='mesa'?'on':''}" ${socio?'':'disabled title="Disponível para os sócios responsáveis pelas tarefas"'} onclick="rkMudarEscopo('mesa')">
        <span class="rk-esc-av" style="background:${corResp(eu||'')[0]};color:${corResp(eu||'')[1]}">${socio?avatarResp(eu):'<i class="ti ti-user"></i>'}</span>Minha mesa<em>${nMesa}</em></button>
      <button type="button" role="radio" aria-checked="${e==='todas'}" class="${e==='todas'?'on':''}" onclick="rkMudarEscopo('todas')"><i class="ti ti-users"></i>Todas as tarefas<em>${nTodas}</em></button>`;
  }
  if(!el)return;
  const v=(k,ico,lbl)=>`<button type="button" role="tab" aria-selected="${aba===k}" class="rk-vis ${aba===k?'on':''}" onclick="mudarAbaRotina('${k}')" title="${lbl}"><i class="ti ti-${ico}"></i><span>${lbl}</span></button>`;
  const painel=RK_PAINEIS[aba];
  el.innerHTML=`<div class="rk-vis-grupo">${v('quadro','layout-kanban','Quadro')+v('lista','list-details','Lista')+v('calendario','calendar-month','Calendário')}</div>`
    +(painel?`<span class="rk-vis-painel"><i class="ti ti-${painel.ico}"></i>${painel.lbl}</span>`:'')
    +`<button type="button" class="rk-btn-ico" id="rk-bt-mais" onclick="rkMenuMais(this)" title="Projetos, cumprimento de prazos, recados e ajustes" aria-haspopup="menu"><i class="ti ti-dots"></i></button>`;
}
function rkMenuMais(btn){
  const aba=rkAba();
  const nProj=typeof projetosEmAndamento==='function'?projetosEmAndamento().length:0;
  const nPub=typeof pubsAnalisar==='function'?pubsAnalisar().length:0;
  rkMenuAbrir(btn,[
    {ico:'rocket',lbl:'Projetos em andamento',n:nProj,on:aba==='projetos',fn:`mudarAbaRotina('projetos')`},
    {ico:'trending-up',lbl:'Cumprimento de prazos',on:aba==='desempenho',fn:`mudarAbaRotina('desempenho')`},
    {ico:'message-2',lbl:'Recados do escritório',on:aba==='recados',fn:`mudarAbaRotina('recados')`},
    '-',
    {ico:'news',lbl:'Publicações do DJEN',n:nPub,amb:!!nPub,fn:`abrirPainelPublicacoes('revisar')`},
    {ico:'history',lbl:'Histórico de concluídas',fn:`abrirConcluidasRotina()`},
    {ico:'columns-3',lbl:'Colunas do quadro',fn:`abrirConfigColunas()`},
  ],'dir');
}

// ─── MENU FLUTUANTE (ações do cartão, da coluna e "⋯") ─────
// Um só elemento, posicionado sobre a página: não é cortado pela rolagem
// das colunas nem pela borda do quadro.
let rkMenuDe=null;
function rkMenuAbrir(btn,itens,lado){
  const m=document.getElementById('rk-menu');
  if(!m||!btn)return;
  if(rkMenuDe===btn&&m.classList.contains('on')){rkFecharMenu();return;}
  rkFecharMenu();
  rkMenuDe=btn;btn.classList.add('aberto');
  m.innerHTML=itens.map(x=>x==='-'?'<hr>':typeof x==='string'?`<div class="rk-menu-tt">${x}</div>`:
    `<button type="button" role="menuitem" class="rk-menu-it ${x.on?'on':''} ${x.perigo?'perigo':''}" ${x.off?`disabled title="${esc(x.off)}"`:''} onclick="rkFecharMenu();${x.fn}">
      ${x.cor?`<span class="rk-menu-dot" style="--c:${x.cor}"></span>`:`<i class="ti ti-${x.ico}"></i>`}<span>${esc(x.lbl)}</span>${x.n?`<em class="${x.amb?'amb':''}">${x.n}</em>`:''}${x.on?'<i class="ti ti-check rk-menu-ok"></i>':''}</button>`).join('');
  m.classList.add('on');
  const r=btn.getBoundingClientRect(), w=m.offsetWidth, hgt=m.offsetHeight;
  let left=lado==='dir'?r.left:r.right-w;
  left=Math.max(8,Math.min(left,window.innerWidth-w-8));
  let top=r.bottom+6;
  if(top+hgt>window.innerHeight-8)top=Math.max(8,r.top-hgt-6);
  m.style.left=left+'px';m.style.top=top+'px';
  const prim=m.querySelector('button:not([disabled])');if(prim)prim.focus({preventScroll:true});
}
function rkFecharMenu(){
  const m=document.getElementById('rk-menu');
  if(m)m.classList.remove('on');
  if(rkMenuDe){rkMenuDe.classList.remove('aberto');rkMenuDe=null;}
}
document.addEventListener('mousedown',e=>{
  const m=document.getElementById('rk-menu');
  if(m&&m.classList.contains('on')&&!m.contains(e.target)&&!(rkMenuDe&&rkMenuDe.contains(e.target)))rkFecharMenu();
  if(rkPopFiltros&&!(e.target.closest&&e.target.closest('.rk-pop-wrap')))rkFecharPops();
});
document.addEventListener('scroll',e=>{if(rkMenuDe&&!(e.target&&e.target.closest&&e.target.closest('#rk-menu')))rkFecharMenu();},true);
window.addEventListener('resize',rkFecharMenu);

// faixa 2: indicadores + ferramentas (ou o "voltar" dos painéis)
function renderBarraRotina(escopo,q,ehTarefas){
  const el=document.getElementById('rk-barra');
  const chips=document.getElementById('rk-chips');
  if(!el)return;
  if(!ehTarefas){
    const p=RK_PAINEIS[rkAba()]||{};
    el.innerHTML=`<button type="button" class="rk-voltar" onclick="mudarAbaRotina('quadro')"><i class="ti ti-arrow-left"></i>Voltar ao quadro</button><span class="rk-voltar-tt">${esc(p.lbl||'')}</span>`;
    if(chips){chips.innerHTML='';chips.style.display='none';}
    return;
  }
  const abertas=escopo.filter(t=>t.status!=='concluido');
  const h=hojeISO(), fim7=isoAdd(h,7);
  const nAtr=abertas.filter(tarefaAtrasada).length;
  const nAnd=abertas.filter(t=>colunaDaTarefa(t)==='andamento').length;
  const nRev=abertas.filter(t=>revPendenteRevisor(t)).length;
  const nFat=abertas.filter(t=>t.prazoFatal&&t.prazoFatal>=h&&t.prazoFatal<=fim7).length;
  const nPub=typeof pubsAnalisar==='function'?pubsAnalisar().length:0;
  const nConf=abertas.filter(t=>t.conferir).length;
  const ind=(k,cor,ico,n,lbl,dica)=>`<button type="button" class="rk-ind c-${cor} ${n?'tem':'zero'} ${rkAtalhoAtivo(k)?'on':''}" onclick="rkAtalho('${k}')" title="${esc(dica)}" aria-pressed="${rkAtalhoAtivo(k)}">
      <span class="rk-ind-ico"><i class="ti ti-${ico}"></i></span><b>${n}</b><span class="rk-ind-l">${lbl}</span></button>`;
  let djen='';
  if(nPub)djen=`<button type="button" class="rk-alerta-djen" onclick="abrirPainelPublicacoes('revisar')" title="Publicações do DJEN aguardando revisão${nConf?' · '+nConf+' prazo(s) calculado(s) a conferir':''}"><i class="ti ti-news"></i>${nPub} no DJEN</button>`;
  else if(nConf)djen=`<button type="button" class="rk-alerta-djen ${rkF.conferir?'on':''}" onclick="rkSetFiltro('conferir')" title="Prazos e audiências lidos do DJEN aguardando conferência"><i class="ti ti-alert-circle"></i>${nConf} a conferir</button>`;

  const nAtivos=rkFiltrosAtivos().length;
  const ord=rkOrdem();
  const ORD=[['prazo','Prazo'],['fatal','Prazo fatal'],['prioridade','Prioridade'],['recentes','Recentes'],['titulo','Título']];
  const nFatPainel=abertas.filter(t=>t.prazoFatal&&t.prazoFatal<=isoAdd(h,30)).length;
  const fatVenc=abertas.some(t=>t.prazoFatal&&t.prazoFatal<h);
  const noQuadro=rkAba()==='quadro';
  el.innerHTML=`<div class="rk-indicadores">
      ${ind('atrasadas','vermelho','alert-triangle',nAtr,'atrasada'+(nAtr===1?'':'s'),'Tarefas abertas com prazo interno ou fatal vencido')}
      ${ind('andamento','azul','progress',nAnd,'em andamento','Tarefas na coluna Em andamento')}
      ${ind('revisao','roxo','eye-check',nRev,'em revisão','Enviadas ao outro sócio, aguardando revisão ou aprovação')}
      ${ind('fatais','ambar','flag',nFat,'fata'+(nFat===1?'l':'is')+' em 7 dias','Prazos fatais de hoje até '+fmtDataCurta(fim7))}
      ${djen}
    </div>
    <div class="rk-ferramentas">
      <span class="rk-pop-wrap">
        <button type="button" class="rk-ctl ${nAtivos?'on':''} ${rkPopFiltros?'aberto':''}" onclick="rkAlternarPop(event)" aria-haspopup="dialog" aria-expanded="${rkPopFiltros}"><i class="ti ti-filter"></i>Filtros${nAtivos?`<em>${nAtivos}</em>`:''}</button>
        <div class="rk-pop rk-pop-filtros ${rkPopFiltros?'on':''}" id="rk-pop-filtros" role="dialog" aria-label="Filtros">${popFiltrosHTML(escopo,q)}</div>
      </span>
      ${noQuadro?`<label class="rk-ctl rk-ctl-ord" title="Ordenar os cartões por"><i class="ti ti-arrows-sort"></i>
        <select onchange="rkOrdenar(this.value)">${ORD.map(([k,l])=>`<option value="${k}"${ord===k?' selected':''}>${l}</option>`).join('')}</select></label>
      <button type="button" class="rk-ctl rk-bt-fatais ${rkLateral()?'aberto':''}" onclick="rkAlternarLateral()" title="Próximos prazos fatais, em ordem cronológica" aria-expanded="${rkLateral()}">
        <i class="ti ti-flag-filled"></i>Prazos fatais${nFatPainel?`<em class="${fatVenc?'vermelho':''}">${nFatPainel}</em>`:''}</button>`:''}
    </div>`;

  // faixa 3: só existe quando algo está recortando a visão
  if(!chips)return;
  const ativos=rkFiltrosAtivos();
  if(!ativos.length&&!q){chips.innerHTML='';chips.style.display='none';return;}
  chips.style.display='';
  const total=abertas.length;
  const mostradas=escopo.filter(t=>rkPassaFiltros(t,q)&&t.status!=='concluido').length;
  chips.innerHTML=`<span class="rk-cont"><i class="ti ti-filter"></i>Mostrando <b>${mostradas}</b> de ${total} aberta${total===1?'':'s'}${rkEscopoAtual()==='mesa'?' da sua mesa':''}</span>`
    +ativos.map(([k,l])=>`<button type="button" class="rk-chip" onclick="rkLimparFiltro('${k}')" title="Remover este filtro">${esc(l)}<i class="ti ti-x"></i></button>`).join('')
    +(q?`<button type="button" class="rk-chip" onclick="rkLimparBusca()" title="Limpar a busca"><i class="ti ti-search"></i>“${esc(rotinaBusca.trim())}”<i class="ti ti-x"></i></button>`:'')
    +`<button type="button" class="rk-limpar" onclick="rkLimparTudo()">Limpar filtros</button>`;
}

// conteúdo do popover de filtros
function popFiltrosHTML(escopo,q){
  const f=rkF;
  const usados=escopo.filter(t=>t.status!=='concluido'||f.etapa==='concluido'||f.etapa==='todas');
  const cids=[...new Set(usados.map(t=>t.cid).filter(Boolean))];
  const clientes=ordenarPorNome(cids.map(id=>DB.clientes.find(c=>c.id===id)).filter(Boolean));
  const pids=[...new Set(usados.filter(t=>!f.cli||t.cid===f.cli).map(t=>t.pid).filter(Boolean))];
  const procs=pids.map(processoPorId).filter(Boolean).sort((a,b)=>String(a.numCNJ||a.num).localeCompare(String(b.numCNJ||b.num)));
  const opt=(v,l,s)=>`<option value="${esc(v)}"${s?' selected':''}>${esc(l)}</option>`;
  const campo=(k,lbl,ops)=>`<label class="rk-pf-campo ${f[k]?'on':''}"><span>${lbl}</span><select onchange="rkSetFiltro('${k}',this.value)">${ops}</select></label>`;
  const chk=(k,lbl,ico,dica)=>`<label class="rk-pf-chk ${f[k]?'on':''}" title="${esc(dica)}"><input type="checkbox" ${f[k]?'checked':''} onchange="rkSetFiltro('${k}',this.checked)"><i class="ti ti-${ico}"></i><span>${lbl}</span></label>`;
  const mostradas=escopo.filter(t=>rkPassaFiltros(t,q)).length;
  return `<div class="rk-pf-h"><b>Filtros</b><span>combinam entre si</span></div>
    <div class="rk-pf-grade">
      ${campo('resp','Responsável',opt('','Todos',!f.resp)+RESP.map(r=>opt(r,r,f.resp===r)).join(''))}
      ${campo('cli','Cliente',opt('','Todos',!f.cli)+clientes.map(c=>opt(c.id,c.curto||c.nome,f.cli===c.id)).join(''))}
      ${campo('proc','Processo',opt('','Todos',!f.proc)+procs.map(p=>opt(p.id,(p.numCNJ||p.num)+(p.ativo?' · '+p.ativo:''),f.proc===p.id)).join(''))}
      ${campo('tipo','Categoria',opt('','Todas',!f.tipo)+tiposTarefa().filter(x=>x.key!=='followup').map(x=>opt(x.key,x.lbl,f.tipo===x.key)).join(''))}
      ${campo('etapa','Etapa',opt('','Abertas',!f.etapa)+colunasRotina().map(c=>opt(c.key,c.lbl,f.etapa===c.key)).join('')+opt('todas','Todas, inclusive concluídas',f.etapa==='todas'))}
      ${campo('prio','Prioridade',opt('','Todas',!f.prio)+PRIORIDADES.map(p=>opt(p.k||'normal',p.lbl,f.prio===(p.k||'normal'))).join(''))}
      ${campo('periodo','Prazo dentro de',opt('','Qualquer data',!f.periodo)+RK_PERIODOS.map(p=>opt(p.k,p.lbl,f.periodo===p.k)).join(''))}
    </div>
    <div class="rk-pf-chks">
      ${chk('atrasadas','Atrasadas','alert-triangle','Prazo interno ou fatal vencido')}
      ${chk('fatais','Com prazo fatal','flag','Só tarefas com prazo fatal processual')}
      ${chk('semResp','Sem responsável','user-question','Tarefas ainda sem responsável definido')}
      ${chk('semPrazo','Sem prazo','calendar-off','Tarefas sem prazo interno nem fatal')}
      ${chk('conferir','A conferir (DJEN)','alert-circle','Prazos lidos do DJEN que ainda não foram conferidos')}
    </div>
    <div class="rk-pf-pe"><span><b>${mostradas}</b> tarefa${mostradas===1?'':'s'} no recorte</span>
      <button type="button" class="rk-b0" onclick="rkLimparTudo()">Limpar</button>
      <button type="button" class="rk-b1" onclick="rkFecharPops()">Pronto</button></div>`;
}
function rkAlternarPop(ev){
  if(ev)ev.stopPropagation();
  rkPopFiltros=!rkPopFiltros;rkFecharMenu();
  rkSincronizarPops();
}
function rkFecharPops(){rkPopFiltros=false;rkSincronizarPops();}
function rkSincronizarPops(){
  const pf=document.getElementById('rk-pop-filtros');
  if(pf){pf.classList.toggle('on',rkPopFiltros);const b=pf.previousElementSibling;if(b){b.classList.toggle('aberto',rkPopFiltros);b.setAttribute('aria-expanded',rkPopFiltros);}}
}
function rkLimparBusca(){rotinaBusca='';const b=document.getElementById('rot-busca');if(b)b.value='';rkAnimar='filtro';renderRotina();}

// ─── QUADRO ──────────────────────────────────────────────
const RK_ICO_COL={afazer:'circle-dashed',andamento:'progress',revisao:'eye-check',aguardando:'hourglass-high',concluido:'circle-check-filled'};
// colunas recolhidas (por usuário). Concluídas começa recolhida: não
// disputa largura com as etapas de trabalho, mas segue recebendo cartões.
function rkColRecolhida(k){
  if(rkF.etapa===k)return false;
  const r=rotinaPref.recolhidas||{};
  return r[k]===undefined?k==='concluido':!!r[k];
}
function rkAlternarColuna(k){
  rotinaPref.recolhidas={...(rotinaPref.recolhidas||{}),[k]:!rkColRecolhida(k)};
  salvarPrefRotina();renderRotina();
}
function rkMenuColuna(btn,k){
  const c=colunaInfo(k), pode=k!=='concluido'&&k!=='revisao';
  const ord=rkOrdem();
  rkMenuAbrir(btn,[
    ...(pode?[{ico:'plus',lbl:'Adicionar tarefa aqui',fn:`rkAbrirAdd('${k}')`}]:[]),
    {ico:'layout-sidebar-left-collapse',lbl:'Recolher coluna',fn:`rkAlternarColuna('${k}')`},
    ...(k==='concluido'?[{ico:'history',lbl:'Histórico completo',fn:'abrirConcluidasRotina()'}]:[]),
    '-','Ordenar cartões por',
    {ico:'calendar-event',lbl:'Prazo mais próximo',on:ord==='prazo',fn:`rkOrdenar('prazo')`},
    {ico:'flag',lbl:'Prazo fatal',on:ord==='fatal',fn:`rkOrdenar('fatal')`},
    {ico:'flag-3',lbl:'Prioridade',on:ord==='prioridade',fn:`rkOrdenar('prioridade')`},
    {ico:'clock',lbl:'Mais recentes',on:ord==='recentes',fn:`rkOrdenar('recentes')`},
    '-',
    {ico:'adjustments-horizontal',lbl:'Configurar colunas…',fn:'abrirConfigColunas()'},
  ]);
}
function renderQuadroRotina(escopo,q){
  const el=document.getElementById('rk-quadro');
  const lat=document.getElementById('rk-lateral');
  if(!el)return;
  const cols=colunasRotina();
  const cmp=rkComparador(rkOrdem());
  const h=hojeISO(), corte=isoAdd(h,-RK_CONCL_DIAS);
  const mapa={};cols.forEach(c=>mapa[c.key]=[]);
  let totalConcl=0;
  escopo.forEach(t=>{
    const col=colunaDaTarefa(t);
    if(col==='concluido'){
      if(!rkPassaFiltros(t,q,'concluidas'))return;
      if(rkF.etapa&&rkF.etapa!=='concluido'&&rkF.etapa!=='todas')return;
      totalConcl++;
      if(rkF.etapa!=='concluido'&&!(t.concluidoEm&&t.concluidoEm>=corte))return;
    }else if(!rkPassaFiltros(t,q))return;
    (mapa[col]||mapa.afazer).push(t);
  });
  const visiveis=rkF.etapa&&rkF.etapa!=='todas'?cols.filter(c=>c.key===rkF.etapa):cols;
  const filtrado=!!(q||rkFiltrosAtivos().length);
  const eu=EU&&EU.nome, mesa=rkEscopoAtual()==='mesa';

  // posição atual dos cartões, para animar a mudança de coluna (FLIP)
  const antes=rkFlip; rkFlip=null;

  // a rolagem de cada coluna sobrevive ao redesenho
  const rolagem={};
  el.querySelectorAll('.rk-col').forEach(c=>{const b=c.querySelector('.rk-col-corpo');if(b&&c.dataset.col)rolagem[c.dataset.col]=b.scrollTop;});
  el.classList.toggle('so-uma',visiveis.length===1);
  el.removeAttribute('aria-busy');
  el.innerHTML=visiveis.map(c=>{
    let itens=mapa[c.key]||[];
    if(c.key==='concluido')itens=itens.sort((a,b)=>(b.concluidoEm||'')<(a.concluidoEm||'')?-1:1);
    else itens=itens.sort(cmp);
    const n=itens.length;
    const ico=RK_ICO_COL[c.key]||'circle';
    const drop=`ondragover="rkDragOver(event,'${c.key}')" ondragleave="rkDragLeave(event)" ondrop="rkDrop(event,'${c.key}')"`;
    if(rkColRecolhida(c.key)){
      return `<section class="rk-col recolhida ${rkPulso===c.key?'pulso':''}" data-col="${c.key}" style="--c:${c.cor}" ${drop}>
        <button type="button" class="rk-col-faixa" onclick="rkAlternarColuna('${c.key}')" title="Expandir ${esc(c.lbl)}${c.key==='concluido'?' (últimos '+RK_CONCL_DIAS+' dias)':''}">
          <span class="rk-col-ico"><i class="ti ti-${ico}"></i></span><span class="rk-col-n">${n}</span><span class="rk-col-vert">${esc(c.lbl)}</span>
          <i class="ti ti-chevrons-right rk-col-exp"></i></button>
      </section>`;
    }
    const lim=rkColLimite[c.key]||RK_COL_LIMITE;
    const corpo=itens.slice(0,lim).map(t=>cartaoRotinaHTML(t,mesa?rkPapel(t,eu):'')).join('');
    const resto=n-lim;
    const podeCriar=c.key!=='concluido'&&c.key!=='revisao';
    let pe='';
    if(c.key==='concluido'){
      pe=`<button type="button" class="rk-col-add" onclick="abrirConcluidasRotina()"><i class="ti ti-history"></i>${totalConcl>n?'Ver todas as '+totalConcl:'Histórico de concluídas'}</button>`;
    }else if(podeCriar){
      pe=rkAddCol===c.key
        ?`<div class="rk-add"><textarea id="rk-add-in" rows="2" placeholder="O que precisa ser feito?" onkeydown="rkAddTecla(event,'${c.key}')"></textarea>
           <div class="rk-add-bt"><button type="button" class="rk-b1" onclick="rkCriarNaColuna('${c.key}')">Adicionar</button><button type="button" class="rk-b0" onclick="rkFecharAdd()">Cancelar</button>
           <span><i class="ti ti-user"></i>${rkF.resp?esc(rkF.resp):eu&&RESP.includes(eu)?esc(eu):'sem responsável'}</span></div></div>`
        :`<button type="button" class="rk-col-add" onclick="rkAbrirAdd('${c.key}')"><span class="rk-col-add-ico"><i class="ti ti-plus"></i></span>Adicionar tarefa</button>`;
    }
    const vazia=c.key==='concluido'?'Nada concluído nos últimos '+RK_CONCL_DIAS+' dias'
      :filtrado?'Nenhuma tarefa neste recorte'
      :({afazer:'Nada na fila',andamento:'Nada em execução agora',revisao:'Nada aguardando revisão',aguardando:'Nenhuma pendência externa'}[c.key]||'Nenhuma tarefa');
    return `<section class="rk-col ${rkPulso===c.key?'pulso':''}" data-col="${c.key}" style="--c:${c.cor}" ${drop}>
      <header class="rk-col-h" title="${esc(c.dica||'')}">
        <span class="rk-col-ico"><i class="ti ti-${ico}"></i></span><b>${esc(c.lbl)}</b><span class="rk-col-n">${n}</span>
        <span class="rk-col-acoes">
          ${podeCriar?`<button type="button" class="rk-btn-ico mini" onclick="rkAbrirAdd('${c.key}')" title="Nova tarefa em ${esc(c.lbl)}"><i class="ti ti-plus"></i></button>`:''}
          <button type="button" class="rk-btn-ico mini" onclick="rkMenuColuna(this,'${c.key}')" title="Ações da coluna" aria-haspopup="menu"><i class="ti ti-dots"></i></button>
        </span>
      </header>
      <div class="rk-col-corpo">${corpo||`<div class="rk-col-vazia"><i class="ti ti-${ico}"></i>${vazia}</div>`}
        ${resto>0?`<button type="button" class="rk-col-mais" onclick="rkMaisColuna('${c.key}')">Mostrar mais ${resto}</button>`:''}
        <div class="rk-soltar"><i class="ti ti-arrow-bar-to-down"></i>Soltar em ${esc(c.lbl)}</div></div>
      <footer class="rk-col-pe">${pe}</footer>
    </section>`;
  }).join('');
  rkPulso='';
  el.querySelectorAll('.rk-col').forEach(c=>{const b=c.querySelector('.rk-col-corpo');if(b&&rolagem[c.dataset.col])b.scrollTop=rolagem[c.dataset.col];});

  if(lat){
    lat.classList.toggle('on',rkLateral());
    lat.innerHTML=rkLateral()?painelFataisHTML(escopo):'';
  }
  if(antes)rkFlipAplicar(antes);
  else if(rkAnimar==='filtro'){el.classList.remove('rk-entra');void el.offsetWidth;el.classList.add('rk-entra');}
  rkFocoAdd();
  rkAjustarAltura();
  requestAnimationFrame(rkAjustarAltura);
}
// FLIP: guarda onde cada cartão estava e, depois do novo desenho, anima do
// lugar antigo para o novo. Só é usado quando um cartão muda de etapa.
function rkFlipCapturar(){
  const m={};
  document.querySelectorAll('#rk-quadro .rk-card').forEach(c=>{m[c.dataset.id]=c.getBoundingClientRect();});
  return m;
}
function rkFlipAplicar(antes){
  if(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  document.querySelectorAll('#rk-quadro .rk-card').forEach(c=>{
    const a=antes[c.dataset.id];
    const b=c.getBoundingClientRect();
    if(!a){if(c.animate)c.animate([{opacity:0,transform:'scale(.97)'},{opacity:1,transform:'none'}],{duration:220,easing:'ease-out'});return;}
    const dx=a.left-b.left, dy=a.top-b.top;
    if(Math.abs(dx)<1&&Math.abs(dy)<1)return;
    if(c.animate)c.animate([{transform:`translate(${dx}px,${dy}px)`,boxShadow:'0 12px 28px -8px rgba(16,24,40,.28)'},{transform:'none'}],
      {duration:Math.abs(dx)>4?340:220,easing:'cubic-bezier(.2,.8,.2,1)'});
  });
}
function rkMaisColuna(k){rkColLimite[k]=(rkColLimite[k]||RK_COL_LIMITE)+RK_COL_LIMITE;renderRotina();}
// o quadro ocupa a altura que sobra da janela: cada coluna rola sozinha
function rkAjustarAltura(){
  const w=document.getElementById('rk-area-quadro');
  // só mede com a tela visível: escondida, a posição vem zerada
  if(!w||w.style.display==='none'||!w.offsetParent)return;
  const top=w.getBoundingClientRect().top+window.scrollY;
  const alt=Math.max(440,window.innerHeight-top-18);
  w.style.setProperty('--rk-alt',alt+'px');
}
window.addEventListener('resize',()=>{if(typeof telaAtiva==='function'&&telaAtiva()==='rotina')rkAjustarAltura();});
// ao entrar na aba (a tela pode ter sido desenhada antes, ainda escondida)
(()=>{
  const v=document.getElementById('view-rotina');
  if(v&&typeof MutationObserver==='function')new MutationObserver(()=>{
    if(v.classList.contains('active'))requestAnimationFrame(rkAjustarAltura);
    else if(rotSel){   // saiu da aba: o painel da tarefa fecha junto
      rotSel=null;
      const g=document.getElementById('rk-gaveta'),veu=document.getElementById('rk-veu');
      if(g){g.classList.remove('on');g.innerHTML='';}
      if(veu)veu.classList.remove('on');
    }
  })
    .observe(v,{attributes:true,attributeFilter:['class']});
})();

// ─── CARTÃO ──────────────────────────────────────────────
// Título em destaque, cliente em segundo plano, uma etiqueta de prazo,
// prioridade quando há, progresso do checklist e o responsável. A faixa
// lateral só aparece em situação que pede atenção:
//   vermelha  atrasada, ou prazo fatal vencido/em até 2 dias
//   marinho   tem prazo fatal (ainda com folga)
//   laranja   prioridade urgente
function rkPrazoHTML(t){
  if(t.status==='concluido'){
    const ci=conclusaoInfo(t);
    return `<span class="rk-pz ok" title="${esc(ci.titulo||'Concluída')}"><i class="ti ti-circle-check-filled"></i>${ci.data?'Concluída '+fmtDataCurta(ci.data):'Concluída'}</span>`;
  }
  const h=hojeISO();
  if(t.prazoFatal){
    const u=urgDe(t.prazoFatal);
    let sec='';
    if(t.prazo&&t.prazo!==t.prazoFatal){
      const atr=t.prazo<h;
      sec=`<span class="rk-pz-sec ${atr?'atr':''}" title="Prazo interno: ${esc(fmtDataSem(t.prazo))}${atr?' — vencido':''}"><i class="ti ti-calendar"></i>${esc(rotuloDia(t.prazo))}</span>`;
    }
    const txt=rotuloDia(t.prazoFatal);
    return `<span class="rk-pz fatal u-${u}" title="Prazo fatal: ${esc(fmtDataSem(t.prazoFatal))} — ${esc(diasRestantesTxt(t.prazoFatal))}"><i class="ti ti-flag-filled"></i>Fatal · ${esc(/^(Hoje|Amanhã|Ontem)$/.test(txt)?txt.toLowerCase():txt)}</span>${sec}`;
  }
  if(t.prazo){
    const u=urgDe(t.prazo);
    return `<span class="rk-pz u-${u}" title="Prazo interno: ${esc(fmtDataSem(t.prazo))} — ${esc(diasRestantesTxt(t.prazo))}"><i class="ti ti-${u==='atrasado'?'alert-triangle':'calendar'}"></i>${esc(rotuloDia(t.prazo))}${t.hora?' · '+esc(t.hora):''}</span>`;
  }
  return `<span class="rk-pz vazio" title="Tarefa sem prazo definido"><i class="ti ti-calendar-off"></i>Sem prazo</span>`;
}
function rkFaixaCartao(t){
  if(t.status==='concluido')return '';
  const h=hojeISO();
  if(tarefaAtrasada(t))return 'vermelha';
  if(t.prazoFatal&&diasEntreISO(h,t.prazoFatal)<=2)return 'vermelha';
  if(t.prazoFatal)return 'fatal';
  if(t.prioridade==='urgente')return 'urgente';
  return '';
}
function cartaoRotinaHTML(t,papel){
  const cli=t.cid&&DB.clientes.find(c=>c.id===t.cid), p=processoPorId(t.pid);
  const done=t.status==='concluido';
  const av=corResp(t.resp);
  const eu=EU&&EU.nome;
  const topo=[];
  if(!done&&t.prioridade==='urgente')topo.push(`<span class="rk-prio p-urgente"><i class="ti ti-flag-3-filled"></i>Urgente</span>`);
  else if(!done&&t.prioridade==='alta')topo.push(`<span class="rk-prio p-alta"><i class="ti ti-flag-3-filled"></i>Alta</span>`);
  if(papel==='revisa'){
    const enviada=t.revEnviado;
    topo.push(`<span class="rk-papel ${enviada?'agora':''}" title="${enviada?'Enviada para você '+(revProximaAcao(t)==='aprovar'?'aprovar':'revisar'):'Você será o revisor quando '+esc(t.resp)+' enviar'}"><i class="ti ti-eye-check"></i>${enviada?(revProximaAcao(t)==='aprovar'?'Aprovar':'Revisar')+' agora':'Você revisa'}</span>`);
  }
  const sinais=[];
  if(!done){
    if(t.conferir)sinais.push(`<i class="ti ti-alert-circle s-amb" title="Prazo lido do DJEN — confira antes de trabalhar nele"></i>`);
    if(t.aguardando)sinais.push(`<i class="ti ti-hourglass-high s-amb" title="${esc('Aguardando: '+(t.aguardando.motivo||'retorno')+(t.aguardando.desde?' · '+tempoRelativo(t.aguardando.desde):''))}"></i>`);
    if(t.revPede&&t.resp&&papel!=='revisa'){
      const prox=revProximaAcao(t), quem=revisorDa(t);
      if(!prox)sinais.push(`<i class="ti ti-circle-check-filled s-verde" title="${esc((t.revEstado==='aprovado'?'Aprovada':'Revisada')+(t.revPorQuem?' por '+t.revPorQuem:'')+' · pode concluir')}"></i>`);
      else if(t.revEnviado)sinais.push(`<i class="ti ti-eye-check s-roxo" title="${esc('Com '+quem+' para '+(prox==='aprovar'?'aprovar':'revisar'))}"></i>`);
    }
  }
  const nc=Array.isArray(t.comentarios)?t.comentarios.length:0;
  if(nc)sinais.push(`<span class="rk-sn" title="${nc} comentário${nc>1?'s':''}"><i class="ti ti-message-circle"></i>${nc}</span>`);
  const et=etapasDe(t), feitas=et.filter(x=>x.feita).length;
  const prog=et.length?`<div class="rk-prog ${feitas===et.length?'ok':''}" title="Checklist: ${feitas} de ${et.length}"><span class="rk-prog-trilho"><span style="width:${Math.round(feitas*100/et.length)}%"></span></span><small>${feitas}/${et.length}</small></div>`:'';
  const sub=cli?(cli.curto||cli.nome):p?(p.numCNJ||p.num):'';
  const subDica=[cli&&cli.nome,p&&(p.numCNJ||p.num)].filter(Boolean).join(' · ');
  const bloq=revBloqueiaConclusao(t);
  const faixa=rkFaixaCartao(t);
  return `<article class="rk-card ${faixa?'f-'+faixa:''} ${done?'feita':''} ${rotSel===t.id?'sel':''}" id="rk-${t.id}" data-id="${t.id}" draggable="true"
      ondragstart="rkDragStart(event,'${t.id}')" ondragend="rkDragEnd(event)" onclick="abrirTarefaRotina('${t.id}')" tabindex="0"
      onkeydown="if(event.key==='Enter'){event.preventDefault();abrirTarefaRotina('${t.id}')}" aria-label="${esc(t.titulo)}">
    <div class="rk-rap" onclick="event.stopPropagation()">
      <button type="button" class="rk-rap-ok ${done?'on':''}" onclick="${done?`reabrirTarefa('${t.id}')`:`concluirRapido('${t.id}')`}" title="${done?'Reabrir tarefa':bloq?esc(avisoRevConclusao(t)):'Concluir'}"><i class="ti ti-${done?'arrow-back-up':bloq?'lock':'check'}"></i></button>
      <button type="button" onclick="abrirModalTarefa('${t.id}',null)" title="Editar no formulário"><i class="ti ti-pencil"></i></button>
      <button type="button" onclick="rkMenuCartao(this,'${t.id}')" title="Mover e outras ações" aria-haspopup="menu"><i class="ti ti-dots"></i></button>
    </div>
    ${topo.length?`<div class="rk-topo-cartao">${topo.join('')}</div>`:''}
    <h4 class="rk-tit" title="${esc(t.titulo)}">${esc(t.titulo)}</h4>
    ${sub?`<div class="rk-sub" title="${esc(subDica)}"><i class="ti ti-${cli?'user':'gavel'}"></i><span>${esc(sub)}</span></div>`:''}
    ${prog}
    <div class="rk-card-pe">
      <div class="rk-pzs">${rkPrazoHTML(t)}</div>
      ${sinais.length?`<div class="rk-sinais">${sinais.join('')}</div>`:''}
      <span class="rk-av ${t.resp?'':'vazio'}" style="background:${av[0]};color:${av[1]}" title="${t.resp?'Responsável: '+esc(t.resp):'Sem responsável'}">${t.resp?avatarResp(t.resp):'?'}</span>
    </div>
  </article>`;
}
// menu "⋯" do cartão: mover entre etapas sem arrastar (também no toque)
function rkMenuCartao(btn,id){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  const atual=colunaDaTarefa(t), done=t.status==='concluido';
  rkMenuAbrir(btn,[
    {ico:'layout-sidebar-right',lbl:'Abrir detalhes',fn:`abrirTarefaRotina('${id}')`},
    {ico:'pencil',lbl:'Editar no formulário',fn:`abrirModalTarefa('${id}',null)`},
    ...(!done?[{ico:'calendar-plus',lbl:'Adiar 1 dia útil',fn:`adiarTarefa('${id}','util')`}]:[]),
    '-','Mover para',
    ...colunasRotina().map(c=>{const m=rkMotivoBloqueio(t,c.key);return {cor:c.cor,lbl:c.lbl,on:c.key===atual,off:c.key!==atual&&m?m:'',fn:c.key===atual?'':`moverTarefa('${id}','${c.key}')`};}),
  ]);
}

// ─── PAINEL RETRÁTIL: PRÓXIMOS PRAZOS FATAIS ─────────────
// Vencidos, próximos 7 dias e próximos 30 dias, em ordem cronológica, com
// cliente, processo, data e responsável; "mostrar mais" estende de 30 em 30.
function painelFataisHTML(escopo){
  const h=hojeISO(), fim7=isoAdd(h,7), lim=isoAdd(h,rkFatalDias);
  const todas=escopo.filter(t=>t.status!=='concluido'&&t.prazoFatal).sort((a,b)=>a.prazoFatal<b.prazoFatal?-1:a.prazoFatal>b.prazoFatal?1:0);
  const lista=todas.filter(t=>t.prazoFatal<=lim);
  const depois=todas.length-lista.length;
  const grupos=[
    {lbl:'Vencidos',cls:'vermelho',ico:'alert-triangle',f:t=>t.prazoFatal<h},
    {lbl:'Próximos 7 dias',cls:'ambar',ico:'clock-hour-4',f:t=>t.prazoFatal>=h&&t.prazoFatal<=fim7},
    {lbl:rkFatalDias>30?'Até '+fmtDataCurta(lim):'Próximos 30 dias',cls:'neutro',ico:'calendar',f:t=>t.prazoFatal>fim7},
  ];
  const MES=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
  let corpo='';
  grupos.forEach(g=>{
    const its=lista.filter(g.f);
    if(!its.length)return;
    corpo+=`<section class="rk-fg g-${g.cls}"><div class="rk-fg-h"><i class="ti ti-${g.ico}"></i>${g.lbl}<em>${its.length}</em></div>`
      +its.map(t=>{
        const df=diasEntreISO(h,t.prazoFatal), u=urgDe(t.prazoFatal);
        const cli=nomeCliente(t.cid), p=processoPorId(t.pid), av=corResp(t.resp);
        const quando=df<0?'vencido há '+plural(-df):df===0?'vence hoje':df===1?'vence amanhã':'em '+plural(df);
        return `<button type="button" class="rk-fi u-${u} ${rotSel===t.id?'sel':''}" onclick="abrirTarefaRotina('${t.id}')">
          <span class="rk-fi-d"><small>${diaSemanaCurto(t.prazoFatal)}</small><b>${t.prazoFatal.slice(8,10)}</b><small>${MES[+t.prazoFatal.slice(5,7)-1]}</small></span>
          <span class="rk-fi-tx"><b>${esc(t.titulo)}</b>
            <span class="rk-fi-cli">${cli?esc(cli):'<i>sem cliente</i>'}</span>
            ${p?`<span class="rk-fi-proc">${esc(p.numCNJ||p.num)}</span>`:''}
            <span class="rk-fi-pe"><span class="rk-av mini ${t.resp?'':'vazio'}" style="background:${av[0]};color:${av[1]}">${t.resp?avatarResp(t.resp):'?'}</span>${esc(t.resp||'sem responsável')}<span class="rk-fi-q">${quando}</span></span></span>
        </button>`;
      }).join('')+'</section>';
  });
  if(!corpo)corpo=`<div class="rk-f-vazio"><i class="ti ti-shield-check"></i><b>Nenhum prazo fatal em aberto</b>até ${fmtDataSem(lim)}${rkEscopoAtual()==='mesa'?' na sua mesa':''}.</div>`;
  return `<div class="rk-lat-h"><span class="rk-lat-ico"><i class="ti ti-flag-filled"></i></span><div><b>Prazos fatais</b><span>${lista.length} até ${fmtDataCurta(lim)}${rkEscopoAtual()==='mesa'?' · sua mesa':''}</span></div>
      <button type="button" class="rk-btn-ico" onclick="rkAlternarLateral()" title="Fechar painel"><i class="ti ti-x"></i></button></div>
    <div class="rk-lat-corpo">${corpo}
      ${depois?`<button type="button" class="rk-col-mais" onclick="rkFatalMais()"><i class="ti ti-calendar-plus"></i>Mostrar mais 30 dias · ${depois} depois de ${fmtDataCurta(lim)}</button>`
        :rkFatalDias>30?`<button type="button" class="rk-col-mais" onclick="rkFatalDias=30;renderRotina()">Voltar aos próximos 30 dias</button>`:''}
    </div>`;
}
function rkFatalMais(){rkFatalDias+=30;renderRotina();}

// ─── CRIAÇÃO DIRETO NA COLUNA ────────────────────────────
function rkAbrirAdd(col){rkAddCol=col;renderRotina();}
function rkFecharAdd(){rkAddCol=null;renderRotina();}
function rkFocoAdd(){
  if(!rkAddCol)return;
  const el=document.getElementById('rk-add-in');
  if(el&&document.activeElement!==el){el.focus();}
}
function rkAddTecla(e,col){
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();rkCriarNaColuna(col);}
  else if(e.key==='Escape'){e.preventDefault();rkFecharAdd();}
}
function rkCriarNaColuna(col){
  const el=document.getElementById('rk-add-in');
  const titulo=(el&&el.value||'').trim();
  if(!titulo){if(el)el.focus();return;}
  const c=colunaInfo(col);
  const resp=rkF.resp||(EU&&RESP.includes(EU.nome)?EU.nome:'');
  const t={id:uid(),titulo,resp,tipo:rkF.tipo||tipoPeloTitulo(titulo),cid:rkF.cli||null,prazo:'',hora:'',
    status:c.base==='andamento'?'andamento':'pendente',concluidoEm:'',criadoEm:Date.now(),criadoPor:EU?EU.nome:''};
  if(rkF.proc){t.pid=rkF.proc;const p=processoPorId(rkF.proc);if(p&&p.cid)t.cid=p.cid;}
  if(t.status==='andamento')t.iniciadoEm=Date.now();
  if(col==='aguardando')t.aguardando={desde:Date.now(),por:EU?EU.nome:'',motivo:''};
  else if(!c.sis)t.coluna=col;
  registrarHistTarefa(t,'Criada na coluna '+c.lbl);
  DB.tarefas.push(t);
  el.value='';
  salvarDB();refreshUI();
  mostrarToast('Criada em '+c.lbl+(resp?' para '+resp:' sem responsável')+' · sem prazo','Detalhar',()=>abrirTarefaRotina(t.id));
}

// ─── ARRASTAR E SOLTAR ───────────────────────────────────
function rkDragStart(e,id){
  rkDrag=id;
  try{e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move';}catch(x){}
  const t=DB.tarefas.find(x=>x.id===id);
  requestAnimationFrame(()=>{
    const card=document.getElementById('rk-'+id);if(card)card.classList.add('arrastando');
    document.body.classList.add('rk-arrastando');
    // antecipa onde o cartão não pode entrar, para não haver surpresa ao soltar
    document.querySelectorAll('.rk-col').forEach(c=>{
      const motivo=t?rkMotivoBloqueio(t,c.dataset.col):'';
      c.classList.toggle('bloqueada',!!motivo);
      c.title=motivo||'';
      c.classList.toggle('origem',t&&colunaDaTarefa(t)===c.dataset.col);
    });
  });
}
function rkDragEnd(){
  rkDrag=null;
  document.body.classList.remove('rk-arrastando');
  document.querySelectorAll('.rk-card.arrastando').forEach(c=>c.classList.remove('arrastando'));
  document.querySelectorAll('.rk-col').forEach(c=>{c.classList.remove('alvo','bloqueada','origem');c.title='';});
}
function rkDragOver(e,col){
  if(!rkDrag)return;
  e.preventDefault();
  const c=e.currentTarget;
  // coluna barrada aceita o soltar só para explicar o motivo (o cartão não se move)
  try{e.dataTransfer.dropEffect='move'}catch(x){}
  if(!c.classList.contains('bloqueada'))c.classList.add('alvo');
}
function rkDragLeave(e){
  const c=e.currentTarget;
  if(!c.contains(e.relatedTarget))c.classList.remove('alvo');
}
function rkDrop(e,col){
  e.preventDefault();
  let id=rkDrag;
  try{id=e.dataTransfer.getData('text/plain')||id;}catch(x){}
  rkDragEnd();
  if(id)moverTarefa(id,col);
}

// ─── MOVIMENTAÇÃO ENTRE ETAPAS ───────────────────────────
// Regras do fluxo, valendo tanto para o arrastar quanto para o seletor
// de etapa do painel da tarefa:
//   · Concluídas: barrado enquanto a revisão/aprovação pedida não for cumprida.
//   · Em revisão: exige responsável; sem pedido anterior, pede "revisar" ao
//     outro sócio. Já revisada/aprovada e reenviada = nova rodada.
//   · Sair de "Em revisão" para trás devolve a peça ao responsável.
function rkMotivoBloqueio(t,col){
  const atual=colunaDaTarefa(t);
  if(col===atual)return '';
  if(col==='concluido'&&revBloqueiaConclusao(t))return avisoRevConclusao(t);
  if(col==='revisao'){
    if(!t.resp)return 'Defina o responsável antes de enviar para revisão.';
    if(!outroSocio(t.resp))return 'Não há outro sócio para revisar esta tarefa.';
  }
  return '';
}
function rkSnapshot(t){return JSON.parse(JSON.stringify(t))}
function rkRestaurar(t,snap){Object.keys(t).forEach(k=>delete t[k]);Object.assign(t,snap);}
function moverTarefa(id,col,silencioso){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return false;
  const de=colunaDaTarefa(t);
  if(de===col)return false;
  const motivo=rkMotivoBloqueio(t,col);
  if(motivo){mostrarToast(motivo);return false;}
  const snap=rkSnapshot(t);
  rkFlip=rkFlipCapturar();
  if(rkColRecolhida(col))rkPulso=col;
  const destino=colunaInfo(col), origem=colunaInfo(de);
  const eu=EU?EU.nome:'';
  const saiDaRevisao=de==='revisao'&&col!=='concluido';
  __histSuprimir=true;
  try{
    if(saiDaRevisao){t.revEnviado=false;}
    if(col!=='aguardando')delete t.aguardando;
    if(destino.sis)delete t.coluna;
    if(col==='concluido'){
      aplicarStatusTarefa(t,'concluido');
    }else if(col==='revisao'){
      if(!t.revPede)t.revPede='revisar';
      else if(!revProximaAcao(t)){delete t.revEstado;delete t.revEm;delete t.revPorQuem;}   // nova rodada
      t.revEnviado=true;t.revEnviadoEm=Date.now();
      aplicarStatusTarefa(t,'andamento');
    }else if(col==='aguardando'){
      t.aguardando={desde:Date.now(),por:eu,motivo:(snap.aguardando&&snap.aguardando.motivo)||''};
      if(t.status==='concluido')aplicarStatusTarefa(t,'pendente');
    }else if(destino.base==='andamento'){
      aplicarStatusTarefa(t,'andamento');
      if(!destino.sis)t.coluna=col;
    }else{
      aplicarStatusTarefa(t,'pendente');
      if(!destino.sis)t.coluna=col;
    }
  }finally{__histSuprimir=false;}
  let txt='Movida de '+origem.lbl+' para '+destino.lbl;
  if(col==='revisao')txt='Enviada para '+(revProximaAcao(t)==='aprovar'?'aprovação':'revisão')+' de '+revisorDa(t);
  else if(saiDaRevisao&&snap.revPede&&revProximaAcao(snap))txt='Devolvida ao responsável ('+destino.lbl+')';
  registrarHistTarefa(t,txt);
  salvarDB();refreshUI();
  if(!silencioso){
    let msg=col==='concluido'?(()=>{const ci=conclusaoInfo(t);return 'Concluída'+(ci&&ci.cat==='atrasada'?' com '+plural(ci.dias,' de atraso'):ci&&(ci.cat==='antecipada'||ci.cat==='noprazo')?' no prazo':'')})()
      :col==='revisao'?txt:'Movida para '+destino.lbl;
    if(col==='aguardando'&&!t.aguardando.motivo){
      mostrarToast(msg+' · diga o que está pendente','Detalhar',()=>{rkFocoMotivo=true;abrirTarefaRotina(t.id);});
      return true;
    }
    mostrarToast(msg+': '+t.titulo,'Desfazer',()=>{rkRestaurar(t,snap);salvarDB();refreshUI();});
  }
  return true;
}
let rkFocoMotivo=false;

// ─── AÇÕES RÁPIDAS (também usadas por outras telas) ──────
function concluirRapido(id){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  if(revBloqueiaConclusao(t)){mostrarToast(avisoRevConclusao(t));return;}
  const snap=rkSnapshot(t);
  aplicarStatusTarefa(t,'concluido');
  salvarDB();
  // confirmação visual no próprio cartão antes de ele seguir para Concluídas
  const card=document.getElementById('rk-'+id);
  if(card){
    card.classList.add('concluindo');
    setTimeout(()=>{rkFlip=rkFlipCapturar();if(rkColRecolhida('concluido'))rkPulso='concluido';refreshUI();},420);
  }else refreshUI();
  const ci=conclusaoInfo(t);
  const sufixo=ci&&ci.cat==='atrasada'?' com '+plural(ci.dias,' de atraso'):ci&&(ci.cat==='antecipada'||ci.cat==='noprazo')?' no prazo':'';
  mostrarToast('Concluída'+sufixo+': '+t.titulo,'Desfazer',()=>{rkRestaurar(t,snap);salvarDB();refreshUI();});
}
function reabrirTarefa(id){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  aplicarStatusTarefa(t,'pendente');
  salvarDB();refreshUI();
}
function alternarAndamento(id){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  aplicarStatusTarefa(t,t.status==='andamento'?'pendente':'andamento');
  salvarDB();refreshUI();
}
function definirPrazoRapido(id,val){
  const t=DB.tarefas.find(x=>x.id===id);if(!t||!val)return;
  registrarHistTarefa(t,'Prazo interno definido: '+fmtData(val));
  t.prazo=val;salvarDB();refreshUI();
}
function registrarAdiamento(t){
  if(!t.prazoOriginal)t.prazoOriginal=t.prazo;
  t.adiamentos=(t.adiamentos||0)+1;
  t.adiadaEm=Date.now();t.adiadaPor=EU?EU.nome:'';
}
function adiarTarefa(id,modo){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  const h=hojeISO();
  const base=t.prazo&&t.prazo>=h?t.prazo:h;
  const nova=modo==='util'?proximoDiaTrabalho(base):modo==='semana'?isoAdd(base,7):isoAdd(base,1);
  if(t.prazoFatal&&nova>t.prazoFatal&&!confirm('A nova data ('+fmtData(nova)+') passa do PRAZO FATAL do processo ('+fmtData(t.prazoFatal)+').\n\nAdiar assim mesmo?'))return;
  const snap=rkSnapshot(t);
  registrarAdiamento(t);
  registrarHistTarefa(t,'Prazo interno adiado: '+(t.prazo?fmtData(t.prazo):'sem data')+' → '+fmtData(nova));
  t.prazo=nova;
  salvarDB();refreshUI();
  mostrarToast('Adiada para '+fmtDataSem(nova),'Desfazer',()=>{rkRestaurar(t,snap);salvarDB();refreshUI();});
}
// próximo dia de expediente para tarefas internas (sem recesso forense)
function proximoDiaTrabalho(iso){
  let d=isoAdd(iso,1),g=0;
  while((isoDow(d)===0||isoDow(d)===6||feriadosDoAno(+d.slice(0,4)).has(d))&&g++<15)d=isoAdd(d,1);
  return d;
}
function proximaSexta(){
  const h=hojeISO();let d=h,g=0;
  while(isoDow(d)!==5&&g++<7)d=isoAdd(d,1);
  return d;
}
// tipo provável pelo título; o usuário corrige depois se precisar
function tipoPeloTitulo(titulo){
  const t=semAcento(titulo);
  const regras=[['audiencia',/audiencia/],['inicial',/inicial/],['peticao',/peti|contesta|recurso|manifesta|replica|embargo|memoria|razoes|impugna/],
    ['diligencia',/diligen|cartorio|protocol|despachar com|balcao/],['lead',/\blead\b|responder lead/]];
  const keys=tiposTarefa().map(x=>x.key);
  for(const [k,re] of regras)if(re.test(t)&&keys.includes(k))return k;
  return keys.includes('outro')?'outro':keys[0];
}

// ─── PAINEL DA TAREFA (gaveta lateral) ───────────────────
// Abre por cima de qualquer visualização. Tudo é editável ali mesmo e
// cada campo grava ao sair dele; o formulário completo continua disponível.
function abrirTarefaRotina(id){
  if(!DB.tarefas.some(x=>x.id===id))return;
  rotSel=id;
  if(telaAtiva()!=='rotina')navegarPara('rotina');
  renderRotina();
}
// mantida para quem chama de fora (assessorias etc.)
function selecionarTarefaRotina(id){abrirTarefaRotina(id)}
function fecharTarefaRotina(){rotSel=null;renderRotina();}

function renderGavetaRotina(){
  const g=document.getElementById('rk-gaveta');
  const veu=document.getElementById('rk-veu');
  if(!g)return;
  const t=rotSel?DB.tarefas.find(x=>x.id===rotSel):null;
  if(!t){
    if(rotSel)rotSel=null;
    g.classList.remove('on');if(veu)veu.classList.remove('on');
    g.innerHTML='';
    document.querySelectorAll('.rk-card.sel,.rk-fi.sel,.rk-lin.sel').forEach(x=>x.classList.remove('sel'));
    return;
  }
  // preserva o campo em foco: cada edição redesenha a gaveta
  const ativo=document.activeElement;
  const focoId=ativo&&g.contains(ativo)?ativo.id:'';
  const rolagem=(g.querySelector('.rk-g-corpo')||{}).scrollTop||0;
  g.innerHTML=gavetaHTML(t);
  g.classList.add('on');if(veu)veu.classList.add('on');
  const corpo=g.querySelector('.rk-g-corpo');if(corpo)corpo.scrollTop=rolagem;
  let alvo=null;
  if(rkFocoMotivo){alvo=document.getElementById('rk-g-motivo');rkFocoMotivo=false;}
  else if(rkFocoChecklist){alvo=document.getElementById('rk-g-check-in');rkFocoChecklist=false;}
  else if(rkFocoComentario){alvo=document.getElementById('rk-g-com-in');rkFocoComentario=false;}
  else if(focoId)alvo=document.getElementById(focoId);
  if(alvo)alvo.focus();
}

function gavetaHTML(t){
  const tp=tipoInfo(t.tipo), c=t.cid&&DB.clientes.find(x=>x.id===t.cid), p=processoPorId(t.pid);
  const done=t.status==='concluido', h=hojeISO();
  const col=colunaDaTarefa(t), prox=revProximaAcao(t), quem=revisorDa(t);
  const eu=EU&&EU.nome;
  const opt=(v,l,s)=>`<option value="${esc(v)}"${s?' selected':''}>${esc(l)}</option>`;

  // etapa: seletor com as colunas (mesmas regras do arrastar)
  const etapas=colunasRotina().map(cc=>{
    const motivo=rkMotivoBloqueio(t,cc.key);
    return `<button type="button" class="${cc.key===col?'on':''} ${motivo?'bloq':''}" style="--c:${cc.cor}" onclick="moverTarefa('${t.id}','${cc.key}')" title="${esc(motivo||cc.dica||cc.lbl)}">${esc(cc.lbl)}</button>`;
  }).join('');

  // alerta principal (o que pede atenção agora)
  let alerta='';
  if(!done&&t.prazoFatal&&t.prazoFatal<=isoAdd(h,2)){
    const df=diasEntreISO(h,t.prazoFatal);
    alerta=`<div class="rk-g-alerta vermelho"><i class="ti ti-flag"></i><span><b>Prazo fatal ${df<0?'vencido há '+plural(-df):df===0?'vence hoje':'em '+plural(df)}</b>
      ${df<0?'O prazo do processo já passou — trate como emergência.':'Não há folga: o que não sair hoje atrasa o processo.'}</span></div>`;
  }
  if(!done&&t.conferir){
    alerta+=`<div class="rk-g-alerta ambar"><i class="ti ti-alert-triangle"></i><span><b>${t.tipo==='audiencia'?'Audiência lida':'Prazo calculado'} automaticamente do DJEN</b>
      Confira no processo antes de trabalhar nele.</span><button type="button" class="rk-b0" onclick="rkMarcarConferida('${t.id}')">Marcar como conferido</button></div>`;
  }
  if(!done&&revPendenteRevisor(t)&&eu!==quem){
    alerta+=`<div class="rk-g-alerta roxo"><i class="ti ti-eye"></i><span><b>Na mesa de ${esc(quem)}</b>
      Enviada para ${prox==='aprovar'?'aprovação':'revisão'}${t.revEnviadoEm?' em '+esc(fmtDataHora(t.revEnviadoEm)):''}; só pode ser concluída depois que ${esc(quem)} responder.</span></div>`;
  }else if(t.revPede&&t.resp&&!prox){
    alerta+=`<div class="rk-g-alerta verde"><i class="ti ti-circle-check"></i><span><b>${t.revEstado==='aprovado'?'Aprovada':'Revisada'}${t.revPorQuem?' por '+esc(t.revPorQuem):''}</b>Liberada para conclusão.</span></div>`;
  }

  // ação principal
  let acao='';
  if(done){
    acao=`<button type="button" class="rk-g-b1" onclick="reabrirTarefa('${t.id}')"><i class="ti ti-arrow-back-up"></i>Reabrir tarefa</button>`;
  }else if(t.revPede&&t.resp&&prox&&!t.revEnviado){
    acao=`<button type="button" class="rk-g-b1" onclick="enviarParaRevisao('${t.id}')"><i class="ti ti-send"></i>Enviar para ${prox==='aprovar'?'aprovação':'revisão'} de ${esc(quem)}</button>`;
  }else if(revPendenteRevisor(t)&&(eu===quem||(eu&&!RESP.includes(eu)))){
    acao=`<button type="button" class="rk-g-b1" onclick="marcarRevisao('${t.id}','${prox}')"><i class="ti ti-${prox==='aprovar'?'thumb-up':'eye-check'}"></i>Marcar como ${prox==='aprovar'?'aprovada':'revisada'}</button>
      <button type="button" class="rk-g-b2" onclick="moverTarefa('${t.id}','andamento')"><i class="ti ti-arrow-back"></i>Devolver para ajustes</button>`;
  }else if(revBloqueiaConclusao(t)){
    acao=`<button type="button" class="rk-g-b2" disabled title="${esc(avisoRevConclusao(t))}"><i class="ti ti-lock"></i>Aguarda ${t.revEnviado?(prox==='aprovar'?'aprovação':'revisão')+' de '+esc(quem):'envio de '+esc(t.resp)}</button>`;
  }else{
    acao=`<button type="button" class="rk-g-b1 verde" onclick="concluirRapido('${t.id}')"><i class="ti ti-check"></i>Concluir tarefa</button>`;
  }

  const clientes=ordenarPorNome(DB.clientes);
  const procs=ordenarProcessosPorCliente(DB.processos.filter(x=>(x.status!=='Arquivado'||x.id===t.pid)&&(!t.cid||x.cid===t.cid||x.id===t.pid)));
  const campo=(lbl,html,cls)=>`<div class="rk-g-campo ${cls||''}"><label>${lbl}</label>${html}</div>`;
  const linkC=c?`<button type="button" class="rk-g-link" onclick="irParaCliente('${c.id}')" title="Abrir a ficha do cliente"><i class="ti ti-external-link"></i></button>`:'';
  const linkP=p?`<button type="button" class="rk-g-link" onclick="irParaProcesso('${p.id}')" title="Abrir o processo"><i class="ti ti-external-link"></i></button>`:'';

  const urgI=t.prazo&&!done?urgDe(t.prazo):'', urgF=t.prazoFatal&&!done?urgDe(t.prazoFatal):'';
  const campos=
    campo('Cliente',`<div class="rk-g-lnk"><select id="rk-g-cli" onchange="rkCampo('${t.id}','cid',this.value)">${opt('','— sem cliente —',!t.cid)}${clientes.map(x=>opt(x.id,x.nome,x.id===t.cid)).join('')}</select>${linkC}</div>`,'larga')
   +campo('Processo',`<div class="rk-g-lnk"><select id="rk-g-proc" onchange="rkCampo('${t.id}','pid',this.value)">${opt('','— sem processo —',!t.pid)}${procs.map(x=>opt(x.id,rotuloProcesso(x),x.id===t.pid)).join('')}</select>${linkP}</div>`,'larga')
   +campo('Responsável',`<select id="rk-g-resp" onchange="rkCampo('${t.id}','resp',this.value)">${opt('','— sem responsável —',!t.resp)}${RESP.map(r=>opt(r,r,r===t.resp)).join('')}${t.resp&&!RESP.includes(t.resp)?opt(t.resp,t.resp,true):''}</select>`)
   +campo('Revisão '+(t.resp&&quem?'<small>por '+esc(quem)+'</small>':''),`<select id="rk-g-rev" ${t.resp?'':'disabled title="Defina o responsável primeiro"'} onchange="rkCampo('${t.id}','revPede',this.value)">${opt('','Não precisa',!t.revPede)}${Object.entries(REV_PEDE_LBL).map(([k,l])=>opt(k,l,t.revPede===k)).join('')}</select>`)
   +campo('Categoria',`<select id="rk-g-tipo" onchange="rkCampo('${t.id}','tipo',this.value)">${tiposTarefa().map(x=>opt(x.key,x.lbl,x.key===t.tipo)).join('')}${tiposTarefa().some(x=>x.key===t.tipo)?'':opt(t.tipo,tp.lbl,true)}</select>`)
   +campo('Prioridade',`<select id="rk-g-prio" onchange="rkCampo('${t.id}','prioridade',this.value)">${PRIORIDADES.map(x=>opt(x.k,x.lbl,(t.prioridade||'')===x.k)).join('')}</select>`)
   +campo('Prazo interno '+(urgI?`<em class="u-${urgI}">${esc(diasRestantesTxt(t.prazo))}</em>`:''),`<input type="date" id="rk-g-prazo" value="${esc(t.prazo||'')}" onchange="rkCampo('${t.id}','prazo',this.value)">`,'data u-'+(urgI||'x'))
   +campo('Prazo fatal '+(urgF?`<em class="u-${urgF}">${esc(diasRestantesTxt(t.prazoFatal))}</em>`:''),`<input type="date" id="rk-g-fatal" value="${esc(t.prazoFatal||'')}" onchange="rkCampo('${t.id}','prazoFatal',this.value)">`,'data fatal u-'+(urgF||'x'))
   +campo('Hora',`<input type="time" id="rk-g-hora" value="${esc(t.hora||'')}" onchange="rkCampo('${t.id}','hora',this.value)">`)
   +(done?campo('Concluída em',`<input type="date" id="rk-g-conc" value="${esc(t.concluidoEm||'')}" onchange="rkCampo('${t.id}','concluidoEm',this.value)">`):'');

  const sugestaoInterno=!done&&t.prazoFatal&&!t.prazo
    ?`<div class="rk-g-dica"><i class="ti ti-bulb"></i>Sem prazo interno. <button type="button" onclick="rkCampo('${t.id}','prazo','${internoPara(t.prazoFatal)}')">Usar ${fmtDataSem(internoPara(t.prazoFatal))}</button> (antecedência padrão do escritório)</div>`:'';
  const avisoOrdem=t.prazo&&t.prazoFatal&&t.prazo>t.prazoFatal&&!done
    ?`<div class="rk-g-dica vermelho"><i class="ti ti-alert-triangle"></i>O prazo interno está depois do prazo fatal.</div>`:'';

  const aguardando=t.aguardando&&!done?`<div class="rk-g-sec ag"><div class="rk-g-k"><i class="ti ti-hourglass"></i>Aguardando retorno <span>desde ${esc(fmtDataHora(t.aguardando.desde))}</span></div>
      <input type="text" id="rk-g-motivo" value="${esc(t.aguardando.motivo||'')}" placeholder="O que está pendente e de quem? Ex.: documentos do cliente, certidão do cartório…" onchange="rkCampo('${t.id}','motivo',this.value)" onkeydown="if(event.key==='Enter')this.blur()"></div>`:'';

  const adiar=!done?`<div class="rk-g-adiar"><span>Adiar prazo interno</span>
      <button type="button" onclick="adiarTarefa('${t.id}','dia')">+1 dia</button>
      <button type="button" onclick="adiarTarefa('${t.id}','util')">Próx. dia útil</button>
      <button type="button" onclick="adiarTarefa('${t.id}','semana')">+1 semana</button></div>`:'';

  // checklist = etapas do projeto (o mesmo campo que o painel de projetos usa)
  const et=etapasDe(t), feitas=et.filter(x=>x.feita).length;
  const checklist=`<div class="rk-g-sec"><div class="rk-g-k"><i class="ti ti-list-check"></i>Checklist <span>${et.length?feitas+' de '+et.length:'nenhum item'}</span>
      ${!et.length?`<button type="button" class="rk-g-mini" onclick="projEtapasModelo('${t.id}')">usar etapas padrão de uma peça</button>`:''}</div>
    ${et.length?`<div class="rk-g-barra"><span style="width:${Math.round(feitas*100/et.length)}%"></span></div>`:''}
    ${et.map(e=>`<div class="rk-g-ck ${e.feita?'feita':''}"><button type="button" class="rk-g-ckb" onclick="rkChecklist('${t.id}','${e.id}')" title="${e.feita?'Desmarcar':'Marcar como feito'}"><i class="ti ti-check"></i></button>
        <span onclick="rkChecklist('${t.id}','${e.id}')"${e.feitaEm?` title="Feito em ${esc(fmtDataHora(e.feitaEm))}"`:''}>${esc(e.nome)}</span>
        <button type="button" class="rk-g-x" onclick="rkChecklistExcluir('${t.id}','${e.id}')" title="Excluir item"><i class="ti ti-x"></i></button></div>`).join('')}
    <div class="rk-g-novo"><input type="text" id="rk-g-check-in" placeholder="Novo item do checklist…" onkeydown="if(event.key==='Enter'){event.preventDefault();rkChecklistNovo('${t.id}')}"><button type="button" onclick="rkChecklistNovo('${t.id}')">Incluir</button></div>
  </div>`;

  const coms=(Array.isArray(t.comentarios)?t.comentarios:[]).slice().sort((a,b)=>b.em-a.em);
  const comentarios=`<div class="rk-g-sec"><div class="rk-g-k"><i class="ti ti-message-circle"></i>Comentários <span>${coms.length||''}</span></div>
    <div class="rk-g-novo"><input type="text" id="rk-g-com-in" placeholder="Escreva um comentário… (Enter envia)" onkeydown="if(event.key==='Enter'){event.preventDefault();rkComentar('${t.id}')}"><button type="button" onclick="rkComentar('${t.id}')">Enviar</button></div>
    ${coms.map(x=>{const av=corResp(x.por);return `<div class="rk-g-com"><span class="rk-av" style="background:${av[0]};color:${av[1]}">${avatarResp(x.por||'?')}</span>
      <div><div class="rk-g-com-h"><b>${esc(x.por||'—')}</b><time title="${esc(fmtDataHora(x.em))}">${esc(tempoRelativo(x.em))}</time>
        ${eu&&x.por===eu?`<button type="button" class="rk-g-x" onclick="rkComentarioExcluir('${t.id}','${x.id}')" title="Apagar comentário"><i class="ti ti-trash"></i></button>`:''}</div>
      <p>${esc(x.txt)}</p></div></div>`;}).join('')}
  </div>`;

  const hist=historicoTarefa(t);
  const historico=`<div class="rk-g-sec"><div class="rk-g-k"><i class="ti ti-history"></i>Histórico</div>
    <div class="rk-g-hist">${hist.map(x=>`<div class="rk-g-hi"><i></i><span>${esc(x.txt)}${x.por?` <b>· ${esc(x.por)}</b>`:''}<time>${esc(x.quando)}</time></span></div>`).join('')||'<div class="rk-g-hi"><i></i><span>Sem registros.</span></div>'}</div></div>`;

  const lead=t.leadId?`<button type="button" class="rk-g-b2" onclick="abrirLeadDeTarefa('${t.leadId}','${t.leadMod}')"><i class="ti ti-headset"></i>Abrir lead</button>`:'';

  return `<div class="rk-g-topo">
      <div class="rk-g-topo-l"><span class="rk-cat" style="--c:${tp.cor}">${esc(tp.lbl)}</span>${t.prazoFatal&&!done?'<span class="rk-selo-fatal">FATAL</span>':''}${ehProjeto(t)?'<span class="rk-mini"><i class="ti ti-rocket"></i>projeto</span>':''}</div>
      <button type="button" class="rk-ico" onclick="abrirModalTarefa('${t.id}',null)" title="Abrir o formulário completo"><i class="ti ti-forms"></i></button>
      <button type="button" class="rk-ico" onclick="fecharTarefaRotina()" title="Fechar (Esc)"><i class="ti ti-x"></i></button>
    </div>
    <div class="rk-g-corpo">
      <textarea class="rk-g-titulo" id="rk-g-titulo" rows="1" onchange="rkCampo('${t.id}','titulo',this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur()}" oninput="this.style.height='auto';this.style.height=this.scrollHeight+'px'">${esc(t.titulo)}</textarea>
      <div class="rk-g-etapas" role="group" aria-label="Etapa">${etapas}</div>
      ${alerta}
      <div class="rk-g-acoes">${acao}${lead}</div>
      ${aguardando}
      <div class="rk-g-grade">${campos}</div>
      ${sugestaoInterno}${avisoOrdem}
      ${adiar}
      <div class="rk-g-sec"><div class="rk-g-k"><i class="ti ti-align-left"></i>Descrição</div>
        <textarea id="rk-g-desc" class="rk-g-desc" rows="4" placeholder="Detalhes, roteiro, observações…" onchange="rkCampo('${t.id}','descricao',this.value)">${esc(t.descricao||'')}</textarea></div>
      ${checklist}
      ${comentarios}
      ${historico}
    </div>`;
}

// linha do tempo: registros novos (t.hist) + carimbos que já existiam
function historicoTarefa(t){
  const ev=[];
  const primeiro=Array.isArray(t.hist)&&t.hist.length?t.hist[0].em:Infinity;
  if(t.criadoEm)ev.push({em:t.criadoEm,txt:'Criada'+(t.criadoPor==='DJEN'?' automaticamente a partir do DJEN':''),por:t.criadoPor&&t.criadoPor!=='DJEN'?t.criadoPor:''});
  if(t.iniciadoEm&&t.iniciadoEm<primeiro)ev.push({em:t.iniciadoEm,txt:'Iniciada'});
  if(t.adiamentos&&t.adiadaEm&&t.adiadaEm<primeiro)ev.push({em:t.adiadaEm,txt:'Adiada '+t.adiamentos+'x'+(t.prazoOriginal?' (data original '+fmtData(t.prazoOriginal)+')':''),por:t.adiadaPor||''});
  if(t.revEnviadoEm&&t.revEnviadoEm<primeiro)ev.push({em:t.revEnviadoEm,txt:'Enviada para '+(t.revPede==='aprovar'?'aprovação':'revisão')});
  if(t.revEm&&t.revEm<primeiro)ev.push({em:t.revEm,txt:(t.revEstado==='aprovado'?'Aprovada':'Revisada'),por:t.revPorQuem||''});
  if(t.status==='concluido'&&t.concluidoEm){
    const ts=new Date(t.concluidoEm+'T12:00:00').getTime();
    if(ts<primeiro&&!(t.hist||[]).some(x=>x.txt==='Concluída'))ev.push({em:ts,txt:'Concluída em '+fmtData(t.concluidoEm),dia:true});
  }
  (t.hist||[]).forEach(x=>ev.push({em:x.em,txt:x.txt,por:x.por}));
  return ev.sort((a,b)=>b.em-a.em).map(x=>({...x,quando:x.dia?fmtData(new Date(x.em).toISOString().slice(0,10)):fmtDataHora(x.em)}));
}

// ─── EDIÇÃO EM LINHA ─────────────────────────────────────
const RK_ROTULO_CAMPO={titulo:'Título',resp:'Responsável',tipo:'Categoria',cid:'Cliente',pid:'Processo',prazo:'Prazo interno',prazoFatal:'Prazo fatal',hora:'Hora',prioridade:'Prioridade',revPede:'Revisão',concluidoEm:'Data de conclusão'};
function rkValorLegivel(campo,v){
  if(!v)return '—';
  if(campo==='cid')return nomeCliente(v)||'—';
  if(campo==='pid'){const p=processoPorId(v);return p?(p.numCNJ||p.num):'—';}
  if(campo==='tipo')return tipoInfo(v).lbl;
  if(campo==='prioridade')return prioInfo(v).lbl;
  if(campo==='revPede')return REV_PEDE_LBL[v]||v;
  if(['prazo','prazoFatal','concluidoEm'].includes(campo))return fmtData(v);
  return String(v);
}
function rkDataValida(v){return !v||(/^\d{4}-\d{2}-\d{2}$/.test(v)&&+v.slice(0,4)>=2000&&+v.slice(0,4)<=2100)}
function rkCampo(id,campo,valor){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  valor=typeof valor==='string'?valor:'';
  if(campo==='motivo'){
    if(!t.aguardando)return;
    const v=valor.trim();
    if(v===(t.aguardando.motivo||''))return;
    t.aguardando.motivo=v;
    registrarHistTarefa(t,'Pendência: '+(v||'sem descrição'));
    salvarDB();refreshUI();return;
  }
  if(campo==='descricao'){
    if(valor===(t.descricao||''))return;
    t.descricao=valor;if(!valor)delete t.descricao;
    registrarHistTarefa(t,'Descrição alterada');
    salvarDB();refreshUI();return;
  }
  if(campo==='titulo'){
    valor=valor.replace(/\s+/g,' ').trim();
    if(!valor){renderGavetaRotina();return;}
  }
  if(['prazo','prazoFatal','concluidoEm'].includes(campo)&&!rkDataValida(valor))return;
  const antes=t[campo]||'';
  if(antes===valor)return;
  if(campo==='prazo'&&valor&&t.prazoFatal&&valor>t.prazoFatal&&!confirm('O prazo interno ('+fmtData(valor)+') fica DEPOIS do prazo fatal ('+fmtData(t.prazoFatal)+'). Salvar assim mesmo?')){renderGavetaRotina();return;}
  if(campo==='prazoFatal'&&valor&&t.prazo&&t.prazo>valor&&!confirm('O prazo fatal ('+fmtData(valor)+') fica ANTES do prazo interno ('+fmtData(t.prazo)+'). Salvar assim mesmo?')){renderGavetaRotina();return;}
  if(campo==='concluidoEm'&&t.status!=='concluido')return;
  // empurrar o prazo interno de uma tarefa aberta para frente conta como adiamento
  if(campo==='prazo'&&t.status!=='concluido'&&antes&&valor&&valor>antes)registrarAdiamento(t);
  if(campo==='resp'){
    t.resp=valor;
    if(!valor){delete t.revPede;delete t.revEstado;delete t.revEm;delete t.revPorQuem;delete t.revEnviado;delete t.revEnviadoEm;}
  }else if(campo==='revPede'){
    if(!valor){delete t.revPede;delete t.revEstado;delete t.revEm;delete t.revPorQuem;delete t.revEnviado;delete t.revEnviadoEm;}
    else t.revPede=valor;
  }else if(campo==='pid'){
    if(valor){t.pid=valor;const p=processoPorId(valor);if(p&&p.cid&&!t.cid)t.cid=p.cid;}
    else delete t.pid;
  }else if(campo==='cid'){
    t.cid=valor||null;
    // processo de outro cliente deixa de fazer sentido
    if(t.pid){const p=processoPorId(t.pid);if(p&&valor&&p.cid&&p.cid!==valor)delete t.pid;}
  }else if(campo==='prioridade'){
    if(valor)t.prioridade=valor;else delete t.prioridade;
  }else if(campo==='prazoFatal'){
    if(valor)t.prazoFatal=valor;else delete t.prazoFatal;
  }else{
    t[campo]=valor;
  }
  registrarHistTarefa(t,RK_ROTULO_CAMPO[campo]+': '+rkValorLegivel(campo,antes)+' → '+rkValorLegivel(campo,valor));
  salvarDB();refreshUI();
}
function rkMarcarConferida(id){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  marcarConferida(t);
  // a publicação de origem é dada como tratada quando nada dela falta conferir
  const pub=t.pubId&&(DB.publicacoes||[]).find(x=>x.id===t.pubId);
  if(pub&&typeof fecharPubSeConferida==='function')fecharPubSeConferida(pub);
  registrarHistTarefa(t,'Prazo conferido');
  salvarDB();refreshUI();
}
function rkChecklistNovo(id){
  const t=DB.tarefas.find(x=>x.id===id);
  const inp=document.getElementById('rk-g-check-in');
  if(!t||!inp)return;
  const nome=inp.value.trim();if(!nome)return;
  if(!Array.isArray(t.etapas))t.etapas=[];
  t.etapas.push({id:uid(),nome,feita:false,feitaEm:''});
  carimbarProjeto(t);
  rkFocoChecklist=true;
  salvarDB();refreshUI();
}
function rkChecklist(id,eid){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  const e=etapasDe(t).find(x=>x.id===eid);if(!e)return;
  e.feita=!e.feita;e.feitaEm=e.feita?Date.now():'';
  carimbarProjeto(t);
  registrarHistTarefa(t,(e.feita?'Item feito: ':'Item reaberto: ')+e.nome);
  salvarDB();refreshUI();
}
function rkChecklistExcluir(id,eid){
  const t=DB.tarefas.find(x=>x.id===id);if(!t)return;
  const e=etapasDe(t).find(x=>x.id===eid);if(!e)return;
  if(!confirm('Excluir o item "'+e.nome+'" do checklist?'))return;
  t.etapas=etapasDe(t).filter(x=>x.id!==eid);
  carimbarProjeto(t);
  salvarDB();refreshUI();
}
function rkComentar(id){
  const t=DB.tarefas.find(x=>x.id===id);
  const inp=document.getElementById('rk-g-com-in');
  if(!t||!inp)return;
  const txt=inp.value.trim();if(!txt)return;
  if(!Array.isArray(t.comentarios))t.comentarios=[];
  t.comentarios.push({id:uid(),em:Date.now(),por:EU?EU.nome:'',txt});
  rkFocoComentario=true;
  salvarDB();refreshUI();
}
function rkComentarioExcluir(id,cid){
  const t=DB.tarefas.find(x=>x.id===id);if(!t||!Array.isArray(t.comentarios))return;
  const c=t.comentarios.find(x=>x.id===cid);
  if(!c||!EU||c.por!==EU.nome)return;
  if(!confirm('Apagar este comentário?'))return;
  t.comentarios=t.comentarios.filter(x=>x.id!==cid);
  salvarDB();refreshUI();
}

// ─── LISTA ───────────────────────────────────────────────
const RK_LISTA_COLS=[
  {k:'titulo',lbl:'Tarefa'},{k:'etapa',lbl:'Etapa'},{k:'tipo',lbl:'Categoria'},{k:'resp',lbl:'Responsável'},
  {k:'prio',lbl:'Prioridade'},{k:'prazo',lbl:'Prazo interno'},{k:'fatal',lbl:'Prazo fatal'},
];
function rkListaOrd(){const o=rotinaPref.listaOrd;return o&&RK_LISTA_COLS.some(c=>c.k===o.k)?o:{k:'prazo',dir:1}}
function rkOrdenarLista(k){
  const o=rkListaOrd();
  rotinaPref.listaOrd={k,dir:o.k===k?-o.dir:1};
  salvarPrefRotina();renderRotina();
}
function renderListaRotina(escopo,q){
  const el=document.getElementById('rk-lista');
  if(!el)return;
  const lista=escopo.filter(t=>rkPassaFiltros(t,q));
  const o=rkListaOrd(), cols=colunasRotina();
  const ordemCol=Object.fromEntries(cols.map((c,i)=>[c.key,i]));
  const vazio='9999-99-99';
  const chave={
    titulo:t=>semAcento(t.titulo),etapa:t=>ordemCol[colunaDaTarefa(t)]??99,tipo:t=>semAcento(tipoInfo(t.tipo).lbl),
    resp:t=>semAcento(t.resp||'zzz'),prio:t=>prioInfo(t.prioridade).rank,prazo:t=>t.prazo||vazio,fatal:t=>t.prazoFatal||vazio,
  }[o.k];
  lista.sort((a,b)=>{const x=chave(a),y=chave(b);if(x<y)return -o.dir;if(x>y)return o.dir;return (dataChave(a)||vazio)<(dataChave(b)||vazio)?-1:1;});
  if(!lista.length){
    el.innerHTML=`<div class="rk-vazio"><i class="ti ti-circle-check"></i>${q||rkFiltrosAtivos().length?'Nenhuma tarefa com este filtro.':'Nenhuma tarefa aberta.'}</div>`;
    return;
  }
  const lim=lista.slice(0,rkListaLimite);
  const th=RK_LISTA_COLS.map(c=>`<button type="button" class="rk-th ${o.k===c.k?'on':''}" onclick="rkOrdenarLista('${c.k}')">${c.lbl}${o.k===c.k?`<i class="ti ti-arrow-${o.dir>0?'up':'down'}"></i>`:''}</button>`).join('');
  const dataCel=(iso,done,fatal)=>{
    if(!iso)return '<span class="rk-l-vazio">—</span>';
    const u=done?'':urgDe(iso);
    return `<span class="rk-data ${fatal?'fatal':''} u-${u||'neutro'}" title="${esc(fmtDataSem(iso))}${u?' · '+esc(diasRestantesTxt(iso)):''}">${fatal?'<i class="ti ti-flag"></i>':''}${esc(rotuloDia(iso))}</span>`;
  };
  el.innerHTML=`<div class="rk-tab"><div class="rk-tr rk-thead"><span></span>${th}</div>
    ${lim.map(t=>{
      const tp=tipoInfo(t.tipo), cli=nomeCliente(t.cid), p=processoPorId(t.pid), col=colunaInfo(colunaDaTarefa(t));
      const done=t.status==='concluido', av=corResp(t.resp), pri=prioInfo(t.prioridade);
      const sub=[cli,p&&(p.numCNJ||p.num),done?conclusaoInfo(t).txt.replace('✓ ','concluída '):''].filter(Boolean).join(' · ');
      return `<div class="rk-tr rk-lin u-${urgTarefa(t)||'nenhum'} ${done?'feita':''} ${rotSel===t.id?'sel':''}" onclick="abrirTarefaRotina('${t.id}')">
        <button type="button" class="rk-ck ${done?'on':''}" onclick="event.stopPropagation();${done?`reabrirTarefa('${t.id}')`:`concluirRapido('${t.id}')`}" title="${done?'Reabrir':revBloqueiaConclusao(t)?esc(avisoRevConclusao(t)):'Concluir'}"><i class="ti ti-${done?'arrow-back-up':revBloqueiaConclusao(t)?'lock':'check'}"></i></button>
        <span class="rk-l-tit"><b>${esc(t.titulo)}</b>${sub?`<small>${esc(sub)}</small>`:''}</span>
        <span><span class="rk-etq" style="--c:${col.cor}">${esc(col.lbl)}</span></span>
        <span><span class="rk-cat" style="--c:${tp.cor}">${esc(tp.lbl)}</span></span>
        <span class="rk-l-resp"><span class="rk-av ${t.resp?'':'vazio'}" style="background:${av[0]};color:${av[1]}">${avatarResp(t.resp)}</span>${esc(t.resp||'sem responsável')}</span>
        <span>${t.prioridade?`<span class="rk-prio p-${t.prioridade}">${pri.lbl}</span>`:'<span class="rk-l-vazio">Normal</span>'}</span>
        <span>${dataCel(t.prazo,done)}</span>
        <span>${dataCel(t.prazoFatal,done,true)}</span>
      </div>`;
    }).join('')}</div>
    ${lista.length>rkListaLimite?`<button type="button" class="rk-col-mais" onclick="rkListaLimite+=200;renderRotina()">Mostrar mais ${Math.min(200,lista.length-rkListaLimite)} de ${lista.length-rkListaLimite}</button>`:''}
    ${rkF.etapa!=='todas'&&rkF.etapa!=='concluido'?`<button type="button" class="rk-l-concl" onclick="rkSetFiltro('etapa','todas')"><i class="ti ti-history"></i>Incluir as concluídas na lista</button>`:''}`;
}

// ─── CALENDÁRIO ──────────────────────────────────────────
const RK_MESES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function rkCalAncora(){if(!rkCalRef)rkCalRef=hojeISO();return rkCalRef}
function rkCalMover(n){
  const a=rkCalAncora();
  if(n===0)rkCalRef=hojeISO();
  else if(rkCalModo()==='semana')rkCalRef=isoAdd(a,7*n);
  else{const [y,m]=a.split('-').map(Number);const d=new Date(y,m-1+n,1);rkCalRef=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-01';}
  renderRotina();
}
function rkCalSetModo(m){rotinaPref.calModo=m;salvarPrefRotina();renderRotina();}
function rkCalAbrirDia(iso){rkCalRef=iso;rotinaPref.calModo='semana';salvarPrefRotina();renderRotina();}
function renderCalendarioRotina(escopo,q){
  const el=document.getElementById('rk-cal');
  if(!el)return;
  const lista=escopo.filter(t=>rkPassaFiltros(t,q));
  const h=hojeISO(), modo=rkCalModo(), a=rkCalAncora();
  // dias da grade (semana começa no domingo, como no restante do sistema)
  let ini,nDias,titulo;
  if(modo==='semana'){
    ini=isoAdd(a,-isoDow(a));nDias=7;
    const fim=isoAdd(ini,6);
    titulo=fmtDataCurta(ini)+' a '+fmtDataCurta(fim)+' de '+fim.slice(0,4);
  }else{
    const prim=a.slice(0,8)+'01';
    ini=isoAdd(prim,-isoDow(prim));
    const [y,m]=a.split('-').map(Number);
    const ult=a.slice(0,8)+String(new Date(y,m,0).getDate()).padStart(2,'0');
    nDias=diasEntreISO(ini,isoAdd(ult,6-isoDow(ult)))+1;
    titulo=RK_MESES[m-1][0].toUpperCase()+RK_MESES[m-1].slice(1)+' de '+y;
  }
  const fimGrade=isoAdd(ini,nDias-1);
  const porDia={};
  const add=(d,item)=>{if(d>=ini&&d<=fimGrade)(porDia[d]=porDia[d]||[]).push(item);};
  let semData=0;
  lista.forEach(t=>{
    if(!t.prazo&&!t.prazoFatal){semData++;return;}
    if(t.prazo)add(t.prazo,{t,fatal:t.prazoFatal===t.prazo,interno:true});
    if(t.prazoFatal&&t.prazoFatal!==t.prazo)add(t.prazoFatal,{t,fatal:true,interno:false});
  });
  const cmp=rkComparador('prioridade');
  const itemHTML=(x)=>{
    const t=x.t, tp=tipoInfo(t.tipo), done=t.status==='concluido';
    return `<button type="button" class="rk-cal-it ${x.fatal?'fatal':''} ${done?'feita':''} ${rotSel===t.id?'sel':''}" style="--c:${tp.cor}" onclick="event.stopPropagation();abrirTarefaRotina('${t.id}')"
      title="${esc(t.titulo)}${x.fatal?' — PRAZO FATAL':' — prazo interno'}${t.resp?' · '+esc(t.resp):''}">
      ${x.fatal?'<i class="ti ti-flag-filled"></i>':'<span class="pt"></span>'}${t.hora&&x.interno?`<time>${esc(t.hora)}</time>`:''}<span>${esc(t.titulo)}</span></button>`;
  };
  let grade='';
  const nomes=['dom','seg','ter','qua','qui','sex','sáb'];
  grade+=`<div class="rk-cal-sem ${modo}">${nomes.map(n=>`<span>${n}</span>`).join('')}</div><div class="rk-cal-grade ${modo}">`;
  for(let i=0;i<nDias;i++){
    const d=isoAdd(ini,i);
    const its=(porDia[d]||[]).sort((x,y)=>(y.fatal-x.fatal)||cmp(x.t,y.t));
    const fora=modo==='mes'&&d.slice(0,7)!==a.slice(0,7);
    const lim=modo==='mes'?4:999;
    const fds=isoDow(d)===0||isoDow(d)===6;
    grade+=`<div class="rk-cal-dia ${d===h?'hoje':''} ${d<h?'passado':''} ${fora?'fora':''} ${fds?'fds':''}" ${modo==='mes'?`onclick="rkCalAbrirDia('${d}')" title="Abrir a semana"`:''}>
      <div class="rk-cal-n">${modo==='semana'?`<small>${nomes[isoDow(d)]}</small>`:''}<b>${+d.slice(8,10)}</b>${its.length&&modo==='semana'?`<em>${its.length}</em>`:''}</div>
      ${its.slice(0,lim).map(itemHTML).join('')}
      ${its.length>lim?`<span class="rk-cal-mais">+${its.length-lim} mais</span>`:''}
    </div>`;
  }
  grade+='</div>';
  el.innerHTML=`<div class="rk-cal-h">
      <div class="rk-cal-nav"><button type="button" class="rk-ico" onclick="rkCalMover(-1)" title="Anterior"><i class="ti ti-chevron-left"></i></button>
        <button type="button" class="rk-b0" onclick="rkCalMover(0)">Hoje</button>
        <button type="button" class="rk-ico" onclick="rkCalMover(1)" title="Próximo"><i class="ti ti-chevron-right"></i></button>
        <h3>${esc(titulo)}</h3></div>
      <div class="rk-cal-leg"><span><span class="pt"></span>prazo interno</span><span class="f"><i class="ti ti-flag-filled"></i>prazo fatal</span></div>
      <div class="rk-seg"><button type="button" class="${modo==='semana'?'on':''}" onclick="rkCalSetModo('semana')">Semana</button><button type="button" class="${modo==='mes'?'on':''}" onclick="rkCalSetModo('mes')">Mês</button></div>
    </div>${grade}
    ${semData?`<button type="button" class="rk-l-concl" onclick="rkF={...RK_FILTRO_VAZIO,semPrazo:true};mudarAbaRotina('lista')"><i class="ti ti-calendar-off"></i>${semData} tarefa${semData>1?'s':''} sem prazo não aparece${semData>1?'m':''} no calendário — ver na lista</button>`:''}`;
}

// ─── CONFIGURAÇÃO DAS COLUNAS ────────────────────────────
let rkCfgCols=null;
function abrirConfigColunas(){
  rkCfgCols=colunasRotina().map(c=>({key:c.key,lbl:c.lbl,cor:c.cor,base:c.base,sis:c.sis}));
  renderConfigColunas();
  abrirOverlay('overlay-rk-colunas');
}
function renderConfigColunas(){
  const el=document.getElementById('rk-cfg-lista');
  if(!el||!rkCfgCols)return;
  const n=k=>DB.tarefas.filter(t=>t.tipo!=='followup'&&colunaDaTarefa(t)===k).length;
  el.innerHTML=rkCfgCols.map((c,i)=>{
    const fixa=c.key==='concluido';
    return `<div class="rk-cfg-row">
      <input type="color" value="${esc(c.cor)}" onchange="rkCfgCols[${i}].cor=this.value" title="Cor">
      <input type="text" value="${esc(c.lbl)}" onchange="rkCfgCols[${i}].lbl=this.value.trim()||rkCfgCols[${i}].lbl" maxlength="40">
      <span class="rk-cfg-tipo">${c.sis?'do sistema':c.base==='andamento'?'conta como “em andamento”':'conta como “a fazer”'} · ${n(c.key)} tarefa${n(c.key)===1?'':'s'}</span>
      <button type="button" class="btn-ico" ${i===0||fixa?'disabled':''} onclick="rkCfgMover(${i},-1)" title="Subir"><i class="ti ti-arrow-left"></i></button>
      <button type="button" class="btn-ico" ${fixa||i>=rkCfgCols.length-2?'disabled':''} onclick="rkCfgMover(${i},1)" title="Descer"><i class="ti ti-arrow-right"></i></button>
      <button type="button" class="btn-ico" ${c.sis?'disabled title="Coluna do sistema: pode ser renomeada, não excluída"':`onclick="rkCfgExcluir(${i})" title="Excluir coluna"`}><i class="ti ti-trash"></i></button>
    </div>`;
  }).join('');
}
function rkCfgMover(i,d){
  const j=i+d;
  if(j<0||j>=rkCfgCols.length-1)return;   // concluídas fica por último
  [rkCfgCols[i],rkCfgCols[j]]=[rkCfgCols[j],rkCfgCols[i]];
  renderConfigColunas();
}
function rkCfgExcluir(i){
  const c=rkCfgCols[i];if(!c||c.sis)return;
  const n=DB.tarefas.filter(t=>t.coluna===c.key&&t.status!=='concluido').length;
  if(!confirm('Excluir a coluna "'+c.lbl+'"?'+(n?'\n\n'+n+' tarefa(s) nela voltam para "'+(c.base==='andamento'?'Em andamento':'A fazer')+'". Nenhuma tarefa é apagada.':'')))return;
  rkCfgCols.splice(i,1);
  renderConfigColunas();
}
function rkCfgNova(){
  const nome=document.getElementById('rk-cfg-nome').value.trim();
  const base=document.getElementById('rk-cfg-base').value==='andamento'?'andamento':'pendente';
  if(!nome){document.getElementById('rk-cfg-nome').focus();return;}
  let key='c-'+slugify(nome),i=2;
  while(rkCfgCols.some(x=>x.key===key)||RK_COLUNAS_SISTEMA.some(x=>x.key===key)){key='c-'+slugify(nome)+'-'+i;i++;}
  // entra antes de "Concluídas"
  rkCfgCols.splice(rkCfgCols.length-1,0,{key,lbl:nome,cor:document.getElementById('rk-cfg-cor').value,base,sis:false});
  document.getElementById('rk-cfg-nome').value='';
  renderConfigColunas();
}
function rkCfgSalvar(){
  const chaves=new Set(rkCfgCols.map(c=>c.key));
  // tarefas de colunas excluídas voltam para a coluna-base (o status já é o certo)
  DB.tarefas.forEach(t=>{if(t.coluna&&!chaves.has(t.coluna)){registrarHistTarefa(t,'Coluna excluída: voltou para '+(t.status==='andamento'?'Em andamento':'A fazer'));delete t.coluna;}});
  DB.rotinaColunas=rkCfgCols.map(c=>({key:c.key,lbl:c.lbl,cor:c.cor,...(c.sis?{}:{base:c.base})}));
  salvarDB();fecharOverlay('overlay-rk-colunas');refreshUI();
  mostrarToast('Colunas do quadro atualizadas');
}
function rkCfgPadrao(){
  if(!confirm('Voltar às cinco colunas originais? As colunas criadas pelo escritório serão removidas e as tarefas delas voltam para a coluna-base.'))return;
  rkCfgCols=RK_COLUNAS_SISTEMA.map(c=>({...c,sis:true}));
  renderConfigColunas();
}

// ─── TECLADO ─────────────────────────────────────────────
document.addEventListener('keydown',e=>{
  if(typeof telaAtiva!=='function'||!DB||telaAtiva()!=='rotina')return;
  if(document.querySelector('.overlay.open'))return;
  const tag=(e.target&&e.target.tagName)||'';
  const digitando=/INPUT|TEXTAREA|SELECT/.test(tag)||(e.target&&e.target.isContentEditable);
  if(e.key==='Escape'&&rotSel&&!digitando){e.preventDefault();fecharTarefaRotina();return;}
  if(digitando||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='/'){const b=document.getElementById('rot-busca');if(b){e.preventDefault();b.focus();b.select();}}
});

// ─── AVISO RÁPIDO (toast) ─────────────────────────────────
let __toastFn=null,__toastTimer=null;
function mostrarToast(txt,rotulo,fn){
  const el=document.getElementById('toast');
  if(!el)return;
  document.getElementById('toast-txt').textContent=txt;
  const b=document.getElementById('toast-btn');
  __toastFn=fn||null;
  b.style.display=fn?'':'none';
  b.textContent=rotulo||'Desfazer';
  el.classList.add('on');
  clearTimeout(__toastTimer);
  __toastTimer=setTimeout(()=>{el.classList.remove('on');__toastFn=null;},fn?7000:4500);
}
function toastAcao(){
  const fn=__toastFn;__toastFn=null;
  document.getElementById('toast').classList.remove('on');
  if(fn)fn();
}
