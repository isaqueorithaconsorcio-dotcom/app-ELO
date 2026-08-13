/* db.js — base local do Elo CRM.
 * Todos os dados ficam no IndexedDB deste navegador, sem serviços externos.
 */

const LocalDB = (() => {
  const db = new Dexie('EloCRM_DB');
  db.version(1).stores({
    lists: '++id, uuid, name, createdAt, updatedAt, synced',
    contacts: '++id, uuid, listId, listName, name, phone, status, lastCalledAt, synced, [listId+status]',
    history: '++id, uuid, contactId, phone, status, timestamp, synced',
    userSettings: '&key',
    operations: '++id, opId, type, synced, createdAt',
  });
  db.version(2).stores({
    lists: '++id, uuid, name, createdAt, updatedAt',
    contacts: '++id, uuid, listId, listName, name, phone, status, lastCalledAt, [listId+status]',
    history: '++id, uuid, contactId, listUuid, status, type, timestamp, dayKey, [contactId+timestamp], [listUuid+status]',
    userSettings: '&key',
    operations: null,
  });

  const DEFAULT_STATUSES = ['Ainda não liguei', 'Não atendeu', 'Não consegui falar', 'Caixa postal', 'Retornar depois', 'Interessado', 'Sem interesse', 'Número inválido', 'Telefone incorreto', 'WhatsApp enviado', 'Venda realizada', 'Outro'];
  let readyPromise;
  let activeUserId = null;

  const nowISO = () => new Date().toISOString();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `elo_${Date.now()}_${Math.random().toString(16).slice(2)}`);
  const pad = (value) => String(value).padStart(2, '0');
  const localDateKey = (value = new Date()) => {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const isUncalled = (contact) => !Number(contact?.callCount || 0) || !contact?.status || contact.status === 'pending' || contact.status === 'Ainda não liguei';
  const normalizeFieldKey = (value) => String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const fieldLabel = (value) => String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

  function ready() { if (!readyPromise) readyPromise = db.open(); return readyPromise; }
  async function getSetting(key, fallback = null) { await ready(); const item = await db.userSettings.get(key); return item ? item.value : fallback; }
  async function setSetting(key, value) { await ready(); await db.userSettings.put({ key, value }); return value; }
  async function removeSetting(key) { await ready(); return db.userSettings.delete(key); }
  const userKey = (key) => activeUserId ? `seller:${activeUserId}:${key}` : `device:${key}`;
  async function getUserSetting(key, fallback = null) { return getSetting(userKey(key), fallback); }
  async function setUserSetting(key, value) { return setSetting(userKey(key), value); }
  async function removeUserSetting(key) { return removeSetting(userKey(key)); }

  async function visibleLists() {
    const all = await db.lists.orderBy('createdAt').reverse().toArray();
    if (!activeUserId) return all;
    const legacy = all.filter((list) => !list.ownerId);
    if (legacy.length) await db.lists.bulkPut(legacy.map((list) => ({ ...list, ownerId: activeUserId, updatedAt: nowISO() })));
    return (await db.lists.orderBy('createdAt').reverse().toArray()).filter((list) => list.ownerId === activeUserId);
  }

  async function createListWithContacts(name, rawContacts) {
    await ready();
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Informe um nome para a lista.');
    const createdAt = nowISO();
    const list = { uuid: uuid(), ownerId: activeUserId || 'device', name: cleanName, createdAt, updatedAt: createdAt, count: 0 };
    const contacts = rawContacts.map((source) => ({
      uuid: uuid(), listId: list.uuid, listName: cleanName,
      name: String(source.nome || '').trim(), phone: String(source.telefone || '').trim(), email: String(source.email || '').trim(),
      company: String(source.empresa || '').trim(), city: String(source.cidade || '').trim(), role: String(source.cargo || '').trim(),
      notes: String(source.observacoes || '').trim(), fields: { ...(source.fields || {}) }, status: 'Ainda não liguei', lastCalledAt: null, lastWhatsappAt: null,
      callCount: 0, whatsappCount: 0, nextReturnDate: '', nextReturnTime: '', summary: '', createdAt, updatedAt: createdAt,
    })).filter((contact) => contact.name && contact.phone);
    if (!contacts.length) throw new Error('Nenhum contato válido foi encontrado.');
    list.count = contacts.length;
    await db.transaction('rw', db.lists, db.contacts, async () => { await db.lists.add(list); await db.contacts.bulkAdd(contacts); });
    return { list, contacts };
  }

  async function getLists() {
    await ready();
    const [lists, contacts] = await Promise.all([visibleLists(), db.contacts.toArray()]);
    return lists.map((list) => {
      const rows = contacts.filter((contact) => contact.listId === list.uuid);
      const done = rows.filter((contact) => !isUncalled(contact)).length;
      const pct = rows.length ? Math.round((done / rows.length) * 100) : 0;
      return { ...list, nome: list.name, qtd: rows.length, feitos: done, pct, status: pct === 100 ? 'Finalizada' : pct === 0 ? 'Não iniciada' : 'Em andamento' };
    });
  }

  async function getListContacts(listId) { await ready(); return db.contacts.where('listId').equals(String(listId)).sortBy('name'); }

  async function getQueueContacts(listId, filters = {}) {
    const contacts = await getListContacts(listId);
    const status = String(filters.status || 'Ainda não liguei');
    const selected = !status || ['Todas as filas', 'Todos os contatos'].includes(status)
      ? contacts
      : status === 'Ainda não liguei' ? contacts.filter(isUncalled) : contacts.filter((contact) => contact.status === status);
    return selected.sort((a, b) => {
      if (isUncalled(a) !== isUncalled(b)) return isUncalled(a) ? -1 : 1;
      return String(a.lastCalledAt || a.createdAt).localeCompare(String(b.lastCalledAt || b.createdAt));
    });
  }

  function getContactFieldValue(contact, key) {
    const normalized = normalizeFieldKey(key);
    const aliases = { nome: 'name', name: 'name', telefone: 'phone', phone: 'phone', empresa: 'company', company: 'company', cidade: 'city', city: 'city', cargo: 'role', role: 'role', email: 'email' };
    if (aliases[normalized]) return String(contact[aliases[normalized]] || '');
    return String(contact.fields?.[normalized] ?? contact.fields?.[key] ?? '');
  }

  async function getDispatcherFilterData(listId) {
    const contacts = await getListContacts(listId);
    const fields = new Map([
      ['cidade', { key: 'cidade', label: 'Cidade', values: new Set() }],
      ['empresa', { key: 'empresa', label: 'Empresa', values: new Set() }],
      ['cargo', { key: 'cargo', label: 'Cargo', values: new Set() }],
      ['email', { key: 'email', label: 'E-mail', values: new Set() }],
    ]);
    contacts.forEach((contact) => {
      Object.entries(contact.fields || {}).forEach(([key, value]) => {
        const normalized = normalizeFieldKey(key);
        if (!fields.has(normalized)) fields.set(normalized, { key: normalized, label: fieldLabel(key), values: new Set() });
        if (String(value || '').trim()) fields.get(normalized).values.add(String(value).trim());
      });
      [['cidade', contact.city], ['empresa', contact.company], ['cargo', contact.role], ['email', contact.email]].forEach(([key, value]) => { if (String(value || '').trim()) fields.get(key).values.add(String(value).trim()); });
    });
    return Array.from(fields.values()).filter((field) => field.values.size).map((field) => ({ key: field.key, label: field.label, values: Array.from(field.values).sort((a, b) => a.localeCompare(b, 'pt-BR')) }));
  }

  async function getDispatcherContacts(listId, filters = {}) {
    const contacts = await getListContacts(listId);
    return contacts.filter((contact) => {
      if (filters.status && filters.status !== 'Todos' && contact.status !== filters.status) return false;
      if (filters.whatsapp === 'sent' && !Number(contact.whatsappCount || 0)) return false;
      if (filters.whatsapp === 'not_sent' && Number(contact.whatsappCount || 0)) return false;
      if (filters.field && filters.value && getContactFieldValue(contact, filters.field) !== String(filters.value)) return false;
      return true;
    }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
  }

  async function getQueueSummary(listId) {
    const contacts = await getListContacts(listId);
    const dynamic = new Set([...DEFAULT_STATUSES, ...contacts.map((item) => item.status).filter(Boolean)]);
    return Array.from(dynamic).map((status) => ({ status, count: status === 'Ainda não liguei' ? contacts.filter(isUncalled).length : contacts.filter((contact) => contact.status === status).length })).filter((item) => item.count > 0 || DEFAULT_STATUSES.includes(item.status));
  }

  async function getNextContact(listId, excludeIds = [], filters = {}) {
    const contacts = await getQueueContacts(listId, filters);
    return contacts.find((contact) => !excludeIds.includes(contact.uuid)) || null;
  }

  async function updateContact(contactId, patch) {
    await ready();
    const current = await db.contacts.get(contactId);
    if (!current) return null;
    const updated = { ...current, ...patch, updatedAt: nowISO() };
    await db.contacts.put(updated);
    return updated;
  }

  async function saveActivity(contact, entry) {
    await ready();
    const timestamp = entry.timestamp || nowISO();
    const type = entry.type || 'Ligação';
    const isWhatsapp = type === 'WhatsApp';
    const status = String(entry.status || (isWhatsapp ? 'WhatsApp enviado' : 'Outro'));
    const history = {
      uuid: uuid(), contactId: contact.uuid, listUuid: contact.listId || '', listName: contact.listName || '',
      contactName: contact.name || '', phone: contact.phone || '', company: contact.company || '', city: contact.city || '', role: contact.role || '',
      type, status, notes: String(entry.resumo || '').trim(), message: String(entry.message || '').trim(), templateLabel: String(entry.templateLabel || '').trim(), origin: String(entry.origin || ''), duration: Number(entry.duration || 0),
      attempt: isWhatsapp ? Number(contact.callCount || 0) : Number(contact.callCount || 0) + 1,
      timestamp, dayKey: localDateKey(timestamp), nextReturnDate: entry.proximaData || '', nextReturnTime: entry.proximaHora || '', userId: activeUserId || '',
    };
    const contactPatch = isWhatsapp
      ? { status: 'WhatsApp enviado', lastWhatsappAt: timestamp, whatsappCount: Number(contact.whatsappCount || 0) + 1, summary: String(entry.resumo || contact.summary || '').trim() }
      : { status, lastCalledAt: timestamp, callCount: Number(contact.callCount || 0) + 1, nextReturnDate: entry.proximaData || '', nextReturnTime: entry.proximaHora || '', summary: String(entry.resumo || '').trim() };
    await db.transaction('rw', db.contacts, db.history, async () => {
      await db.contacts.update(contact.id, { ...contactPatch, updatedAt: nowISO() });
      await db.history.add(history);
    });
    return history;
  }

  async function saveCall(contact, entry) { return saveActivity(contact, { ...entry, type: 'Ligação' }); }
  async function saveWhatsapp(contact, entry = {}) { return saveActivity(contact, { ...entry, type: 'WhatsApp', status: 'WhatsApp enviado' }); }

  async function getHistory(contactUuid) {
    await ready();
    const rows = await db.history.where('contactId').equals(String(contactUuid)).toArray();
    return rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  async function updateLatestObservation(contactUuid, notes) {
    const history = await getHistory(contactUuid);
    const latest = history[0];
    if (!latest) return null;
    const cleanNotes = String(notes || '').trim();
    await db.transaction('rw', db.history, db.contacts, async () => {
      await db.history.put({ ...latest, notes: cleanNotes, updatedAt: nowISO() });
      const contact = await db.contacts.where('uuid').equals(String(contactUuid)).first();
      if (contact) await db.contacts.put({ ...contact, summary: cleanNotes, updatedAt: nowISO() });
    });
    return { ...latest, notes: cleanNotes };
  }

  async function getAgenda() {
    const ownedListIds = new Set((await visibleLists()).map((list) => list.uuid));
    const contacts = await db.contacts.toArray();
    return contacts.filter((contact) => ownedListIds.has(contact.listId) && contact.nextReturnDate).sort((a, b) => `${a.nextReturnDate} ${a.nextReturnTime || '00:00'}`.localeCompare(`${b.nextReturnDate} ${b.nextReturnTime || '00:00'}`));
  }

  async function getCallReport(filters = {}) {
    await ready();
    const [history, contacts, lists] = await Promise.all([db.history.toArray(), db.contacts.toArray(), visibleLists()]);
    const contactsByUuid = new Map(contacts.map((contact) => [contact.uuid, contact]));
    const listsByUuid = new Map(lists.map((list) => [list.uuid, list]));
    const allowedListIds = new Set(lists.map((list) => list.uuid));
    return history.filter((item) => !activeUserId || item.userId === activeUserId || allowedListIds.has(item.listUuid)).map((item) => {
      const contact = contactsByUuid.get(item.contactId) || {};
      const listUuid = item.listUuid || contact.listId || '';
      const list = listsByUuid.get(listUuid) || {};
      return { ...item, type: item.type || 'Ligação', dayKey: item.dayKey || localDateKey(item.timestamp), listUuid, listName: item.listName || contact.listName || list.name || '', contactName: item.contactName || contact.name || '', phone: item.phone || contact.phone || '', company: item.company || contact.company || '', city: item.city || contact.city || '', role: item.role || contact.role || '', fields: contact.fields || {}, nextReturnDate: item.nextReturnDate || '', nextReturnTime: item.nextReturnTime || '' };
    }).filter((item) => {
      if (filters.listUuid && item.listUuid !== filters.listUuid) return false;
      if (filters.status && item.status !== filters.status) return false;
      if (filters.type && item.type !== filters.type) return false;
      if (filters.from && item.dayKey < filters.from) return false;
      if (filters.to && item.dayKey > filters.to) return false;
      return true;
    }).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  async function getReports(period = 'daily', referenceDate = new Date()) {
    const key = localDateKey(referenceDate);
    const start = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
    if (period === 'weekly') start.setDate(start.getDate() - 6);
    if (period === 'monthly') start.setDate(start.getDate() - 29);
    const from = localDateKey(start);
    const rows = await getCallReport({ from, to: key, type: 'Ligação' });
    const sales = rows.filter((item) => item.status === 'Venda realizada').length;
    const returns = rows.filter((item) => item.status === 'Retornar depois').length;
    return { ligacoes: rows.length, retornos: returns, vendas: sales, conversao: rows.length ? Math.round((sales / rows.length) * 100) : 0, from, to: key };
  }

  async function getDailyTimeline(filters = {}) {
    const rows = await getCallReport(filters);
    return rows.reduce((groups, item) => {
      const key = item.dayKey || localDateKey(item.timestamp);
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
      return groups;
    }, {});
  }

  async function getAchievements() {
    const history = await getCallReport({});
    const calls = history.filter((item) => (item.type || 'Ligação') === 'Ligação');
    const total = calls.length;
    const sales = calls.filter((item) => item.status === 'Venda realizada').length;
    const returns = calls.filter((item) => item.status === 'Retornar depois').length;
    const activeDays = new Set(calls.map((item) => item.dayKey || localDateKey(item.timestamp)).filter(Boolean)).size;
    const streak = calculateCurrentStreak(calls);
    const lists = await visibleLists();
    const completedLists = (await Promise.all(lists.map(async (list) => {
      const contacts = await getListContacts(list.uuid); return contacts.length > 0 && contacts.every((contact) => !isUncalled(contact));
    }))).filter(Boolean).length;
    return [
      { titulo: 'Primeiro passo', progresso: total >= 1 ? 'desbloqueada' : `${total} / 1 ligação`, unlocked: total >= 1 },
      { titulo: 'Ritmo de prospecção', progresso: total >= 25 ? 'desbloqueada' : `${total} / 25 ligações`, unlocked: total >= 25 },
      { titulo: 'Centurião do telefone', progresso: total >= 100 ? 'desbloqueada' : `${total} / 100 ligações`, unlocked: total >= 100 },
      { titulo: 'Retorno bem cuidado', progresso: returns >= 10 ? 'desbloqueada' : `${returns} / 10 retornos agendados`, unlocked: returns >= 10 },
      { titulo: 'Primeira venda', progresso: sales >= 1 ? 'desbloqueada' : `${sales} / 1 venda`, unlocked: sales >= 1 },
      { titulo: 'Carteira crescendo', progresso: sales >= 5 ? 'desbloqueada' : `${sales} / 5 vendas`, unlocked: sales >= 5 },
      { titulo: 'Sequência de consistência', progresso: streak >= 5 ? 'desbloqueada' : `${streak} / 5 dias ativos seguidos`, unlocked: streak >= 5 },
      { titulo: 'Lista dominada', progresso: completedLists >= 1 ? 'desbloqueada' : `${completedLists} / 1 lista concluída`, unlocked: completedLists >= 1 },
      { titulo: 'Presença constante', progresso: activeDays >= 10 ? 'desbloqueada' : `${activeDays} / 10 dias ativos`, unlocked: activeDays >= 10 },
    ];
  }

  function calculateCurrentStreak(history) {
    const days = new Set(history.map((item) => item.dayKey || localDateKey(item.timestamp)).filter(Boolean));
    let cursor = new Date(); cursor.setHours(0, 0, 0, 0);
    let total = 0;
    while (days.has(localDateKey(cursor))) { total++; cursor.setDate(cursor.getDate() - 1); }
    return total;
  }

  async function renameList(listId, newName) {
    const list = await db.lists.get(listId); if (!list) return;
    const cleanName = String(newName || '').trim(); if (!cleanName) throw new Error('Informe um nome válido.');
    await db.transaction('rw', db.lists, db.contacts, async () => {
      await db.lists.update(list.id, { name: cleanName, updatedAt: nowISO() });
      const contacts = await db.contacts.where('listId').equals(list.uuid).toArray();
      await Promise.all(contacts.map((contact) => db.contacts.update(contact.id, { listName: cleanName, updatedAt: nowISO() })));
    });
  }

  async function deleteList(listId) {
    const list = await db.lists.get(listId); if (!list) return;
    await db.transaction('rw', db.lists, db.contacts, async () => { await db.contacts.where('listId').equals(list.uuid).delete(); await db.lists.delete(list.id); });
  }

  async function resetList(listId) {
    const list = await db.lists.get(listId); if (!list) return;
    const contacts = await db.contacts.where('listId').equals(list.uuid).toArray();
    await Promise.all(contacts.map((contact) => db.contacts.update(contact.id, { status: 'Ainda não liguei', lastCalledAt: null, lastWhatsappAt: null, callCount: 0, whatsappCount: 0, nextReturnDate: '', nextReturnTime: '', summary: '', updatedAt: nowISO() })));
  }

  async function saveConfig(config) { const current = (await getSetting('config', {})) || {}; const next = { ...current, ...config, updatedAt: nowISO() }; await setSetting('config', next); return next; }
  async function setActiveUser(userId) { activeUserId = userId || null; return activeUserId; }
  async function clearLocalData() { await db.transaction('rw', db.lists, db.contacts, db.history, async () => { await Promise.all([db.lists.clear(), db.contacts.clear(), db.history.clear()]); }); }

  return { db, ready, uuid, nowISO, localDateKey, normalizeFieldKey, getContactFieldValue, getSetting, setSetting, removeSetting, getUserSetting, setUserSetting, removeUserSetting, setActiveUser, clearLocalData, createListWithContacts, getLists, getListContacts, getQueueContacts, getQueueSummary, getDispatcherFilterData, getDispatcherContacts, getNextContact, updateContact, saveCall, saveWhatsapp, getHistory, updateLatestObservation, getCallReport, getDailyTimeline, getAgenda, getReports, getAchievements, renameList, deleteList, resetList, saveConfig };
})();
