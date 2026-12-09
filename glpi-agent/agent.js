// Agente local do GLPI
// ---------------------------------------------------------------------------
// O painel Gestor roda na Vercel e não alcança o banco do GLPI, que só é
// acessível pela VPN. Este agente roda na máquina de quem está na VPN, consulta
// o banco (somente leitura) e devolve os chamados no MESMO formato do CSV
// exportado do GLPI. O painel então salva os dados pelo fluxo de upload que já
// existe, então todos os gráficos continuam funcionando igual.
//
// Endpoints:
//   GET /status               -> verifica a conexão com o GLPI
//   GET /tickets?mes=YYYY-MM  -> chamados do grupo abertos no mês
// ---------------------------------------------------------------------------
const http = require('http');
const path = require('path');
const mysql = require('mysql2/promise');

// Quando roda como .exe, a pasta de referência é a do executável
let isExe = false;
try { isExe = require('node:sea').isSea(); } catch { /* Node sem suporte a SEA */ }
const baseDir = isExe ? path.dirname(process.execPath) : __dirname;

// Configuração: um .env ao lado do agente (opcional) tem prioridade sobre a embutida no .exe pelo build
require('dotenv').config({ path: path.join(baseDir, '.env'), quiet: true });
// eslint-disable-next-line no-undef
const EMBUTIDA = typeof __EMBEDDED_CONFIG__ !== 'undefined' ? __EMBEDDED_CONFIG__ : {};
const cfg = (chave, padrao) => process.env[chave] || EMBUTIDA[chave] || padrao;

const PORT = Number(cfg('AGENT_PORT', 3335));
const GRUPO = cfg('GLPI_GRUPO', 'residentes_SAJMP');

// Encerra mostrando o erro; no .exe espera um Enter para a janela não fechar antes da pessoa ler
const encerrarComErro = (msg) => {
  console.error(`\n[ERRO] ${msg}\n`);
  if (!isExe) process.exit(1);
  console.log('Pressione Enter para fechar...');
  process.stdin.resume();
  process.stdin.once('data', () => process.exit(1));
};

const faltando = ['GLPI_DB_HOST', 'GLPI_DB_USER', 'GLPI_DB_PASSWORD'].filter(v => !cfg(v));

const pool = mysql.createPool({
  host: cfg('GLPI_DB_HOST'),
  port: Number(cfg('GLPI_DB_PORT', 3306)),
  user: cfg('GLPI_DB_USER'),
  password: cfg('GLPI_DB_PASSWORD'),
  connectionLimit: 3,
  connectTimeout: 10000,
  dateStrings: true // datas como texto "YYYY-MM-DD HH:MM:SS" (horário local do GLPI), sem conversão de fuso
});

// Origens permitidas; aceita curinga, ex.: https://gestor-*.vercel.app
const allowedOrigins = cfg('ALLOWED_ORIGINS', 'http://localhost:5173,https://gestor-dashboard.vercel.app')
  .split(',').map(s => s.trim()).filter(Boolean)
  .map(o => new RegExp('^' + o.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$'));
const isAllowed = (origin) => !!origin && allowedOrigins.some(re => re.test(origin));

// "2026-11-03 14:25:10" -> "2026-11-03T14:25:00.000Z"
// Mesmo formato que o backend gera ao importar o CSV (hora local gravada como UTC, sem segundos)
const toPanelDate = (s) => (s ? `${s.slice(0, 10)}T${s.slice(11, 16)}:00.000Z` : '');

const buscarTickets = async (mes) => {
  const [ano, m] = mes.split('-').map(Number);
  const inicio = `${mes}-01 00:00:00`;
  const fim = m === 12 ? `${ano + 1}-01-01 00:00:00` : `${ano}-${String(m + 1).padStart(2, '0')}-01 00:00:00`;

  const [rows] = await pool.query(
    `SELECT ID, \`Título\`, \`Status\`, \`Data de abertura\`, \`Última atualização\`,
            \`Requerente - Requerente\`, \`Atribuído - Técnico\`, \`Categoria\`,
            \`Origem da requisição\`, \`Localização\`
       FROM glpi.vw_dados_glpi_v2
      WHERE \`Atribuído - Grupo técnico\` = ?
        AND \`Data de abertura\` >= ? AND \`Data de abertura\` < ?
      ORDER BY ID`,
    [GRUPO, inicio, fim]
  );

  // A view repete o chamado uma vez por técnico atribuído: agrupa por ID e junta os técnicos
  const porId = new Map();
  for (const r of rows) {
    const existente = porId.get(r.ID);
    if (existente) {
      const tec = r['Atribuído - Técnico'];
      if (tec && !existente._tecnicos.includes(tec)) existente._tecnicos.push(tec);
      continue;
    }
    porId.set(r.ID, {
      ID: String(r.ID),
      'Título': r['Título'] || '',
      Status: r.Status || '',
      'Data de abertura': toPanelDate(r['Data de abertura']),
      'Última atualização': toPanelDate(r['Última atualização']),
      'Requerente - Requerente': r['Requerente - Requerente'] || '',
      Categoria: r.Categoria || '',
      'Origem da requisição': r['Origem da requisição'] || '',
      'Localização': r['Localização'] || '',
      _tecnicos: r['Atribuído - Técnico'] ? [r['Atribuído - Técnico']] : []
    });
  }

  return [...porId.values()].map(({ _tecnicos, ...t }) => ({ ...t, 'Atribuído - Técnico': _tecnicos.join(', ') }));
};

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin) {
    if (!isAllowed(origin)) {
      console.warn(`[BLOQUEADO] Origem não permitida: ${origin} (ajuste ALLOWED_ORIGINS no .env)`);
      return send(res, 403, { error: `Origem não permitida: ${origin}` });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    // Necessário para o Chrome/Edge permitirem um site público chamar o localhost
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method !== 'GET') return send(res, 405, { error: 'Método não permitido' });

  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/status') {
      await pool.query('SELECT 1');
      return send(res, 200, { ok: true, grupo: GRUPO });
    }

    if (url.pathname === '/tickets') {
      const mes = url.searchParams.get('mes') || '';
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return send(res, 400, { error: 'Parâmetro mes inválido (use YYYY-MM)' });
      const inicio = Date.now();
      const tickets = await buscarTickets(mes);
      console.log(`[GLPI] ${mes}: ${tickets.length} chamados do grupo ${GRUPO} (${Date.now() - inicio} ms)`);
      return send(res, 200, { mes, grupo: GRUPO, total: tickets.length, tickets });
    }

    return send(res, 404, { error: 'Rota não encontrada' });
  } catch (err) {
    console.error('[ERRO]', err.code || '', err.message);
    const semRede = ['ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND'].includes(err.code);
    return send(res, 502, { error: semRede ? 'Não foi possível conectar ao banco do GLPI. Verifique a VPN.' : `Erro ao consultar o GLPI: ${err.message}` });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    encerrarComErro(`A porta ${PORT} já está em uso. O agente provavelmente já está aberto em outra janela.`);
  } else {
    encerrarComErro(err.message);
  }
});

// Escuta só na própria máquina: os dados não ficam expostos na rede
if (faltando.length) {
  encerrarComErro(`Configuração ausente: ${faltando.join(', ')}. Crie um .env a partir do .env.example.`);
} else server.listen(PORT, '127.0.0.1', () => {
  console.log('===================================================');
  console.log(`  Agente GLPI rodando em http://localhost:${PORT}`);
  console.log(`  Grupo técnico: ${GRUPO}`);
  console.log('  Mantenha esta janela aberta enquanto usar o painel.');
  console.log('===================================================');
});
