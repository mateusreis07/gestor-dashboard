// Robô de registro no GLPI (CAMP/MPPA) pelo formulário web, já que a API REST não está habilitada.
// Portado do glpi_robo.py do MonitorSAJMP (testado lá com GLPI 10.0.18).
//
// Faz o mesmo que o analista faria no navegador: entra com o usuário e a senha dele, troca para
// o perfil Técnico, abre o formulário de novo chamado e envia. A senha só é usada no login e não
// fica guardada; a sessão do GLPI (cookies) fica só na memória do agente por alguns minutos.
// Se o formulário mudar (atualização do GLPI), o robô avisa que não reconheceu a página em vez de
// enviar algo errado.
const http = require('http');
const https = require('https');
const { Parser } = require('htmlparser2');

class ErroGLPI extends Error {}

// ------------------------------------------------------------------ leitura dos formulários
// Segue a regra do navegador: um <form> dentro de outro é ignorado (os campos continuam no de fora)
// e o primeiro </form> fecha o formulário aberto. Campos com form="id" vão para o formulário com esse id.
// (O GLPI 10 tem formulários aninhados na tela de chamado.)
const lerPagina = (html) => {
  const forms = [];
  const links = [];
  let form = null, select = null, textarea = null, link = null;
  const destino = (a) => (a.form ? forms.find(f => f.id === a.form) || form : form);

  const parser = new Parser({
    onopentag(tag, a) {
      if (tag === 'form') {
        if (!form) {
          form = { id: a.id || '', action: a.action || '', method: (a.method || 'get').toLowerCase(), campos: [] };
          forms.push(form);
        }
        return;
      }
      if (tag === 'a' && a.href) {
        link = { href: a.href, texto: '' };
        links.push(link);
      }
      const d = destino(a);
      if (tag === 'option' && select) {
        const v = a.value ?? '';
        if (select.primeiro === null) select.primeiro = v;
        if ('selected' in a) select.value = v;
        return;
      }
      if (!d) return;
      if (tag === 'input') {
        const tipo = (a.type || 'text').toLowerCase();
        if (a.name && !['file', 'submit', 'button', 'image', 'reset'].includes(tipo)) {
          if ((tipo === 'checkbox' || tipo === 'radio') && !('checked' in a)) return;
          d.campos.push({ name: a.name, value: a.value ?? '', type: tipo, id: a.id || '' });
        }
      } else if (tag === 'button' && a.name) {
        d.campos.push({ name: a.name, value: a.value ?? '', type: 'button', id: a.id || '' });
      } else if (tag === 'select' && a.name) {
        select = { name: a.name, value: null, primeiro: null, multiple: 'multiple' in a, destino: d };
      } else if (tag === 'textarea' && a.name) {
        textarea = { name: a.name, value: '', destino: d };
      }
    },
    ontext(t) {
      if (textarea) textarea.value += t;
      if (link) link.texto += t;
    },
    onclosetag(tag) {
      if (tag === 'form') form = null;
      else if (tag === 'a') link = null;
      else if (tag === 'select' && select) {
        if (!select.multiple) select.destino.campos.push({ name: select.name, value: select.value ?? select.primeiro ?? '', type: 'select' });
        select = null;
      } else if (tag === 'textarea' && textarea) {
        textarea.destino.campos.push({ name: textarea.name, value: textarea.value, type: 'textarea' });
        textarea = null;
      }
    }
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  parser.write(html);
  parser.end();
  return { forms, links };
};

const escaparHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const desescaparHtml = (s) => s
  .replace(/&quot;/g, '"').replace(/&#0*39;|&#x0*27;|&apos;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

// Descrição em texto simples -> HTML do campo de descrição do GLPI
const textoParaHtml = (texto) => texto.replace(/\r\n/g, '\n').split('\n\n')
  .map(p => '<p>' + p.split('\n').map(escaparHtml).join('<br>') + '</p>').join('');

// ------------------------------------------------------------------ HTTP com cookies (sessão do GLPI)
class Navegador {
  constructor(verificarSsl, timeoutMs = 30000) {
    this.cookies = new Map();
    this.verificarSsl = verificarSsl;
    this.timeoutMs = timeoutMs;
  }

  _cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  _guardarCookies(headers) {
    for (const c of [].concat(headers['set-cookie'] || [])) {
      const [par] = c.split(';');
      const i = par.indexOf('=');
      if (i <= 0) continue;
      const nome = par.slice(0, i).trim();
      const valor = par.slice(i + 1).trim();
      if (/;\s*max-age=0/i.test(c) || valor === 'deleted') this.cookies.delete(nome);
      else this.cookies.set(nome, valor);
    }
  }

  _uma(metodo, url, corpo, headers) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: metodo,
        rejectUnauthorized: this.verificarSsl,
        headers: {
          'User-Agent': 'GestorMonitorSAJMP/1.0 (registro de monitoramento)',
          'Accept': 'text/html,application/xhtml+xml,*/*',
          ...(this.cookies.size ? { Cookie: this._cookieHeader() } : {}),
          ...(corpo !== null ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(corpo) } : {}),
          ...headers
        },
        timeout: this.timeoutMs
      }, (res) => {
        const partes = [];
        res.on('data', (p) => partes.push(p));
        res.on('end', () => {
          this._guardarCookies(res.headers);
          resolve({ status: res.statusCode, headers: res.headers, texto: Buffer.concat(partes).toString('utf8') });
        });
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error('Tempo esgotado ao acessar o GLPI'), { code: 'ETIMEDOUT' })));
      req.on('error', reject);
      if (corpo !== null) req.write(corpo);
      req.end();
    });
  }

  // Segue redirecionamentos como o navegador; devolve a URL final
  async pedir(metodo, url, corpo = null, headers = {}) {
    let atual = url, m = metodo, c = corpo;
    for (let i = 0; i < 10; i++) {
      const r = await this._uma(m, atual, c, headers);
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
        atual = new URL(r.headers.location, atual).toString();
        if (r.status !== 307 && r.status !== 308) { m = 'GET'; c = null; }
        continue;
      }
      if (r.status >= 400) throw new ErroGLPI(`O GLPI respondeu com erro ${r.status} em ${new URL(atual).pathname}.`);
      return { url: atual, texto: r.texto };
    }
    throw new ErroGLPI('O GLPI redirecionou vezes demais.');
  }

  get(url, headers) { return this.pedir('GET', url, null, headers); }

  post(url, pares, headers) {
    const corpo = new URLSearchParams(pares).toString();
    return this.pedir('POST', url, corpo, headers);
  }
}

