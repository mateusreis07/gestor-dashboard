// Consultas ao banco do SIGPA (SAJ/MP), as mesmas do projeto "indicadores".
// Cada pessoa usa o próprio usuário do SIGPA: o painel envia as credenciais a cada
// consulta e o agente não as guarda.
const { Client } = require('pg');

const SIGPA_PADRAO = { host: '192.168.164.6', port: 5432, database: 'sigpa' };

// Data de implantação do SIGPA: início da série da Evolução Total
const DATA_IMPLANTACAO = '2022-09-12';

// Parâmetros: $1 = início, $2 = fim do período.
// Todas devolvem { mes: 'MM', ano: 'YYYY', mes_ano: 'MM-YYYY', quantidade } (formato publicado no painel público)
const QUERIES = {
  documentosEmitidos: `
    select to_char(doc.dtfinalizacao, 'MM') as mes, to_char(doc.dtfinalizacao, 'YYYY') as ano,
           to_char(doc.dtfinalizacao, 'MM-YYYY') as mes_ano, count(*)::integer as quantidade
      from saj.eedtdocemitido doc
     inner join saj.efmpprocesso proc on doc.cdprocesso = proc.cdprocesso
     where doc.dtexclusao is null
       and doc.flmodofinalizacao = 'U' and proc.cdlocal <> '999999'
       and doc.dtfinalizacao >= $1::timestamp and doc.dtfinalizacao <= $2::timestamp
     group by 1, 2, 3
     order by 2, 1`,
  novosExtrajudiciais: `
    select to_char(p.dtusuinclusao, 'MM') as mes, to_char(p.dtusuinclusao, 'YYYY') as ano,
           to_char(p.dtusuinclusao, 'MM-YYYY') as mes_ano, count(*)::integer as quantidade
      from saj.efmpprocesso p
     where cdtipoprocesso in ('0101','0103','0601','0602','0603','0604','0703','0704','0706','0901')
       and cdlocal <> '999999'
       and cdsituacaoprocesso <> 'C'
       and cdprocesso not like 'MG%'
       and p.dtusuinclusao >= $1::timestamp and p.dtusuinclusao <= $2::timestamp
     group by 1, 2, 3
     order by 2, 1`,
  movimentosTaxonomicos: `
    select to_char(procmv.dtmovimento, 'MM') as mes, to_char(procmv.dtmovimento, 'YYYY') as ano,
           to_char(procmv.dtmovimento, 'MM-YYYY') as mes_ano, count(*)::integer as quantidade
      from saj.efmpprocessomv procmv
     inner join saj.efmptipomvprocesso tpmv on procmv.cdtipomvprocesso = tpmv.cdtipomvprocesso
     where procmv.cdlocal <> '999999'
       and (tpmv.cdtipomvext like '9%' or tpmv.cdtipomvextpai like '9%')
       and procmv.cdusuinclusao <> 'SAJ'
       and procmv.cdtipomvprocesso not in (375, 106, 107)
       and procmv.dtmovimento >= $1::timestamp and procmv.dtmovimento <= $2::timestamp
     group by 1, 2, 3
     order by 2, 1`,
  evolucaoPeticionamento: `
    select to_char(pet.dtusuinclusao, 'MM') as mes, to_char(pet.dtusuinclusao, 'YYYY') as ano,
           to_char(pet.dtusuinclusao, 'MM-YYYY') as mes_ano, count(*)::integer as quantidade
      from saj.efmppeticionamento pet
     where flstatus = 2 and demsgerro like '%IP%'
       and pet.dtusuinclusao >= $1::timestamp and pet.dtusuinclusao <= $2::timestamp
     group by 1, 2, 3
     order by 2, 1`
};
const PAINEIS = Object.keys(QUERIES);

// Nomes usados nos Indicadores Anuais do gestor
const NOMES_ANUAIS = {
  documentosEmitidos: 'documentos',
  novosExtrajudiciais: 'extrajudiciais',
  movimentosTaxonomicos: 'movimentos',
  evolucaoPeticionamento: 'peticionamento'
};

const consultar = async (cred, sql, params) => {
  const client = new Client({
    host: cred.host || SIGPA_PADRAO.host,
    port: Number(cred.port) || SIGPA_PADRAO.port,
    database: cred.database || SIGPA_PADRAO.database,
    user: cred.user,
    password: cred.password,
    connectionTimeoutMillis: 10000
  });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end().catch(() => {});
  }
};

const pad = (n) => String(n).padStart(2, '0');
const ultimoDia = (ano, mes) => new Date(ano, mes, 0).getDate();

// Os 4 painéis no período, em paralelo: { documentosEmitidos: [...], ... }
const buscarPeriodo = async (cred, inicio, fim) => {
  const resultados = await Promise.all(PAINEIS.map(p => consultar(cred, QUERIES[p], [inicio, fim])));
  return Object.fromEntries(PAINEIS.map((p, i) => [p, resultados[i]]));
};

// Painel mensal: do mesmo mês do ano anterior até o fim do mês selecionado (13 meses)
const buscarMes = (cred, ano, mes) =>
  buscarPeriodo(cred, `${ano - 1}-${pad(mes)}-01 00:00:00`, `${ano}-${pad(mes)}-${ultimoDia(ano, mes)} 23:59:59`);

// Indicadores Anuais do gestor: [{ mes: 'YYYY-MM', documentos, extrajudiciais, movimentos, peticionamento }]
const buscarIndicadoresAno = async (cred, ano) => {
  const dados = await buscarPeriodo(cred, `${ano}-01-01 00:00:00`, `${ano}-12-31 23:59:59`);
  return Array.from({ length: 12 }, (_, i) => {
    const linha = { mes: `${ano}-${pad(i + 1)}` };
    for (const p of PAINEIS) {
      const r = dados[p].find(x => x.mes_ano === `${pad(i + 1)}-${ano}`);
      linha[NOMES_ANUAIS[p]] = r ? r.quantidade : 0;
    }
    return linha;
  });
};

// Evolução Total de UM painel: da implantação até o último mês completo.
// Um painel por chamada: cada consulta é longa e rodá-las isoladas evita sobrecarregar a base.
const buscarEvolucao = async (cred, painel) => {
  const hoje = new Date();
  const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0); // último dia do mês anterior
  const dados = await consultar(cred, QUERIES[painel], [
    `${DATA_IMPLANTACAO} 00:00:00`,
    `${fim.getFullYear()}-${pad(fim.getMonth() + 1)}-${pad(fim.getDate())} 23:59:59`
  ]);
  return { painel, implantacao: DATA_IMPLANTACAO, ate: { ano: fim.getFullYear(), mes: fim.getMonth() + 1 }, dados };
};

module.exports = { PAINEIS, buscarMes, buscarIndicadoresAno, buscarEvolucao };
