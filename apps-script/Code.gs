/**
 * Code.gs — backend do Elo (Google Apps Script)
 *
 * COMO PUBLICAR:
 * 1. Abra script.google.com (ou Extensões > Apps Script dentro da planilha).
 * 2. Cole este arquivo inteiro em Code.gs.
 * 3. Ajuste MASTER_SHEET_ID abaixo com o ID da planilha master (a que recebe tudo).
 *    Cada vendedor pode ter sua própria cópia deste script ligado à SUA planilha
 *    (SpreadsheetApp.getActiveSpreadsheet()), que grava nele e também na master.
 * 4. Implantar > Nova implantação > Tipo: App da Web.
 *    - Executar como: Eu (sua conta)
 *    - Quem tem acesso: Qualquer pessoa
 * 5. Copie a URL gerada (termina em /exec) e cole em Configurações no app.
 *
 * ESTRUTURA DE ABAS CRIADAS AUTOMATICAMENTE NA PLANILHA DO USUÁRIO:
 * - Config      (chave | valor)
 * - Contatos    (id | nome | telefone | empresa | cidade | cargo | observacoes | lista |
 *                status | ultimaLigacao | qtdLigacoes | proximoRetorno | resumo)
 * - Historico   (id | contatoId | data | status | resumo | proximaData)
 *
 * ABA NA PLANILHA MASTER ("Registros"):
 * usuario | lista | nome | telefone | empresa | status | resumo | data | hora |
 * proximoRetorno | reuniao | venda | observacoes
 */

const MASTER_SHEET_ID = 'COLE_AQUI_O_ID_DA_PLANILHA_MASTER';

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action;
    const payload = body.payload || {};
    const handlers = {
      saveConfig, getConfig, importContacts, getLists, getListContacts,
      getNextContact, getContactHistory, saveCallLog, getReports, getAchievements,
      renameList, deleteList, resetList, getAgenda, updateAgendaItem, clearAgendaItem,
    };
    if (!handlers[action]) throw new Error('Ação desconhecida: ' + action);
    const result = handlers[action](payload);
    return jsonResponse({ result });
  } catch (err) {
    return jsonResponse({ error: err.message });
  }
}

function doGet(e) {
  return jsonResponse({ result: 'Elo API ativa.' });
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- Planilhas ----------
function userSS() { return SpreadsheetApp.getActiveSpreadsheet(); }
function masterSS() { return SpreadsheetApp.openById(MASTER_SHEET_ID); }

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function sheetToObjects(sheet) {
  const data = sheet.getDataRange().getValues();
  const headers = data.shift();
  return data.map((row) => {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = formatCellValue(row[i])));
    return obj;
  });
}

// O Google Sheets converte texto de data/hora digitado numa célula em objetos Date
// por conta própria. Sem isso, essas datas voltam pro app em ISO cru (ex: 2026-07-15T03:00:00.000Z),
// o que é ilegível. Aqui formatamos direito antes de responder.
function formatCellValue(v) {
  if (!(v instanceof Date)) return v;
  const tz = Session.getScriptTimeZone();
  const isHoraApenas = v.getFullYear() === 1899; // é assim que o Sheets guarda valores só de "hora"
  if (isHoraApenas) return Utilities.formatDate(v, tz, 'HH:mm');
  const temHora = v.getHours() !== 0 || v.getMinutes() !== 0 || v.getSeconds() !== 0;
  return Utilities.formatDate(v, tz, temHora ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
}

function normalizePhone(phone) {
  return (phone || '').toString().replace(/\D/g, '');
}

// Garante que o cabeçalho tenha todas as colunas necessárias, adicionando as que faltarem
// (sem bagunçar planilhas que já existiam com um esquema mais antigo).
function ensureHeaders(sheet, requiredHeaders) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  let changed = false;
  requiredHeaders.forEach((h) => { if (headers.indexOf(h) === -1) { headers.push(h); changed = true; } });
  if (changed) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  return headers;
}