// ------------------------------------------------------------------ sessão do GLPI
class SessaoGLPI {
  constructor(urlBase, verificarSsl = true) {
    this.base = urlBase.replace(/\/+$/, '') + '/';
    this.nav = new Navegador(verificarSsl);
    this.usuarioId = null;
  }

  url(caminho) { return new URL(caminho.replace(/^\/+/, ''), this.base).toString(); }

  async entrar(usuario, senha) {
    const r = await this.nav.get(this.url('index.php'));
    const form = lerPagina(r.texto).forms.find(f => f.action.includes('login.php'));
    if (!form) throw new ErroGLPI('Página de login do GLPI não reconhecida.');
    const dados = [];
    let campoUsuario = null, campoSenha = null;
    for (const c of form.campos) {
      if (c.type === 'password' && !campoSenha) { campoSenha = c.name; continue; }
      if (['text', 'email'].includes(c.type) && !campoUsuario && (c.name.includes('login') || c.id === 'login_name' || c.name.startsWith('field'))) {
        campoUsuario = c.name;
        continue;
      }
      if (c.type === 'checkbox') continue; // "Lembrar de mim": não marcar
      dados.push([c.name, c.value]);
    }
    if (!campoUsuario || !campoSenha) throw new ErroGLPI('Campos de usuário/senha não encontrados na página de login.');
    dados.push([campoUsuario, usuario], [campoSenha, senha]);
    const r2 = await this.nav.post(new URL(form.action, r.url).toString(), dados);
    const voltouAoLogin = r2.url.includes('login.php') || (r2.url.includes('index.php') && r2.url.includes('error='))
      || lerPagina(r2.texto).forms.some(f => f.action.includes('login.php'));
    if (voltouAoLogin) throw new ErroGLPI('Usuário ou senha do GLPI incorretos (ou a conta não tem acesso).');
    return true;
  }

