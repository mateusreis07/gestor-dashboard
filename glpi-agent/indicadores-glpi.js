// Agregados do GLPI para o painel de indicadores (mesmo formato publicado no painel público).
// A view repete o chamado uma vez por técnico, por isso as contagens usam COUNT(DISTINCT ID).
const VIEW = 'glpi.vw_dados_glpi_v2';
const NOMES_MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const pad = (n) => String(n).padStart(2, '0');
const inicioMes = (ano, mes) => `${ano}-${pad(mes)}-01 00:00:00`;
const proximoMes = (ano, mes) => (mes === 12 ? inicioMes(ano + 1, 1) : inicioMes(ano, mes + 1));

const normalizarNome = (nome) => (nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
const PARTICULAS = ['de', 'da', 'do', 'das', 'dos', 'e'];
const capitalizarNome = (nome) => nome.trim().toLowerCase().split(/\s+/)
  .map(p => (PARTICULAS.includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
  .join(' ');

// Chamados por analista: os titulares (mesmo sem chamados) e os suplentes que atenderam no mês
const montarAnalistas = (rows, analistas) => {
  const totais = new Map();
  for (const row of rows) {
    if (!row.tecnico) continue;
    const chave = normalizarNome(row.tecnico);
    const atual = totais.get(chave) || { nome: row.tecnico, total: 0 };
    atual.total += Number(row.total);
    totais.set(chave, atual);
  }
  const chavesTitulares = analistas.map(normalizarNome);
  const titulares = analistas.map(analista => ({ analista, total: totais.get(normalizarNome(analista))?.total || 0, suplente: false }));
  const suplentes = [...totais.entries()]
    .filter(([chave]) => !chavesTitulares.includes(chave))
    .map(([, { nome, total }]) => ({ analista: capitalizarNome(nome), total, suplente: true }))
    .sort((a, b) => b.total - a.total);
  return [...titulares, ...suplentes];
};

// { resumo, historico, topRequerentes, topCategorias, efetividadeData, chamadosPorAnalista }
const buscarIndicadoresGlpi = async (pool, { grupo, ano, mes, analistas = [], excluirRequerentes = [] }) => {
  const periodo = [grupo, inicioMes(ano, mes), proximoMes(ano, mes)];
  const filtroMes = `\`Atribuído - Grupo técnico\` = ? AND \`Data de abertura\` >= ? AND \`Data de abertura\` < ?`;
  const q = async (sql, params) => (await pool.query(sql, params))[0];

  const excluir = excluirRequerentes.length ? excluirRequerentes : [''];
  const [tipo, historico, requerentes, categorias, status, tecnicos] = await Promise.all([
    q(`SELECT \`Tipo\` AS tipo, COUNT(DISTINCT ID) AS total FROM ${VIEW} WHERE ${filtroMes} GROUP BY \`Tipo\``, periodo),
    // Histórico: do mesmo mês do ano anterior até o mês selecionado (13 meses)
    q(`SELECT YEAR(\`Data de abertura\`) AS ano, MONTH(\`Data de abertura\`) AS mes, COUNT(DISTINCT ID) AS total
         FROM ${VIEW} WHERE ${filtroMes}
        GROUP BY ano, mes ORDER BY ano, mes`, [grupo, inicioMes(ano - 1, mes), proximoMes(ano, mes)]),
    q(`SELECT \`Requerente - Requerente\` AS requerente, COUNT(DISTINCT ID) AS total FROM ${VIEW}
        WHERE ${filtroMes} AND \`Requerente - Requerente\` NOT IN (?)
        GROUP BY \`Requerente - Requerente\` ORDER BY total DESC LIMIT 10`, [...periodo, excluir]),
    q(`SELECT \`Categoria\` AS categoria, COUNT(DISTINCT ID) AS total FROM ${VIEW}
        WHERE ${filtroMes} GROUP BY \`Categoria\` ORDER BY total DESC LIMIT 5`, periodo),
    q(`SELECT \`Status\` AS status, COUNT(DISTINCT ID) AS total FROM ${VIEW} WHERE ${filtroMes} GROUP BY \`Status\``, periodo),
    q(`SELECT \`Atribuído - Técnico\` AS tecnico, COUNT(DISTINCT ID) AS total FROM ${VIEW}
        WHERE ${filtroMes} GROUP BY \`Atribuído - Técnico\``, periodo)
  ]);

  return {
    resumo: tipo.filter(r => r.tipo).map(r => ({ name: r.tipo, value: Number(r.total) })),
    historico: historico.map(r => ({ name: `${NOMES_MESES_ABREV[r.mes - 1]}/${String(r.ano).slice(2)}`, total: Number(r.total) })),
    topRequerentes: requerentes.map(r => ({ requerente: r.requerente, total: Number(r.total) })),
    topCategorias: categorias.map(r => ({ categoria: r.categoria, total: Number(r.total) })),
    efetividadeData: status.map(r => ({ status: r.status, total: Number(r.total) })),
    chamadosPorAnalista: montarAnalistas(tecnicos, analistas)
  };
};

module.exports = { buscarIndicadoresGlpi };