// Grava uma linha por NOME de coluna (não por posição), então funciona mesmo se
// a planilha já existia com colunas em outra ordem ou faltando alguma.
function appendRowByHeaders(sheet, dataObj) {
  const headers = ensureHeaders(sheet, Object.keys(dataObj));
  const row = headers.map((h) => (dataObj[h] !== undefined ? dataObj[h] : ''));
  sheet.appendRow(row);
}

// ---------- Config ----------
function saveConfig(payload) {
  const sheet = getOrCreateSheet(userSS(), 'Config', ['chave', 'valor']);
  const rows = sheet.getDataRange().getValues();
  const setKV = (key, value) => {
    const idx = rows.findIndex((r) => r[0] === key);
    if (idx > 0) sheet.getRange(idx + 1, 2).setValue(value);
    else sheet.appendRow([key, value]);
  };
  setKV('nome', payload.nome);
  setKV('metaLigacoes', payload.metaLigacoes);
  setKV('metaReunioes', payload.metaReunioes);
  return { ok: true };
}

function getConfig() {
  const sheet = userSS().getSheetByName('Config');
  if (!sheet) return {};
  const obj = {};
  sheet.getDataRange().getValues().forEach((r) => (obj[r[0]] = r[1]));
  return obj;
}

// ---------- Contatos / Listas ----------
const CONTATOS_HEADERS = ['id', 'nome', 'telefone', 'empresa', 'cidade', 'cargo', 'observacoes',
  'lista', 'status', 'ultimaLigacao', 'qtdLigacoes', 'proximoRetorno', 'proximaHora', 'resumo'];

function importContacts(payload) {
  // Proteção contra duplicação: se o app reenviar a mesma importação (porque achou
  // que tinha falhado, por exemplo por causa de uma queda de conexão), ignoramos
  // silenciosamente usando um identificador único gerado no aparelho.
  if (payload.importId) {
    const cache = CacheService.getScriptCache();
    const key = 'import_' + payload.importId;
    if (cache.get(key)) return { ok: true, count: payload.contacts.length, duplicado: true };
    cache.put(key, '1', 21600); // 6 horas
  }

  const sheet = getOrCreateSheet(userSS(), 'Contatos', CONTATOS_HEADERS);
  const rows = payload.contacts.map((c) => {
    const id = Utilities.getUuid();
    return [id, c.nome, c.telefone, c.empresa || '', c.cidade || '', c.cargo || '',
      c.observacoes || '', payload.listName, '', '', 0, '', '', ''];
  });
  if (rows.length) {
    // escreve tudo de uma vez (muito mais rápido e muito menos propenso a cair no meio do caminho)
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, CONTATOS_HEADERS.length).setValues(rows);
  }
  return { ok: true, count: payload.contacts.length };
}

function getLists() {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return [];
  const contatos = sheetToObjects(sheet);
  const byList = {};
  contatos.forEach((c) => {
    if (!byList[c.lista]) byList[c.lista] = { nome: c.lista, qtd: 0, feitos: 0 };
    byList[c.lista].qtd++;
    if (c.status) byList[c.lista].feitos++;
  });
  return Object.values(byList).map((l) => {
    const pct = l.qtd ? Math.round((l.feitos / l.qtd) * 100) : 0;
    return { nome: l.nome, qtd: l.qtd, pct, status: pct === 100 ? 'Finalizada' : pct === 0 ? 'Não iniciada' : 'Em andamento' };
  });
}

function getListContacts(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return [];
  return sheetToObjects(sheet).filter((c) => c.lista === payload.listName);
}

function renameList(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return { ok: true };
  const data = sheet.getDataRange().getValues();
  const listaCol = data[0].indexOf('lista');
  for (let i = 1; i < data.length; i++) {
    if (data[i][listaCol] === payload.oldName) data[i][listaCol] = payload.newName;
  }
  sheet.getRange(1, 1, data.length, data[0].length).setValues(data);
  return { ok: true };
}