  async usarPerfil(nomePerfil = 'Técnico') {
    const r = await this.nav.get(this.url('front/central.php'));
    for (const l of lerPagina(r.texto).links) {
      if (l.href.includes('newprofile=') && l.texto.trim().toLowerCase() === nomePerfil.toLowerCase()) {
        await this.nav.get(new URL(l.href, r.url).toString());
        return true;
      }
    }
    // sem link de troca: a pessoa pode ter só esse perfil; o formulário dirá se dá para abrir chamado
    return false;
  }

  async formularioNovo() {
    const r = await this.nav.get(this.url('front/ticket.form.php'));
    if (!r.url.includes('ticket.form.php')) {
      throw new ErroGLPI('O GLPI não abriu o formulário de chamado (perfil sem permissão? está no perfil Técnico?).');
    }
    let html = r.texto;
    let origem = 'página';
    let form = lerPagina(html).forms.find(f => f.campos.some(c => c.name === 'add'));
    if (!form) {
      // GLPI 10: o formulário vem por AJAX, na aba principal (ajax/common.tabs.php, aba Ticket$main)
      const alvo = new URL(r.url).pathname;
      const q = new URLSearchParams({ _glpi_tab: 'Ticket$main', _target: alvo, _itemtype: 'Ticket', id: '0' });
      const ra = await this.nav.get(this.url('ajax/common.tabs.php') + '?' + q.toString(), { 'X-Requested-With': 'XMLHttpRequest', Referer: r.url });
      html = ra.texto;
      origem = 'aba AJAX';
      form = lerPagina(html).forms.find(f => f.campos.some(c => c.name === 'add'));
    }
    if (!form) throw new ErroGLPI('Formulário de novo chamado não reconhecido.');
    // paginaHtml: a página principal (no GLPI 10 o token de segurança também fica no <meta> do cabeçalho)
    return { url: r.url, form, html, paginaHtml: r.texto, origem };
  }

