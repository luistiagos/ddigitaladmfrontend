/**
 * Problemas conhecidos — o defeito que vários chamados compartilham, com os bugs que o
 * explicam, a orientação ao operador e o estado (aberto, corrigido, encerrado).
 *
 * A ORDEM da lista e a PRIORIDADE vêm prontas do backend (`support_issue.chave_de_ordem` e
 * `prioridade`, EARS-21/22): a tela não reordena nem recalcula. Os vocabulários (classes,
 * estados, motivos, projetos) vêm de `/admin/wpp/issues/vocabulario`: a tela não guarda cópia.
 *
 * Spec: docs/modules/chatbot-whatsapp/changes/2026-12-07-problema-conhecido-e-historico-do-chamado/
 *
 * Origem (produto ou agente, change 2026-12-10-origem-do-problema-conhecido): a coluna da lista,
 * o seletor do criar e a troca no detalhe. As opções vêm de `vocab.origens` ({tipo: [nomes]});
 * sem ele (backend antigo), o seletor some e a coluna mostra "—". A origem não entra na ordem.
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Bug, X, Loader2, AlertTriangle, Plus, Link2, Link2Off, RefreshCw,
} from 'lucide-react';
import api from '@/services/api';
import Badge from '@/components/ui/Badge';
import { formatUtcDateTime } from '@/utils/format';
import { ESTADO_VARIANT, mensagemDoErro } from '@/components/whatsapp/supportIssue';

const INP_CLS = 'w-full bg-gray-900 border border-gray-600 text-gray-300 text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500 placeholder-gray-500';
const BTN_CLS = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs transition-colors disabled:opacity-60';
const BTN_PRIMARIO = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs transition-colors disabled:opacity-60';

const STATUS_CHAMADO = { aberto: 'Aberto', em_atendimento: 'Em atendimento', fechado: 'Fechado' };

const SEPARADOR_ORIGEM = '|';

/** O valor do seletor de origem (`<tipo>|<nome>`) de volta no par do contrato. */
function parDaOrigem(valor) {
  const i = valor.indexOf(SEPARADOR_ORIGEM);
  return i < 0 ? null : { origem_tipo: valor.slice(0, i), origem: valor.slice(i + 1) };
}

function temOrigens(vocab) {
  return !!vocab?.origens && Object.keys(vocab.origens).length > 0;
}

/** A origem como a lista e o detalhe a mostram: tipo e nome, ou "—". */
function Origem({ tipo, nome }) {
  if (!tipo || !nome) return <span className="text-gray-500">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge variant={tipo === 'agente' ? 'blue' : 'gray'}>{tipo}</Badge>
      <span>{nome}</span>
    </span>
  );
}