function deleteList(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return { ok: true };
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const listaCol = headers.indexOf('lista');
  const linhasRestantes = data.slice(1).filter((r) => r[listaCol] !== payload.listName);
  // reescreve a planilha inteira de uma vez (muito mais rápido que apagar linha por linha)
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (linhasRestantes.length) {
    sheet.getRange(2, 1, linhasRestantes.length, headers.length).setValues(linhasRestantes);
  }
  return { ok: true, removidos: data.length - 1 - linhasRestantes.length };
}

function resetList(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return { ok: true };
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const listaCol = headers.indexOf('lista');
  const camposParaLimpar = ['status', 'ultimaLigacao', 'qtdLigacoes', 'proximoRetorno', 'proximaHora', 'resumo'];
  const cols = camposParaLimpar.map((c) => headers.indexOf(c)).filter((i) => i !== -1);
  for (let i = 1; i < data.length; i++) {
    if (data[i][listaCol] !== payload.listName) continue;
    cols.forEach((c) => { data[i][c] = c === headers.indexOf('qtdLigacoes') ? 0 : ''; });
  }
  sheet.getRange(1, 1, data.length, headers.length).setValues(data);
  return { ok: true };
}

function getNextContact(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return null;
  const excludeIds = payload.excludeIds || [];
  const contatos = sheetToObjects(sheet).filter((c) => c.lista === payload.listName);
  const disponiveis = contatos.filter((c) => !c.status && excludeIds.indexOf(c.id) === -1);
  return disponiveis[0] || contatos.find((c) => !c.status) || null;
}

function getContactHistory(payload) {
  const sheet = userSS().getSheetByName('Historico');
  if (!sheet) return [];
  const alvo = normalizePhone(payload.telefone);
  return sheetToObjects(sheet)
    .filter((h) => normalizePhone(h.telefone) === alvo)
    .sort((a, b) => new Date(b.data) - new Date(a.data));
}

// ---------- Ligações ----------
function saveCallLog(payload) {
  const histSheet = getOrCreateSheet(userSS(), 'Historico', ['id', 'contatoId', 'telefone', 'usuario', 'data', 'status', 'resumo', 'proximaData', 'proximaHora']);
  appendRowByHeaders(histSheet, {
    id: Utilities.getUuid(), contatoId: payload.contactId, telefone: payload.telefone,
    usuario: payload.usuario || '', data: payload.data, status: payload.status,
    resumo: payload.resumo, proximaData: payload.proximaData, proximaHora: payload.proximaHora || '',
  });

  const contatosSheet = userSS().getSheetByName('Contatos');
  if (contatosSheet) {
    const headers = ensureHeaders(contatosSheet, ['proximaHora']);
    const data = contatosSheet.getRange(1, 1, contatosSheet.getLastRow(), headers.length).getValues();
    const telCol = headers.indexOf('telefone');
    const alvo = normalizePhone(payload.telefone);
    // atualiza TODAS as linhas com o mesmo telefone (mesmo em outras listas), não só a linha atual
    for (let i = 1; i < data.length; i++) {
      if (normalizePhone(data[i][telCol]) !== alvo) continue;
      const row = i + 1;
      contatosSheet.getRange(row, headers.indexOf('status') + 1).setValue(payload.status);
      contatosSheet.getRange(row, headers.indexOf('ultimaLigacao') + 1).setValue(payload.data);
      contatosSheet.getRange(row, headers.indexOf('qtdLigacoes') + 1)
        .setValue((Number(data[i][headers.indexOf('qtdLigacoes')]) || 0) + 1);
      contatosSheet.getRange(row, headers.indexOf('proximoRetorno') + 1).setValue(payload.proximaData);
      contatosSheet.getRange(row, headers.indexOf('proximaHora') + 1).setValue(payload.proximaHora || '');
      contatosSheet.getRange(row, headers.indexOf('resumo') + 1).setValue(payload.resumo);
    }
  }

  // grava também na planilha master
  try {
    const masterSheet = getOrCreateSheet(masterSS(), 'Registros',
      ['usuario', 'lista', 'nome', 'telefone', 'status', 'resumo', 'data', 'proximoRetorno', 'reuniao', 'venda']);
    masterSheet.appendRow([payload.usuario || '', payload.listName, payload.nome, payload.telefone,
      payload.status, payload.resumo, payload.data, payload.proximaData,
      payload.status === 'Reunião agendada', payload.status === 'Venda realizada']);
  } catch (err) {
    // se a master não estiver configurada ainda, não bloqueia o salvamento local
  }

  return { ok: true };
}

