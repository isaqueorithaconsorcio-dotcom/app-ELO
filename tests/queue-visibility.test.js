const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const db = fs.readFileSync(path.join(root, 'js/db.js'), 'utf8');

assert.match(
  db,
  /\['Todas as filas', 'Todos os contatos'\]\.includes\(status\)/,
  'A fila local precisa aceitar a visualização de todos os contatos.'
);
assert.match(
  app,
  /\{ status: 'Todos os contatos', count: totalContacts \}/,
  'A tela da lista precisa oferecer a visualização de todos os contatos.'
);
assert.match(
  app,
  /this\.state\.queueStatus = 'Todos os contatos';\s*await LocalDB\.setUserSetting\('currentQueueStatus', this\.state\.queueStatus\);/,
  'Após salvar uma ligação, o contato precisa permanecer acessível na lista completa.'
);

console.log('queue-visibility.test.js: OK');