/** Um seletor só, com um grupo por tipo, na ordem do vocabulário. */
function SeletorDeOrigem({ vocab, value, onChange, ariaLabel, vazio, className }) {
  return (
    <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">{vazio}</option>
      {Object.entries(vocab.origens || {}).map(([tipo, nomes]) => (
        <optgroup key={tipo} label={tipo}>
          {(nomes || []).map((n) => (
            <option key={`${tipo}${SEPARADOR_ORIGEM}${n}`} value={`${tipo}${SEPARADOR_ORIGEM}${n}`}>{n}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function numeroOuTexto(valor) {
  const t = String(valor ?? '').trim().replace(/^#/, '');
  return /^\d+$/.test(t) ? Number(t) : t;
}

export default function SupportIssues() {
  const [vocab, setVocab] = useState({ estado: 'carregando', dados: null });
  const [filtro, setFiltro] = useState('aberto');
  const [lista, setLista] = useState({ estado: 'carregando', items: [], truncado: false });
  const [detalheId, setDetalheId] = useState(null);
  const [novo, setNovo] = useState({ titulo: '', classe: '', origem: '' });
  const [erroNovo, setErroNovo] = useState('');
  const [criando, setCriando] = useState(false);

  useEffect(() => {
    api.get('/admin/wpp/issues/vocabulario')
      .then((res) => setVocab({ estado: 'ok', dados: res.data || {} }))
      .catch(() => setVocab({ estado: 'erro', dados: null }));
  }, []);

  const carregar = useCallback(async () => {
    setLista((l) => ({ ...l, estado: 'carregando' }));
    try {
      const res = await api.get(`/admin/wpp/issues?estado=${encodeURIComponent(filtro)}`);
      setLista({ estado: 'ok', items: res.data?.items || [], truncado: !!res.data?.truncado });
    } catch {
      // EARS-30: a falha e dita, nunca uma lista vazia que pareca "nenhum problema".
      setLista({ estado: 'erro', items: [], truncado: false });
    }
  }, [filtro]);

  useEffect(() => { carregar(); }, [carregar]);

  async function criar(e) {
    e.preventDefault();
    if (criando || !novo.titulo.trim() || !novo.classe) return;
    setCriando(true);
    setErroNovo('');
    try {
      // Sem origem escolhida, o corpo não a leva: o problema nasce sem origem (EARS-2).
      const res = await api.post('/admin/wpp/issues', {
        titulo: novo.titulo, classe: novo.classe, ...(parDaOrigem(novo.origem) || {}),
      });
      setNovo({ titulo: '', classe: '', origem: '' });
      await carregar();
      if (res.data?.id) setDetalheId(res.data.id);
    } catch (err) {
      setErroNovo(mensagemDoErro(err));
    } finally {
      setCriando(false);
    }
  }

  const estados = vocab.dados?.estados || [];
  const opcoesFiltro = vocab.estado === 'ok' ? [...estados, 'todos'] : [filtro];

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-white flex items-center gap-2">
          <Bug className="h-5 w-5 text-amber-400" />
          Problemas conhecidos
        </h1>
        <p className="text-sm text-gray-400 mt-1">
          O defeito que vários chamados compartilham. A ordem é a da prioridade: reembolso e
          número de clientes primeiro.
        </p>
      </div>

      {vocab.estado === 'erro' && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> Falha ao ler o vocabulário (classes, estados, projetos). Recarregue a página.
        </div>
      )}

      <div className="bg-gray-800/60 border border-gray-700 rounded-xl p-4 mb-6 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">Estado</span>
          <select
            aria-label="Estado"
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            className={`${INP_CLS} w-44`}
          >
            {opcoesFiltro.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
        <button type="button" onClick={carregar} className={BTN_CLS}>
          <RefreshCw className="h-3.5 w-3.5" /> Recarregar
        </button>

        <form onSubmit={criar} className="ml-auto flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Título do problema novo</span>
            <input
              type="text"
              aria-label="Título do problema novo"
              value={novo.titulo}
              onChange={(e) => setNovo((n) => ({ ...n, titulo: e.target.value }))}
              className={`${INP_CLS} w-72`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Classe</span>
            <select
              aria-label="Classe"
              value={novo.classe}
              onChange={(e) => setNovo((n) => ({ ...n, classe: e.target.value }))}
              className={`${INP_CLS} w-32`}
            >
              <option value="">escolha</option>
              {(vocab.dados?.classes || []).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          {temOrigens(vocab.dados) && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">Origem</span>
              <SeletorDeOrigem
                vocab={vocab.dados}
                ariaLabel="Origem do problema novo"
                vazio="sem origem"
                value={novo.origem}
                onChange={(v) => setNovo((n) => ({ ...n, origem: v }))}
                className={`${INP_CLS} w-56`}
              />
            </label>
          )}
          <button type="submit" disabled={criando || !novo.titulo.trim() || !novo.classe} className={BTN_PRIMARIO}>
            {criando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Criar problema
          </button>
        </form>
        {erroNovo && <p role="alert" className="w-full text-sm text-red-400">{erroNovo}</p>}
      </div>

      {lista.truncado && lista.estado === 'ok' && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          Mais de 500 problemas neste filtro: lista incompleta e sem ordem garantida.
        </div>
      )}

      <ListaDeProblemas lista={lista} onAbrir={setDetalheId} />

      {detalheId && (
        <IssueDetail
          issueId={detalheId}
          vocab={vocab.dados || {}}
          onClose={() => setDetalheId(null)}
          onChanged={carregar}
        />
      )}
    </div>
  );
}

function ListaDeProblemas({ lista, onAbrir }) {
  if (lista.estado === 'carregando') {
    return <p className="py-8 text-center text-sm text-gray-400 flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Carregando problemas...</p>;
  }
  if (lista.estado === 'erro') {
    return <p role="alert" className="py-8 text-center text-sm text-red-400">Falha ao ler os problemas. A lista não foi carregada.</p>;
  }
  if (!lista.items.length) {
    return <p className="py-8 text-center text-sm text-gray-500">Nenhum problema neste estado.</p>;
  }
  const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 whitespace-nowrap';
  const td = 'px-3 py-2 text-sm text-gray-300 whitespace-nowrap';
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-700">
      <table className="min-w-full divide-y divide-gray-700">
        <thead className="bg-gray-800/80">
          <tr>
            <th className={th}>Nº</th>
            <th className={th}>Título</th>
            <th className={th}>Origem</th>
            <th className={th}>Classe</th>
            <th className={th}>Estado</th>
            <th className={th}>Prioridade</th>
            <th className={th}>Chamados</th>
            <th className={th}>Clientes</th>
            <th className={th}>Reembolsos</th>
            <th className={th}>Bugs</th>
            <th className={th}>Última abertura</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-800">
          {lista.items.map((p) => (
            <tr key={p.id}>
              <td className={td}>
                <button
                  type="button"
                  onClick={() => onAbrir(p.id)}
                  className="font-medium text-violet-400 hover:text-violet-300 hover:underline"
                  title="Abrir o problema"
                >
                  #{p.id}
                </button>
              </td>
              <td className="px-3 py-2 text-sm text-gray-200 max-w-[360px] truncate" title={p.titulo}>{p.titulo}</td>
              <td className={td}><Origem tipo={p.origem_tipo} nome={p.origem} /></td>
              <td className={td}>{p.classe}</td>
              <td className={td}><Badge variant={ESTADO_VARIANT[p.estado] || 'gray'}>{p.estado}</Badge></td>
              <td className={td}>{p.prioridade}</td>
              <td className={td} title="não fechados / total">{p.nao_fechados ?? 0}/{p.chamados ?? 0}</td>
              <td className={td}>{p.clientes ?? 0}</td>
              <td className={td}>{p.chamados_com_reembolso ?? 0}</td>
              <td className={td}>{p.bugs ?? 0}</td>
              <td className={`${td} text-gray-400`}>{p.ultima_abertura ? formatUtcDateTime(p.ultima_abertura) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------------

const ESTADO_INICIAL_FORM = { estado: '', versao: '', motivo: '', sobrevivente_id: '' };

export function IssueDetail({ issueId, vocab, onClose, onChanged }) {
  const [leitura, setLeitura] = useState({ estado: 'carregando', problema: null });
  const [ocupado, setOcupado] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [formEstado, setFormEstado] = useState(ESTADO_INICIAL_FORM);
  const [orientacao, setOrientacao] = useState('');
  const [bug, setBug] = useState({ projeto: '', bug: '' });
  const [chamadoParaLigar, setChamadoParaLigar] = useState('');
  const [origem, setOrigem] = useState('');

  const carregar = useCallback(async () => {
    try {
      const res = await api.get(`/admin/wpp/issues/${issueId}`);
      setLeitura({ estado: 'ok', problema: res.data });
    } catch {
      setLeitura({ estado: 'erro', problema: null });
    }
  }, [issueId]);

  useEffect(() => { carregar(); }, [carregar]);

  // Mesma forma do detalhe do chamado: em falha, a mensagem do contrato e os campos FICAM
  // (EARS-31); so o sucesso limpa, pelo `limpar`.
  async function gravar(chave, chamada, limpar, depois) {
    if (ocupado) return;
    setOcupado(chave);
    setErro('');
    setOk('');
    try {
      const res = await chamada();
      limpar?.();
      depois?.(res?.data || {});
      await carregar();
      onChanged?.();
    } catch (err) {
      setErro(mensagemDoErro(err));
    } finally {
      setOcupado('');
    }
  }

  const p = leitura.problema;

  function mudarEstado(e) {
    e.preventDefault();
    if (!formEstado.estado) return;
    const corpo = { estado: formEstado.estado, estado_lido: p.estado };
    if (formEstado.estado === 'corrigido') corpo.versao = formEstado.versao;
    if (formEstado.estado === 'encerrado') {
      corpo.motivo = formEstado.motivo;
      if (formEstado.motivo === 'duplicado') corpo.sobrevivente_id = numeroOuTexto(formEstado.sobrevivente_id);
    }
    gravar('estado', () => api.post(`/admin/wpp/issues/${issueId}/estado`, corpo),
      () => setFormEstado(ESTADO_INICIAL_FORM),
      (r) => { if (r.mudou === false) setOk('O problema já estava neste estado.'); });
  }

  function gravarOrientacao(e) {
    e.preventDefault();
    if (!orientacao.trim()) return;
    gravar('orientacao', () => api.post(`/admin/wpp/issues/${issueId}/orientacao`, { texto: orientacao }),
      () => setOrientacao(''));
  }

  function associarBug(e) {
    e.preventDefault();
    if (!bug.projeto || !bug.bug.trim()) return;
    gravar('bug', () => api.post(`/admin/wpp/issues/${issueId}/bugs`, { projeto: bug.projeto, bug: bug.bug }),
      () => setBug({ projeto: '', bug: '' }));
  }

  function ligarChamado(e) {
    e.preventDefault();
    const id = numeroOuTexto(chamadoParaLigar);
    if (typeof id !== 'number') {
      setErro('Digite o número do chamado (ex.: 520).');
      return;
    }
    gravar('ligar', () => api.post(`/admin/wpp/issues/${issueId}/tickets`, { ticket_id: id }),
      () => setChamadoParaLigar(''),
      (r) => {
        if (r.redirecionado_de) setOk(`Este problema foi encerrado como duplicado: o chamado #${id} foi ligado ao #${r.issue_id}.`);
        else if (r.mudou === false) setOk(`O chamado #${id} já estava ligado.`);
      });
  }

  function trocarOrigem(e) {
    e.preventDefault();
    const par = parDaOrigem(origem);
    if (!par) return;
    gravar('origem', () => api.post(`/admin/wpp/issues/${issueId}/origem`, par),
      () => setOrigem(''),
      (r) => { if (r.mudou === false) setOk('O problema já tinha esta origem.'); });
  }

  function desligarChamado(ticketId) {
    gravar(`desligar_${ticketId}`, () => api.delete(`/admin/wpp/issues/${issueId}/tickets/${ticketId}`));
  }

  const c = p?.contagens || {};

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="w-full max-w-3xl max-h-[90vh] bg-gray-800 rounded-xl shadow-2xl border border-gray-700 flex flex-col">
        <div className="px-5 py-4 border-b border-gray-700 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Bug className="h-4 w-4 text-amber-400" />
              Problema #{issueId}{p ? ` — ${p.titulo}` : ''}
            </h2>
            {p && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
                <Badge variant={ESTADO_VARIANT[p.estado] || 'gray'}>{p.estado}</Badge>
                <span>classe {p.classe}</span>
                <span>prioridade {p.prioridade}</span>
                {p.versao_corrigida ? <span>corrigido na versão {p.versao_corrigida}</span> : null}
                {p.motivo_encerramento ? <span>encerrado: {p.motivo_encerramento}</span> : null}
                {p.sobrevivente_id ? <span>duplicado de #{p.sobrevivente_id}</span> : null}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} title="Fechar" className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-700 hover:text-white transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {leitura.estado === 'carregando' && (
            <p className="py-12 text-center text-sm text-gray-400 flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Carregando problema...</p>
          )}
          {leitura.estado === 'erro' && (
            <p role="alert" className="py-12 text-center text-sm text-red-400">Falha ao ler o problema.</p>
          )}

          {leitura.estado === 'ok' && p && (
            <>
              {erro && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> {erro}
                </div>
              )}
              {ok && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{ok}</div>
              )}

              <p className="text-xs text-gray-400">
                {c.chamados ?? 0} chamado(s), {c.nao_fechados ?? 0} não fechado(s), {c.clientes ?? 0} cliente(s), {c.chamados_com_reembolso ?? 0} com reembolso
              </p>

              <Secao titulo="Origem">
                <p className="text-sm text-gray-200"><Origem tipo={p.origem_tipo} nome={p.origem} /></p>
                {temOrigens(vocab) && (
                  <form onSubmit={trocarOrigem} className="flex flex-wrap items-center gap-2 pt-2">
                    <SeletorDeOrigem
                      vocab={vocab}
                      ariaLabel="Nova origem"
                      vazio="escolha"
                      value={origem}
                      onChange={setOrigem}
                      className="bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                    />
                    <button type="submit" disabled={!!ocupado || !origem} className={BTN_CLS}>
                      {ocupado === 'origem' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      Trocar origem
                    </button>
                  </form>
                )}
              </Secao>

              <Secao titulo="Chamados ligados">
                {(p.chamados || []).length === 0
                  ? <p className="text-sm text-gray-500">nenhum chamado ligado</p>
                  : (
                    <ul className="space-y-1">
                      {p.chamados.map((t) => (
                        <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="text-gray-200">Chamado #{t.id}</span>
                          <Badge variant={t.status === 'fechado' ? 'gray' : t.status === 'em_atendimento' ? 'blue' : 'yellow'}>
                            {STATUS_CHAMADO[t.status] || t.status}
                          </Badge>
                          {t.reembolso ? <Badge variant="red">reembolso</Badge> : null}
                          <span className="text-xs text-gray-500">
                            aberto em {formatUtcDateTime(t.aberto_em)} · ligado por {t.ligado_por} em {formatUtcDateTime(t.ligado_em)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Desligar o chamado #${t.id}`}
                            onClick={() => desligarChamado(t.id)}
                            disabled={!!ocupado}
                            className={`ml-auto ${BTN_CLS}`}
                          >
                            {ocupado === `desligar_${t.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2Off className="h-3 w-3" />}
                            Desligar
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                <form onSubmit={ligarChamado} className="flex flex-wrap items-center gap-2 pt-2">
                  <input
                    type="text"
                    aria-label="Número do chamado"
                    placeholder="nº do chamado"
                    value={chamadoParaLigar}
                    onChange={(e) => setChamadoParaLigar(e.target.value)}
                    className="w-36 bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                  />
                  <button type="submit" disabled={!!ocupado || !chamadoParaLigar.trim()} className={BTN_CLS}>
                    {ocupado === 'ligar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                    Ligar chamado
                  </button>
                </form>
              </Secao>

              <Secao titulo="Bugs">
                {(p.bugs || []).length === 0
                  ? <p className="text-sm text-gray-500">nenhum bug associado</p>
                  : (
                    <ul className="space-y-1">
                      {p.bugs.map((b) => (
                        <li key={`${b.projeto}:${b.bug_ref}`} className="text-sm text-gray-300 break-all">{b.projeto}:{b.bug_ref}</li>
                      ))}
                    </ul>
                  )}
                <form onSubmit={associarBug} className="flex flex-wrap items-center gap-2 pt-2">
                  <select
                    aria-label="Projeto do bug"
                    value={bug.projeto}
                    onChange={(e) => setBug((b) => ({ ...b, projeto: e.target.value }))}
                    className="bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                  >
                    <option value="">projeto</option>
                    {(vocab.projetos || []).map((pr) => <option key={pr} value={pr}>{pr}</option>)}
                  </select>
                  <input
                    type="text"
                    aria-label="Caminho do bug doc"
                    placeholder="docs/bugs/<doc>.md (relativo ao topo do repositório git)"
                    value={bug.bug}
                    onChange={(e) => setBug((b) => ({ ...b, bug: e.target.value }))}
                    className="flex-1 min-w-[240px] bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                  />
                  <button type="submit" disabled={!!ocupado || !bug.projeto || !bug.bug.trim()} className={BTN_CLS}>
                    {ocupado === 'bug' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    Associar bug
                  </button>
                </form>
              </Secao>

              <Secao titulo="Orientação">
                {p.orientacao?.texto
                  ? (
                    <>
                      <p className="text-sm text-gray-200 whitespace-pre-wrap break-words">{p.orientacao.texto}</p>
                      <p className="text-[11px] text-gray-500">por {p.orientacao.autor} em {formatUtcDateTime(p.orientacao.criado_em)}</p>
                    </>
                  )
                  : <p className="text-sm text-gray-500">sem orientação</p>}
                <form onSubmit={gravarOrientacao} className="pt-2 space-y-2">
                  <textarea
                    aria-label="Nova orientação"
                    rows={2}
                    placeholder="O que o operador deve dizer ou fazer com o cliente deste problema"
                    value={orientacao}
                    onChange={(e) => setOrientacao(e.target.value)}
                    className={INP_CLS}
                  />
                  <button type="submit" disabled={!!ocupado || !orientacao.trim()} className={BTN_PRIMARIO}>
                    {ocupado === 'orientacao' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Gravar orientação
                  </button>
                </form>
              </Secao>

              <Secao titulo="Estado">
                <form onSubmit={mudarEstado} className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-gray-500">Novo estado</span>
                    <select
                      aria-label="Novo estado"
                      value={formEstado.estado}
                      onChange={(e) => setFormEstado((f) => ({ ...f, estado: e.target.value }))}
                      className="bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                    >
                      <option value="">escolha</option>
                      {(vocab.estados || []).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </label>
                  {formEstado.estado === 'corrigido' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-gray-500">Versão corrigida</span>
                      <input
                        type="text"
                        aria-label="Versão corrigida"
                        value={formEstado.versao}
                        onChange={(e) => setFormEstado((f) => ({ ...f, versao: e.target.value }))}
                        className="w-32 bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                      />
                    </label>
                  )}
                  {formEstado.estado === 'encerrado' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-gray-500">Motivo</span>
                      <select
                        aria-label="Motivo"
                        value={formEstado.motivo}
                        onChange={(e) => setFormEstado((f) => ({ ...f, motivo: e.target.value }))}
                        className="bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                      >
                        <option value="">escolha</option>
                        {(vocab.motivos || []).map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </label>
                  )}
                  {formEstado.estado === 'encerrado' && formEstado.motivo === 'duplicado' && (
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-gray-500">Duplicado de (nº)</span>
                      <input
                        type="text"
                        aria-label="Problema sobrevivente"
                        value={formEstado.sobrevivente_id}
                        onChange={(e) => setFormEstado((f) => ({ ...f, sobrevivente_id: e.target.value }))}
                        className="w-28 bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded-lg px-2 py-1.5"
                      />
                    </label>
                  )}
                  <button type="submit" disabled={!!ocupado || !formEstado.estado} className={BTN_PRIMARIO}>
                    {ocupado === 'estado' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Mudar estado
                  </button>
                  <span className="text-[11px] text-gray-500">estado lido: {p.estado}</span>
                </form>
              </Secao>

              <Secao titulo="Histórico">
                {(p.historico || []).length === 0
                  ? <p className="text-sm text-gray-500">sem histórico</p>
                  : (
                    <ul className="space-y-1.5">
                      {p.historico.map((h) => (
                        <li key={h.id} className="text-xs text-gray-400 flex flex-wrap gap-x-2">
                          <span className="text-gray-500">{formatUtcDateTime(h.criado_em)}</span>
                          <span className="text-gray-200">{h.tipo}</span>
                          {h.tipo === 'orientacao' || h.tipo === 'origem'
                            ? <span className="text-gray-300 whitespace-pre-wrap break-words">{h.texto}</span>
                            : <span>{h.de || '—'} → {h.para || '—'}</span>}
                          {h.versao ? <span>versão {h.versao}</span> : null}
                          {h.motivo ? <span>motivo {h.motivo}</span> : null}
                          {h.sobrevivente_id ? <span>duplicado de #{h.sobrevivente_id}</span> : null}
                          <span className="text-gray-500">por {h.autor}</span>
                        </li>
                      ))}
                    </ul>
                  )}
              </Secao>
            </>
          )}
        </div>
      </div>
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
