// Carga inicial do Monitor SAJMP (gerada a partir do projeto MonitorSAJMP: config.json + consultas/*.sql).
// Usada só na primeira vez que o time abre a aba Monitoramento; depois tudo é editado pela tela.
// O link do webhook do Teams NÃO fica aqui: vem da variável de ambiente MONITOR_TEAMS_WEBHOOK.

export const CONFIG_INICIAL = {
  "intervaloMin": 30,
  "horario": {
    "inicio": "07:30",
    "fim": "18:30",
    "dias_semana": [
      0,
      1,
      2,
      3,
      4
    ]
  },
  "glpi": {
    "url": "https://www2.mppa.mp.br/camp",
    "perfil": "Técnico",
    "titulo": "Monitoramento Diário",
    "chamados_monitoramento": 7,
    "campos": {
      "type": 2,
      "status": 5,
      "itilcategories_id": 254,
      "requesttypes_id": 11,
      "locations_id": 752,
      "grupo_atribuido": 2
    },
    "limiar_saida_em_massa": 10
  }
};

export const VERIFICACOES_INICIAIS: {
  ordem: number; nome: string; arquivo: string; descricao: string; acao: string; limite: number;
  tipoLimite: string; ativa: boolean; camposAlerta: Record<string, string> | null; registroGlpi: any; sql: string;
}[] = [
  {
    "ordem": 1,
    "nome": "Peticionamento com erro de comunicação com o TJPA",
    "arquivo": "01_peticionamento_erro_comunicacao_tjpa.sql",
    "descricao": "Peticionamentos que voltaram com erro do MNI/Tribunal.",
    "acao": "Verificar se o MNI do TJPA está disponível; se for indisponibilidade, avisar as promotorias e reprocessar quando voltar.",
    "limite": 10,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": {
      "acao": "Reenvio de peticionamentos com erro de comunicação (TJPA)",
      "modo": "manual",
      "campos_chave": [
        "cdpeticionamento"
      ],
      "campos_processo": [
        "nuprocesso",
        "nuprocessoexterno"
      ],
      "campo_lotacao": "delocal"
    },
    "sql": "-- CONSULTA PETICIONAMENTO COM ERRO DE COMUNICAÇÃO COM O TJPA\n-- Ajuste para o monitor: a data fixa ('2026-10-15') virou janela móvel de 30 dias.\nselect pet.tpsistema, loc.delocal, proc.nuprocessoexterno,demsgerro,* from saj.efmppeticionamento pet\njoin saj.efmpprocesso proc on proc.cdprocesso = pet.cdprocesso\njoin saj.esajlocal loc on loc.cdlocal = proc.cdlocal\nwhere flstatus not in (2, 5)\nand (\ndemsgerro = 'Falha ao realizar comunicação com o serviço do MNI do tribunal remoto. Erro: HTTP/1.1 500 Internal Server Error' or\ndemsgerro = 'A URL de validação de funcionamento do Tribunal não está respondendo conforme o esperado.' or\ndemsgerro like '%Erro Inesperado: Erro ao enviar documento para o Storage Remoto%' or\ndemsgerro like '%jboss%' or\ndemsgerro like '%Connection Closed Gracefully.%' or\ndemsgerro like '%Erro: HTTP%' or\ndemsgerro like '%Erro: HTTP/1.1 404 Not Found%' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Não foi possível recuperar o responsável pela Pessoa Jurídica MINISTERIO PUBLICO DO ESTADO DO PARÁ' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Erro ao gravar arquivo no storage.' or\ndemsgerro like 'Falha ao realizar comunicação com o serviço do MNI do tribunal remoto. Erro: O tempo limite da operação foi atingido.' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: org.jbpm.graph.def.DelegationException: script threw exception' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: java.net.UnknownHostException: auth-api-tjpa-auth-prd.apps.oc.i.tj.pa.gov.br: Name or service not known' or\ndemsgerro like 'Falha ao realizar comunicação com o serviço do MNI do tribunal remoto. Erro: Invalid HTTP Response: Length is 0' or\ndemsgerro like 'Falha ao realizar comunicação com o serviço do MNI do tribunal remoto. Erro: Socket Error # 110\nConnection timed out.' or\ndemsgerro like 'Falha ao realizar comunicação com o serviço do MNI do tribunal remoto. Erro: error:00000000:lib(0):func(0):reason(0)' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Response status code does not indicate success: 404 (Not Found)' or\ndemsgerro like '%contacte%' or\ndemsgerro like '%read%' or\ndemsgerro like '%Erro ao gravar arquivo no storage.' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Erro ao realizar login via MNI. Stack must not be null' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Erro ao realizar login via MNI. exception invoking: postAuthenticate' or\ndemsgerro like '%Softplan.Unj.MniConnector%'or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Response status code does not indicate success: 504 (Gateway Time-out).' or\ndemsgerro like 'Erro na entrega da petição intermediária do MNI Connector. Detalhes: Connection Closed Gracefully.' or\ndemsgerro like '%Response status code does not indicate success: 502 (Bad Gateway).' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: [Erro ao validar arquivo online.pdf.p7s. (Unable to acquire JDBC Connection), Erro ao Entregar Manifestacao Processual]' or\ndemsgerro like 'Erro na entrega da petição intermediária do MNI Connector. Detalhes: O Connector Softplan.Unj.MniConnector.Entregar.Peticao.Intermediaria.WebApi retornou o erro: Status Code: 500 | Código de Erro: 13009 | Mensagem: O SOAP body de resposta está vazio. | Erro:' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Response status code does not indicate success: 503 (Service Temporarily Unavailable).' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: Erro ao realizar login via MNI. exception invoking: loginFailed' or\ndemsgerro like '% CPF não informado%' or\ndemsgerro like 'O serviço do MNI do tribunal remoto retornou o erro: null' or\ndemsgerro like '%Erro ao gravar arquivo no storage%' or\ndemsgerro ilike 'O serviço do MNI do tribunal remoto retornou o erro: org.jbpm.JbpmException: couldn''t signal token ''Token(/)'' : node ''TaskNode(Processo com prazo em curso)'' doesn''t have a default transition' or\ndemsgerro ilike 'O serviço do MNI do tribunal remoto retornou o erro: Response status code does not indicate success: 503 (Service Unavailable).'\nor\ndemsgerro ilike 'O serviço do MNI do tribunal remoto retornou o erro: org.jbpm.JbpmException:%')\nand pet.dtusuinclusao >= current_date - interval '30 days'\norder by pet.dtusuinclusao desc;\n"
  },
  {
    "ordem": 2,
    "nome": "Intimação com problema",
    "arquivo": "02_intimacao_com_problema.sql",
    "descricao": "Intimações que não foram importadas ou respondidas corretamente.",
    "acao": "Reprocessar as intimações e verificar o conector de consulta do teor.",
    "limite": 10,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": {
      "acao": "Reprocessamento de intimações com problema",
      "modo": "manual",
      "campos_chave": [
        "nuprocesso",
        "nuprocessoexterno",
        "dtusuinclusao"
      ],
      "campos_processo": [
        "nuprocesso",
        "nuprocessoexterno"
      ],
      "campo_lotacao": "delocal"
    },
    "sql": "----- Intimação com Problema\n-- Versão revisada (26/11/2026): exclui avisos que ainda estão sendo importados.\n-- Ajuste para o monitor: esajlocal com o esquema saj. explícito.\nselect\n\tloc.delocal,\n\tproc.nuprocesso,\n\te.nuprocessoexterno,\n\te.tpsistema,\n\te.deobservacao,\n\te.dtusuinclusao\nfrom\n\tsaj.efmpintimacao e\ninner join saj.efmpprocesso proc\n\ton e.cdprocesso = proc.cdprocesso\ninner join saj.esajlocal loc\n\ton proc.cdlocal = loc.cdlocal\nwhere\n\te.deobservacao not in (\n\t\t'Vista recebida com sucesso.',\n\t\t'Aguardando Recebimento. Selecione o processo e clique em \"Receber Intimação\".',\n\t\t'Aguardando Recebimento. Selecione o processo e clique em \"\"Receber Intimação\"\".',\n\t\t'Processo cadastrado. Aguarde...',\n\t\t'Sistema recebendo vista do processo. Aguarde...',\n\t\t'Aguardando Importação/Geração do Processo.',\n\t\t'Aviso cadastrado aguardando importação',\n\t\t'Aviso cadastrado aguardando importação.'\n\t)\n\tand e.deobservacao not like 'O serviço do MNI do tribunal remoto retornou o erro: Nenhuma comunicação processual localizada.%'\n\tand e.deobservacao not like 'O serviço do MNI do tribunal remoto retornou o erro: [Aviso Pendente não encontrado, Erro ao Consultar Teor da Comunicação.]%'\n\tand e.dtusuinclusao > current_date - 15\norder by\n\te.dtusuinclusao desc;\n"
  },
  {
    "ordem": 3,
    "nome": "Peticionamentos travados em 'realizando peticionamento'",
    "arquivo": "03_peticionamentos_travados.sql",
    "descricao": "Peticionamentos parados no meio do envio (status 'realizando peticionamento') há mais de 5 minutos.",
    "acao": "Destravar e reenviar.",
    "limite": 10,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": {
      "acao": "Peticionamentos travados",
      "modo": "controle",
      "campos_chave": [
        "cdpeticionamento"
      ],
      "campos_processo": [
        "nuprocesso",
        "nuprocessoexterno"
      ],
      "campo_lotacao": "delocal"
    },
    "sql": "----- Consultar peticionamentos travados em realizando peticionamento\nselect \tproc.nuprocessoexterno,\n\t\tcdpeticionamento,\n\t\tpet.dtusuinclusao,\n\t\tpet.cdusuinclusao,\n\t\tpet.demsgerro,\n\t\t*\nfrom saj.efmppeticionamento pet\njoin saj.efmpprocesso proc on proc.cdprocesso = pet.cdprocesso\nwhere pet.flstatus in (9, 0) and pet.dtusuinclusao < CURRENT_TIMESTAMP - interval '05 minutes'\norder by pet.dtusuinclusao desc;\n"
  },
  {
    "ordem": 4,
    "nome": "Cadastros fora de fluxo",
    "arquivo": "04_cadastros_fora_de_fluxo.sql",
    "descricao": "Processos fora do fluxo/fila inicial esperada para o tipo de local de destino.",
    "acao": "Conferir o processo e movê-lo para a fila de destino indicada na consulta.",
    "limite": 1,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": {
      "acao": "Ajuste de cadastros fora de fluxo",
      "modo": "ao_sumir",
      "campos_chave": [
        "Número MP"
      ],
      "campos_processo": [
        "Número MP"
      ],
      "campo_lotacao": "Destino"
    },
    "sql": "----- Consulta cadastros fora de fluxo versão 2.0\n-- Ajuste para o monitor: tabelas da subconsulta com o esquema saj. explícito.\nSELECT  PROC.NUPROCESSO \t\t\t\t\t\t\t\t\t\tas \"Número MP\",\n\t\tPROC.CDTIPOPROCESSO || ' - ' ||\n\t\tTIPOPROC.DETIPOPROCESSO \t\t\t\t\t\t\t\tas \"Tipo\",\n\t\tcoalesce(REMETENTE.DELOCAL, 'Sem remetente') \t\t\tas \"Remetente\",\n\t\tlocal.cdlocal\t\t\t\t\t\t\t\t\t\t\tas \"Cdlocal destino\",\n\t\tLOCAL.DELOCAL  \t\t\t\t\t \t\t\t\t\t\tas \"Destino\",\n\t\tfilainicial.cdfluxotrabalho \t\t\t\t\t\t\tas \"Subfluxo destino\",\n\t\tcase\n    \t\twhen remetente.cdtipolocal = 12 and local.cdtipolocal not in (18, 19, 1, 8, 9)\n        \t\tthen '659 - Ag. Contrarrazões'\n    \t\twhen remetente.cdtipolocal = 12 and local.cdtipolocal in (18, 19, 1)\n\t\t\tor remetente.cdtipolocal = 9 and local.cdtipolocal <> 8\n\t\t\t\tthen '267 - Encaminhados pelo DAJ'\n\t\t\twhen local.cdtipolocal = 7\n\t\t\t\tthen '3 - Recebido'\n\t\t\twhen local.cdtipolocal = 1\n\t\t\t\tthen '338 - Encaminhado por Outras Lotações'\n    \t\telse '6 - Recebido Outras Lotações'\n\t\tend \t\t\t\t\t\t\t\t\t\t\t\t\tas \"Fila destino\",\n\t\tdate(DIST.DTDISTRIBUICAO)\t\t\t\t\t\t\t\tas \"Data distribuição\",\n\t\ttpdistrib.detipodistrib \t\t\t\t\t\t\t\tas \"Tipo distribuição\",\n\t\tDIST.CDUSUARIO \t\t\t\t\t\t\t\t\t\t\tas \"Usuário\"\nFROM SAJ.EFMPPROCESSO PROC\nLEFT JOIN SAJ.EFMPDISTPROCESSO DIST ON DIST.CDPROCESSO = PROC.CDPROCESSO\n\tAND DIST.NUSEQDISTRIB = (\n\t\tSELECT MAX(DIST2.NUSEQDISTRIB)\n\t\tFROM SAJ.EFMPDISTPROCESSO DIST2\n\t\tWHERE DIST2.CDPROCESSO = DIST.CDPROCESSO\n\t)\njoin saj.efmptipodistrib tpdistrib on tpdistrib.cdtipodistrib = dist.cdtipodistrib\nLEFT JOIN SAJ.ESAJLOCAL REMETENTE ON REMETENTE.CDLOCAL = DIST.CDLOCALORIGEM\nJOIN SAJ.ESAJLOCAL LOCAL ON LOCAL.CDLOCAL = PROC.CDLOCAL\nJOIN SAJ.ESAJSITPROCESSO SIT ON SIT.CDSITUACAOPROCESSO = PROC.CDSITUACAOPROCESSO\n\tAND SIT.CDSITUACAOPROCESSO <> 'C' AND SIT.DESITUACAOPROCESSO NOT IN ('Migrado')\nJOIN SAJ.EFMPTIPOPROCESSO TIPOPROC ON TIPOPROC.CDTIPOPROCESSO = PROC.CDTIPOPROCESSO\nLEFT JOIN SAJ.EWFLOBJETOFILA OBJETOFILA ON OBJETOFILA.CDOBJETO = PROC.CDOBJETO\n\tAND OBJETOFILA.CDOBJETOPAI IS null\nLEFT JOIN SAJ.EWFLFLUXOTRABALHO FLUXO ON FLUXO.CDFLUXOTRABALHO = OBJETOFILA.CDFLUXOTRABALHO\njoin saj.esajobjeto obj on obj.cdobjeto = objetofila.cdobjeto\nleft join saj.efmpfilainicial filainicial on filainicial.cdtipolocal = local.cdtipolocal\n    and filainicial.cdtipoobjeto = obj.cdtipoobjeto\nwhere obj.nufluxoparalelo = 0 --and proc.nuprocesso = '052024000021719'\nand proc.cdprocesso not in (\n\tselect p.cdprocesso\n\tfrom saj.efmpprocesso p\n\tjoin saj.EWFLOBJETOFILA ob on p.cdprocesso = ob.cdprocesso\n\tjoin saj.esajlocal loc on loc.cdlocal = p.cdlocal\n\twhere (ob.cdfluxotrabalho in ('947','948','972','973') and loc.cdlocal = '13001' or loc.cdlocal = '12101') or (loc.cdlocal = '999999')\n) and OBJETOFILA.CDFLUXOTRABALHO NOT IN (\n\tSELECT INICIAL.CDFLUXOTRABALHO\n\tFROM SAJ.EFMPFILAINICIAL INICIAL\n\tWHERE INICIAL.CDTIPOLOCAL = OBJETOFILA.CDTIPOLOCAL\n) OR OBJETOFILA.CDFILA IS null\nORDER BY date(DIST.DTDISTRIBUICAO);\n"
  },
  {
    "ordem": 5,
    "nome": "Intimações vencidas com pendência aberta",
    "arquivo": "05_intimacoes_vencidas_pendencia_aberta.sql",
    "descricao": "Pendências de prazo de intimação vencidas que continuam abertas no sistema.",
    "acao": "Verificar se a intimação foi cumprida e finalizar a pendência.",
    "limite": 1,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": null,
    "sql": "----- Consulta intimações vencidas com a pendência aberta no sistema\nselect *\nfrom saj.esajpendenciaprazo e\njoin saj.efmpprocesso proc on proc.cdprocesso = e.cdprocesso\njoin saj.esajlocal loc on loc.cdlocal = proc.cdlocal\nwhere dependencia = 'Intimação'\n\tand current_date > e.dtvenctoprazo\n\tand (dtcumprimento is null or flpendfinalizada = 'N')\n"
  },
  {
    "ordem": 6,
    "nome": "Processos alocados para usuários da equipe de suporte",
    "arquivo": "06_processos_alocados_usuarios_equipe.sql",
    "descricao": "Processos que ficaram na fila de algum usuário da equipe de suporte.",
    "acao": "Devolver o processo para a fila/usuário correto.",
    "limite": 1,
    "tipoLimite": "maximo",
    "ativa": true,
    "camposAlerta": {
      "nuprocesso": "Processo",
      "cdusuario": "Usuário"
    },
    "registroGlpi": null,
    "sql": "----- Consulta processos alocados para o usuário (usuários da equipe de suporte)\n-- Ajuste para o monitor: EWFLOBJETOFILA com o esquema saj. explícito.\nSELECT\tloc.delocal,\n\tprocesso.nuprocesso,\n\tobjfila.*\nfrom saj.EWFLOBJETOFILA objfila\nINNER JOIN saj.efmpprocesso processo ON processo.cdprocesso = objfila.cdprocesso\nINNER JOIN saj.esajlocal loc ON loc.cdlocal = objfila.cdlocal\nINNER JOIN saj.ewflfluxotrabalho subfluxo on subfluxo.cdfluxotrabalho = objfila.cdfluxotrabalho\nwhere (cdusuario = 'JOAO.MANOEL'\nOR cdusuario = 'BRUNA.CASTOR'\nOR cdusuario = 'FABRICIO.CUNHA'\nOR cdusuario = 'FABIANO.FILHO'\nOR cdusuario = 'MATEUS.REIS'\nor cdusuario = 'THIAGO.ROCHA')\n\tand loc.cdtipolocal <> 30\n\tand subfluxo.cdtipoobjeto <> 6;\n"
  },
  {
    "ordem": 7,
    "nome": "Portal Ouvidoria: formulários eletrônicos (últimos 5 dias)",
    "arquivo": "07_portal_ouvidoria_formulario_eletronico.sql",
    "descricao": "Nenhum processo da Ouvidoria (6001) aberto por Formulário Eletrônico nos últimos 5 dias: o portal pode ter parado de gerar cadastros.",
    "acao": "Verificar se o Portal da Ouvidoria está no ar e se o formulário eletrônico está gerando processos no SAJMP.",
    "limite": 1,
    "tipoLimite": "minimo",
    "ativa": true,
    "camposAlerta": null,
    "registroGlpi": null,
    "sql": "--PORTAL OUVIDORIA\n-- Processos da Ouvidoria (local 6001) abertos por Formulário Eletrônico nos últimos 5 dias.\nSELECT\n    proc.nuprocesso,\n    tpproc.detipoprocesso,\n    e2.detipoatendimento,\n    loc.delocal,\n    proc.dtusuinclusao,\n    proc.cdusuinclusao\nFROM saj.efmpprocesso proc\nJOIN saj.efmptipoatendimento e2\n    ON e2.cdtipoatendimento = proc.cdtipoatendimento\nJOIN saj.esajlocal loc\n    ON loc.cdlocal = proc.cdlocal\nJOIN saj.efmptipoprocesso tpproc\n    ON tpproc.cdtipoprocesso = proc.cdtipoprocesso\nWHERE\n  loc.cdlocal = '6001'\n  AND proc.dtusuinclusao >= CURRENT_DATE - INTERVAL '5 days'\n  AND e2.detipoatendimento = 'Formulário Eletrônico'\norder by proc.dtusuinclusao desc\n"
  }
];
