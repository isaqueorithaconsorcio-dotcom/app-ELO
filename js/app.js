/**
 * app.js — navegação entre telas + lógica de cada uma.
 * Estrutura: cada <section id="scr-NOME" class="screen"> no index.html
 * é mostrada/escondida por goTo(nome). O estado do app fica em App.state.
 */

const DEFAULT_WA_TEMPLATES = [
  { label: 'Primeiro contato', text: 'Oi! Foi um prazer falar com você agora. Fico à disposição por aqui.' },
  { label: 'Reunião marcada', text: 'Perfeito, nossa reunião está confirmada! Qualquer coisa me chama por aqui.' },
  { label: 'Não atendeu', text: 'Oi! Tentei te ligar agora e não consegui. Quando puder, me chama por aqui ou combinamos um horário.' },
];

const App = {
  state: {
    config: Store.get('config') || null,
    currentList: Store.get('currentList') || null,
    currentContact: null,
    skippedIds: [],
    skippedStack: [],
    lastLogSummary: null,
  },

  init() {
    this.bindGlobalEvents();
    Store.flushQueue();
    this.goTo('splash');
    setTimeout(() => {
      if (this.isAuthenticatedToday()) this.afterAuth();
      else this.goTo('password');
    }, 1400);
  },

  isAuthenticatedToday() {
    return Store.get('authDate') === new Date().toDateString();
  },

  afterAuth() {
    if (this.state.config && this.state.config.nome) {
      this.goTo('home');
      this.refreshHomeProgress();
    } else {
      this.goTo('welcome');
    }
  },

  goTo(name, opts = {}) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const el = document.getElementById('scr-' + name);
    if (el) el.classList.add('active');
    window.scrollTo(0, 0);

    const navScreens = ['home', 'lists', 'agenda', 'reports', 'settings', 'achievements'];
    const nav = document.getElementById('bottom-nav');
    nav.classList.toggle('show', navScreens.includes(name));
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.nav === name));

    const noHistory = ['splash', 'password', 'log', 'whats', 'history'];
    if (!opts.fromPopstate && !noHistory.includes(name)) {
      if (!history.state || history.state.screen !== name) history.pushState({ screen: name }, '', '#' + name);
    }

    if (!opts.skipLoader) {
      const loaders = { home: this.loadHomeDashboard, lists: this.loadLists, dialer: this.loadDialer, reports: this.loadReports,
        achievements: this.loadAchievements, history: this.loadHistory, import: this.resetImportForm,
        settings: this.fillSettingsForm, summary: this.loadSummaryScreen, agenda: this.loadAgenda };
      if (loaders[name]) loaders[name].call(this);
    }
  },

  toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2200);
  },

  bindGlobalEvents() {
    window.addEventListener('popstate', (e) => {
      const screen = (e.state && e.state.screen) || 'home';
      this.goTo(screen, { fromPopstate: true });
    });

    document.addEventListener('click', (e) => {
      const back = e.target.closest('[data-goback]');
      if (back) { history.back(); return; }
      const g = e.target.closest('[data-goto]');
      if (g) this.goTo(g.dataset.goto);
    });

    document.getElementById('form-password').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('password-input');
      if (input.value === APP_PASSWORD) {
        Store.set('authDate', new Date().toDateString());
        document.getElementById('password-error').style.display = 'none';
        input.value = '';
        this.afterAuth();
      } else {
        document.getElementById('password-error').style.display = 'block';
      }
    });

    document.getElementById('form-identification').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveIdentification(new FormData(e.target));
    });

    document.getElementById('form-import').addEventListener('submit', (e) => {
      e.preventDefault();
      this.importContacts(new FormData(e.target));
    });

    document.getElementById('import-file').addEventListener('change', (e) => this.handleFileSelect(e));

    document.getElementById('btn-call-now').addEventListener('click', () => this.startCall());
    document.getElementById('btn-skip-contact').addEventListener('click', () => this.skipContact());
    document.getElementById('btn-undo-skip').addEventListener('click', () => this.undoSkip());
    document.getElementById('btn-reset-list').addEventListener('click', () => this.resetListPrompt());
    document.getElementById('home-avatar').addEventListener('click', () => document.getElementById('avatar-file-input').click());
    document.getElementById('avatar-file-input').addEventListener('change', (e) => this.handleAvatarSelect(e));

    document.querySelectorAll('.status-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.status-chip').forEach(c => c.classList.remove('selected'));
        chip.classList.add('selected');
        document.getElementById('selected-status').value = chip.dataset.status;
      });
    });

    document.getElementById('form-log').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveCallLog(new FormData(e.target));
    });

    document.querySelectorAll('.report-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.report-tab').forEach(t => t.classList.remove('selected'));
        tab.classList.add('selected');
        this.loadReports(tab.dataset.period);
      });
    });

    document.getElementById('form-settings').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveSettings(new FormData(e.target));
    });

    document.getElementById('btn-add-wa-template').addEventListener('click', () => this.addWaTemplateRow());
    document.getElementById('btn-save-wa-templates').addEventListener('click', () => this.saveWaTemplates());
    document.getElementById('settings-wa-templates').addEventListener('click', (e) => {
      const btn = e.target.closest('.wa-remove');
      if (!btn) return;
      const row = btn.closest('.wa-template-row');
      const templates = this.collectWaTemplatesFromDOM();
      templates.splice(Number(row.dataset.index), 1);
      Store.set('waTemplates', templates);
      this.renderWaTemplatesEditor();
    });
  },

  // ---------- Identificação ----------
  async saveIdentification(fd) {
    const config = {
      nome: fd.get('nome'),
      metaLigacoes: Number(fd.get('metaLigacoes')),
      metaReunioes: Number(fd.get('metaReunioes')),
    };
    Store.set('config', config);
    this.state.config = config;
    try { await API.saveConfig(config); }
    catch (err) { Store.queueCall('saveConfig', config); this.toast('Salvo localmente. Sincroniza quando houver conexão.'); }
    this.goTo('home');
    this.refreshHomeProgress();
  },

  getGreeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Bom dia';
    if (h < 18) return 'Boa tarde';
    return 'Boa noite';
  },

  refreshHomeProgress() {
    const c = this.state.config;
    if (!c) return;
    document.getElementById('home-greeting').textContent = this.getGreeting();
    document.getElementById('home-username').textContent = c.nome.split(' ')[0];
    document.getElementById('home-date').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    this.renderHomeAvatar();
    const feitas = Store.get('callsToday') || 0;
    const reunioes = Store.get('meetingsToday') || 0;
    this.setProgress('progress-calls', feitas, c.metaLigacoes, 'calls-label');
    this.setProgress('progress-meetings', reunioes, c.metaReunioes, 'meetings-label');
  },

  renderHomeAvatar() {
    const el = document.getElementById('home-avatar');
    if (!el) return;
    const photo = Store.get('avatarPhoto');
    if (photo) {
      el.style.backgroundImage = `url(${photo})`;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.textContent = '';
    } else {
      el.style.backgroundImage = 'none';
      const c = this.state.config || {};
      el.textContent = c.nome ? c.nome.trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase() : '?';
    }
  },

  handleAvatarSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        Store.set('avatarPhoto', canvas.toDataURL('image/jpeg', 0.85));
        this.renderHomeAvatar();
        this.toast('Foto atualizada neste aparelho.');
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  },

  async loadHomeDashboard() {
    this.refreshHomeProgress();

    const agendaBox = document.getElementById('home-agenda-summary');
    agendaBox.innerHTML = '<p class="label">Carregando agenda...</p>';
    try {
      const items = await API.call('getAgenda');
      const hoje = new Date().toDateString();
      const parseItemDate = (c) => new Date((c.proximoRetorno || '') + 'T' + (c.proximaHora || '00:00'));
      const atrasados = items.filter((c) => parseItemDate(c) < new Date() && parseItemDate(c).toDateString() !== hoje).length;
      const hojeCount = items.filter((c) => parseItemDate(c).toDateString() === hoje).length;
      agendaBox.innerHTML = items.length
        ? `<p style="font-size:14px;font-weight:600;margin:0">📅 ${items.length} retorno${items.length > 1 ? 's' : ''} pendente${items.length > 1 ? 's' : ''}</p>
           <p class="label" style="margin:4px 0 0">${atrasados ? atrasados + ' atrasado' + (atrasados > 1 ? 's' : '') + ' · ' : ''}${hojeCount} hoje · toque pra ver</p>`
        : '<p style="font-size:13px;font-weight:600;margin:0">Nenhum retorno pendente 🎉</p>';
    } catch (err) {
      agendaBox.innerHTML = '<p class="label">Não foi possível carregar a agenda.</p>';
    }

    const reportBox = document.getElementById('home-report-summary');
    reportBox.innerHTML = '<p class="label">Carregando relatório...</p>';
    try {
      const r = await API.getReports('daily');
      reportBox.innerHTML = `<p class="label" style="margin:0 0 6px">Hoje</p>
        <div style="display:flex;gap:20px">
          <div><p style="font-size:18px;font-weight:700;margin:0">${r.ligacoes}</p><p class="label" style="margin:0">ligações</p></div>
          <div><p style="font-size:18px;font-weight:700;margin:0">${r.reunioes}</p><p class="label" style="margin:0">reuniões</p></div>
          <div><p style="font-size:18px;font-weight:700;margin:0">${r.vendas}</p><p class="label" style="margin:0">vendas</p></div>
        </div>`;
    } catch (err) {
      reportBox.innerHTML = '<p class="label">Não foi possível carregar o relatório.</p>';
    }

    const achBox = document.getElementById('home-achievement-summary');
    achBox.innerHTML = '<p class="label">Carregando conquistas...</p>';
    try {
      const list = await API.getAchievements();
      const next = list.find((a) => !a.unlocked);
      achBox.innerHTML = next
        ? `<p class="label" style="margin:0 0 2px">Próxima conquista</p><p style="font-size:14px;font-weight:600;margin:0">🏆 ${next.titulo} — ${next.progresso}</p>`
        : '<p style="font-size:13px;font-weight:600;margin:0">Todas as conquistas desbloqueadas 🏆</p>';
    } catch (err) {
      achBox.innerHTML = '<p class="label">Não foi possível carregar as conquistas.</p>';
    }
  },

  setProgress(barId, done, goal, labelId) {
    const pct = goal ? Math.min(100, Math.round((done / goal) * 100)) : 0;
    document.getElementById(barId).style.width = pct + '%';
    document.getElementById(labelId).textContent = done + ' / ' + goal;
  },

  // ---------- Importação / Listas ----------
  resetImportForm() {
    this.state.fileContacts = null;
    const fileInput = document.getElementById('import-file');
    if (fileInput) fileInput.value = '';
    const info = document.getElementById('import-file-info');
    if (info) info.textContent = '';
  },

  // Normaliza texto de cabeçalho: remove acentos, espaços e deixa minúsculo
  normalizeHeader(s) {
    return (s || '').toString().trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  },

  // Converte uma matriz de linhas (array de arrays) em objetos de contato,
  // detectando automaticamente se a primeira linha é um cabeçalho reconhecível.
  parseRows(rows) {
    const known = ['nome', 'telefone', 'empresa', 'cidade', 'cargo', 'observacoes'];
    if (!rows.length) return [];
    const firstRow = rows[0].map((c) => this.normalizeHeader(c));
    const hasHeader = firstRow.includes('nome') && firstRow.includes('telefone');
    const headers = hasHeader ? firstRow : ['nome', 'telefone', 'empresa', 'cidade'];
    const dataRows = hasHeader ? rows.slice(1) : rows;
    return dataRows
      .filter((r) => r && r.length && r[0])
      .map((r) => {
        const obj = {};
        headers.forEach((h, i) => { if (known.includes(h)) obj[h] = (r[i] ?? '').toString().trim(); });
        return obj.nome && obj.telefone ? obj : null;
      })
      .filter(Boolean);
  },

  parseCSV(text) {
    const firstLine = text.split('\n')[0] || '';
    const delim = firstLine.includes(';') ? ';' : ',';
    const rows = text.trim().split('\n').map((line) => line.split(delim).map((c) => c.trim().replace(/^"|"$/g, '')));
    return this.parseRows(rows);
  },

  async handleFileSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    const info = document.getElementById('import-file-info');
    try {
      let contacts = [];
      if (ext === 'csv') {
        const text = await file.text();
        contacts = this.parseCSV(text);
      } else {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        contacts = this.parseRows(rows);
      }
      if (!contacts.length) {
        info.textContent = 'Não encontrei contatos válidos nesse arquivo (confira as colunas nome/telefone).';
        this.state.fileContacts = null;
        return;
      }
      this.state.fileContacts = contacts;
      info.textContent = `"${file.name}" — ${contacts.length} contatos encontrados.`;
      const listNameInput = document.querySelector('[name="listName"]');
      if (listNameInput && !listNameInput.value) listNameInput.value = file.name.replace(/\.[^.]+$/, '');
    } catch (err) {
      info.textContent = 'Não consegui ler esse arquivo. Verifique se é um CSV ou Excel válido.';
      this.state.fileContacts = null;
    }
  },

  async importContacts(fd) {
    const listName = fd.get('listName');
    let contacts = this.state.fileContacts;
    if (!contacts || !contacts.length) {
      const raw = (fd.get('rawData') || '').trim();
      if (raw) {
        contacts = raw.split('\n').filter(Boolean).map((line) => {
          const [nome, telefone, empresa = '', cidade = ''] = line.split(',').map((s) => s.trim());
          return { nome, telefone, empresa, cidade };
        });
      }
    }
    if (!contacts || !contacts.length) { this.toast('Envie um arquivo ou cole ao menos um contato.'); return; }

    const submitBtn = document.getElementById('btn-import-submit');
    const progress = document.getElementById('import-progress');
    const progressText = document.getElementById('import-progress-text');
    submitBtn.disabled = true;
    progress.style.display = 'block';
    progressText.textContent = `Importando ${contacts.length} contatos...`;

    const importId = (crypto.randomUUID && crypto.randomUUID()) || ('imp_' + Date.now() + '_' + Math.random());
    try {
      await API.importContacts(listName, contacts, importId);
      progressText.textContent = 'Importação concluída com sucesso!';
    } catch (err) {
      Store.queueCall('importContacts', { listName, contacts, importId });
      progressText.textContent = 'Sem conexão — será enviado assim que possível.';
    }
    await new Promise((r) => setTimeout(r, 900));
    progress.style.display = 'none';
    submitBtn.disabled = false;
    Store.set('currentList', listName);
    this.state.currentList = listName;
    this.goTo('summary');
  },

  async loadLists() {
    const container = document.getElementById('lists-container');
    container.innerHTML = '<p class="label">Carregando...</p>';
    try {
      const lists = await API.getLists();
      container.innerHTML = lists.map(l => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span style="font-weight:600;font-size:14px">${l.nome}</span>
            <span class="tag ${l.pct === 100 ? 'tag-green' : l.pct === 0 ? 'tag-gray' : 'tag-blue'}">${l.status}</span>
          </div>
          <p class="label" style="margin:6px 0 0">${l.qtd} contatos</p>
          <div class="progress"><div style="width:${l.pct}%;background:var(--blue)"></div></div>
          <div style="display:flex;gap:6px;margin-top:6px">
            <button class="btn btn-secondary" style="padding:8px;flex:1" onclick="App.openList('${l.nome}')">abrir</button>
            <button class="btn btn-ghost" style="padding:8px;flex:0" onclick="App.renameList('${l.nome}')">renomear</button>
            <button class="btn btn-ghost" style="padding:8px;flex:0;color:var(--red)" onclick="App.deleteListPrompt('${l.nome}')">excluir</button>
          </div>
        </div>`).join('');
    } catch (err) {
      container.innerHTML = '<p class="label">Não foi possível carregar as listas agora.</p>';
    }
  },

  openList(name) {
    Store.set('currentList', name);
    this.state.currentList = name;
    this.goTo('summary');
  },

  async loadSummaryScreen() {
    const name = this.state.currentList;
    document.getElementById('summary-list-name').textContent = name || 'Lista';
    document.getElementById('summary-list-count').textContent = '...';
    const container = document.getElementById('summary-contacts');
    container.innerHTML = '<p class="label">Carregando contatos...</p>';
    try {
      const contacts = await API.getListContacts(name);
      document.getElementById('summary-list-count').textContent = contacts.length;
      container.innerHTML = contacts.map((c) => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;cursor:pointer" data-open-contact="${c.id}">
          <div><p style="font-size:13px;font-weight:600;margin:0">${c.nome}</p><p class="label" style="margin:0">${c.telefone}</p></div>
          ${c.status ? '<span class="tag tag-orange">' + c.status + '</span>' : '<span class="tag tag-gray">pendente</span>'}
        </div>`).join('') || '<p class="label">Nenhum contato nessa lista.</p>';
      container.querySelectorAll('[data-open-contact]').forEach((row) => {
        row.addEventListener('click', () => {
          const contact = contacts.find((c) => c.id === row.dataset.openContact);
          this.openContactDetail(contact);
        });
      });
    } catch (err) {
      document.getElementById('summary-list-count').textContent = '?';
      container.innerHTML = '<p class="label">Não foi possível carregar os contatos agora.</p>';
    }
  },

  // Abre um contato específico direto (fora da fila de "próximo"), reaproveitando a tela de discagem.
  openContactDetail(contact) {
    if (!contact) return;
    this.state.currentContact = contact;
    this.state.dialerListName = null; // força recarregar a fila normal se ele "pular" a partir daqui
    this.goTo('dialer', { skipLoader: true });
    this.renderDialerCard(contact);
    this.updateUndoButton();
  },

  async resetListPrompt() {
    const name = this.state.currentList;
    if (!confirm(`Reiniciar "${name}"? Todos os contatos voltam a ficar pendentes (o histórico não é apagado).`)) return;
    try {
      await API.call('resetList', { listName: name });
      this.toast('Lista reiniciada.');
      this.loadSummaryScreen();
    } catch (err) {
      this.toast('Erro: ' + err.message);
    }
  },

  async renameList(oldName) {
    const newName = prompt('Novo nome da lista:', oldName);
    if (!newName || !newName.trim() || newName.trim() === oldName) return;
    try {
      await API.call('renameList', { oldName, newName: newName.trim() });
      if (this.state.currentList === oldName) { this.state.currentList = newName.trim(); Store.set('currentList', newName.trim()); }
      this.toast('Lista renomeada.');
      this.loadLists();
    } catch (err) {
      this.toast('Erro: ' + err.message);
    }
  },

  async deleteListPrompt(name) {
    if (!confirm(`Excluir a lista "${name}" e todos os seus contatos? Essa ação não pode ser desfeita.`)) return;
    try {
      await API.call('deleteList', { listName: name });
      this.toast('Lista excluída.');
      this.loadLists();
    } catch (err) {
      this.toast('Erro: ' + err.message);
    }
  },

  // ---------- Discador ----------
  async loadDialer() {
    const listName = this.state.currentList;
    if (this.state.dialerListName !== listName) {
      this.state.skippedIds = [];
      this.state.skippedStack = [];
      this.state.dialerListName = listName;
    }
    const card = document.getElementById('dialer-card');
    card.innerHTML = '<p class="label">Carregando próximo contato...</p>';
    try {
      const contact = await API.getNextContact(listName, this.state.skippedIds);
      if (!contact) { card.innerHTML = '<p class="label">Lista concluída! 🎉</p>'; this.updateUndoButton(); return; }
      this.state.currentContact = contact;
      this.renderDialerCard(contact);
    } catch (err) {
      card.innerHTML = '<p class="label">Não foi possível carregar o contato. Verifique sua conexão.</p>';
    }
    this.updateUndoButton();
  },

  renderDialerCard(contact) {
    const card = document.getElementById('dialer-card');
    const initials = (contact.nome || '?').trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
    card.innerHTML = `
      <div style="display:flex;gap:12px;align-items:flex-start;margin-bottom:10px">
        <div class="avatar">${initials}</div>
        <div>
          <p style="font-size:17px;font-weight:600;margin:0">${contact.nome}</p>
          <p class="label" style="margin:2px 0 0">${contact.empresa || ''} ${contact.cidade ? '· ' + contact.cidade : ''}</p>
        </div>
      </div>
      <p style="font-size:16px;font-weight:600;margin:0 0 10px">${contact.telefone}</p>
      <div style="border-top:1px solid var(--border);padding-top:10px" class="label">
        ${contact.ultimaLigacao || 'primeiro contato'} · ${contact.qtdLigacoes || 0} ligações
        ${contact.status ? '<span class="tag tag-orange" style="margin-left:6px">' + contact.status + '</span>' : ''}
      </div>
      ${contact.resumo ? '<p class="label" style="margin-top:8px">"' + contact.resumo + '"</p>' : ''}
      <div style="display:flex;gap:14px">
        <button class="btn btn-ghost" style="padding:8px 0;text-align:left;flex:1" data-goto="history">ver histórico completo</button>
        <button class="btn btn-ghost" style="padding:8px 0;text-align:left;flex:1" data-goto="log">registrar ligação</button>
      </div>`;
    document.getElementById('btn-call-now').href = 'tel:' + contact.telefone.replace(/\D/g, '');
  },

  updateUndoButton() {
    document.getElementById('btn-undo-skip').disabled = !(this.state.skippedStack && this.state.skippedStack.length);
  },

  skipContact() {
    if (this.state.currentContact) {
      this.state.skippedIds.push(this.state.currentContact.id);
      this.state.skippedStack.push(this.state.currentContact);
    }
    this.loadDialer();
  },

  undoSkip() {
    if (!this.state.skippedStack || !this.state.skippedStack.length) return;
    const contact = this.state.skippedStack.pop();
    this.state.skippedIds = this.state.skippedIds.filter((id) => id !== contact.id);
    this.state.currentContact = contact;
    this.renderDialerCard(contact);
    this.updateUndoButton();
  },

  startCall() {
    // O href="tel:" já dispara o discador nativo do sistema (Android/iOS).
    // Ao voltar pro app (evento 'visibilitychange'), abrimos o registro automaticamente.
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onReturn);
        this.goTo('log');
      }
    };
    document.addEventListener('visibilitychange', onReturn);
  },

  // ---------- Registro da ligação ----------
  async saveCallLog(fd) {
    const contact = this.state.currentContact;
    const entry = {
      contactId: contact?.id,
      listName: this.state.currentList,
      nome: contact?.nome,
      telefone: contact?.telefone,
      status: fd.get('status'),
      resumo: fd.get('resumo'),
      proximaData: fd.get('proximaData'),
      proximaHora: fd.get('proximaHora'),
      usuario: (this.state.config && this.state.config.nome) || '',
      data: new Date().toISOString(),
    };
    if (!entry.status) { this.toast('Escolha o status da ligação.'); return; }
    this.state.lastLogSummary = entry;
    try { await API.saveCallLog(entry); }
    catch (err) { Store.queueCall('saveCallLog', entry); this.toast('Salvo — será sincronizado quando houver conexão.'); }

    Store.set('callsToday', (Store.get('callsToday') || 0) + 1);
    if (entry.status === 'Reunião agendada') {
      Store.set('meetingsToday', (Store.get('meetingsToday') || 0) + 1);
    }
    this.refreshHomeProgress();
    this.renderWhatsappScreen(entry);
    this.goTo('whats');
  },

  renderWhatsappScreen(entry) {
    document.getElementById('whats-contact-name').textContent = entry.nome || '';
    const container = document.getElementById('whats-templates-container');
    const templates = this.getWaTemplates();
    container.innerHTML = templates.map((t, i) =>
      `<button class="btn btn-secondary" style="margin-bottom:8px;text-align:left" data-wa-index="${i}">${t.label || 'Modelo'}</button>`
    ).join('') || '<p class="label">Nenhum modelo criado ainda — crie em Configurações.</p>';
    container.querySelectorAll('[data-wa-index]').forEach((btn) => {
      btn.addEventListener('click', () => this.sendWhatsapp(entry.telefone, templates[btn.dataset.waIndex].text));
    });
  },

  getWaTemplates() {
    const saved = Store.get('waTemplates');
    return saved && saved.length ? saved : DEFAULT_WA_TEMPLATES;
  },

  escapeHtml(s) {
    return (s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  // "2026-07-15" -> "15/07/2026"
  formatDateBR(value) {
    if (!value) return '';
    const datePart = value.toString().split('T')[0];
    const [y, m, d] = datePart.split('-');
    return y && m && d ? `${d}/${m}/${y}` : value;
  },

  // Timestamp completo (data + hora da ligação) -> "15/07/2026 09:41"
  formatDateTimeBR(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return value;
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  renderWaTemplatesEditor() {
    const container = document.getElementById('settings-wa-templates');
    const templates = this.getWaTemplates();
    container.innerHTML = templates.map((t, i) => `
      <div class="card wa-template-row" data-index="${i}">
        <input class="input wa-label" value="${this.escapeHtml(t.label)}" placeholder="Nome do modelo (ex: Reunião marcada)">
        <textarea class="input wa-text" style="min-height:60px;margin-top:8px">${this.escapeHtml(t.text)}</textarea>
        <button type="button" class="btn btn-ghost wa-remove" style="color:var(--red);padding:8px 0 0;text-align:left">remover</button>
      </div>`).join('');
  },

  collectWaTemplatesFromDOM() {
    return Array.from(document.querySelectorAll('.wa-template-row')).map((row) => ({
      label: row.querySelector('.wa-label').value.trim() || 'Modelo',
      text: row.querySelector('.wa-text').value,
    }));
  },

  addWaTemplateRow() {
    const templates = this.collectWaTemplatesFromDOM();
    templates.push({ label: '', text: '' });
    Store.set('waTemplates', templates);
    this.renderWaTemplatesEditor();
  },

  saveWaTemplates() {
    const templates = this.collectWaTemplatesFromDOM().filter((t) => t.text.trim());
    Store.set('waTemplates', templates);
    this.toast('Mensagens salvas neste aparelho.');
    this.renderWaTemplatesEditor();
  },

  sendWhatsapp(telefone, message) {
    const phone = (telefone || '').replace(/\D/g, '');
    const url = `https://wa.me/55${phone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
  },

  // ---------- Histórico ----------
  async loadHistory() {
    const container = document.getElementById('history-container');
    const contact = this.state.currentContact;
    document.getElementById('history-contact-name').textContent = contact?.nome || '';
    container.innerHTML = '<p class="label">Carregando...</p>';
    try {
      const history = await API.getContactHistory(contact?.telefone);
      container.innerHTML = history.map(h => `
        <div class="card">
          <div style="display:flex;justify-content:space-between">
            <span style="font-weight:600;font-size:13px">${this.formatDateTimeBR(h.data)}</span>
            <span class="tag tag-blue">${h.status}</span>
          </div>
          ${h.resumo ? '<p class="label" style="margin:6px 0 0">' + h.resumo + '</p>' : ''}
        </div>`).join('') || '<p class="label">Nenhum histórico ainda.</p>';
    } catch (err) {
      container.innerHTML = '<p class="label">Não foi possível carregar o histórico.</p>';
    }
  },

  // ---------- Relatórios ----------
  async loadReports(period = 'daily') {
    const container = document.getElementById('reports-container');
    container.innerHTML = '<p class="label">Carregando...</p>';
    try {
      const r = await API.getReports(period);
      container.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
          ${[['Ligações', r.ligacoes], ['Reuniões', r.reunioes], ['Vendas', r.vendas], ['Conversão', r.conversao + '%']]
            .map(m => `<div class="card" style="margin:0"><p class="label" style="margin:0">${m[0]}</p><p style="font-size:20px;font-weight:700;margin:2px 0 0">${m[1]}</p></div>`).join('')}
        </div>`;
    } catch (err) {
      container.innerHTML = '<p class="label">Não foi possível carregar os relatórios agora.</p>';
    }
  },

  // ---------- Conquistas ----------
  async loadAchievements() {
    const container = document.getElementById('achievements-container');
    container.innerHTML = '<p class="label">Carregando...</p>';
    try {
      const list = await API.getAchievements();
      container.innerHTML = list.map(a => `
        <div class="card" style="display:flex;align-items:center;gap:10px">
          <div style="width:34px;height:34px;border-radius:10px;background:${a.unlocked ? '#DFF5E7' : '#EEF0F4'};display:flex;align-items:center;justify-content:center;flex-shrink:0">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="${a.unlocked ? '#0F7A34' : '#9AA0AC'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0V4z"/><path d="M17 5h3a3 3 0 01-3 3M7 5H4a3 3 0 003 3"/></svg>
          </div>
          <div><p style="font-size:13px;font-weight:600;margin:0">${a.titulo}</p><p class="label" style="margin:0">${a.progresso}</p></div>
        </div>`).join('');
    } catch (err) {
      container.innerHTML = '<p class="label">Não foi possível carregar as conquistas.</p>';
    }
  },

  // ---------- Agenda de retornos ----------
  async loadAgenda() {
    const summary = document.getElementById('agenda-summary');
    const container = document.getElementById('agenda-container');
    container.innerHTML = '<p class="label">Carregando...</p>';
    try {
      const items = await API.call('getAgenda');
      summary.textContent = items.length
        ? `Você tem ${items.length} retorno${items.length > 1 ? 's' : ''} pendente${items.length > 1 ? 's' : ''}.`
        : 'Nenhum retorno agendado no momento.';
      const hoje = new Date().toDateString();
      container.innerHTML = items.map((c) => {
        const dataRetorno = c.proximoRetorno ? new Date(c.proximoRetorno + 'T' + (c.proximaHora || '00:00')) : null;
        const atrasado = dataRetorno && dataRetorno < new Date() && dataRetorno.toDateString() !== hoje;
        const ehHoje = dataRetorno && dataRetorno.toDateString() === hoje;
        const tagClasse = atrasado ? 'tag-red' : ehHoje ? 'tag-orange' : 'tag-gray';
        const tagTexto = atrasado ? 'atrasado' : ehHoje ? 'hoje' : 'agendado';
        return `
        <div class="card" data-open-agenda="${c.id}" style="cursor:pointer">
          <div style="display:flex;justify-content:space-between;align-items:flex-start">
            <div><p style="font-size:14px;font-weight:600;margin:0">${c.nome}</p><p class="label" style="margin:0">${c.telefone}${c.lista ? ' · ' + c.lista : ''}</p></div>
            <span class="tag ${tagClasse}">${tagTexto}</span>
          </div>
          <p class="label" style="margin-top:8px">${this.formatDateBR(c.proximoRetorno)}${c.proximaHora ? ' às ' + c.proximaHora : ''}</p>
          ${c.resumo ? '<p class="label" style="margin-top:4px">"' + c.resumo + '"</p>' : ''}
          <div style="display:flex;gap:14px;margin-top:8px;border-top:1px solid var(--border);padding-top:8px">
            <button class="btn btn-ghost" style="padding:0;text-align:left;flex:1" data-agenda-edit="${c.id}">editar</button>
            <button class="btn btn-ghost" style="padding:0;text-align:left;flex:1;color:var(--red)" data-agenda-remove="${c.id}">remover</button>
          </div>
        </div>`;
      }).join('') || '<p class="label">Nenhum retorno agendado no momento.</p>';
      container.querySelectorAll('[data-agenda-edit]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.editAgendaItem(items.find((c) => c.id === btn.dataset.agendaEdit));
        });
      });
      container.querySelectorAll('[data-agenda-remove]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.removeAgendaItem(items.find((c) => c.id === btn.dataset.agendaRemove));
        });
      });
      container.querySelectorAll('[data-open-agenda]').forEach((row) => {
        row.addEventListener('click', () => {
          const contact = items.find((c) => c.id === row.dataset.openAgenda);
          this.state.currentList = contact.lista;
          Store.set('currentList', contact.lista);
          this.openContactDetail(contact);
        });
      });
    } catch (err) {
      summary.textContent = '';
      container.innerHTML = '<p class="label">Não foi possível carregar a agenda agora.</p>';
    }
  },

  async editAgendaItem(contact) {
    if (!contact) return;
    const novaData = prompt('Nova data de retorno (formato AAAA-MM-DD):', contact.proximoRetorno || '');
    if (novaData === null) return;
    const novaHora = prompt('Novo horário (formato HH:MM, deixe em branco se não quiser hora):', contact.proximaHora || '');
    if (novaHora === null) return;
    try {
      await API.call('updateAgendaItem', { telefone: contact.telefone, proximaData: novaData.trim(), proximaHora: novaHora.trim() });
      this.toast('Agendamento atualizado.');
      this.loadAgenda();
    } catch (err) {
      this.toast('Erro: ' + err.message);
    }
  },

  async removeAgendaItem(contact) {
    if (!contact) return;
    if (!confirm(`Remover o retorno agendado de ${contact.nome} da agenda?`)) return;
    try {
      await API.call('clearAgendaItem', { telefone: contact.telefone });
      this.toast('Removido da agenda.');
      this.loadAgenda();
    } catch (err) {
      this.toast('Erro: ' + err.message);
    }
  },

  // ---------- Configurações ----------
  fillSettingsForm() {
    const c = this.state.config || {};
    document.getElementById('settings-nome').value = c.nome || '';
    document.getElementById('settings-script-url').value = API.getScriptUrl();
    document.getElementById('settings-meta-ligacoes').value = c.metaLigacoes || 80;
    document.getElementById('settings-meta-reunioes').value = c.metaReunioes || 5;
    this.renderWaTemplatesEditor();
  },

  async saveSettings(fd) {
    API.setScriptUrl(fd.get('scriptUrl').trim());
    const config = this.state.config || {};
    config.nome = fd.get('nome').trim() || config.nome;
    config.metaLigacoes = Number(fd.get('metaLigacoes'));
    config.metaReunioes = Number(fd.get('metaReunioes'));
    Store.set('config', config);
    this.state.config = config;
    try { await API.saveConfig(config); this.toast('Configurações salvas e sincronizadas.'); }
    catch (err) { Store.queueCall('saveConfig', config); this.toast('Salvo localmente. Sincroniza quando houver conexão.'); }
    this.goTo('home');
    this.refreshHomeProgress();
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js'));
}
