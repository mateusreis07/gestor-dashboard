import express from 'express';
import { authMiddleware } from '../middleware/auth';

const router = express.Router();

// Configuração de acesso (somente leitura) ao banco do GLPI, entregue apenas a usuários logados.
// O painel repassa esses dados ao agente local (glpi-agent), que roda na VPN e não guarda nenhuma senha.
// Assim o agente-glpi.exe pode ser baixado por um link público sem expor credenciais.
router.get('/config', authMiddleware, (req, res) => {
  const { GLPI_DB_HOST, GLPI_DB_PORT, GLPI_DB_USER, GLPI_DB_PASSWORD, GLPI_GRUPO } = process.env;

  if (!GLPI_DB_HOST || !GLPI_DB_USER || !GLPI_DB_PASSWORD) {
    return res.status(503).json({ error: 'Integração com o GLPI não configurada no servidor (variáveis GLPI_DB_*).' });
  }

  res.set('Cache-Control', 'no-store').json({
    db: {
      host: GLPI_DB_HOST,
      port: Number(GLPI_DB_PORT) || 3306,
      user: GLPI_DB_USER,
      password: GLPI_DB_PASSWORD,
    },
    grupo: GLPI_GRUPO || 'residentes_SAJMP',
  });
});

export default router;