  // Token de segurança (CSRF) do GLPI fora do formulário: campo oculto em outro trecho do HTML
  // ou o <meta property="glpi:csrf_token"> do cabeçalho (GLPI 10)
  static tokenNoHtml(...htmls) {
    for (const h of htmls) {
      if (!h) continue;
      const m = /name=["']_glpi_csrf_token["'][^>]*?value=["']([^"']+)["']/i.exec(h)
        || /value=["']([^"']+)["'][^>]*?name=["']_glpi_csrf_token["']/i.exec(h)
        || /<meta[^>]+(?:property|name)=["']glpi:csrf_token["'][^>]*content=["']([^"']+)["']/i.exec(h)
        || /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']glpi:csrf_token["']/i.exec(h);
      if (m) return m[1];
    }
    return null;
  }

  // Número do usuário logado. No GLPI 10 o campo _actors vem vazio (o JavaScript da página o preenche);
  // o requerente padrão (o próprio usuário) está na opção selecionada 'User_NNN' do campo de requerente.
  static usuarioDoFormulario(valores, html) {
    try {
      const atores = JSON.parse(desescaparHtml(valores._actors || ''));
      const id = atores?.requester?.[0]?.items_id;
      if (id !== undefined && id !== null) return String(id);
    } catch { /* segue para o HTML */ }
    const m = /value="User_(\d+)"[^>]*?contentuser_opt_requesterUser\1/.exec(html)
      || /<option[^>]*\bselected\b[^>]*value="User_(\d+)"/.exec(html)
      || /value="User_(\d+)"/.exec(html);
    return m ? m[1] : null;
  }

  // campos: { type, status, itilcategories_id, requesttypes_id, locations_id }
  async criarChamado(titulo, descricaoHtml, campos, grupoAtribuido) {
    const { url, form, html, paginaHtml, origem } = await this.formularioNovo();
    const valores = {};
    const ordem = [];
    for (const c of form.campos) {
      if (c.name.startsWith('_plugin_tag_tag_values') || c.name.startsWith('_notifications_')) continue;
      if (c.name === 'purge' || c.name === 'tickets_id') continue; // do formulário de vínculo aninhado
      if (!(c.name in valores)) ordem.push(c.name);
      valores[c.name] = c.value;
    }
    // Diagnóstico sem dados sensíveis: só os NOMES dos campos encontrados
    const campos_encontrados = () => `Formulário lido da ${origem} (ação "${form.action || '(vazia)'}"); campos encontrados: ${ordem.join(', ') || '(nenhum)'}.`;

    // Token de segurança: no formulário ou, no GLPI 10, em outro trecho/cabeçalho da página
    if (!valores._glpi_csrf_token) {
      const token = SessaoGLPI.tokenNoHtml(html, paginaHtml);
      if (!token) throw new ErroGLPI(`O formulário de chamado veio sem o token de segurança do GLPI. ${campos_encontrados()}`);
      if (!('_glpi_csrf_token' in valores)) ordem.unshift('_glpi_csrf_token');
      valores._glpi_csrf_token = token;
    }
    // _actors (requerente/atribuídos) é preenchido abaixo pelo robô; se o formulário não tiver o campo, ele é incluído
    for (const k of ['name', 'content', '_actors']) if (!ordem.includes(k)) ordem.push(k);
    if (!ordem.includes('add')) ordem.push('add');

    const uid = SessaoGLPI.usuarioDoFormulario(valores, html);
    if (!uid) throw new ErroGLPI(`Não foi possível identificar o usuário logado no formulário. ${campos_encontrados()}`);
    this.usuarioId = uid;
    const usuario = { itemtype: 'User', items_id: uid, use_notification: 1, alternative_email: '' };
    const atores = {
      requester: [usuario], observer: [],
      assign: [usuario, { itemtype: 'Group', items_id: String(grupoAtribuido), use_notification: 0, alternative_email: '' }]
    };
    for (const [k, v] of Object.entries(campos)) valores[k] = String(v);
    Object.assign(valores, { name: titulo, content: descricaoHtml, _actors: JSON.stringify(atores), add: '' });
    for (const k of Object.keys(campos)) if (!ordem.includes(k)) ordem.push(k);
    const dados = ordem.map(k => [k, valores[k]]);
    const r = await this.nav.post(new URL(form.action || 'ticket.form.php', url).toString(), dados, { Referer: url });
    let m = /ticket\.form\.php\?id=(\d+)/.exec(r.url);
    if (!m) {
      // "Item adicionado com sucesso: <a href='...ticket.form.php?id=NNN'>Chamado (NNN)</a>",
      // que pode vir dentro de um script (com \/ e <)
      let t = r.texto.replace(/\\\//g, '/');
      t = t.replace(/\\u00([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      t = desescaparHtml(t);
      m = /(?:adicionado|added)[\s\S]{0,300}?ticket\.form\.php\?id=(\d+)/i.exec(t);
    }
    if (!m) throw new ErroGLPI('O GLPI não confirmou a criação do chamado. Confira no GLPI antes de tentar de novo.');
    return Number(m[1]);
  }
}

// ------------------------------------------------------------------ sessões abertas no agente
const SESSAO_MIN = 15;
const sessoes = new Map();

const limparVencidas = () => {
  const agora = Date.now();
  for (const [id, s] of sessoes) if (agora - s.uso > SESSAO_MIN * 60000) sessoes.delete(id);
};

const abrirSessao = async ({ url, usuario, senha, perfil, verificarSsl }) => {
  limparVencidas();
  const s = new SessaoGLPI(url, verificarSsl !== false);
  await s.entrar(usuario, senha);
  await s.usarPerfil(perfil || 'Técnico');
  const id = require('crypto').randomUUID();
  sessoes.set(id, { sessao: s, uso: Date.now() });
  return id;
};

const pegarSessao = (id) => {
  limparVencidas();
  const s = sessoes.get(id);
  if (!s) throw new ErroGLPI('A sessão do GLPI expirou. Registre de novo (os chamados já criados não serão repetidos).');
  s.uso = Date.now();
  return s.sessao;
};

const encerrarSessao = (id) => sessoes.delete(id);

module.exports = { ErroGLPI, SessaoGLPI, lerPagina, textoParaHtml, abrirSessao, pegarSessao, encerrarSessao };