// ---------- Relatórios ----------
function getReports(payload) {
  const sheet = userSS().getSheetByName('Historico');
  if (!sheet) return { ligacoes: 0, reunioes: 0, vendas: 0, conversao: 0 };
  const historico = sheetToObjects(sheet).filter((h) => !payload.usuario || h.usuario === payload.usuario);
  const now = new Date();
  const since = { daily: 1, weekly: 7, monthly: 30 }[payload.period] || 1;
  const cutoff = new Date(now.getTime() - since * 86400000);
  const relevantes = historico.filter((h) => new Date(h.data) >= cutoff);
  const reunioes = relevantes.filter((h) => h.status === 'Reunião agendada').length;
  const vendas = relevantes.filter((h) => h.status === 'Venda realizada').length;
  const conversao = relevantes.length ? Math.round((vendas / relevantes.length) * 100) : 0;
  return { ligacoes: relevantes.length, reunioes, vendas, conversao };
}

// ---------- Conquistas ----------
function getAchievements(payload) {
  const sheet = userSS().getSheetByName('Historico');
  const historico = sheet ? sheetToObjects(sheet).filter((h) => !payload.usuario || h.usuario === payload.usuario) : [];
  const total = historico.length;
  const reunioes = historico.filter((h) => h.status === 'Reunião agendada').length;
  return [
    { titulo: 'Primeira reunião', progresso: reunioes >= 1 ? 'desbloqueada' : 'bloqueada', unlocked: reunioes >= 1 },
    { titulo: '100 ligações', progresso: total >= 100 ? 'desbloqueada' : total + ' / 100', unlocked: total >= 100 },
    { titulo: '500 ligações', progresso: total >= 500 ? 'desbloqueada' : total + ' / 500', unlocked: total >= 500 },
    { titulo: '10 reuniões', progresso: reunioes >= 10 ? 'desbloqueada' : reunioes + ' / 10', unlocked: reunioes >= 10 },
  ];
}

// ---------- Agenda de retornos ----------
function getAgenda() {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return [];
  return sheetToObjects(sheet)
    .filter((c) => c.proximoRetorno)
    .sort((a, b) => new Date(a.proximoRetorno + ' ' + (a.proximaHora || '00:00')) - new Date(b.proximoRetorno + ' ' + (b.proximaHora || '00:00')));
}

// Edita ou remove (quando os campos vêm vazios) o lembrete de retorno de um contato,
// aplicando em todas as linhas que compartilham o mesmo telefone (mesma lógica do saveCallLog).
function updateAgendaItem(payload) {
  const sheet = userSS().getSheetByName('Contatos');
  if (!sheet) return { ok: true };
  const headers = ensureHeaders(sheet, ['proximaHora']);
  const data = sheet.getRange(1, 1, sheet.getLastRow(), headers.length).getValues();
  const telCol = headers.indexOf('telefone');
  const alvo = normalizePhone(payload.telefone);
  for (let i = 1; i < data.length; i++) {
    if (normalizePhone(data[i][telCol]) !== alvo) continue;
    const row = i + 1;
    if (payload.proximaData !== undefined) sheet.getRange(row, headers.indexOf('proximoRetorno') + 1).setValue(payload.proximaData);
    if (payload.proximaHora !== undefined) sheet.getRange(row, headers.indexOf('proximaHora') + 1).setValue(payload.proximaHora);
  }
  return { ok: true };
}

function clearAgendaItem(payload) {
  return updateAgendaItem({ telefone: payload.telefone, proximaData: '', proximaHora: '' });
}
