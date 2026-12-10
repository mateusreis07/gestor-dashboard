// Agente local do GLPI
// ---------------------------------------------------------------------------
// O painel Gestor roda na Vercel e não alcança o banco do GLPI, que só é
// acessível pela VPN. Este agente roda na máquina de quem está na VPN, consulta
// o banco (somente leitura) e devolve os chamados no MESMO formato do CSV
// exportado do GLPI. O painel então salva os dados pelo fluxo de upload que já
// existe, então todos os gráficos continuam funcionando igual.
//
// O agente NÃO guarda senha: o painel obtém a configuração do GLPI na API
// (só para usuários logados) e a envia em cada consulta. Por isso o .exe pode
// ser distribuído por um link público.
//
// Endpoints:
//   GET  /status                -> confirma que o agente está aberto (usado pelo painel para detectá-lo)
//   POST /tickets               -> { mes: 'YYYY-MM', grupo, db: { host, port, user, password } }
//   POST /glpi/chamados-por-mes -> { ano: 'YYYY', grupo, db }  total de chamados do grupo mês a mês
//   POST /sigpa/indicadores     -> { ano: 'YYYY', sigpa: { user, password } }  indicadores do SIGPA mês a mês
//   POST /indicadores           -> { mes: 'YYYY-MM', grupo, db, sigpa, analistas, excluirRequerentes }  painel do mês
//   POST /sigpa/evolucao        -> { painel, sigpa }  evolução total de um painel do SIGPA
//   POST /monitor/consultar     -> { sigpa, verificacoes: [{ nome, sql, campoLotacao }], timeoutS }  Monitor SAJMP
//   POST /glpi/sessao           -> { url, usuario, senha, perfil, verificarSsl }  entra no GLPI (robô do formulário web)
//   POST /glpi/chamado          -> { sessao, titulo, descricao, campos, grupoAtribuido }  cria um chamado
//   POST /glpi/encerrar         -> { sessao }
// ---------------------------------------------------------------------------
const http = require('http');
const path = require('path');
const mysql = require('mysql2/promise');
const sigpa = require('./sigpa');
const indicadoresGlpi = require('./indicadores-glpi');
const monitor = require('./monitor');
const glpiRobo = require('./glpi-robo');

const VERSAO = '2.4.0';

// Quando roda como .exe, a pasta de referência é a do executável
let isExe = false;
try { isExe = require('node:sea').isSea(); } catch { /* Node sem suporte a SEA */ }
const baseDir = isExe ? path.dirname(process.execPath) : __dirname;

// .env opcional (útil em desenvolvimento): AGENT_PORT, ALLOWED_ORIGINS e GLPI_* como padrão
require('dotenv').config({ path: path.join(baseDir, '.env'), quiet: true });

const PORT = Number(process.env.AGENT_PORT) || 3335;
const MAX_BODY = 1024 * 1024; // SQL das verificações do monitor

