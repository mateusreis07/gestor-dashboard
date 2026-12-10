// Consultas do Monitor SAJMP (aba Monitoramento do gestor).
// Mesmas proteções do monitor original em Python:
//   - sessão SOMENTE LEITURA (default_transaction_read_only) e tempo limite por consulta;
//   - colunas com nome repetido (comum com "select ..., *") viram nome, nome_2, nome_3...;
//   - datas e horas exatamente como estão no banco (sem conversão de fuso).
// O SQL vem do gestor (verificações configuradas pelo time); o usuário é o de leitura de quem usa.
const { Client, types } = require('pg');

const SIGPA_PADRAO = { host: '192.168.164.6', port: 5432, database: 'sigpa' };

// Tipos de data/hora devolvidos como texto (o pg converteria para Date no fuso da máquina)
const TIPOS_TEXTO = [1082, 1083, 1114, 1184, 1266]; // date, time, timestamp, timestamptz, timetz
const tiposMonitor = {
  getTypeParser(oid, format) {
    if (TIPOS_TEXTO.includes(oid)) return (v) => v;
    return types.getTypeParser(oid, format);
  }
};

const valorJson = (v) => {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return '<binário>';
  if (typeof v === 'string') return v.replace(/\s+$/, '');
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
};

const conectar = async (cred, timeoutS) => {
  const client = new Client({
    host: cred.host || SIGPA_PADRAO.host,
    port: Number(cred.port) || SIGPA_PADRAO.port,
    database: cred.database || SIGPA_PADRAO.database,
    user: cred.user,
    password: cred.password,
    connectionTimeoutMillis: 15000,
    application_name: 'monitor_sajmp_gestor',
    types: tiposMonitor
  });
  await client.connect();
  await client.query('SET default_transaction_read_only = on');
  await client.query(`SET statement_timeout = ${Math.max(5, Math.min(Number(timeoutS) || 120, 600)) * 1000}`);
  return client;
};

const rodarConsulta = async (client, sql) => {
  await client.query('BEGIN READ ONLY');
  try {
    const r = await client.query({ text: sql, rowMode: 'array' });
    const vistos = {};
    const colunas = (r.fields || []).map(f => {
      vistos[f.name] = (vistos[f.name] || 0) + 1;
      return vistos[f.name] === 1 ? f.name : `${f.name}_${vistos[f.name]}`;
    });
    const linhas = (r.rows || []).map(row => Object.fromEntries(colunas.map((c, i) => [c, valorJson(row[i])])));
    return { colunas, linhas };
  } finally {
    await client.query('ROLLBACK').catch(() => {});
  }
};

// Se a consulta não traz o nome da lotação mas traz cdlocal, busca o nome (só leitura)
const completarLotacao = async (client, campo, linhas) => {
  if (!campo || !linhas.length || campo in linhas[0] || !('cdlocal' in linhas[0])) return;
  const ids = [...new Set(linhas.map(l => l.cdlocal).filter(x => x !== null && x !== undefined).map(String))];
  let nomes = {};
  try {
    await client.query('BEGIN READ ONLY');
    const r = await client.query('select cdlocal::text as cdlocal, delocal from saj.esajlocal where cdlocal::text = any($1)', [ids]);
    nomes = Object.fromEntries(r.rows.map(x => [String(x.cdlocal), x.delocal]));
  } catch { /* sem nome da lotação: segue com o código */ } finally {
    await client.query('ROLLBACK').catch(() => {});
  }
  for (const l of linhas) l[campo] = nomes[String(l.cdlocal)] || `Local ${l.cdlocal}`;
};

// verificacoes: [{ nome, sql, campoLotacao? }] — roda uma por vez na mesma conexão
const executar = async (cred, verificacoes, timeoutS) => {
  const client = await conectar(cred, timeoutS);
  const resultados = [];
  try {
    for (const v of verificacoes) {
      const inicio = Date.now();
      const res = { nome: v.nome, colunas: [], linhas: [], quantidade: null, erro: '' };
      try {
        const { colunas, linhas } = await rodarConsulta(client, v.sql);
        await completarLotacao(client, v.campoLotacao, linhas);
        Object.assign(res, { colunas, linhas, quantidade: linhas.length });
      } catch (err) {
        res.erro = (String(err.message || 'erro').split('\n')[0] || 'erro').slice(0, 300);
      }
      res.duracaoMs = Date.now() - inicio;
      res.executadoEm = new Date().toISOString();
      resultados.push(res);
    }
  } finally {
    await client.end().catch(() => {});
  }
  return resultados;
};

module.exports = { executar };
