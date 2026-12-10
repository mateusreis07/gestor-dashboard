# Agente GLPI

Permite atualizar os tickets do GLPI no painel **direto do banco do GLPI**, sem exportar e importar CSV.

## Para quem usa o painel

1. Conecte na VPN.
2. No painel, vá em **Configurar Visão Oper.**, escolha o mês e clique em **Atualizar do GLPI**.
3. Se o agente não estiver aberto, o painel mostra um passo a passo para baixar e abrir o `agente-glpi.exe`. Assim que o agente abre, a atualização continua sozinha.

Nas próximas vezes, basta abrir o `agente-glpi.exe` já baixado. Não precisa instalar nada.

O mesmo agente também preenche (a partir da versão 2.1.0):

- **Indicadores Anuais** → botão **Buscar do SIGPA**: Peticionamento, Novos Extrajudiciais, Documentos Emitidos e Movimentos Taxonômicos do ano, direto do banco do SIGPA (`192.168.164.6`). Cada pessoa usa o **próprio usuário do SIGPA**, que fica salvo só no navegador dela e é enviado apenas ao agente local.
- **Dados Institucionais** → botão **Atualizar do GLPI**: total de chamados do grupo em cada mês do ano escolhido.

Se o agente aberto for de uma versão antiga, o painel pede para fechá-lo e baixar a versão nova.

A partir da versão 2.3.0 o agente também roda as consultas do **Monitor SAJMP** (aba **Monitoramento** do painel do time), que substitui o antigo `MonitorSAJMP.exe`:

- As consultas rodam com sessão **somente leitura** e tempo limite, com o usuário do SIGPA de quem está monitorando.
- O SQL de cada verificação fica no gestor (editável pela tela) e é enviado ao agente a cada consulta.
- Histórico, casos acompanhados, estado dos alertas e a trava de "quem está monitorando" ficam no banco do gestor, compartilhados pelo time.
- O alerta no Teams sai do servidor do gestor (variável `MONITOR_TEAMS_WEBHOOK` na Vercel); o link do webhook não fica no agente nem no código.

A partir da versão 2.4.0 o agente também **registra os chamados do monitoramento no GLPI** (botão **Registrar no GLPI** na aba Monitoramento):

- Como a API REST do GLPI não está habilitada, o agente usa o formulário web (robô portado do `glpi_robo.py`), com o login do analista. A senha só é usada para entrar e não fica guardada; a sessão do GLPI fica na memória do agente por até 15 minutos.
- Cada chamado é anotado no gestor assim que é criado; só uma pessoa registra o mesmo dia por vez. Assim nada é registrado em dobro, mesmo se algo falhar no meio.
- Se o formulário do GLPI mudar (atualização), o robô avisa que não reconheceu a página em vez de enviar algo errado. O primeiro uso real deve ser com **"Teste: registrar só 1 chamado"**.

## Como funciona

O painel roda na Vercel, que não tem acesso ao banco do GLPI (`192.168.164.100`, disponível só pela VPN).
O agente roda no computador de quem está na VPN:

```
Painel (navegador) ──1──► API (Vercel): GET /api/glpi/config   (só para usuários logados)
        │
        ├──2──► http://localhost:3335 (agente) ──► banco GLPI (VPN, só leitura)
        │
        └──3──► API (Vercel): upload dos tickets ──► Supabase   (mesmo fluxo do CSV)
```

- **O agente não guarda senha.** A configuração do GLPI fica nas variáveis de ambiente da API, e o painel a repassa ao agente em cada consulta. Por isso o `.exe` pode ficar num link público.
- Os dados saem no mesmo formato do CSV exportado do GLPI, então todos os gráficos continuam iguais.
- Consulta a view `glpi.vw_dados_glpi_v2`, filtrando pelo grupo (`GLPI_GRUPO`, padrão `residentes_SAJMP`) e pela data de abertura no mês. A view repete o chamado uma vez por técnico; o agente agrupa por ID e junta os técnicos separados por vírgula.
- O agente só escuta em `127.0.0.1` e só responde aos sites em `ALLOWED_ORIGINS` (padrão: `localhost:5173` e `gestor-dashboard.vercel.app`).

## Manutenção

### Variáveis de ambiente da API (Vercel e `server/.env`)

```
GLPI_DB_HOST=192.168.164.100
GLPI_DB_PORT=3306
GLPI_DB_USER=usr_residentes
GLPI_DB_PASSWORD=<senha de leitura>
GLPI_GRUPO=residentes_SAJMP
```

Se a senha do GLPI mudar, basta atualizar `GLPI_DB_PASSWORD` na Vercel. Não precisa gerar um novo `.exe`.

### Gerar e publicar o .exe

Requer Node.js 22.

1. `npm install`
2. `npm run build:exe` gera `dist/agente-glpi.exe`.
3. No GitHub, abra **Releases → Draft a new release**, crie uma tag (ex.: `agente-v2.0.0`), anexe o `agente-glpi.exe` e publique.

O painel baixa de `https://github.com/mateusreis07/gestor-dashboard/releases/latest/download/agente-glpi.exe`, que sempre aponta para o release mais recente. Para usar outro link, defina `VITE_GLPI_AGENT_DOWNLOAD_URL` na Vercel.

Para desenvolver sem gerar o `.exe`: `npm start`.

Na rede da Softplan (Netskope), se o `npm install` falhar com erro de certificado, defina `NODE_EXTRA_CA_CERTS` apontando para os certificados do Netskope exportados do Windows.
