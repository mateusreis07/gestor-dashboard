# Agente GLPI

Permite atualizar os tickets do GLPI no painel **direto do banco do GLPI**, sem exportar e importar CSV.

## Para quem usa o painel

**Uma vez:** salve o `agente-glpi.exe` (recebido do responsável pelo painel) em qualquer pasta, por exemplo na Área de Trabalho.

**Para atualizar:**
1. Conecte na VPN.
2. Abra o `agente-glpi.exe` e deixe a janela aberta.
3. No painel, vá em **Configurar Visão Oper.**, escolha o mês e clique em **Atualizar do GLPI**.

Não precisa instalar nada. Na primeira vez:
- o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**;
- o Chrome/Edge pode pedir permissão para o site acessar a rede local: clique em **Permitir**.

> O `.exe` contém a senha de leitura do GLPI. Compartilhe só por canais internos (Teams, OneDrive) e nunca o publique no GitHub ou em links abertos.

## Por que um agente local?

O painel roda na Vercel, que não tem acesso ao banco do GLPI (`192.168.164.100`, disponível só pela VPN).
O agente roda no computador de quem está na VPN e funciona assim:

```
Painel (navegador) ──► http://localhost:3335 (agente) ──► banco GLPI (VPN, só leitura)
        │
        └──► API do painel (Vercel) ──► Supabase   (mesmo fluxo do upload de CSV)
```

Os dados saem no mesmo formato do CSV exportado do GLPI, então todos os gráficos continuam iguais.

## Manutenção (gerar o .exe)

Requer Node.js 22.

1. Nesta pasta, copie `.env.example` para `.env` e preencha a `GLPI_DB_PASSWORD`. O `.env` não vai para o git, porque o repositório é público.
2. `npm install`
3. `npm run build:exe` gera `dist/agente-glpi.exe` com a configuração do `.env` embutida.

Para desenvolver sem gerar o `.exe`: `npm start`.

Se precisar mudar algo sem gerar um novo `.exe` (ex.: outra senha), basta colocar um `.env` ao lado do `.exe`: ele tem prioridade sobre a configuração embutida.

Na rede da Softplan (Netskope), se o `npm install` falhar com erro de certificado, defina `NODE_EXTRA_CA_CERTS` apontando para os certificados do Netskope exportados do Windows.

### Link de download no painel (opcional)

Coloque o `.exe` numa pasta interna (OneDrive/SharePoint) e defina `VITE_GLPI_AGENT_DOWNLOAD_URL` com o link nas variáveis de ambiente da Vercel. Quando o agente não for encontrado, o painel mostra o link "Baixar agente-glpi.exe".

## Detalhes

- Consulta a view `glpi.vw_dados_glpi_v2`, filtrando pelo grupo `GLPI_GRUPO` (padrão `residentes_SAJMP`) e pela data de abertura no mês.
- A view repete o chamado uma vez por técnico. O agente agrupa por ID e junta os técnicos separados por vírgula.
- O agente só escuta em `127.0.0.1` e só responde às origens em `ALLOWED_ORIGINS` (padrão: `localhost:5173` e `gestor-dashboard.vercel.app`).
