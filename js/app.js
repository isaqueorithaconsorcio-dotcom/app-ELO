/* app.js — navegação e experiência do vendedor, com IndexedDB como fonte local. */

const DEFAULT_WA_TEMPLATES = [
  { label: 'Primeiro contato', text: 'Oi! Foi um prazer falar com você agora. Fico à disposição por aqui.' },
  { label: 'Retorno combinado', text: 'Oi! Conforme combinamos, estou passando para dar continuidade ao nosso contato. Fico à disposição.' },
  { label: 'Não atendeu', text: 'Oi! Tentei te ligar agora e não consegui. Quando puder, me chama por aqui ou combinamos um horário.' },
];

const App = {
  state: {
    config: null,
    currentList: null,
    currentContact: null,
    skippedIds: [],
    skippedStack: [],
    dialerHistory: [],
    lastLogSummary: null,
    authMode: 'login',
    waTemplates: DEFAULT_WA_TEMPLATES,
    queueStatus: 'Ainda não liguei',
    historyPeriod: 'all',
    dispatcher: { listUuid: '', contacts: [], importTarget: false },
  },

  async init() {
    this.bindGlobalEvents();
    await LocalDB.ready();
    this.goTo('splash');
    setTimeout(async () => {
      const session = await API.restoreSession();
      if (session) {
        this.state.config = await LocalDB.getUserSetting('config', { nome: session.nome });
        this.state.currentList = await LocalDB.getUserSetting('currentList', null);
        this.state.waTemplates = await LocalDB.getUserSetting('waTemplates', DEFAULT_WA_TEMPLATES);
        this.state.queueStatus = await LocalDB.getUserSetting('currentQueueStatus', 'Ainda não liguei');
        if (!this.state.config?.nome) {
          this.state.config = { nome: session.nome, metaLigacoes: 80, metaVendas: 3 };
          await LocalDB.setUserSetting('config', this.state.config);
        }
        this.afterAuth();
      } else {
        this.fillAuthForm();
        this.goTo('password');
      }
    }, 700);
  },

  afterAuth() {
    if (this.state.config?.nome) {
      this.goTo('home');
      this.refreshHomeProgress();
    } else {
      this.goTo('welcome');
    }
  },

  goTo(name, opts = {}) {
    document.querySelectorAll('.screen').forEach((screen) => screen.classList.remove('active'));
    const el = document.getElementById('scr-' + name);
    if (el) el.classList.add('active');
    window.scrollTo(0, 0);

    const navScreens = ['home', 'lists', 'dispatcher', 'agenda', 'reports', 'settings', 'achievements'];
    const nav = document.getElementById('bottom-nav');
    nav.classList.toggle('show', navScreens.includes(name));
    nav.querySelectorAll('button').forEach((button) => button.classList.toggle('active', button.dataset.nav === name));

    const noHistory = ['splash', 'password', 'log', 'whats', 'history'];
    if (!opts.fromPopstate && !noHistory.includes(name)) {
      if (!history.state || history.state.screen !== name) history.pushState({ screen: name }, '', '#' + name);
    }

    const loaders = {
      home: this.loadHomeDashboard,
      lists: this.loadLists,
      dialer: this.loadDialer,
      reports: this.loadReports,
      achievements: this.loadAchievements,
      history: this.loadHistory,
      import: this.resetImportForm,
      log: this.prepareLogForm,
      settings: this.fillSettingsForm,
      summary: this.loadSummaryScreen,
      agenda: this.loadAgenda,
      dispatcher: this.loadDispatcher,
    };
    if (!opts.skipLoader && loaders[name]) Promise.resolve(loaders[name].call(this)).catch((err) => console.error(err));
  },

  toast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2600);
  },

  bindGlobalEvents() {
    window.addEventListener('popstate', (event) => this.goTo((event.state && event.state.screen) || 'home', { fromPopstate: true }));
    document.addEventListener('click', (event) => {
      const back = event.target.closest('[data-goback]');
      if (back) { history.back(); return; }
      const target = event.target.closest('[data-goto]');
      if (target) this.goTo(target.dataset.goto);
    });

    document.getElementById('form-password').addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitAuth();
    });
    document.getElementById('btn-first-access').addEventListener('click', () => this.toggleAuthMode());
    document.getElementById('form-identification').addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveIdentification(new FormData(event.target));
    });
    document.getElementById('form-import').addEventListener('submit', (event) => {
      event.preventDefault();
      this.importContacts(new FormData(event.target));
    });
    document.getElementById('import-file').addEventListener('change', (event) => this.handleFileSelect(event));
    document.getElementById('btn-call-now').addEventListener('click', () => this.startCall());
    document.getElementById('btn-skip-contact').addEventListener('click', () => this.skipContact());
    document.getElementById('btn-undo-skip').addEventListener('click', () => this.undoSkip());
    document.getElementById('btn-reset-list').addEventListener('click', () => this.resetListPrompt());
    document.getElementById('btn-export-list-report').addEventListener('click', () => this.exportCallReport(this.state.currentList?.uuid || ''));
    document.getElementById('btn-export-report').addEventListener('click', () => this.exportCallReport());
    document.getElementById('home-avatar').addEventListener('click', () => document.getElementById('avatar-file-input').click());
    document.getElementById('avatar-file-input').addEventListener('change', (event) => this.handleAvatarSelect(event));
    document.getElementById('btn-logout').addEventListener('click', () => this.logout());
    document.getElementById('history-date-filter').addEventListener('change', (event) => {
      this.state.historyPeriod = event.target.value;
      document.getElementById('history-specific-date-field').style.display = this.state.historyPeriod === 'specific' ? 'block' : 'none';
      this.loadHistory();
    });
    document.getElementById('history-specific-date').addEventListener('change', () => this.loadHistory());
    document.getElementById('dispatch-list-select').addEventListener('change', (event) => this.selectDispatcherList(event.target.value));
    document.getElementById('dispatch-status-filter').addEventListener('change', () => this.applyDispatcherFilters());
    document.getElementById('dispatch-whatsapp-filter').addEventListener('change', () => this.applyDispatcherFilters());
    document.getElementById('btn-dispatch-apply').addEventListener('click', () => this.applyDispatcherFilters());
    document.getElementById('btn-dispatch-new-list').addEventListener('click', () => { this.state.dispatcher.importTarget = true; this.goTo('import'); });
    document.getElementById('dispatch-template-select').addEventListener('change', (event) => this.useDispatcherTemplate(Number(event.target.value)));
    document.getElementById('btn-dispatch-save-template').addEventListener('click', () => this.saveDispatcherTemplate());

    document.querySelectorAll('.status-chip').forEach((chip) => chip.addEventListener('click', () => {
      if (!chip.dataset.status) return;
      document.querySelectorAll('.status-chip[data-status]').forEach((item) => item.classList.remove('selected'));
      chip.classList.add('selected');
      document.getElementById('selected-status').value = chip.dataset.status;
    }));
    document.getElementById('form-log').addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveCallLog(new FormData(event.target));
    });
    document.getElementById('btn-save-observation').addEventListener('click', () => this.saveEditableObservation());
    document.getElementById('btn-whats-direct').addEventListener('click', () => this.launchWhatsapp('whatsapp'));
    document.getElementById('btn-whats-business').addEventListener('click', () => this.launchWhatsapp('business'));
    document.getElementById('btn-whats-chooser').addEventListener('click', () => this.launchWhatsapp('chooser'));
    document.getElementById('btn-whats-close').addEventListener('click', () => this.closeWhatsappComposer());
    document.querySelectorAll('.report-tab').forEach((tab) => tab.addEventListener('click', () => {
      document.querySelectorAll('.report-tab').forEach((item) => item.classList.remove('selected'));
      tab.classList.add('selected');
      this.loadReports(tab.dataset.period);
    }));
    document.getElementById('form-settings').addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveSettings(new FormData(event.target));
    });
    document.getElementById('btn-add-wa-template').addEventListener('click', () => this.addWaTemplateRow());
    document.getElementById('btn-save-wa-templates').addEventListener('click', () => this.saveWaTemplates());
    document.getElementById('settings-wa-templates').addEventListener('click', (event) => {
      const button = event.target.closest('.wa-remove');
      if (!button) return;
      const row = button.closest('.wa-template-row');
      const templates = this.collectWaTemplatesFromDOM();
      templates.splice(Number(row.dataset.index), 1);
      this.state.waTemplates = templates;
      LocalDB.setUserSetting('waTemplates', templates);
      this.renderWaTemplatesEditor();
    });
  },

  fillAuthForm() {
    document.getElementById('auth-name-field').style.display = this.state.authMode === 'setup' ? 'block' : 'none';
    document.getElementById('auth-name-input').required = this.state.authMode === 'setup';
    document.getElementById('auth-subtitle').textContent = this.state.authMode === 'setup' ? 'Crie um acesso local para este aparelho' : 'Entre com seu acesso de vendedor';
    document.getElementById('btn-auth-submit').textContent = this.state.authMode === 'setup' ? 'Criar acesso local' : 'Entrar';
    document.getElementById('btn-first-access').textContent = this.state.authMode === 'setup' ? 'Já tenho um acesso' : 'Criar acesso local';
    document.getElementById('password-error').style.display = 'none';
  },

  toggleAuthMode() {
    this.state.authMode = this.state.authMode === 'login' ? 'setup' : 'login';
    this.fillAuthForm();
  },

  async submitAuth() {
    const error = document.getElementById('password-error');
    const button = document.getElementById('btn-auth-submit');
    const payload = {
      login: document.getElementById('auth-login-input').value.trim(),
      password: document.getElementById('password-input').value,
      nome: document.getElementById('auth-name-input').value.trim(),
    };
    if (!payload.login || !payload.password || (this.state.authMode === 'setup' && !payload.nome)) {
      error.textContent = 'Preencha todos os campos para continuar.';
      error.style.display = 'block';
      return;
    }
    button.disabled = true;
    button.textContent = 'Aguarde…';
    try {
      const result = this.state.authMode === 'setup' ? await API.setupAccount(payload) : await API.login(payload);
      this.state.config = await LocalDB.getUserSetting('config', null);
      if (!this.state.config?.nome) {
        this.state.config = { nome: result.nome || payload.nome, metaLigacoes: 80, metaVendas: 3 };
        await LocalDB.setUserSetting('config', this.state.config);
      }
      this.toast(this.state.authMode === 'setup' ? 'Acesso criado.' : 'Login realizado.');
      this.afterAuth();
    } catch (err) {
      error.textContent = err.message || 'Não foi possível entrar.';
      error.style.display = 'block';
    } finally {
      button.disabled = false;
      this.fillAuthForm();
    }
  },

  async logout() {
    if (!confirm('Sair deste vendedor neste aparelho? Os dados locais serão mantidos, mas será necessário entrar novamente.')) return;
    await API.setSession(null);
    this.state.config = null;
    this.state.currentContact = null;
    this.state.currentList = null;
    await LocalDB.removeUserSetting('config');
    this.fillAuthForm();
    this.goTo('password');
  },

  async saveIdentification(formData) {
    const config = {
      ...(this.state.config || {}),
      nome: String(formData.get('nome') || '').trim(),
      metaLigacoes: Number(formData.get('metaLigacoes')) || 80,
      metaVendas: Number(formData.get('metaVendas')) || 3,
    };
    await LocalDB.setUserSetting('config', config);
    this.state.config = config;
    this.goTo('home');
  },

  getGreeting() {
    const hour = new Date().getHours();
    return hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  },

  async refreshHomeProgress() {
    const config = this.state.config;
    if (!config) return;
    document.getElementById('home-greeting').textContent = this.getGreeting();
    document.getElementById('home-username').textContent = config.nome.split(' ')[0];
    document.getElementById('home-date').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    await this.renderHomeAvatar();
    const report = await LocalDB.getReports('daily');
    this.setProgress('progress-calls', report.ligacoes, config.metaLigacoes, 'calls-label');
    this.setProgress('progress-sales', report.vendas, config.metaVendas || 3, 'sales-label');
  },

  async renderHomeAvatar() {
    const el = document.getElementById('home-avatar');
    if (!el) return;
    const photo = await LocalDB.getUserSetting('avatarPhoto', null);
    if (photo) {
      el.style.backgroundImage = `url(${photo})`;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.textContent = '';
    } else {
      el.style.backgroundImage = 'none';
      const name = this.state.config?.nome || '';
      el.textContent = name ? name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() : '?';
    }
  },

  handleAvatarSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (loadEvent) => {
      const image = new Image();
      image.onload = async () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const context = canvas.getContext('2d');
        const scale = Math.max(size / image.width, size / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        await LocalDB.setUserSetting('avatarPhoto', canvas.toDataURL('image/jpeg', 0.85));
        this.renderHomeAvatar();
        this.toast('Foto atualizada neste aparelho.');
      };
      image.src = loadEvent.target.result;
    };
    reader.readAsDataURL(file);
  },

  setProgress(barId, done, goal, labelId) {
    const pct = goal ? Math.min(100, Math.round((done / goal) * 100)) : 0;
    document.getElementById(barId).style.width = pct + '%';
    document.getElementById(labelId).textContent = `${done} / ${goal}`;
  },

  async loadHomeDashboard() {
    await this.refreshHomeProgress();
    const agendaBox = document.getElementById('home-agenda-summary');
    const items = await LocalDB.getAgenda();
    const today = new Date().toDateString();
    const parseDate = (contact) => new Date(`${contact.nextReturnDate}T${contact.nextReturnTime || '00:00'}`);
    const overdue = items.filter((item) => parseDate(item) < new Date() && parseDate(item).toDateString() !== today).length;
    const todayCount = items.filter((item) => parseDate(item).toDateString() === today).length;
    agendaBox.innerHTML = items.length
      ? `<p style="font-size:14px;font-weight:600;margin:0">${items.length} retorno${items.length > 1 ? 's' : ''} pendente${items.length > 1 ? 's' : ''}</p><p class="label" style="margin:4px 0 0">${overdue ? `${overdue} atrasado${overdue > 1 ? 's' : ''} · ` : ''}${todayCount} hoje · toque pra ver</p>`
      : '<p style="font-size:13px;font-weight:600;margin:0">Nenhum retorno pendente.</p>';

    const report = await LocalDB.getReports('daily');
    document.getElementById('home-report-summary').innerHTML = `<p class="label" style="margin:0 0 6px">Hoje</p><div style="display:flex;gap:20px"><div><p style="font-size:18px;font-weight:700;margin:0">${report.ligacoes}</p><p class="label" style="margin:0">ligações</p></div><div><p style="font-size:18px;font-weight:700;margin:0">${report.retornos}</p><p class="label" style="margin:0">retornos</p></div><div><p style="font-size:18px;font-weight:700;margin:0">${report.vendas}</p><p class="label" style="margin:0">vendas</p></div></div>`;
    const achievements = await LocalDB.getAchievements();
    const next = achievements.find((item) => !item.unlocked);
    document.getElementById('home-achievement-summary').innerHTML = next
      ? `<p class="label" style="margin:0 0 2px">Próxima conquista</p><p style="font-size:14px;font-weight:600;margin:0">${this.escapeHtml(next.titulo)} — ${this.escapeHtml(next.progresso)}</p>`
      : '<p style="font-size:13px;font-weight:600;margin:0">Todas as conquistas desbloqueadas.</p>';
  },

  prepareLogForm() {
    const panel = document.getElementById('call-result-panel');
    if (panel) panel.style.display = 'none';
    document.getElementById('form-log')?.reset();
    document.querySelectorAll('.status-chip[data-status]').forEach((chip) => chip.classList.remove('selected'));
    const observation = document.getElementById('call-result-observation');
    if (observation) observation.value = '';
  },

  resetImportForm() {
    this.state.fileContacts = null;
    if (!this.state.dispatcher.importTarget) this.state.dispatcher.importTarget = false;
    const fileInput = document.getElementById('import-file');
    if (fileInput) fileInput.value = '';
    const info = document.getElementById('import-file-info');
    if (info) info.textContent = '';
  },

  normalizeHeader(value) {
    return (value || '').toString().trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  },

  parseRows(rows) {
    if (!rows.length) return [];
    const firstRow = rows[0].map((cell) => this.normalizeHeader(cell));
    const hasHeader = firstRow.includes('nome') && (firstRow.includes('telefone') || firstRow.includes('tel') || firstRow.includes('celular'));
    const aliases = { tel: 'telefone', celular: 'telefone', telefone: 'telefone', nome: 'nome', email: 'email', empresa: 'empresa', cidade: 'cidade', cargo: 'cargo', observacoes: 'observacoes' };
    const headers = hasHeader ? firstRow.map((header) => aliases[header] || header) : ['nome', 'telefone', 'empresa', 'cidade'];
    const dataRows = hasHeader ? rows.slice(1) : rows;
    return dataRows.map((row) => {
      const object = { fields: {} };
      headers.forEach((header, index) => {
        const value = String(row[index] ?? '').trim();
        if (aliases[header] || ['nome', 'telefone', 'email', 'empresa', 'cidade', 'cargo', 'observacoes'].includes(header)) object[header] = value;
        else if (header) object.fields[header] = value;
      });
      return object.nome && object.telefone ? object : null;
    }).filter(Boolean);
  },

  parseCSV(text) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) return [];
    const delimiter = lines[0].includes(';') ? ';' : ',';
    const rows = lines.map((line) => {
      const cells = [];
      let cell = '';
      let quoted = false;
      for (let index = 0; index < line.length; index++) {
        const char = line[index];
        if (char === '"') {
          if (quoted && line[index + 1] === '"') { cell += '"'; index++; }
          else quoted = !quoted;
        } else if (char === delimiter && !quoted) {
          cells.push(cell.trim()); cell = '';
        } else cell += char;
      }
      cells.push(cell.trim());
      return cells;
    });
    return this.parseRows(rows);
  },

  async handleFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    const extension = file.name.split('.').pop().toLowerCase();
    const info = document.getElementById('import-file-info');
    try {
      let contacts = [];
      if (extension === 'csv') contacts = this.parseCSV(await file.text());
      else {
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        contacts = this.parseRows(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }));
      }
      if (!contacts.length) throw new Error('Nenhum contato válido foi encontrado.');
      this.state.fileContacts = contacts;
      info.textContent = `${file.name} — ${contacts.length} contatos encontrados.`;
      const input = document.querySelector('[name="listName"]');
      if (input && !input.value) input.value = file.name.replace(/\.[^.]+$/, '').trim();
    } catch (err) {
      info.textContent = err.message || 'Não consegui ler esse arquivo.';
      this.state.fileContacts = null;
    }
  },

  async importContacts(formData) {
    const listName = String(formData.get('listName') || '').trim();
    let contacts = this.state.fileContacts;
    if (!contacts?.length) {
      const raw = String(formData.get('rawData') || '').trim();
      if (raw) contacts = this.parseCSV(`nome,telefone,empresa,cidade\n${raw}`);
    }
    if (!listName) { this.toast('Informe um nome para a lista.'); return; }
    if (!contacts?.length) { this.toast('Envie um arquivo ou cole ao menos um contato.'); return; }

    const submitButton = document.getElementById('btn-import-submit');
    const progress = document.getElementById('import-progress');
    const progressText = document.getElementById('import-progress-text');
    submitButton.disabled = true;
    progress.style.display = 'block';
    progressText.textContent = `Salvando ${contacts.length} contatos neste aparelho…`;
    try {
      const result = await LocalDB.createListWithContacts(listName, contacts);
      this.state.currentList = result.list;
      await LocalDB.setUserSetting('currentList', result.list);
      progressText.textContent = 'Lista salva localmente.';
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (this.state.dispatcher.importTarget) {
        this.state.dispatcher.listUuid = result.list.uuid;
        this.state.dispatcher.importTarget = false;
        this.goTo('dispatcher');
      } else this.goTo('summary');
    } catch (err) {
      this.toast(err.message || 'Não foi possível salvar a lista.');
    } finally {
      progress.style.display = 'none';
      submitButton.disabled = false;
    }
  },

  async loadDispatcher() {
    const select = document.getElementById('dispatch-list-select');
    const lists = await LocalDB.getLists();
    const selected = this.state.dispatcher.listUuid || this.state.currentList?.uuid || '';
    select.innerHTML = '<option value="">Selecione uma lista</option>' + lists.map((list) => `<option value="${this.escapeHtml(list.uuid)}">${this.escapeHtml(list.name)} · ${list.qtd} contatos</option>`).join('');
    if (lists.some((list) => list.uuid === selected)) {
      select.value = selected;
      await this.selectDispatcherList(selected, { keepMessage: true });
    } else {
      document.getElementById('dispatch-filters').style.display = 'none';
      document.getElementById('dispatch-message-card').style.display = 'none';
      document.getElementById('dispatch-results-card').style.display = 'none';
    }
  },

  async selectDispatcherList(listUuid, options = {}) {
    this.state.dispatcher.listUuid = String(listUuid || '');
    const filters = document.getElementById('dispatch-filters');
    const messageCard = document.getElementById('dispatch-message-card');
    const resultsCard = document.getElementById('dispatch-results-card');
    if (!this.state.dispatcher.listUuid) {
      filters.style.display = 'none'; messageCard.style.display = 'none'; resultsCard.style.display = 'none'; return;
    }
    filters.style.display = 'block'; messageCard.style.display = 'block'; resultsCard.style.display = 'block';
    await this.renderDispatcherCustomFilter();
    this.renderDispatcherTemplates(options.keepMessage);
    await this.applyDispatcherFilters();
  },

  async renderDispatcherCustomFilter() {
    const container = document.getElementById('dispatch-custom-filter');
    const fields = await LocalDB.getDispatcherFilterData(this.state.dispatcher.listUuid);
    if (!fields.length) { container.innerHTML = ''; return; }
    container.innerHTML = `<div class="field"><label class="label">Filtro da planilha</label><select class="input" id="dispatch-field-filter"><option value="">Nenhum campo adicional</option>${fields.map((field) => `<option value="${this.escapeHtml(field.key)}">${this.escapeHtml(field.label)}</option>`).join('')}</select></div><div class="field" id="dispatch-field-value-wrap" style="display:none"><label class="label" id="dispatch-field-value-label">Valor</label><select class="input" id="dispatch-field-value"></select></div>`;
    document.getElementById('dispatch-field-filter').addEventListener('change', (event) => {
      const field = fields.find((item) => item.key === event.target.value);
      const wrap = document.getElementById('dispatch-field-value-wrap');
      const valueSelect = document.getElementById('dispatch-field-value');
      if (!field) { wrap.style.display = 'none'; this.applyDispatcherFilters(); return; }
      document.getElementById('dispatch-field-value-label').textContent = field.label;
      valueSelect.innerHTML = '<option value="">Todos os valores</option>' + field.values.map((value) => `<option value="${this.escapeHtml(value)}">${this.escapeHtml(value)}</option>`).join('');
      wrap.style.display = 'block';
      this.applyDispatcherFilters();
    });
    document.getElementById('dispatch-field-value').addEventListener('change', () => this.applyDispatcherFilters());
  },

  renderDispatcherTemplates(keepMessage = false) {
    const select = document.getElementById('dispatch-template-select');
    const templates = this.getWaTemplates();
    const previous = select.value;
    select.innerHTML = '<option value="">Criar mensagem na hora</option>' + templates.map((template, index) => `<option value="${index}">${this.escapeHtml(template.label || `Modelo ${index + 1}`)}</option>`).join('');
    if (previous && templates[Number(previous)]) select.value = previous;
    const field = document.getElementById('dispatch-message');
    if (!keepMessage && !field.value && templates[0]) { select.value = '0'; field.value = templates[0].text; }
  },

  useDispatcherTemplate(index) {
    const field = document.getElementById('dispatch-message');
    const template = this.getWaTemplates()[index];
    if (field && template) field.value = template.text || '';
  },

  async saveDispatcherTemplate() {
    const message = document.getElementById('dispatch-message').value.trim();
    if (!message) { this.toast('Digite uma mensagem antes de salvar o modelo.'); return; }
    const label = prompt('Nome deste modelo:', 'Mensagem do disparador');
    if (!label?.trim()) return;
    this.state.waTemplates = [...this.getWaTemplates(), { label: label.trim(), text: message }];
    await LocalDB.setUserSetting('waTemplates', this.state.waTemplates);
    this.renderDispatcherTemplates(true);
    this.toast('Modelo salvo neste aparelho.');
  },

  async applyDispatcherFilters() {
    const listUuid = this.state.dispatcher.listUuid;
    if (!listUuid) return;
    const field = document.getElementById('dispatch-field-filter')?.value || '';
    const value = document.getElementById('dispatch-field-value')?.value || '';
    const filters = { status: document.getElementById('dispatch-status-filter').value, whatsapp: document.getElementById('dispatch-whatsapp-filter').value, field, value };
    const contacts = await LocalDB.getDispatcherContacts(listUuid, filters);
    this.state.dispatcher.contacts = contacts;
    const container = document.getElementById('dispatch-contacts');
    document.getElementById('dispatch-count').textContent = contacts.length;
    document.getElementById('dispatch-summary').textContent = contacts.length ? 'Toque em WhatsApp para abrir a mensagem personalizada e registrar a tratativa.' : 'Nenhum contato encontrado com estes filtros.';
    container.innerHTML = contacts.map((contact) => {
      const icons = `${Number(contact.callCount || 0) ? '<span title="Ligação realizada">☎</span>' : ''}${Number(contact.whatsappCount || 0) ? '<span title="WhatsApp realizado">💬</span>' : ''}` || '<span class="label">novo</span>';
      return `<div class="contact-row"><div style="min-width:0"><p class="contact-name">${this.escapeHtml(contact.name)}</p><p class="label" style="margin:2px 0 0">${this.escapeHtml(contact.phone)}${contact.city ? ` · ${this.escapeHtml(contact.city)}` : ''}</p><div class="contact-indicators">${icons}</div></div><button type="button" class="btn btn-success" style="width:auto;padding:9px 11px;font-size:12px" data-dispatch-contact="${contact.id}">WhatsApp</button></div>`;
    }).join('');
    container.querySelectorAll('[data-dispatch-contact]').forEach((button) => button.addEventListener('click', () => this.openDispatcherWhatsapp(Number(button.dataset.dispatchContact))));
  },

  formatDispatcherMessage(template, contact) {
    return String(template || '').replace(/\{([^}]+)\}/g, (match, key) => LocalDB.getContactFieldValue(contact, key) || match);
  },

  async openDispatcherWhatsapp(contactId) {
    const contact = this.state.dispatcher.contacts.find((item) => item.id === contactId) || await LocalDB.db.contacts.get(contactId);
    if (!contact) return;
    const message = document.getElementById('dispatch-message').value.trim();
    if (!message) { this.toast('Digite ou selecione uma mensagem antes de abrir o WhatsApp.'); return; }
    const templateIndex = document.getElementById('dispatch-template-select').value;
    const template = templateIndex !== '' ? this.getWaTemplates()[Number(templateIndex)] : null;
    this.openWhatsappComposer(contact.phone, this.formatDispatcherMessage(message, contact), contact, { origin: 'Disparador', templateLabel: template?.label || 'Mensagem criada na hora', refreshDispatcher: true });
  },

  async loadLists() {
    const container = document.getElementById('lists-container');
    const lists = await LocalDB.getLists();
    container.innerHTML = lists.map((list) => `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600;font-size:14px">${this.escapeHtml(list.nome)}</span><span class="tag ${list.pct === 100 ? 'tag-green' : list.pct === 0 ? 'tag-gray' : 'tag-blue'}">${list.status}</span></div><p class="label" style="margin:6px 0 0">${list.qtd} contatos</p><div class="progress"><div style="width:${list.pct}%;background:var(--blue)"></div></div><div style="display:flex;gap:6px;margin-top:6px"><button class="btn btn-secondary" style="padding:8px;flex:1" data-open-list="${list.uuid}">abrir</button><button class="btn btn-ghost" style="padding:8px;flex:0" data-rename-list="${list.uuid}">renomear</button><button class="btn btn-ghost" style="padding:8px;flex:0;color:var(--red)" data-delete-list="${list.uuid}">excluir</button></div></div>`).join('') || '<p class="label">Nenhuma lista criada ainda.</p>';
    container.querySelectorAll('[data-open-list]').forEach((button) => button.addEventListener('click', () => this.openList(button.dataset.openList)));
    container.querySelectorAll('[data-rename-list]').forEach((button) => button.addEventListener('click', () => this.renameList(button.dataset.renameList)));
    container.querySelectorAll('[data-delete-list]').forEach((button) => button.addEventListener('click', () => this.deleteListPrompt(button.dataset.deleteList)));
  },

  async openList(uuid) {
    const list = await LocalDB.db.lists.where('uuid').equals(String(uuid)).first();
    if (!list) { this.toast('Não encontrei esta lista neste aparelho.'); return; }
    this.state.currentList = list;
    await LocalDB.setUserSetting('currentList', list);
    this.goTo('summary');
  },

  async loadSummaryScreen() {
    const list = this.state.currentList;
    const currentList = typeof list === 'object'
      ? list
      : (await LocalDB.db.lists.where('uuid').equals(String(list || '')).first()) || (await LocalDB.db.lists.where('name').equals(String(list || '')).first());
    if (!currentList) { this.goTo('lists'); return; }
    this.state.currentList = currentList;
    document.getElementById('summary-list-name').textContent = currentList.name;
    const allContacts = await LocalDB.getListContacts(currentList.uuid);
    const contacts = await LocalDB.getQueueContacts(currentList.uuid, { status: this.state.queueStatus });
    document.getElementById('summary-list-count').textContent = allContacts.length;
    await this.renderQueueSelector(currentList, allContacts.length, contacts.length);
    const container = document.getElementById('summary-contacts');
    container.innerHTML = contacts.map((contact) => `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;cursor:pointer" data-open-contact="${contact.id}"><div style="min-width:0"><p style="font-size:13px;font-weight:600;margin:0">${this.escapeHtml(contact.name)}</p><p class="label" style="margin:2px 0 0">${this.escapeHtml(contact.phone)}</p><p class="label" style="margin:5px 0 0">${contact.lastCalledAt ? `Último contato: ${this.formatDateTimeBR(contact.lastCalledAt)} · ${contact.callCount || 0} ligação${contact.callCount === 1 ? '' : 'ões'}` : 'Ainda não houve ligação'}</p>${contact.lastWhatsappAt ? `<p class="label" style="margin:3px 0 0">WhatsApp: ${this.formatDateTimeBR(contact.lastWhatsappAt)}</p>` : ''}${contact.summary ? `<p class="label" style="margin:3px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Resumo: ${this.escapeHtml(contact.summary)}</p>` : ''}</div><span class="tag ${contact.status === 'Venda realizada' ? 'tag-green' : contact.status === 'Ainda não liguei' ? 'tag-gray' : 'tag-orange'}">${this.escapeHtml(contact.status || 'Ainda não liguei')}</span></div>`).join('') || `<p class="label">Nenhum contato na fila “${this.escapeHtml(this.state.queueStatus)}”. Escolha outra fila acima.</p>`;
    container.querySelectorAll('[data-open-contact]').forEach((row) => {
      const contact = contacts.find((item) => item.id === Number(row.dataset.openContact));
      const indicators = `${Number(contact?.callCount || 0) ? '<span title="Ligação realizada">☎</span>' : ''}${Number(contact?.whatsappCount || 0) ? '<span title="WhatsApp realizado">💬</span>' : ''}`;
      if (indicators && row.firstElementChild) {
        const marker = document.createElement('div');
        marker.className = 'contact-indicators';
        marker.innerHTML = indicators;
        row.firstElementChild.appendChild(marker);
      }
    });
    container.querySelectorAll('[data-open-contact]').forEach((row) => row.addEventListener('click', () => this.openContactDetail(contacts.find((contact) => contact.id === Number(row.dataset.openContact)))));
  },

  async renderQueueSelector(list, totalContacts, selectedCount) {
    const container = document.getElementById('summary-queue-chips');
    if (!container) return;
    const queues = [{ status: 'Todos os contatos', count: totalContacts }, ...(await LocalDB.getQueueSummary(list.uuid))];
    container.innerHTML = queues.map((queue) => `<button type="button" class="status-chip ${queue.status === this.state.queueStatus ? 'selected' : ''}" data-queue-status="${this.escapeHtml(queue.status)}">${this.escapeHtml(queue.status)} (${queue.count})</button>`).join('');
    const label = document.getElementById('summary-queue-info');
    if (label) label.textContent = `${selectedCount} de ${totalContacts} contatos na fila selecionada.`;
    container.querySelectorAll('[data-queue-status]').forEach((button) => button.addEventListener('click', async () => {
      this.state.queueStatus = button.dataset.queueStatus || 'Todos os contatos';
      await LocalDB.setUserSetting('currentQueueStatus', this.state.queueStatus);
      this.state.skippedIds = [];
      this.state.skippedStack = [];
      this.state.dialerHistory = [];
      this.loadSummaryScreen();
    }));
  },

  async openContactDetail(contact) {
    if (!contact) return;
    this.state.currentContact = contact;
    this.goTo('history');
  },

  async resetListPrompt() {
    const list = this.state.currentList;
    if (!list || !confirm(`Reiniciar "${list.name}"? O histórico não será apagado.`)) return;
    await LocalDB.resetList(list.uuid);
    this.toast('Lista reiniciada neste aparelho.');
    this.loadSummaryScreen();
  },

  async renameList(uuid) {
    const list = await LocalDB.db.lists.where('uuid').equals(String(uuid)).first();
    if (!list) { this.toast('Não encontrei esta lista neste aparelho.'); return; }
    const newName = prompt('Novo nome da lista:', list.name);
    if (!newName || newName.trim() === list.name) return;
    await LocalDB.renameList(list.id, newName);
    if (this.state.currentList?.id === list.id) this.state.currentList = { ...list, name: newName.trim() };
    this.toast('Lista renomeada neste aparelho.');
    this.loadLists();
  },

  async deleteListPrompt(uuid) {
    const list = await LocalDB.db.lists.where('uuid').equals(String(uuid)).first();
    if (!list || !confirm(`Excluir a lista "${list.name}" e seus contatos?`)) return;
    await LocalDB.deleteList(list.id);
    if (this.state.currentList?.id === list.id) this.state.currentList = null;
    this.toast('Lista excluída deste aparelho.');
    this.loadLists();
  },

  async loadDialer() {
    const list = this.state.currentList;
    const currentList = typeof list === 'object'
      ? list
      : (await LocalDB.db.lists.where('uuid').equals(String(list || '')).first()) || (await LocalDB.db.lists.where('name').equals(String(list || '')).first());
    const listId = currentList?.uuid;
    if (!listId) { document.getElementById('dialer-card').innerHTML = '<p class="label">Escolha uma lista antes de iniciar.</p>'; return; }
    this.state.currentList = currentList;
    if (this.state.dialerListName !== listId) {
      this.state.skippedIds = [];
      this.state.skippedStack = [];
      this.state.dialerHistory = [];
      this.state.dialerListName = listId;
    }
    const contact = await LocalDB.getNextContact(listId, this.state.skippedIds, { status: this.state.queueStatus });
    const card = document.getElementById('dialer-card');
    if (!contact) { card.innerHTML = '<p class="label">Lista concluída!</p>'; this.updateUndoButton(); return; }
    this.state.currentContact = contact;
    this.renderDialerCard(contact);
    this.updateUndoButton();
  },

  renderDialerCard(contact) {
    const initials = (contact.name || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
    const card = document.getElementById('dialer-card');
    card.innerHTML = `<div style="display:flex;gap:12px;align-items:flex-start;margin-bottom:10px"><div class="avatar">${this.escapeHtml(initials)}</div><div><p style="font-size:17px;font-weight:600;margin:0">${this.escapeHtml(contact.name)}</p><p class="label" style="margin:2px 0 0">${this.escapeHtml(contact.company || '')} ${contact.city ? `· ${this.escapeHtml(contact.city)}` : ''}</p></div></div><p style="font-size:16px;font-weight:600;margin:0 0 10px">${this.escapeHtml(contact.phone)}</p><div style="border-top:1px solid var(--border);padding-top:10px" class="label">${contact.lastCalledAt ? this.formatDateTimeBR(contact.lastCalledAt) : 'primeiro contato'} · ${contact.callCount || 0} ligações<span class="tag tag-blue" style="margin-left:6px">${this.escapeHtml(contact.status || 'Ainda não liguei')}</span></div>${contact.lastWhatsappAt ? `<p class="label" style="margin-top:6px">WhatsApp enviado em ${this.formatDateTimeBR(contact.lastWhatsappAt)}</p>` : ''}${contact.summary ? `<p class="label" style="margin-top:8px">"${this.escapeHtml(contact.summary)}"</p>` : ''}<div style="display:flex;gap:14px"><button class="btn btn-ghost" style="padding:8px 0;text-align:left;flex:1" data-goto="history">ver histórico completo</button><button class="btn btn-ghost" style="padding:8px 0;text-align:left;flex:1" data-goto="log">registrar ligação</button></div>`;
    document.getElementById('btn-call-now').href = 'tel:' + contact.phone.replace(/\D/g, '');
  },

  updateUndoButton() {
    document.getElementById('btn-undo-skip').disabled = !(this.state.skippedStack?.length || this.state.dialerHistory?.length);
  },
  skipContact() {
    if (this.state.currentContact) {
      this.state.skippedIds.push(this.state.currentContact.uuid);
      this.state.skippedStack.push(this.state.currentContact);
    }
    this.loadDialer();
  },
  undoSkip() {
    let contact = null;
    if (this.state.skippedStack?.length) {
      contact = this.state.skippedStack.pop();
      this.state.skippedIds = this.state.skippedIds.filter((id) => id !== contact.uuid);
    } else if (this.state.dialerHistory?.length) {
      contact = this.state.dialerHistory.pop();
    }
    if (!contact) return;
    this.state.currentContact = contact;
    this.renderDialerCard(contact);
    this.updateUndoButton();
  },
  startCall() {
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onReturn);
        this.goTo('log');
      }
    };
    document.addEventListener('visibilitychange', onReturn);
  },

  async saveCallLog(formData) {
    const contact = this.state.currentContact;
    if (!contact) return;
    const status = String(formData.get('status') || '').trim();
    if (!status) { this.toast('Escolha o status da ligação.'); return; }
    const entry = {
      status,
      resumo: String(formData.get('resumo') || '').trim(),
      proximaData: String(formData.get('proximaData') || '').trim(),
      proximaHora: String(formData.get('proximaHora') || '').trim(),
      timestamp: new Date().toISOString(),
    };
    await LocalDB.saveCall(contact, entry);
    this.state.lastLogSummary = { ...entry, nome: contact.name, telefone: contact.phone };
    this.state.currentContact = await LocalDB.db.contacts.get(contact.id);
    this.state.dialerHistory = [...(this.state.dialerHistory || []), this.state.currentContact];
    this.state.queueStatus = 'Todos os contatos';
    await LocalDB.setUserSetting('currentQueueStatus', this.state.queueStatus);
    document.getElementById('form-log').reset();
    document.querySelectorAll('.status-chip[data-status]').forEach((chip) => chip.classList.remove('selected'));
    this.refreshHomeProgress();
    await this.renderCallResult(this.state.lastLogSummary);
  },

  async renderCallResult(entry) {
    const panel = document.getElementById('call-result-panel');
    if (!panel) return;
    document.getElementById('call-result-contact').textContent = entry.nome || '';
    document.getElementById('call-result-status').textContent = entry.status || '';
    document.getElementById('call-result-observation').value = entry.resumo || '';
    panel.style.display = 'block';
    await this.renderWhatsappScreen(entry);
  },

  async saveEditableObservation() {
    const contact = this.state.currentContact;
    const field = document.getElementById('call-result-observation');
    if (!contact || !field) return;
    const updated = await LocalDB.updateLatestObservation(contact.uuid, field.value);
    if (!updated) { this.toast('Nenhuma ligação encontrada para editar.'); return; }
    this.state.lastLogSummary = { ...(this.state.lastLogSummary || {}), resumo: updated.notes };
    this.state.currentContact = await LocalDB.db.contacts.where('uuid').equals(contact.uuid).first();
    this.toast('Observação atualizada neste aparelho.');
  },

  async renderWhatsappScreen(entry) {
    document.getElementById('whats-contact-name').textContent = entry.nome || '';
    const container = document.getElementById('whats-templates-container');
    const templates = this.getWaTemplates();
    container.innerHTML = templates.map((template, index) => `<button class="btn btn-secondary" style="margin-bottom:8px;text-align:left" data-wa-index="${index}">${this.escapeHtml(template.label || 'Modelo')}</button>`).join('') || '<p class="label">Nenhum modelo criado ainda — crie em Configurações.</p>';
    container.querySelectorAll('[data-wa-index]').forEach((button) => button.addEventListener('click', () => this.openWhatsappComposer(entry.telefone, templates[Number(button.dataset.waIndex)].text, this.state.currentContact)));
  },

  getWaTemplates() { return this.state.waTemplates?.length ? this.state.waTemplates : DEFAULT_WA_TEMPLATES; },
  escapeHtml(value) { return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); },
  formatDateBR(value) {
    if (!value) return '';
    const [year, month, day] = String(value).split('T')[0].split('-');
    return year && month && day ? `${day}/${month}/${year}` : value;
  },
  formatDateTimeBR(value) {
    const date = new Date(value);
    return isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  async loadHistory() {
    const contact = this.state.currentContact;
    const contactCard = document.getElementById('history-contact-card');
    if (!contact) { contactCard.innerHTML = '<p class="label">Escolha um contato para visualizar o histórico.</p>'; document.getElementById('history-container').innerHTML = ''; return; }
    const indicators = `${Number(contact.callCount || 0) ? '<span title="Ligação realizada">☎</span>' : ''}${Number(contact.whatsappCount || 0) ? '<span title="WhatsApp realizado">💬</span>' : ''}` || '<span class="label">Nenhuma tratativa ainda</span>';
    contactCard.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px"><div style="min-width:0"><p style="font-size:16px;font-weight:700;margin:0">${this.escapeHtml(contact.name)}</p><p class="label" style="margin:3px 0 0">${this.escapeHtml(contact.phone)}${contact.company ? ` · ${this.escapeHtml(contact.company)}` : ''}${contact.city ? ` · ${this.escapeHtml(contact.city)}` : ''}</p><div class="contact-indicators" style="margin-top:8px">${indicators}</div></div><span class="tag ${contact.status === 'Venda realizada' ? 'tag-green' : contact.status === 'Ainda não liguei' ? 'tag-gray' : 'tag-orange'}">${this.escapeHtml(contact.status || 'Ainda não liguei')}</span></div><div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-primary" type="button" data-history-call style="padding:10px;flex:1">Ligar</button><button class="btn btn-secondary" type="button" data-history-whatsapp style="padding:10px;flex:1">WhatsApp</button></div>`;
    contactCard.querySelector('[data-history-call]').addEventListener('click', () => { this.state.dialerListName = null; this.goTo('dialer', { skipLoader: true }); this.renderDialerCard(contact); this.updateUndoButton(); });
    contactCard.querySelector('[data-history-whatsapp]').addEventListener('click', () => { const template = this.getWaTemplates()[0]; this.openWhatsappComposer(contact.phone, this.formatDispatcherMessage(template?.text || '', contact), contact, { origin: 'Histórico', templateLabel: template?.label || 'Mensagem direta' }); });
    const all = contact ? await LocalDB.getHistory(contact.uuid) : [];
    const today = LocalDB.localDateKey();
    const yesterdayDate = new Date(); yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = LocalDB.localDateKey(yesterdayDate);
    const selectedDate = document.getElementById('history-specific-date').value;
    const period = this.state.historyPeriod || 'all';
    const history = all.filter((item) => {
      const key = item.dayKey || LocalDB.localDateKey(item.timestamp);
      if (period === 'today') return key === today;
      if (period === 'yesterday') return key === yesterday;
      if (period === '7days') { const start = new Date(); start.setDate(start.getDate() - 6); return key >= LocalDB.localDateKey(start) && key <= today; }
      if (period === 'specific') return !selectedDate || key === selectedDate;
      return true;
    });
    const groups = history.reduce((result, item) => { const key = item.dayKey || LocalDB.localDateKey(item.timestamp); (result[key] ||= []).push(item); return result; }, {});
    const labelForDay = (key) => key === today ? 'Hoje' : key === yesterday ? 'Ontem' : this.formatDateBR(key);
    document.getElementById('history-container').innerHTML = Object.entries(groups).sort(([a], [b]) => b.localeCompare(a)).map(([key, rows]) => `<p class="label" style="font-weight:700;margin:16px 0 7px">${labelForDay(key)}</p>${rows.map((item) => `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px"><span style="font-weight:600;font-size:13px">${this.formatDateTimeBR(item.timestamp)}</span><span class="tag ${item.type === 'WhatsApp' ? 'tag-green' : 'tag-blue'}">${item.type === 'WhatsApp' ? '💬 ' : '☎ '}${this.escapeHtml(item.type || 'Ligação')}</span></div><p class="label" style="margin:5px 0 0">Status: ${this.escapeHtml(item.status)}</p>${item.notes ? `<p class="label" style="margin:6px 0 0">${this.escapeHtml(item.notes)}</p>` : ''}${item.message ? `<p class="label" style="margin:6px 0 0">Mensagem: ${this.escapeHtml(item.message)}</p>` : ''}${item.templateLabel ? `<p class="label" style="margin:4px 0 0">Modelo: ${this.escapeHtml(item.templateLabel)}${item.origin ? ` · ${this.escapeHtml(item.origin)}` : ''}</p>` : ''}</div>`).join('')}`).join('') || '<p class="label">Nenhuma tratativa neste período.</p>';
  },

  async loadReports(period = 'daily') {
    const report = await LocalDB.getReports(period);
    const listFilter = document.getElementById('report-list-filter');
    if (listFilter) {
      const selected = listFilter.value;
      const lists = await LocalDB.getLists();
      listFilter.innerHTML = '<option value="">Todas as listas</option>' + lists.map((list) => `<option value="${this.escapeHtml(list.uuid)}">${this.escapeHtml(list.name)}</option>`).join('');
      if (lists.some((list) => list.uuid === selected)) listFilter.value = selected;
    }
    const timeline = await LocalDB.getDailyTimeline({ from: report.from, to: report.to });
    const today = LocalDB.localDateKey();
    const yesterdayDate = new Date(); yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = LocalDB.localDateKey(yesterdayDate);
    const labelForDay = (key) => key === today ? 'Hoje' : key === yesterday ? 'Ontem' : this.formatDateBR(key);
    const timelineHtml = Object.entries(timeline).sort(([a], [b]) => b.localeCompare(a)).map(([day, rows]) => {
      const calls = rows.filter((row) => (row.type || 'Ligação') === 'Ligação').length;
      const whatsapps = rows.filter((row) => row.type === 'WhatsApp').length;
      const sales = rows.filter((row) => row.status === 'Venda realizada').length;
      return `<div class="card" style="margin:8px 0"><div style="display:flex;justify-content:space-between;gap:8px"><p style="font-size:14px;font-weight:700;margin:0">${labelForDay(day)}</p><span class="label">${rows.length} tratativa${rows.length === 1 ? '' : 's'}</span></div><p class="label" style="margin:7px 0 0">${calls} ligação${calls === 1 ? '' : 'ões'} · ${whatsapps} WhatsApp · ${sales} venda${sales === 1 ? '' : 's'}</p></div>`;
    }).join('') || '<p class="label">Nenhuma tratativa neste período.</p>';
    document.getElementById('reports-container').innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px">${[['Ligações', report.ligacoes], ['Vendas', report.vendas], ['Conversão', `${report.conversao}%`], ['Retornos', (await LocalDB.getAgenda()).length]].map((item) => `<div class="card" style="margin:0"><p class="label" style="margin:0">${item[0]}</p><p style="font-size:20px;font-weight:700;margin:2px 0 0">${item[1]}</p></div>`).join('')}</div><p class="label" style="font-weight:700;margin:0 0 4px">Histórico por data</p>${timelineHtml}`;
  },

  async exportCallReport(listUuidOverride = '') {
    if (typeof XLSX === 'undefined') { this.toast('A biblioteca Excel ainda não foi carregada. Abra o app com internet uma vez.'); return; }
    const listFilter = document.getElementById('report-list-filter');
    const filters = {
      listUuid: listUuidOverride || listFilter?.value || '',
      from: document.getElementById('report-from-filter')?.value || '',
      to: document.getElementById('report-to-filter')?.value || '',
      status: document.getElementById('report-status-filter')?.value || '',
      type: document.getElementById('report-type-filter')?.value || '',
    };
    const rows = await LocalDB.getCallReport(filters);
    if (!rows.length) { this.toast('Nenhuma ligação encontrada para este relatório.'); return; }
    const output = rows.map((row) => ({
      'Lista': row.listName,
      'Data da ligação': this.formatDateTimeBR(row.timestamp),
      'Nome do contato': row.contactName,
      'Telefone': row.phone,
      'Empresa': row.company,
      'Cidade': row.city,
      'Cargo': row.role,
      'Tentativa': row.attempt || '',
      'Tipo de tratativa': row.type || 'Ligação',
      'Status': row.status,
      'Observações': row.notes || '',
      'Mensagem WhatsApp': row.message || '',
      'Modelo de mensagem': row.templateLabel || '',
      'Origem da tratativa': row.origin || '',
      'Data de retorno': row.nextReturnDate ? this.formatDateBR(row.nextReturnDate) : '',
      'Hora de retorno': row.nextReturnTime || '',
      'Venda': row.status === 'Venda realizada' ? 'Sim' : 'Não',
      'Data da venda': row.status === 'Venda realizada' ? this.formatDateTimeBR(row.timestamp) : '',
    }));
    const sheet = XLSX.utils.json_to_sheet(output);
    sheet['!cols'] = [{ wch: 24 }, { wch: 20 }, { wch: 28 }, { wch: 16 }, { wch: 24 }, { wch: 18 }, { wch: 20 }, { wch: 10 }, { wch: 22 }, { wch: 42 }, { wch: 42 }, { wch: 24 }, { wch: 20 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 20 }];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Ligações');
    const suffix = filters.listUuid ? '-lista' : '-geral';
    const filename = `elo-relatorio-ligacoes${suffix}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(workbook, filename);
    const info = document.getElementById('report-export-info');
    if (info) info.textContent = `${rows.length} ligação${rows.length === 1 ? '' : 'ões'} exportada${rows.length === 1 ? '' : 's'} para Excel.`;
    this.toast('Relatório Excel gerado.');
  },

  async loadAchievements() {
    const list = await LocalDB.getAchievements();
    document.getElementById('achievements-container').innerHTML = list.map((item) => `<div class="card" style="display:flex;align-items:center;gap:10px"><div style="width:34px;height:34px;border-radius:10px;background:${item.unlocked ? '#DFF5E7' : '#EEF0F4'};display:flex;align-items:center;justify-content:center;flex-shrink:0"><span>${item.unlocked ? '✓' : '○'}</span></div><div><p style="font-size:13px;font-weight:600;margin:0">${this.escapeHtml(item.titulo)}</p><p class="label" style="margin:0">${this.escapeHtml(item.progresso)}</p></div></div>`).join('');
  },

  async loadAgenda() {
    const items = await LocalDB.getAgenda();
    document.getElementById('agenda-summary').textContent = items.length ? `Você tem ${items.length} retorno${items.length > 1 ? 's' : ''} pendente${items.length > 1 ? 's' : ''}.` : 'Nenhum retorno agendado no momento.';
    const today = new Date().toDateString();
    const container = document.getElementById('agenda-container');
    container.innerHTML = items.map((contact) => {
      const date = new Date(`${contact.nextReturnDate}T${contact.nextReturnTime || '00:00'}`);
      const overdue = date < new Date() && date.toDateString() !== today;
      const isToday = date.toDateString() === today;
      const tagClass = overdue ? 'tag-red' : isToday ? 'tag-orange' : 'tag-gray';
      const tagText = overdue ? 'atrasado' : isToday ? 'hoje' : 'agendado';
      return `<div class="card" data-open-agenda="${contact.id}" style="cursor:pointer"><div style="display:flex;justify-content:space-between;align-items:flex-start"><div><p style="font-size:14px;font-weight:600;margin:0">${this.escapeHtml(contact.name)}</p><p class="label" style="margin:0">${this.escapeHtml(contact.phone)} · ${this.escapeHtml(contact.listName)}</p></div><span class="tag ${tagClass}">${tagText}</span></div><p class="label" style="margin-top:8px">${this.formatDateBR(contact.nextReturnDate)}${contact.nextReturnTime ? ` às ${contact.nextReturnTime}` : ''}</p>${contact.summary ? `<p class="label" style="margin-top:4px">"${this.escapeHtml(contact.summary)}"</p>` : ''}<div style="display:flex;gap:14px;margin-top:8px;border-top:1px solid var(--border);padding-top:8px"><button class="btn btn-ghost" style="padding:0;text-align:left;flex:1" data-agenda-edit="${contact.id}">editar</button><button class="btn btn-ghost" style="padding:0;text-align:left;flex:1;color:var(--red)" data-agenda-remove="${contact.id}">remover</button></div></div>`;
    }).join('') || '<p class="label">Nenhum retorno agendado no momento.</p>';
    container.querySelectorAll('[data-agenda-edit]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); this.editAgendaItem(Number(button.dataset.agendaEdit)); }));
    container.querySelectorAll('[data-agenda-remove]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); this.removeAgendaItem(Number(button.dataset.agendaRemove)); }));
    container.querySelectorAll('[data-open-agenda]').forEach((row) => row.addEventListener('click', () => {
      const contact = items.find((item) => item.id === Number(row.dataset.openAgenda));
      this.state.currentList = { uuid: contact.listId, name: contact.listName };
      this.openContactDetail(contact);
    }));
  },

  async editAgendaItem(id) {
    const contact = await LocalDB.db.contacts.get(id);
    if (!contact) return;
    const date = prompt('Nova data de retorno (AAAA-MM-DD):', contact.nextReturnDate || '');
    if (date === null) return;
    const time = prompt('Novo horário (HH:MM, opcional):', contact.nextReturnTime || '');
    if (time === null) return;
    await LocalDB.updateContact(id, { nextReturnDate: date.trim(), nextReturnTime: time.trim() }, 'updateContact');
    this.toast('Agendamento atualizado neste aparelho.');
    this.loadAgenda();
  },

  async removeAgendaItem(id) {
    const contact = await LocalDB.db.contacts.get(id);
    if (!contact || !confirm(`Remover o retorno agendado de ${contact.name}?`)) return;
    await LocalDB.updateContact(id, { nextReturnDate: '', nextReturnTime: '' }, 'updateContact');
    this.toast('Retorno removido neste aparelho.');
    this.loadAgenda();
  },

  async fillSettingsForm() {
    const config = this.state.config || await LocalDB.getUserSetting('config', {});
    document.getElementById('settings-nome').value = config.nome || '';
    document.getElementById('settings-meta-ligacoes').value = config.metaLigacoes || 80;
    document.getElementById('settings-meta-vendas').value = config.metaVendas || 3;
    this.state.waTemplates = await LocalDB.getUserSetting('waTemplates', DEFAULT_WA_TEMPLATES);
    this.renderWaTemplatesEditor();
  },

  async saveSettings(formData) {
    const config = {
      ...(this.state.config || {}),
      nome: String(formData.get('nome') || '').trim(),
      metaLigacoes: Number(formData.get('metaLigacoes')) || 80,
      metaVendas: Number(formData.get('metaVendas')) || 3,
    };
    await LocalDB.setUserSetting('config', config);
    this.state.config = config;
    this.toast('Configurações salvas neste aparelho.');
    this.goTo('home');
  },

  renderWaTemplatesEditor() {
    const container = document.getElementById('settings-wa-templates');
    const templates = this.getWaTemplates();
    container.innerHTML = templates.map((template, index) => `<div class="card wa-template-row" data-index="${index}"><input class="input wa-label" value="${this.escapeHtml(template.label)}" placeholder="Nome do modelo"><textarea class="input wa-text" style="min-height:60px;margin-top:8px">${this.escapeHtml(template.text)}</textarea><button type="button" class="btn btn-ghost wa-remove" style="color:var(--red);padding:8px 0 0;text-align:left">remover</button></div>`).join('');
  },
  collectWaTemplatesFromDOM() { return Array.from(document.querySelectorAll('.wa-template-row')).map((row) => ({ label: row.querySelector('.wa-label').value.trim() || 'Modelo', text: row.querySelector('.wa-text').value })); },
  addWaTemplateRow() { this.state.waTemplates = [...this.collectWaTemplatesFromDOM(), { label: '', text: '' }]; this.renderWaTemplatesEditor(); },
  async saveWaTemplates() { this.state.waTemplates = this.collectWaTemplatesFromDOM().filter((template) => template.text.trim()); await LocalDB.setUserSetting('waTemplates', this.state.waTemplates); this.toast('Mensagens salvas neste aparelho.'); this.renderWaTemplatesEditor(); },
  openWhatsappComposer(phone, message, contact = this.state.currentContact, metadata = {}) {
    this.state.whatsappDraft = { phone: String(phone || ''), message: String(message || ''), contactUuid: contact?.uuid || '', ...metadata };
    const modal = document.getElementById('whats-number-modal');
    const input = document.getElementById('whats-number-input');
    if (!modal || !input) return;
    input.value = this.state.whatsappDraft.phone;
    modal.style.display = 'flex';
    setTimeout(() => { input.focus(); input.select(); }, 50);
  },

  closeWhatsappComposer() {
    const modal = document.getElementById('whats-number-modal');
    if (modal) modal.style.display = 'none';
  },

  async launchWhatsapp(app) {
    const input = document.getElementById('whats-number-input');
    const draft = this.state.whatsappDraft || {};
    const rawNumber = String(input?.value || '').trim();
    const digits = rawNumber.replace(/\D/g, '');
    if (!digits) { this.toast('Informe um número antes de abrir o WhatsApp.'); return; }
    const contact = draft.contactUuid ? await LocalDB.db.contacts.where('uuid').equals(draft.contactUuid).first() : this.state.currentContact;
    if (contact) {
      await LocalDB.saveWhatsapp(contact, { resumo: `WhatsApp preparado${draft.templateLabel ? ` · ${draft.templateLabel}` : ''}`, message: draft.message, templateLabel: draft.templateLabel || '', origin: draft.origin || 'Contato', timestamp: new Date().toISOString() });
      this.state.currentContact = await LocalDB.db.contacts.get(contact.id);
      this.refreshHomeProgress();
      if (draft.refreshDispatcher) setTimeout(() => this.applyDispatcherFilters(), 0);
      this.toast('WhatsApp registrado no histórico.');
    }
    const text = encodeURIComponent(draft.message || '');
    const android = /Android/i.test(navigator.userAgent);
    let url;
    if (android && app === 'whatsapp') url = `intent://send?phone=${digits}&text=${text}#Intent;scheme=whatsapp;package=com.whatsapp;end`;
    else if (android && app === 'business') url = `intent://send?phone=${digits}&text=${text}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
    else if (android && app === 'chooser') url = `intent://send?phone=${digits}&text=${text}#Intent;scheme=whatsapp;action=android.intent.action.VIEW;end`;
    else url = `https://wa.me/${digits}?text=${text}`;
    this.closeWhatsappComposer();
    window.location.href = url;
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());
window.addEventListener('load', () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
});
