/* api.js — identidade local do Elo.
 * Não há URL remota ou sincronização: cada perfil funciona
 * exclusivamente neste navegador/aparelho.
 */

const Loader = (() => {
  let active = 0;
  const bar = () => document.getElementById('global-loader');
  const show = () => {
    active++;
    const el = bar();
    if (el && active === 1) { el.classList.remove('done'); el.classList.add('active'); }
  };
  const hide = () => {
    active = Math.max(0, active - 1);
    const el = bar();
    if (el && active === 0) { el.classList.remove('active'); el.classList.add('done'); }
  };
  return { show, hide };
})();

const API = (() => {
  let session = null;
  const USERS_KEY = 'localUsers';
  const SESSION_KEY = 'localSession';

  const normalizeLogin = (value) => String(value || '').trim().toLowerCase();
  const newId = () => crypto.randomUUID ? crypto.randomUUID() : `seller_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  async function hashSecret(value) {
    const text = new TextEncoder().encode(String(value || ''));
    if (crypto.subtle) {
      const buffer = await crypto.subtle.digest('SHA-256', text);
      return Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    return btoa(unescape(encodeURIComponent(String(value || ''))));
  }

  async function setSession(value) {
    session = value || null;
    if (session) {
      await LocalDB.setSetting(SESSION_KEY, session);
      await LocalDB.setActiveUser(session.userId);
    } else {
      await LocalDB.removeSetting(SESSION_KEY);
      await LocalDB.setActiveUser(null);
    }
    return session;
  }

  function getSession() { return session; }

  async function getUsers() {
    const users = await LocalDB.getSetting(USERS_KEY, []);
    return Array.isArray(users) ? users : [];
  }

  async function setupAccount({ login, password, nome }) {
    const normalizedLogin = normalizeLogin(login);
    const cleanName = String(nome || '').trim();
    if (!normalizedLogin || !password || !cleanName) throw new Error('Preencha nome, login e senha para criar o acesso local.');
    const users = await getUsers();
    if (users.some((user) => user.login === normalizedLogin)) throw new Error('Já existe um vendedor com esse login neste aparelho.');
    const user = { userId: newId(), login: normalizedLogin, nome: cleanName, secret: await hashSecret(password), createdAt: new Date().toISOString() };
    await LocalDB.setSetting(USERS_KEY, [...users, user]);
    const localSession = { userId: user.userId, login: user.login, nome: user.nome };
    await setSession(localSession);
    return localSession;
  }

  async function login({ login, password }) {
    const normalizedLogin = normalizeLogin(login);
    const users = await getUsers();
    const user = users.find((item) => item.login === normalizedLogin);
    if (!user || user.secret !== await hashSecret(password)) throw new Error('Login ou senha inválidos neste aparelho.');
    const localSession = { userId: user.userId, login: user.login, nome: user.nome };
    await setSession(localSession);
    return localSession;
  }

  async function restoreSession() {
    const stored = await LocalDB.getSetting(SESSION_KEY, null);
    if (!stored?.userId) return null;
    const users = await getUsers();
    const user = users.find((item) => item.userId === stored.userId);
    if (!user) { await setSession(null); return null; }
    session = { userId: user.userId, login: user.login, nome: user.nome };
    await LocalDB.setActiveUser(session.userId);
    return session;
  }

  return { getSession, setSession, login, setupAccount, restoreSession };
})();