// Origens permitidas; aceita curinga, ex.: https://gestor-*.vercel.app
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,https://gestor-dashboard.vercel.app')
  .split(',').map(s => s.trim()).filter(Boolean)
  .map(o => new RegExp('^' + o.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$'));
const isAllowed = (origin) => !!origin && allowedOrigins.some(re => re.test(origin));

// Um pool por configuração de banco recebida (na prática, sempre a mesma)
const pools = new Map();
const getPool = (db) => {
  const key = `${db.user}@${db.host}:${db.port}`;
  const atual = pools.get(key);
  if (atual && atual.password === db.password) return atual.pool;
  if (atual) atual.pool.end().catch(() => {});
  const pool = mysql.createPool({
    host: db.host,
    port: Number(db.port) || 3306,
    user: db.user,
    password: db.password,
    connectionLimit: 3,
    connectTimeout: 10000,
    dateStrings: true // datas como texto "YYYY-MM-DD HH:MM:SS" (horário local do GLPI), sem conversão de fuso
  });
  pools.set(key, { pool, password: db.password });
  return pool;
};

// "2026-11-03 14:25:10" -> "2026-11-03T14:25:00.000Z"
// Mesmo formato que o backend gera ao importar o CSV (hora local gravada como UTC, sem segundos)
const toPanelDate = (s) => (s ? `${s.slice(0, 10)}T${s.slice(11, 16)}:00.000Z` : '');

const buscarTickets = async (pool, grupo, mes) => {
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
    [grupo, inicio, fim]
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

// Chamados do grupo por mês no ano (contagem por ID, pois a view repete o chamado por técnico)
const chamadosPorMes = async (pool, grupo, ano) => {
  const [rows] = await pool.query(
    `SELECT MONTH(\`Data de abertura\`) AS mes, COUNT(DISTINCT ID) AS total
       FROM glpi.vw_dados_glpi_v2
      WHERE \`Atribuído - Grupo técnico\` = ?
        AND \`Data de abertura\` >= ? AND \`Data de abertura\` < ?
      GROUP BY MONTH(\`Data de abertura\`)`,
    [grupo, `${ano}-01-01 00:00:00`, `${Number(ano) + 1}-01-01 00:00:00`]
  );
  return Array.from({ length: 12 }, (_, i) => ({
    mes: `${ano}-${String(i + 1).padStart(2, '0')}`,
    total: Number(rows.find(r => Number(r.mes) === i + 1)?.total || 0)
  }));
};

// Configuração do GLPI enviada pelo painel; .env local serve de padrão em desenvolvimento
const configGlpi = (body) => ({
  db: {
    host: body.db?.host || process.env.GLPI_DB_HOST,
    port: body.db?.port || process.env.GLPI_DB_PORT || 3306,
    user: body.db?.user || process.env.GLPI_DB_USER,
    password: body.db?.password || process.env.GLPI_DB_PASSWORD
  },
  grupo: body.grupo || process.env.GLPI_GRUPO || 'residentes_SAJMP'
});
const configValida = ({ db }) => !!(db.host && db.user && db.password);
const anoValido = (ano) => /^\d{4}$/.test(String(ano || ''));

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

const lerJson = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (chunk) => {
    data += chunk;
    if (data.length > MAX_BODY) { reject(new Error('Requisição muito grande')); req.destroy(); }
  });
  req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { reject(new Error('JSON inválido')); } });
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin) {
    if (!isAllowed(origin)) {
      console.warn(`[BLOQUEADO] Origem não permitida: ${origin}`);
      return send(res, 403, { error: `Origem não permitida: ${origin}` });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    // Necessário para o Chrome/Edge permitirem um site público chamar o localhost
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/status' && req.method === 'GET') {
      return send(res, 200, { ok: true, versao: VERSAO });
    }

    if (url.pathname === '/tickets' && req.method === 'POST') {
      const body = await lerJson(req);
      const mes = String(body.mes || '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return send(res, 400, { error: 'Parâmetro mes inválido (use YYYY-MM)' });

      const { db, grupo } = configGlpi(body);
      if (!configValida({ db })) return send(res, 400, { error: 'Configuração do banco do GLPI não informada.' });

      const inicio = Date.now();
      const tickets = await buscarTickets(getPool(db), grupo, mes);
      console.log(`[GLPI] ${new Date().toLocaleTimeString('pt-BR')} ${mes}: ${tickets.length} chamados do grupo ${grupo} (${Date.now() - inicio} ms)`);
      return send(res, 200, { mes, grupo, total: tickets.length, tickets });
    }

    if (url.pathname === '/glpi/chamados-por-mes' && req.method === 'POST') {
      const body = await lerJson(req);
      if (!anoValido(body.ano)) return send(res, 400, { error: 'Parâmetro ano inválido (use YYYY)' });
      const cfg = configGlpi(body);
      if (!configValida(cfg)) return send(res, 400, { error: 'Configuração do banco do GLPI não informada.' });

      const meses = await chamadosPorMes(getPool(cfg.db), cfg.grupo, String(body.ano));
      console.log(`[GLPI] ${new Date().toLocaleTimeString('pt-BR')} chamados por mês de ${body.ano}: ${meses.reduce((a, m) => a + m.total, 0)} no ano`);
      return send(res, 200, { ano: String(body.ano), grupo: cfg.grupo, meses });
    }

    // Painel de indicadores do mês (GLPI + SIGPA), no formato publicado no painel público
    if (url.pathname === '/indicadores' && req.method === 'POST') {
      const body = await lerJson(req);
      const mes = String(body.mes || '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return send(res, 400, { error: 'Parâmetro mes inválido (use YYYY-MM)' });
      const cfg = configGlpi(body);
      if (!configValida(cfg)) return send(res, 400, { error: 'Configuração do banco do GLPI não informada.' });
      const cred = body.sigpa || {};
      if (!cred.user || !cred.password) return send(res, 401, { error: 'Informe seu usuário e senha do SIGPA.' });

      const [ano, m] = mes.split('-').map(Number);
      const inicio = Date.now();
      const [glpi, dadosSigpa] = await Promise.all([
        indicadoresGlpi.buscarIndicadoresGlpi(getPool(cfg.db), {
          grupo: cfg.grupo, ano, mes: m,
          analistas: Array.isArray(body.analistas) ? body.analistas : [],
          excluirRequerentes: Array.isArray(body.excluirRequerentes) ? body.excluirRequerentes : []
        }),
        sigpa.buscarMes(cred, ano, m).catch(err => { err.banco = 'SIGPA'; throw err; })
      ]);
      console.log(`[INDICADORES] ${new Date().toLocaleTimeString('pt-BR')} ${mes} (${((Date.now() - inicio) / 1000).toFixed(1)} s)`);
      return send(res, 200, { periodo: { ano, mes: m }, dados: { ...glpi, sigpa: dadosSigpa } });
    }

    // Evolução Total de um painel do SIGPA (desde a implantação)
    if (url.pathname === '/sigpa/evolucao' && req.method === 'POST') {
      const body = await lerJson(req);
      if (!sigpa.PAINEIS.includes(body.painel)) return send(res, 400, { error: 'Painel inválido' });
      const cred = body.sigpa || {};
      if (!cred.user || !cred.password) return send(res, 401, { error: 'Informe seu usuário e senha do SIGPA.' });

      const inicio = Date.now();
      const evolucao = await sigpa.buscarEvolucao(cred, body.painel);
      console.log(`[SIGPA] ${new Date().toLocaleTimeString('pt-BR')} evolução total de ${body.painel} (${((Date.now() - inicio) / 1000).toFixed(1)} s)`);
      return send(res, 200, evolucao);
    }

    // Registro no GLPI (robô no formulário web). A senha só é usada para entrar; a sessão fica na memória.
    if (url.pathname === '/glpi/sessao' && req.method === 'POST') {
      const body = await lerJson(req);
      if (!body.url || !/^https?:\/\//.test(body.url)) return send(res, 400, { error: 'Endereço do GLPI inválido.' });
      if (!body.usuario || !body.senha) return send(res, 400, { error: 'Informe usuário e senha do GLPI.' });
      const sessao = await glpiRobo.abrirSessao(body);
      console.log(`[GLPI] ${new Date().toLocaleTimeString('pt-BR')} sessão aberta no GLPI para ${body.usuario}`);
      return send(res, 200, { sessao });
    }

    if (url.pathname === '/glpi/chamado' && req.method === 'POST') {
      const body = await lerJson(req);
      const s = glpiRobo.pegarSessao(body.sessao);
      const numero = await s.criarChamado(String(body.titulo || 'Monitoramento Diário'), glpiRobo.textoParaHtml(String(body.descricao || '')),
        body.campos || {}, body.grupoAtribuido);
      console.log(`[GLPI] ${new Date().toLocaleTimeString('pt-BR')} chamado #${numero} criado`);
      return send(res, 200, { chamado: numero });
    }

    if (url.pathname === '/glpi/encerrar' && req.method === 'POST') {
      const body = await lerJson(req);
      glpiRobo.encerrarSessao(body.sessao);
      return send(res, 200, { ok: true });
    }

    // Monitor SAJMP: roda as verificações (SQL do gestor) com sessão somente leitura
    if (url.pathname === '/monitor/consultar' && req.method === 'POST') {
      const body = await lerJson(req);
      const cred = body.sigpa || {};
      if (!cred.user || !cred.password) return send(res, 401, { error: 'Informe seu usuário e senha do SIGPA.' });
      const verificacoes = Array.isArray(body.verificacoes) ? body.verificacoes.filter(v => v && v.nome && v.sql) : [];
      if (!verificacoes.length) return send(res, 400, { error: 'Nenhuma verificação informada.' });

      const inicio = Date.now();
      const resultados = await monitor.executar(cred, verificacoes, body.timeoutS);
      console.log(`[MONITOR] ${new Date().toLocaleTimeString('pt-BR')} ${resultados.map(r => `${r.nome.slice(0, 30)}: ${r.erro ? 'erro' : r.quantidade}`).join(' | ')} (${((Date.now() - inicio) / 1000).toFixed(1)} s)`);
      return send(res, 200, { resultados });
    }

    if (url.pathname === '/sigpa/indicadores' && req.method === 'POST') {
      const body = await lerJson(req);
      if (!anoValido(body.ano)) return send(res, 400, { error: 'Parâmetro ano inválido (use YYYY)' });
      const cred = body.sigpa || {};
      if (!cred.user || !cred.password) return send(res, 401, { error: 'Informe seu usuário e senha do SIGPA.' });

      const inicio = Date.now();
      const meses = await sigpa.buscarIndicadoresAno(cred, String(body.ano));
      console.log(`[SIGPA] ${new Date().toLocaleTimeString('pt-BR')} indicadores de ${body.ano} (${((Date.now() - inicio) / 1000).toFixed(1)} s)`);
      return send(res, 200, { ano: String(body.ano), meses });
    }

    return send(res, 404, { error: 'Rota não encontrada' });
  } catch (err) {
    console.error('[ERRO]', err.code || '', err.message);
    // Registro no GLPI (site web, não o banco): mensagens próprias
    if (url.pathname.startsWith('/glpi/sessao') || url.pathname.startsWith('/glpi/chamado')) {
      if (err instanceof glpiRobo.ErroGLPI) return send(res, 422, { error: err.message });
      if (/CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/.test(err.code || '')) {
        return send(res, 502, { error: 'O certificado do site do GLPI não foi reconhecido neste computador (proxy da rede, como o Netskope?). Avise o responsável pelo painel.' });
      }
      const semRedeGlpi = ['ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'ENETUNREACH', 'ECONNRESET'].includes(err.code);
      return send(res, 502, { error: semRedeGlpi ? 'Não foi possível acessar o site do GLPI. Verifique se está conectado na VPN.' : `Erro ao falar com o GLPI: ${err.message}` });
    }
    const banco =err.banco || (url.pathname.startsWith('/sigpa') || url.pathname.startsWith('/monitor') ? 'SIGPA' : 'GLPI');
    // 28P01/28000: usuário ou senha do PostgreSQL (SIGPA) inválidos
    if (['28P01', '28000'].includes(err.code)) return send(res, 401, { error: 'Usuário ou senha do SIGPA inválidos.', banco: 'SIGPA' });
    const semRede = ['ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'ENETUNREACH'].includes(err.code)
      || /timeout/i.test(err.message);
    return send(res, 502, { error: semRede ? `Não foi possível conectar ao banco do ${banco}. Verifique se está conectado na VPN.` : `Erro ao consultar o ${banco}: ${err.message}` });
  }
});

// Encerra mostrando o erro; no .exe espera um Enter para a janela não fechar antes da pessoa ler
const encerrarComErro = (msg) => {
  console.error(`\n[ERRO] ${msg}\n`);
  if (!isExe) process.exit(1);
  console.log('Pressione Enter para fechar...');
  process.stdin.resume();
  process.stdin.once('data', () => process.exit(1));
};

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    encerrarComErro(`A porta ${PORT} já está em uso. O agente provavelmente já está aberto em outra janela.`);
  } else {
    encerrarComErro(err.message);
  }
});

// Escuta só na própria máquina: os dados não ficam expostos na rede
server.listen(PORT, '127.0.0.1', () => {
  process.title = 'Agente GLPI - Painel Gestor';
  console.log('===================================================');
  console.log(`  Agente GLPI v${VERSAO} rodando`);
  console.log('');
  console.log('  Pronto! Volte ao painel no navegador e clique em');
  console.log('  "Atualizar do GLPI".');
  console.log('');
  console.log('  Mantenha esta janela aberta (pode minimizar).');
  console.log('===================================================');
});
