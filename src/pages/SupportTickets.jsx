/**
 * Chamados de suporte — a fila de quem pediu atendimento humano.
 *
 * O chamado é DURÁVEL: ele sobrevive à volta da conversa para o bot e só fecha por gente.
 * Spec, design e tasks:
 * docs/modules/chatbot-whatsapp/changes/2026-09-05-painel-de-escalonamentos-do-suporte/
 *
 * Os textos de compras, acesso, identificação, resumo e reembolso vêm do design §2.6 e são
 * o ponto da tela: "não foi possível consultar" nunca pode virar "sem compra", e "não
 * verificado" nunca pode virar "não declarado" — o segundo afirma algo sobre o cliente.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LifeBuoy, Search, X, RefreshCw, Loader2, History, MessageCircle, Mail, AlertTriangle,
  CheckCircle2, Clock, Undo2, Sparkles, UserCog, Bell, BellOff, Play, Link2, Link2Off, ExternalLink,
} from 'lucide-react';
import api from '@/services/api';
import AdminGrid from '@/components/ui/AdminGrid';
import Badge, { statusVariant } from '@/components/ui/Badge';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { ComboboxSelect } from '@/components/ui/ComboboxSelect';
import { formatUtcDateTime, formatPhone, parseUtcDate } from '@/utils/format';
import {
  ESTADO_VARIANT, TIPO_NOTA_LABEL, mensagemDoErro, linkDoErro,
} from '@/components/whatsapp/supportIssue';
import useAdminGrid from '@/utils/useAdminGrid';
import AgentModal from '@/components/whatsapp/AgentModal';
import HistoryModal from '@/components/whatsapp/HistoryModal';
import LlmCostCell, { textoLlmCost } from '@/components/whatsapp/LlmCostCell';
import LlmModelsCell, { textoLlmModels } from '@/components/whatsapp/LlmModelsCell';
import { FALLBACK_AGENTS, getResumeBlockReason } from '@/components/whatsapp/sessionHelpers';

const PER_PAGE = 20;

const EMPTY_FILTERS = {
  status: 'abertos',
  de: '',
  ate: '',
  pacote: '',
  telefone: '',
  email: '',
  parados: false,
};

const STATUS_OPTS = [
  { value: 'abertos', label: 'Em aberto (padrão)' },
  { value: 'aberto', label: 'Aberto' },
  { value: 'em_atendimento', label: 'Em atendimento' },
  { value: 'fechado', label: 'Fechado' },
  { value: 'todos', label: 'Todos' },
];

const STATUS_LABEL = {
  aberto: 'Aberto',
  em_atendimento: 'Em atendimento',
  fechado: 'Fechado',
};

const STATUS_VARIANT = { aberto: 'yellow', em_atendimento: 'blue', fechado: 'gray' };

const INP_CLS = 'w-full bg-gray-900 border border-gray-600 text-gray-300 text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500 placeholder-gray-500';

// ---------------------------------------------------------------------------
// Os textos do design §2.6. Funções puras, num lugar só: a fila e o detalhe mostram a
// MESMA frase para o mesmo dado.
// ---------------------------------------------------------------------------

export function textoCompras(ticket) {
  const status = ticket?.compras_status;
  if (status === 'ok') {
    const pacotes = pacotesDoTicket(ticket);
    return pacotes.length ? pacotes.join(', ') : 'Compra localizada';
  }
  if (status === 'nenhuma') return 'Nenhuma compra localizada';
  // 'erro', null e qualquer outra coisa: NUNCA dizer "sem compra" por uma consulta que falhou.
  return 'Não foi possível consultar as compras';
}

export function textoAcesso(ticket) {
  const valor = ticket?.acesso_entregue;
  if (valor === 1 || valor === true) return 'Acesso entregue';
  if (valor === 0 || valor === false) return 'Acesso não entregue';
  return 'Não foi possível saber';
}

export function textoResumo(ticket) {
  switch (ticket?.resumo_status) {
    case 'ok': return null;                       // os campos do resumo aparecem no lugar
    case 'teto': return 'Resumo indisponível (teto diário)';
    case 'erro': return 'Resumo indisponível (falha, nova tentativa em breve)';
    case 'desistiu': return 'Resumo indisponível (falhou 3 vezes)';
    case 'desligado': return 'Resumo indisponível (desligado)';
    default: return 'Resumo em alguns minutos';
  }
}

export function textoMotivoReembolso(ticket) {
  if (!ticket?.reembolso) return null;
  if (ticket.resumo_motivo_reembolso) return ticket.resumo_motivo_reembolso;
  switch (ticket.reembolso_motivo) {
    case 'KNOWN': return 'motivo na conversa, resumo pendente';
    case 'UNKNOWN': return 'não declarado';
    // UNDECIDED e NULL: não se conseguiu verificar. Dizer "não declarado" aqui afirmaria
    // sobre o cliente uma coisa que ninguém checou.
    default: return 'motivo não verificado';
  }
}

export function pacotesDoTicket(ticket) {
  try {
    const bruto = JSON.parse(ticket?.pacote_json || '[]');
    return (Array.isArray(bruto) ? bruto : [])
      .map((c) => c?.title || c?.TITLE || (c?.id != null ? `#${c.id}` : ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

// Coluna própria de reembolso (EARS-23), substitui o badge único que só distinguia
// solicitado/nada: agora "feito"/"contestado" (confirmados pelo provedor de pagamento,
// EARS-22/22a) prevalecem sobre "solicitado" (interceptado na conversa, EARS-7).
export function estadoReembolso(ticket) {
  if (ticket?.reembolso_confirmado === 'refunded') {
    return { texto: 'Reembolso feito', variant: statusVariant('refunded') };
  }
  if (ticket?.reembolso_confirmado === 'charged_back') {
    return { texto: 'Reembolso contestado', variant: statusVariant('charged_back') };
  }
  if (ticket?.reembolso) {
    return { texto: 'Reembolso solicitado', variant: 'yellow' };
  }
  return null;
}

// Colunas da memória na fila (EARS-26). Sem os campos, ou com `memoria_erro`, a leitura falhou:
// "falha ao ler", nunca "não triado" nem "nenhum" (EARS-30) -- afirmaria algo que ninguém leu.
function memoriaIlegivel(row) {
  return !!row?.memoria_erro || !Array.isArray(row?.problemas);
}

export function textoProblemasFila(row) {
  if (memoriaIlegivel(row)) return 'falha ao ler';
  if (!row.problemas.length) return 'nenhum';
  return row.problemas.map((p) => `#${p.id} ${p.estado}`).join(', ');
}

export function textoPendenciaFila(row) {
  if (memoriaIlegivel(row)) return 'falha ao ler';
  return row.pendencia ? 'pendente' : 'sem pendência';
}

export function textoTriagemFila(row) {
  if (memoriaIlegivel(row)) return 'falha ao ler';
  return row.ultima_triagem ? formatUtcDateTime(row.ultima_triagem) : 'não triado';
}

function labelWhatsApp(ticket) {
  return ticket?.telefone ? formatPhone(ticket.telefone) : 'WhatsApp não localizado';
}

function labelEmail(ticket) {
  return ticket?.email || 'E-mail não localizado';
}

// ---------------------------------------------------------------------------

export default function SupportTickets() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const { page, setPage, sortColumn, sortDirection, handleSort } =
    useAdminGrid({ defaultSort: 'aberto_em', defaultDir: 'desc' });
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selecionados, setSelecionados] = useState([]);
  const [confirmarLote, setConfirmarLote] = useState(false);
  const [fechandoLote, setFechandoLote] = useState(false);
  const [detalheId, setDetalheId] = useState(null);
  const [pacotes, setPacotes] = useState([]);
  const [resumoCfg, setResumoCfg] = useState(null);

  useEffect(() => {
    api.get('/admin/items?per_page=200')
      .then((res) => setPacotes((res.data?.items || []).map((i) => ({
        value: String(i.id), label: i.title || `#${i.id}`,
      }))))
      .catch(() => {});
    api.get('/admin/wpp/tickets/summary-config')
      .then((res) => setResumoCfg(res.data))
      .catch(() => {});
  }, []);

  const carregar = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(PER_PAGE),
        sort_column: sortColumn,
        sort_direction: sortDirection,
      });
      if (applied.status) params.set('status', applied.status);
      if (applied.de) params.set('de', applied.de);
      if (applied.ate) params.set('ate', applied.ate);
      if (applied.pacote) params.set('pacote', applied.pacote);
      if (applied.telefone) params.set('telefone', applied.telefone);
      if (applied.email) params.set('email', applied.email);
      if (applied.parados) params.set('parados', '1');
      const res = await api.get(`/admin/wpp/tickets?${params}`);
      setData({ items: res.data?.items || [], total: res.data?.total || 0 });
    } catch {
      setError('Erro ao carregar os chamados.');
    } finally {
      setLoading(false);
    }
  }, [page, applied, sortColumn, sortDirection]);

  useEffect(() => { carregar(); }, [carregar]);

  function aplicar(e) {
    e.preventDefault();
    setPage(1);
    setSelecionados([]);
    setApplied({ ...filters });
  }

  function limpar() {
    setFilters(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setSelecionados([]);
    setPage(1);
  }

  function alternar(id) {
    setSelecionados((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  const idsVisiveis = useMemo(() => data.items.map((t) => t.id), [data.items]);
  const todosMarcados = idsVisiveis.length > 0 && idsVisiveis.every((id) => selecionados.includes(id));

  async function fecharSelecionados() {
    setFechandoLote(true);
    setError('');
    try {
      await api.post('/admin/wpp/tickets/close-batch', { ids: selecionados });
      setSelecionados([]);
      setConfirmarLote(false);
      carregar();
    } catch {
      setError('Erro ao fechar os chamados selecionados.');
      setConfirmarLote(false);
    } finally {
      setFechandoLote(false);
    }
  }

  async function salvarResumo(mudanca) {
    const proximo = { ...resumoCfg, ...mudanca };
    setResumoCfg(proximo);
    try {
      const res = await api.post('/admin/wpp/tickets/summary-config', {
        enabled: proximo.enabled, daily_cap: proximo.daily_cap,
      });
      setResumoCfg({ enabled: res.data?.enabled, daily_cap: res.data?.daily_cap });
    } catch {
      setError('Erro ao salvar a configuração do resumo.');
    }
  }

  const columns = [
    {
      key: 'sel',
      label: '',
      className: 'px-4 py-3',
      headerRender: () => (
        <input
          type="checkbox"
          aria-label="Selecionar todos"
          checked={todosMarcados}
          onChange={() => setSelecionados(todosMarcados ? [] : idsVisiveis)}
          className="h-4 w-4 accent-violet-500"
        />
      ),
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Selecionar chamado ${row.id}`}
          checked={selecionados.includes(row.id)}
          onChange={() => alternar(row.id)}
          className="h-4 w-4 accent-violet-500"
        />
      ),
      csvValue: () => '',
    },
    {
      // O numero do chamado E o portao do detalhe: um alvo que existe em toda linha, na
      // PRIMEIRA coluna -- onde a rolagem lateral comeca, entao nunca fica fora da tela
      // (foi assim que o botao no fim da tabela sumiu, em 22/09).
      key: 'id',
      label: 'Chamado',
      sortable: true,
      className: 'px-4 py-3 whitespace-nowrap',
      cardHeader: true,
      render: (row) => (
        <button
          type="button"
          onClick={() => setDetalheId(row.id)}
          className="font-medium text-violet-400 hover:text-violet-300 hover:underline"
          title="Abrir o chamado"
        >
          #{row.id}
        </button>
      ),
      csvValue: (row) => String(row.id ?? ''),
    },
    {
      key: 'aberto_em',
      label: 'Aberto em',
      sortable: true,
      className: 'px-4 py-3 text-gray-400 whitespace-nowrap',
      render: (row) => formatUtcDateTime(row.aberto_em),
      csvValue: (row) => row.aberto_em ?? '',
    },
    {
      key: 'cliente',
      label: 'Cliente',
      sortable: true,
      className: 'px-4 py-3 text-gray-300',
      render: (row, ctx) => (
        <div className="min-w-0">
          <div className={`flex items-center gap-1.5 text-sm${ctx?.card ? ' justify-end' : ''}`}>
            <MessageCircle className="h-3.5 w-3.5 text-green-400 shrink-0" />
            {row.wa_link
              ? <a href={row.wa_link} target="_blank" rel="noreferrer" className={`text-green-400 hover:underline${ctx?.card ? '' : ' truncate'}`}>{labelWhatsApp(row)}</a>
              : <span className={row.telefone ? '' : 'text-gray-500 italic'}>{labelWhatsApp(row)}</span>}
          </div>
          <div className={`flex items-center gap-1.5 text-xs mt-0.5${ctx?.card ? ' justify-end' : ''}`}>
            <Mail className="h-3 w-3 text-gray-500 shrink-0" />
            <span className={row.email ? `text-gray-400${ctx?.card ? ' break-all' : ' truncate'}` : 'text-gray-500 italic'}>{labelEmail(row)}</span>
          </div>
        </div>
      ),
      csvValue: (row) => `${labelWhatsApp(row)} / ${labelEmail(row)}`,
    },
    {
      key: 'msg_abertura',
      label: 'O que o cliente disse',
      sortable: true,
      className: 'px-4 py-3 text-gray-300',
      // E o texto do cliente: no cartao ele ganha a linha inteira, nao a metade que sobra
      // do rotulo.
      cardBlock: true,
      render: (row, ctx) => (
        <span
          className={ctx?.card ? 'block' : 'block max-w-[320px] truncate'}
          title={row.msg_abertura || ''}
        >
          {row.msg_abertura || <span className="text-gray-500 italic">—</span>}
        </span>
      ),
      csvValue: (row) => row.msg_abertura ?? '',
    },
    {
      key: 'compras_status',
      label: 'Compras',
      sortable: true,
      className: 'px-4 py-3 text-gray-300 text-xs',
      render: (row) => (
        <span className={row.compras_status === 'ok' ? '' : 'text-gray-400'}>{textoCompras(row)}</span>
      ),
      csvValue: (row) => textoCompras(row),
    },
    {
      // Sem `sortable` (D5): o custo so existe para as linhas da pagina.
      key: 'llm_cost',
      label: 'Custo IA',
      className: 'px-4 py-3',
      render: (row) => <LlmCostCell cost={row.llm_cost} />,
      csvValue: (row) => textoLlmCost(row.llm_cost),
    },
    {
      // Sem `sortable` (D5), como o custo.
      key: 'llm_models',
      label: 'Modelos IA',
      className: 'px-4 py-3',
      render: (row) => <LlmModelsCell models={row.llm_models} />,
      csvValue: (row) => textoLlmModels(row.llm_models),
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      className: 'px-4 py-3 whitespace-nowrap',
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={STATUS_VARIANT[row.status] || 'gray'}>{STATUS_LABEL[row.status] || row.status}</Badge>
          {row.parado ? <Badge variant="red">Parado</Badge> : null}
          {row.cliente_esperando ? <Badge variant="green">Esperando</Badge> : null}
        </div>
      ),
      csvValue: (row) => STATUS_LABEL[row.status] || row.status,
    },
    {
      key: 'reembolso',
      label: 'Reembolso',
      sortable: true,
      className: 'px-4 py-3 whitespace-nowrap',
      render: (row) => {
        const estado = estadoReembolso(row);
        return estado ? <Badge variant={estado.variant}>{estado.texto}</Badge> : null;
      },
      csvValue: (row) => estadoReembolso(row)?.texto || '',
    },
    {
      // Sem `sortable`, como o custo: a fila do backend nao ordena pela memoria.
      key: 'problemas',
      label: 'Problemas',
      className: 'px-4 py-3 text-xs whitespace-nowrap',
      render: (row) => {
        if (memoriaIlegivel(row) || !row.problemas.length) {
          return <span className="text-gray-500">{textoProblemasFila(row)}</span>;
        }
        return (
          <div className="flex flex-wrap gap-1">
            {row.problemas.map((p) => (
              <Badge key={p.id} variant={ESTADO_VARIANT[p.estado] || 'gray'}>#{p.id} {p.estado}</Badge>
            ))}
          </div>
        );
      },
      csvValue: (row) => textoProblemasFila(row),
    },
    {
      key: 'pendencia',
      label: 'Pendência',
      className: 'px-4 py-3 text-xs whitespace-nowrap',
      render: (row) => (row.pendencia && !memoriaIlegivel(row)
        ? <Badge variant="yellow">pendente</Badge>
        : <span className="text-gray-500">{textoPendenciaFila(row)}</span>),
      csvValue: (row) => textoPendenciaFila(row),
    },
    {
      key: 'ultima_triagem',
      label: 'Última triagem',
      className: 'px-4 py-3 text-xs text-gray-400 whitespace-nowrap',
      render: (row) => textoTriagemFila(row),
      csvValue: (row) => textoTriagemFila(row),
    },
    {
      key: 'agente_atual',
      label: 'Agora com',
      sortable: true,
      className: 'px-4 py-3 text-gray-400 text-xs whitespace-nowrap',
      render: (row) => row.agente_atual || 'Roteamento automático',
      csvValue: (row) => row.agente_atual || 'Roteamento automático',
    },
  ];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white flex items-center gap-2">
            <LifeBuoy className="h-5 w-5 text-amber-400" />
            Chamados de suporte
          </h1>
          <p className="text-sm text-gray-400 mt-1">
            Quem pediu atendimento humano. O chamado sobrevive à volta da conversa para o bot
            e só fecha por aqui.
          </p>
        </div>
        {resumoCfg && (
          <div className="flex items-center gap-3 bg-gray-800/60 border border-gray-700 rounded-xl px-4 py-2.5">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <label className="inline-flex items-center gap-2 text-xs text-gray-300">
              <input
                type="checkbox"
                aria-label="Resumo automático"
                checked={!!resumoCfg.enabled}
                onChange={(e) => salvarResumo({ enabled: e.target.checked })}
                className="h-4 w-4 accent-violet-500"
              />
              Resumo automático
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-gray-400">
              Teto/dia
              <input
                type="number"
                min="0"
                aria-label="Teto diário do resumo"
                value={resumoCfg.daily_cap ?? 25}
                onChange={(e) => setResumoCfg({ ...resumoCfg, daily_cap: Number(e.target.value) })}
                onBlur={(e) => salvarResumo({ daily_cap: Number(e.target.value) })}
                className="w-16 bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1"
              />
            </label>
          </div>
        )}
      </div>

      <form onSubmit={aplicar} className="bg-gray-800/60 border border-gray-700 rounded-xl p-4 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Status</span>
            <select
              value={filters.status}
              aria-label="Status"
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
              className={INP_CLS}
            >
              {STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Telefone</span>
            <input
              type="text"
              aria-label="Telefone"
              placeholder="5511999999999 ou número"
              value={filters.telefone}
              onChange={(e) => setFilters((f) => ({ ...f, telefone: e.target.value }))}
              className={INP_CLS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">E-mail</span>
            <input
              type="text"
              aria-label="E-mail"
              placeholder="cliente@email.com"
              value={filters.email}
              onChange={(e) => setFilters((f) => ({ ...f, email: e.target.value }))}
              className={INP_CLS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Pacote comprado</span>
            <ComboboxSelect
              options={pacotes}
              value={filters.pacote}
              onChange={(v) => setFilters((f) => ({ ...f, pacote: v ? String(v) : '' }))}
              placeholder="Todos os pacotes"
              inputClassName={INP_CLS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">De</span>
            <input
              type="date"
              aria-label="De"
              value={filters.de}
              onChange={(e) => setFilters((f) => ({ ...f, de: e.target.value }))}
              className={INP_CLS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Até</span>
            <input
              type="date"
              aria-label="Até"
              value={filters.ate}
              onChange={(e) => setFilters((f) => ({ ...f, ate: e.target.value }))}
              className={INP_CLS}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white text-sm rounded-lg transition-colors">
            <Search className="h-4 w-4" /> Buscar
          </button>
          <button type="button" onClick={limpar} className="inline-flex items-center gap-1.5 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm rounded-lg transition-colors">
            <X className="h-4 w-4" /> Limpar
          </button>
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-900/60 border border-gray-700 text-xs text-gray-400">
            <input
              type="checkbox"
              aria-label="Só os parados"
              checked={filters.parados}
              onChange={(e) => setFilters((f) => ({ ...f, parados: e.target.checked }))}
              className="h-4 w-4 accent-violet-500"
            />
            Só os parados (48 h sem o cliente)
          </label>
          {selecionados.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmarLote(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-red-600/80 hover:bg-red-600 text-white text-sm rounded-lg transition-colors"
            >
              <CheckCircle2 className="h-4 w-4" /> Fechar selecionados ({selecionados.length})
            </button>
          )}
        </div>
      </form>

      <AdminGrid
        columns={columns}
        data={data}
        loading={loading}
        error={error}
        emptyMessage="Nenhum chamado encontrado."
        page={page}
        perPage={PER_PAGE}
        onPageChange={setPage}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={handleSort}
        totalLabel="chamado"
        title="Chamados de suporte"
        mobileCards
      />

      {confirmarLote && (
        <ConfirmModal
          title="Fechar chamados"
          message={`Fechar ${selecionados.length} chamado(s)? Cada um fica registrado com o seu e-mail e a data.`}
          confirmLabel="Fechar"
          destructive
          loading={fechandoLote}
          onCancel={() => setConfirmarLote(false)}
          onConfirm={fecharSelecionados}
        />
      )}

      {detalheId && (
        <TicketDetail
          ticketId={detalheId}
          onClose={() => setDetalheId(null)}
          onChanged={carregar}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------------

export function TicketDetail({ ticketId, onClose, onChanged }) {
  const [ticket, setTicket] = useState(null);
  const [eventos, setEventos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [agents, setAgents] = useState(FALLBACK_AGENTS);
  const [verConversa, setVerConversa] = useState(false);
  const [trocarAgente, setTrocarAgente] = useState(false);
  // Memoria do chamado (porta 4): uma TERCEIRA leitura, fora do Promise.all da ficha. Se ela
  // falha, a ficha e os eventos continuam na tela e so as secoes novas dizem "falha ao ler".
  const [memoria, setMemoria] = useState({ estado: 'carregando', dados: null });
  const [erroMemoria, setErroMemoria] = useState('');
  const [okMemoria, setOkMemoria] = useState('');
  const [textoNota, setTextoNota] = useState('');
  const [problemaParaLigar, setProblemaParaLigar] = useState('');

  const carregarMemoria = useCallback(async () => {
    try {
      const res = await api.get(`/admin/wpp/tickets/${ticketId}/memoria`);
      setMemoria({ estado: 'ok', dados: res.data || {} });
    } catch {
      setMemoria({ estado: 'erro', dados: null });
    }
  }, [ticketId]);

  useEffect(() => { carregarMemoria(); }, [carregarMemoria]);

  useEffect(() => {
    api.get('/admin/wpp/agents')
      .then((res) => {
        const opcoes = res.data?.agents || [];
        if (opcoes.length) setAgents(opcoes);
      })
      .catch(() => {});
  }, []);

  const carregar = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [det, evs] = await Promise.all([
        api.get(`/admin/wpp/tickets/${ticketId}`),
        api.get(`/admin/wpp/tickets/${ticketId}/events`),
      ]);
      setTicket(det.data);
      setEventos(evs.data?.items || []);
    } catch {
      setError('Erro ao carregar o chamado.');
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => { carregar(); }, [carregar]);

  async function mudarStatus(novo) {
    setOcupado(novo);
    setAviso('');
    try {
      await api.post(`/admin/wpp/tickets/${ticketId}/status`, { status: novo });
      await carregar();
      onChanged?.();
    } catch (err) {
      const corpo = err.response?.data || {};
      if (corpo.erro === 'conflito') {
        setAviso(`Este cliente já tem o chamado #${corpo.aberto_id} aberto — feche-o antes de reabrir este.`);
      } else if (corpo.erro === 'status_mudou') {
        setAviso('Alguém mudou o status enquanto esta tela estava aberta. Recarregue o chamado.');
      } else {
        setAviso('Não foi possível mudar o status.');
      }
    } finally {
      setOcupado('');
    }
  }

  async function atualizarDados() {
    setOcupado('refresh');
    setAviso('');
    try {
      const res = await api.post(`/admin/wpp/tickets/${ticketId}/refresh`);
      setTicket(res.data);
      onChanged?.();
    } catch {
      setAviso('Não foi possível atualizar os dados agora. O que está na tela continua valendo.');
    } finally {
      setOcupado('');
    }
  }

  async function alternarNaoTocar() {
    const proximo = !ticket.nao_tocar;
    setOcupado('nao_tocar');
    setAviso('');
    setSucesso('');
    try {
      // Mesma rota da tela de sessoes (EARS-16): nenhum caminho de escrita proprio. O
      // `ticket_id` diz onde auditar -- neste chamado, mesmo fechado (EARS-16a).
      const res = await api.patch(`/admin/wpp/sessions/${encodeURIComponent(ticket.lid)}/dont-touch`, {
        active: proximo, ticket_id: ticket.id,
      });
      setTicket((t) => ({ ...t, nao_tocar: proximo }));
      if (res.data && res.data.auditoria === false) {
        setAviso('A flag mudou, mas o registro nao entrou no historico deste chamado.');
      } else {
        await carregarEventos();
      }
    } catch {
      setAviso('Nao foi possivel mudar a flag "nao tocar".');
    } finally {
      setOcupado('');
    }
  }

  async function retomarIA() {
    if (!ticket?.lid || ocupado) return;
    if (getResumeBlockReason({ dontTouch: ticket.nao_tocar === true, currentAgent: ticket.agente_atual })) {
      return;
    }
    setOcupado('retomar_ia');
    setAviso('');
    setSucesso('');
    try {
      const res = await api.post(`/admin/wpp/sessions/${encodeURIComponent(ticket.lid)}/resume`, {
        ticket_id: ticket.id,
      });
      const nextAgent = res.data?.current_agent;
      if (nextAgent !== undefined) {
        setTicket((t) => ({ ...t, agente_atual: nextAgent }));
      }
      if (res.data && res.data.auditoria === false) {
        setAviso('A IA retomou a conversa, mas o registro nao entrou no historico deste chamado.');
      } else {
        setSucesso('IA retomou a conversa e enviou a resposta ao cliente.');
        await carregarEventos();
      }
      onChanged?.();
    } catch (err) {
      setAviso(err.response?.data?.error || 'Não foi possível retomar a conversa com a IA.');
    } finally {
      setOcupado('');
    }
  }

  async function carregarEventos() {
    try {
      const evs = await api.get(`/admin/wpp/tickets/${ticketId}/events`);
      setEventos(evs.data?.items || []);
    } catch {
      /* o historico continua mostrando o que ja estava */
    }
  }

  // Toda escrita da memoria passa aqui: em falha, a mensagem do contrato aparece e o texto
  // digitado FICA (EARS-31) -- quem limpa o campo e so o chamador, depois do `true`.
  async function gravarMemoria(chave, chamada, depois) {
    setOcupado(chave);
    setErroMemoria('');
    setOkMemoria('');
    try {
      const res = await chamada();
      depois?.(res?.data || {});
      await Promise.all([carregarMemoria(), carregarEventos()]);
      onChanged?.();
      return true;
    } catch (err) {
      setErroMemoria(mensagemDoErro(err));
      return false;
    } finally {
      setOcupado('');
    }
  }

  async function gravarNota(tipo) {
    if (!textoNota.trim() || ocupado) return;
    const ok = await gravarMemoria(`nota_${tipo}`,
      () => api.post(`/admin/wpp/tickets/${ticketId}/notes`, { tipo, texto: textoNota }));
    if (ok) setTextoNota('');
  }

  function concluirPendencia() {
    if (ocupado) return;
    gravarMemoria('concluir', () => api.post(`/admin/wpp/tickets/${ticketId}/pendencia/concluir`));
  }

  async function ligarProblema() {
    if (ocupado) return;
    const id = problemaParaLigar.trim().replace(/^#/, '');
    if (!/^\d+$/.test(id)) {
      setErroMemoria('Digite o número do problema (ex.: 12).');
      return;
    }
    const ok = await gravarMemoria('ligar',
      () => api.post(`/admin/wpp/issues/${id}/tickets`, { ticket_id: Number(ticketId) }),
      (r) => {
        if (r.redirecionado_de) {
          setOkMemoria(`O problema #${r.redirecionado_de} foi encerrado como duplicado: o chamado foi ligado ao #${r.issue_id}.`);
        } else if (r.mudou === false) {
          setOkMemoria(`O chamado já estava ligado ao problema #${r.issue_id ?? id}.`);
        }
      });
    if (ok) setProblemaParaLigar('');
  }

  function desligarProblema(issueId) {
    if (ocupado) return;
    gravarMemoria(`desligar_${issueId}`,
      () => api.delete(`/admin/wpp/issues/${issueId}/tickets/${ticketId}`));
  }

  // EARS-23: eventos e notas numa linha so, do mais novo ao mais antigo. Os eventos chegam do
  // mais antigo ao mais novo (`support_ticket.eventos` ordena por id); a ordem aqui e a da data,
  // e no empate o id maior (mais novo) primeiro.
  const linhaDoTempo = useMemo(() => {
    const notas = memoria.estado === 'ok' ? (memoria.dados?.notas || []) : [];
    const itens = [
      ...eventos.map((e) => ({ chave: `e${e.id}`, tipo: 'evento', em: e.criado_em, dado: e })),
      ...notas.map((n) => ({ chave: `n${n.id}`, tipo: 'nota', em: n.criado_em, dado: n })),
    ];
    const instante = (item) => parseUtcDate(item.em)?.getTime() ?? 0;
    return itens.sort((a, b) => (instante(b) - instante(a))
      || (a.tipo === b.tipo ? (b.dado.id || 0) - (a.dado.id || 0) : 0));
  }, [eventos, memoria]);

  const resumoIndisponivel = ticket ? textoResumo(ticket) : null;
  const motivo = ticket ? textoMotivoReembolso(ticket) : null;
  const reembolsoTicket = ticket ? estadoReembolso(ticket) : null;
  const resumeBlockReason = ticket ? getResumeBlockReason({
    dontTouch: ticket.nao_tocar === true,
    currentAgent: ticket.agente_atual,
  }) : null;
  const sessao = ticket ? {
    lid: ticket.lid, current_agent: ticket.agente_atual, whatsapp_phone: ticket.telefone,
    llm_models: ticket.llm_models,
  } : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="w-full max-w-3xl max-h-[90vh] bg-gray-800 rounded-xl shadow-2xl border border-gray-700 flex flex-col">
        <div className="px-5 py-4 border-b border-gray-700 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-amber-400" />
              Chamado #{ticketId}
            </h2>
            {ticket && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <Badge variant={STATUS_VARIANT[ticket.status] || 'gray'}>
                  {STATUS_LABEL[ticket.status] || ticket.status}
                </Badge>
                <span>aberto em {formatUtcDateTime(ticket.aberto_em)}</span>
                {ticket.parado ? <Badge variant="red">Parado</Badge> : null}
                {reembolsoTicket ? <Badge variant={reembolsoTicket.variant}>{reembolsoTicket.texto}</Badge> : null}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} title="Fechar" className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-700 hover:text-white transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading && (
            <div className="py-12 flex items-center justify-center text-sm text-gray-400 gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando chamado...
            </div>
          )}
          {!loading && error && <div className="py-12 text-center text-sm text-red-400">{error}</div>}

          {!loading && !error && ticket && (
            <>
              {aviso && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {aviso}
                </div>
              )}
              {sucesso && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> {sucesso}
                </div>
              )}

              <Secao titulo="Quem é">
                <Linha rotulo="WhatsApp">
                  {ticket.wa_link
                    ? <a href={ticket.wa_link} target="_blank" rel="noreferrer" className="text-green-400 hover:underline">{labelWhatsApp(ticket)}</a>
                    : <span className={ticket.telefone ? 'text-gray-300' : 'text-gray-500 italic'}>{labelWhatsApp(ticket)}</span>}
                </Linha>
                <Linha rotulo="E-mail">
                  <span className={ticket.email ? 'text-gray-300' : 'text-gray-500 italic'}>{labelEmail(ticket)}</span>
                </Linha>
                <Linha rotulo="Agora com">{ticket.agente_atual || 'Roteamento automático'}</Linha>
                <Linha rotulo="Atendido por"><LlmModelsCell models={ticket.llm_models} /></Linha>
                <Linha rotulo="Não tocar">
                  {ticket.nao_tocar === true ? 'Ligado'
                    : ticket.nao_tocar === false ? 'Desligado'
                      : 'Não foi possível saber'}
                </Linha>
              </Secao>

              <Secao titulo="Compras">
                <Linha rotulo="Situação">{textoCompras(ticket)}</Linha>
                {ticket.compras_busca && (
                  <Linha rotulo="Procurado por">{ticket.compras_busca}</Linha>
                )}
                <Linha rotulo="Acesso">{textoAcesso(ticket)}</Linha>
                <Linha rotulo="Custo IA"><LlmCostCell cost={ticket.llm_cost} /></Linha>
              </Secao>

              <Secao titulo="O que o cliente disse">
                <p className="text-sm text-gray-300 whitespace-pre-wrap break-words">
                  {ticket.msg_abertura || <span className="text-gray-500 italic">Mensagem de abertura não localizada</span>}
                </p>
              </Secao>

              <Secao titulo="Resumo">
                {resumoIndisponivel
                  ? <p className="text-sm text-gray-500">{resumoIndisponivel}</p>
                  : (
                    <>
                      <Linha rotulo="Problema">{ticket.resumo_problema || '—'}</Linha>
                      <Linha rotulo="Onde">{ticket.resumo_onde || '—'}</Linha>
                    </>
                  )}
                {motivo && <Linha rotulo="Motivo do reembolso">{motivo}</Linha>}
              </Secao>

              {ticket.consultas_erro && (
                <Secao titulo="Consultas ao dono">
                  <p className="text-sm text-gray-500">Não foi possível consultar as pendências.</p>
                </Secao>
              )}
              {!ticket.consultas_erro && (ticket.consultas || []).length > 0 && (
                <Secao titulo="Consultas ao dono pendentes">
                  <ul className="space-y-1.5">
                    {ticket.consultas.map((c) => (
                      <li key={c.id} className="text-sm text-gray-300">
                        <span className="text-gray-500 text-xs mr-2">#{c.id}</span>{c.question}
                      </li>
                    ))}
                  </ul>
                </Secao>
              )}

              {erroMemoria && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {erroMemoria}
                </div>
              )}
              {okMemoria && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> {okMemoria}
                </div>
              )}

              <Secao titulo="Pendência">
                <EstadoDaMemoria memoria={memoria}>
                  {(dados) => (dados.pendencia ? (
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm text-amber-200 whitespace-pre-wrap break-words">{dados.pendencia.texto}</p>
                        <p className="text-[11px] text-gray-500">
                          por {dados.pendencia.autor} em {formatUtcDateTime(dados.pendencia.criado_em)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={concluirPendencia}
                        disabled={!!ocupado}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors disabled:opacity-60"
                      >
                        {ocupado === 'concluir' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        Concluir pendência
                      </button>
                    </div>
                  ) : <p className="text-sm text-gray-500">sem pendência</p>)}
                </EstadoDaMemoria>
              </Secao>

              <Secao titulo="Problemas">
                <EstadoDaMemoria memoria={memoria}>
                  {(dados) => (
                    <>
                      {(dados.problemas || []).length === 0
                        ? <p className="text-sm text-gray-500">nenhum problema ligado</p>
                        : (
                          <ul className="space-y-2">
                            {dados.problemas.map((p) => (
                              <li key={p.id} className="rounded-lg border border-gray-700/60 px-3 py-2">
                                <div className="flex flex-wrap items-center gap-2 text-sm">
                                  <span className="text-gray-500">#{p.id}</span>
                                  <span className="text-gray-200">{p.titulo}</span>
                                  <Badge variant={ESTADO_VARIANT[p.estado] || 'gray'}>{p.estado}</Badge>
                                  <span className="text-xs text-gray-400">prioridade {p.prioridade}</span>
                                  <button
                                    type="button"
                                    aria-label={`Desligar o problema #${p.id}`}
                                    onClick={() => desligarProblema(p.id)}
                                    disabled={!!ocupado}
                                    className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-[11px] transition-colors disabled:opacity-60"
                                  >
                                    {ocupado === `desligar_${p.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2Off className="h-3 w-3" />}
                                    Desligar
                                  </button>
                                </div>
                                <p className="mt-1 text-xs text-gray-300 whitespace-pre-wrap break-words">
                                  {p.orientacao?.texto
                                    ? <>Orientação: {p.orientacao.texto} <span className="text-gray-500">(por {p.orientacao.autor} em {formatUtcDateTime(p.orientacao.criado_em)})</span></>
                                    : <span className="text-gray-500">sem orientação</span>}
                                </p>
                                {(p.bugs || []).length > 0 && (
                                  <p className="mt-0.5 text-[11px] text-gray-500 break-all">
                                    {p.bugs.map((b) => `${b.projeto}:${b.bug_ref}`).join(' · ')}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        <input
                          type="text"
                          aria-label="Número do problema"
                          placeholder="nº do problema"
                          value={problemaParaLigar}
                          onChange={(e) => setProblemaParaLigar(e.target.value)}
                          className="w-36 bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                        />
                        <button
                          type="button"
                          onClick={ligarProblema}
                          disabled={!!ocupado || !problemaParaLigar.trim()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors disabled:opacity-60"
                        >
                          {ocupado === 'ligar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                          Ligar ao problema
                        </button>
                      </div>
                    </>
                  )}
                </EstadoDaMemoria>
              </Secao>

              <Secao titulo="Linha do tempo">
                <ul className="space-y-1.5">
                  {linhaDoTempo.map((item) => (item.tipo === 'nota'
                    ? <ItemNota key={item.chave} nota={item.dado} />
                    : <ItemEvento key={item.chave} evento={item.dado} />))}
                  {eventos.length === 0 && <li className="text-xs text-gray-500">Sem eventos.</li>}
                  {memoria.estado === 'ok' && (memoria.dados?.notas || []).length === 0 && (
                    <li className="text-xs text-gray-500">nenhuma nota</li>
                  )}
                  {memoria.estado === 'erro' && (
                    <li className="text-xs text-red-400">Notas: falha ao ler. Os eventos acima continuam valendo.</li>
                  )}
                </ul>
                <div className="pt-2 space-y-2">
                  <textarea
                    aria-label="Nova nota"
                    placeholder="Nota sobre o chamado (correção é uma nota nova: nota não se edita)"
                    rows={2}
                    value={textoNota}
                    onChange={(e) => setTextoNota(e.target.value)}
                    className={INP_CLS}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => gravarNota('nota')}
                      disabled={!!ocupado || !textoNota.trim()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs transition-colors disabled:opacity-60"
                    >
                      {ocupado === 'nota_nota' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      Gravar nota
                    </button>
                    <button
                      type="button"
                      onClick={() => gravarNota('pendencia')}
                      disabled={!!ocupado || !textoNota.trim()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors disabled:opacity-60"
                    >
                      {ocupado === 'nota_pendencia' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      Gravar como pendência
                    </button>
                  </div>
                </div>
              </Secao>

              <Secao titulo="Chamados anteriores">
                <EstadoDaMemoria memoria={memoria}>
                  {(dados) => <ChamadosAnteriores dados={dados} />}
                </EstadoDaMemoria>
              </Secao>

              <Secao titulo="Telemetria da conta">
                <EstadoDaMemoria memoria={memoria}>
                  {(dados) => <TelemetriaDaConta telemetria={dados.telemetria} />}
                </EstadoDaMemoria>
              </Secao>
            </>
          )}
        </div>

        {!loading && !error && ticket && (
          <div className="px-5 py-3 border-t border-gray-700 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={atualizarDados}
              disabled={!!ocupado}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors disabled:opacity-60"
            >
              {ocupado === 'refresh' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Atualizar dados
            </button>
            <button
              type="button"
              onClick={() => setVerConversa(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors"
            >
              <History className="h-3.5 w-3.5" /> Ver conversa
            </button>
            <button
              type="button"
              onClick={() => setTrocarAgente(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors"
            >
              <UserCog className="h-3.5 w-3.5" /> Trocar agente
            </button>
            <button
              type="button"
              onClick={retomarIA}
              disabled={!!ocupado || !!resumeBlockReason}
              title={resumeBlockReason || 'Forçar a IA a retomar a conversa continuando de onde o humano parou'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {ocupado === 'retomar_ia' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {ocupado === 'retomar_ia' ? 'Retomando...' : 'Retomar IA'}
            </button>
            <button
              type="button"
              onClick={alternarNaoTocar}
              disabled={!!ocupado}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition-colors disabled:opacity-60 ${
                ticket.nao_tocar === true ? 'bg-red-600/80 hover:bg-red-600 text-white' : 'bg-gray-700 hover:bg-gray-600 text-gray-300'
              }`}
            >
              {ocupado === 'nao_tocar'
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : ticket.nao_tocar === true ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
              {ticket.nao_tocar === true ? 'Nao tocar: ligado' : 'Nao tocar'}
            </button>
            <span className="text-[11px] text-gray-500">
              retrato de {formatUtcDateTime(ticket.enriquecido_em)}
            </span>
            <div className="ml-auto flex flex-wrap gap-2">
              {ticket.status !== 'em_atendimento' && ticket.status !== 'fechado' && (
                <BotaoStatus onClick={() => mudarStatus('em_atendimento')} ocupado={ocupado === 'em_atendimento'} icone={Clock}>
                  Em atendimento
                </BotaoStatus>
              )}
              {ticket.status === 'fechado' ? (
                <BotaoStatus onClick={() => mudarStatus('aberto')} ocupado={ocupado === 'aberto'} icone={Undo2}>
                  Reabrir
                </BotaoStatus>
              ) : (
                <BotaoStatus onClick={() => mudarStatus('fechado')} ocupado={ocupado === 'fechado'} icone={CheckCircle2} destaque>
                  Fechar chamado
                </BotaoStatus>
              )}
            </div>
          </div>
        )}
      </div>

      {verConversa && sessao && (
        <HistoryModal
          session={sessao}
          agents={agents}
          anonymizeExport
          onClose={() => setVerConversa(false)}
        />
      )}
      {trocarAgente && sessao && (
        <AgentModal
          session={sessao}
          agents={agents}
          ticketId={ticket.id}
          onClose={() => setTrocarAgente(false)}
          onSaved={(_lid, agente) => {
            setTicket((t) => ({ ...t, agente_atual: agente }));
            carregarEventos();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

function BotaoStatus({ onClick, ocupado, icone: Icone, destaque, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={ocupado}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-60 ${
        destaque ? 'bg-violet-600 hover:bg-violet-500 text-white' : 'bg-gray-700 hover:bg-gray-600 text-gray-300'
      }`}
    >
      {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icone className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Memoria do chamado (2026-12-07-problema-conhecido-e-historico-do-chamado)
// ---------------------------------------------------------------------------

/** Cada secao da memoria passa por aqui: carregando, falha (EARS-30: nunca a secao vazia que
 * pareceria "nenhum problema") ou o conteudo. */
function EstadoDaMemoria({ memoria, children }) {
  if (memoria.estado === 'carregando') {
    return <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando...</p>;
  }
  if (memoria.estado === 'erro') {
    return <p className="text-sm text-red-400">Falha ao ler a memória do chamado.</p>;
  }
  return children(memoria.dados || {});
}

function ItemEvento({ evento: e }) {
  return (
    <li className="text-xs text-gray-400 flex flex-wrap gap-x-2">
      <span className="text-gray-500">{formatUtcDateTime(e.criado_em)}</span>
      <span className="text-gray-200">{e.tipo}</span>
      {e.de || e.para ? <span>{e.de || '—'} → {e.para || '—'}</span> : null}
      {e.motivo ? <span className="text-gray-300">{e.motivo}</span> : null}
      <span className="text-gray-500">por {e.autor}</span>
    </li>
  );
}

function ItemNota({ nota: n }) {
  const concluida = n.tipo === 'pendencia' && !n.texto;
  return (
    <li className="text-xs text-gray-400 rounded-md bg-gray-800/60 px-2 py-1.5">
      <div className="flex flex-wrap gap-x-2">
        <span className="text-gray-500">{formatUtcDateTime(n.criado_em)}</span>
        <Badge variant={n.tipo === 'pendencia' ? 'yellow' : n.tipo === 'triagem' ? 'blue' : 'gray'}>
          {TIPO_NOTA_LABEL[n.tipo] || n.tipo}
        </Badge>
        <span className="text-gray-500">por {n.autor}</span>
      </div>
      <p className="mt-0.5 text-sm text-gray-300 whitespace-pre-wrap break-words">
        {concluida ? <span className="text-gray-500 italic">pendência concluída</span> : n.texto}
      </p>
      {n.ref ? <p className="text-[11px] text-gray-500 break-all">ref: {n.ref}</p> : null}
    </li>
  );
}

function ChamadosAnteriores({ dados }) {
  const anteriores = dados.anteriores || [];
  if (!anteriores.length) return <p className="text-sm text-gray-500">nenhum chamado anterior deste cliente</p>;
  return (
    <div className="space-y-2">
      {anteriores.map((a) => (
        <div key={a.id} className="rounded-lg border border-gray-700/60 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-gray-200">Chamado #{a.id}</span>
            <Badge variant={STATUS_VARIANT[a.status] || 'gray'}>{STATUS_LABEL[a.status] || a.status}</Badge>
            <span className="text-xs text-gray-500">aberto em {formatUtcDateTime(a.aberto_em)}</span>
          </div>
          <p className="mt-1 text-xs text-gray-400">
            {(a.problemas || []).length
              ? a.problemas.map((p) => `#${p.id} ${p.titulo} (${p.estado})`).join(' · ')
              : 'nenhum problema ligado'}
          </p>
          <p className="text-xs text-gray-400">
            {a.pendencia ? <>Pendência: <span className="text-amber-200">{a.pendencia.texto}</span></> : 'sem pendência'}
          </p>
          <ul className="mt-1 space-y-1">
            {(a.notas || []).map((n) => <ItemNota key={n.id} nota={n} />)}
            {(a.notas || []).length === 0 && <li className="text-xs text-gray-500">nenhuma nota</li>}
          </ul>
        </div>
      ))}
      {dados.anteriores_truncado && (
        <p className="text-[11px] text-gray-500">Mostrando os 10 chamados anteriores mais recentes; há outros mais antigos.</p>
      )}
    </div>
  );
}

/** EARS-38 a 41: os quatro estados da secao tem cada um a sua frase. */
export function TelemetriaDaConta({ telemetria }) {
  const status = telemetria?.status;
  if (status === 'sem_conta' || status === 'nao_identificada') {
    return (
      <p className="text-sm text-gray-500">
        telemetria indisponível para este cliente ({telemetria.motivo || (status === 'sem_conta' ? 'sem conta' : 'não identificada')})
      </p>
    );
  }
  if (status !== 'erros' && status !== 'sem_erros') {
    return <p className="text-sm text-red-400">falha ao ler a telemetria</p>;
  }
  const itens = telemetria.itens || [];
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-gray-500">
        conta {telemetria.conta}, desde {formatUtcDateTime(telemetria.desde)}
      </p>
      {itens.length === 0
        ? <p className="text-sm text-gray-400">nenhum erro da conta neste período</p>
        : (
          <ul className="space-y-1">
            {itens.map((e) => (
              <li key={e.id} className="text-xs text-gray-400 flex flex-wrap gap-x-2">
                <span className="text-gray-500">{formatUtcDateTime(e.time)}</span>
                <span className="text-gray-300">{e.project || '—'}</span>
                <span>{e.versao ? `versão ${e.versao}` : 'versão desconhecida'}</span>
                <span className="text-gray-200 break-words">{e.mensagem}</span>
                <a
                  href={linkDoErro(telemetria.conta, e.time)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Abrir o erro ${e.id} na tela de erros`}
                  className="inline-flex items-center gap-1 text-violet-400 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" /> ver erro
                </a>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function Secao({ titulo, children }) {
  return (
    <section className="bg-gray-900/40 border border-gray-700/60 rounded-lg px-4 py-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">{titulo}</h3>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function Linha({ rotulo, children }) {
  return (
    <div className="flex flex-wrap gap-x-2 text-sm">
      <span className="text-gray-500 min-w-[130px]">{rotulo}</span>
      <span className="text-gray-300 break-words">{children}</span>
    </div>
  );
}
