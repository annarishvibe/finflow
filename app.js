'use strict';

/* ============================================================
   FinFlow — трекер доходов и расходов
   Данные: Supabase (Auth + Postgres + RLS).
   Графики: собственный SVG без внешних библиотек.
   ============================================================ */

const SUPABASE_URL = 'https://jjncpdxzhvqfqsyeruwd.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpqbmNwZHh6aHZxZnFzeWVydXdkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5MzUyMzEsImV4cCI6MjExMTUxMTIzMX0.mfhDl0CEQRm6Jt_cx5-GUersH1IqqFWAo_9dW00FwS4';
const THEME_KEY = 'finflow.theme';
const AI_KEY_STORAGE = 'finflow.aiKey';
/* Ключ ИИ берётся из переменной окружения хостинга (инъекция через window.ZVENO_API).
   В сборке / настройках ключ не хранится. */
const AI_ENV_KEY = String((window && window.ZVENO_API) || '').trim();

/* Ключ ИИ: сначала переменная окружения (window.ZVENO_API или сервер /api/ai-key),
   затем сохранённый в браузере ключ. */
async function loadAiEnvKey() {
  const fromWindow = String((window && window.ZVENO_API) || '').trim();
  if (fromWindow) return fromWindow;
  try {
    const r = await fetch('/api/ai-key');
    const j = await r.json();
    if (j && j.key) return String(j.key);
  } catch (err) { /* нет endpoint на хостинге — падём на localStorage */ }
  try { return localStorage.getItem(AI_KEY_STORAGE) || ''; } catch (err) { return ''; }
}

/* Ссылка восстановления приходит с токенами в hash. supabase-js забирает их
   при создании клиента и очищает адрес, поэтому запоминаем hash заранее. */
const INITIAL_AUTH_HASH = window.location.hash || '';
const INITIAL_AUTH_SEARCH = window.location.search || '';

const sb = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

let currentUser = null;
let remoteReady = false;
let recoveryMode = false;
let authLinkBroken = false;
let suppressProfileSync = false;

const EXPENSE_CATS = [
  { id: 'products', name: 'Продукты', icon: '🛒', color: '#3ee08f' },
  { id: 'health', name: 'Здоровье', icon: '🩺', color: '#b8ff6a' },
  { id: 'restaurants', name: 'Рестораны', icon: '🍽️', color: '#ffe066' },
  { id: 'market', name: 'Маркетплейсы', icon: '🛍️', color: '#5cc8ff' },
  { id: 'telecom', name: 'Оплата услуг связи (телефония)', icon: '📱', color: '#5cc8ff' },
  { id: 'pharmacies', name: 'Аптеки', icon: '💊', color: '#ff8fc7' },
  { id: 'transport', name: 'Транспорт', icon: '🚌', color: '#38bdf8' },
  { id: 'internet', name: 'Интернет', icon: '🌐', color: '#7ef0c1' },
  { id: 'housing', name: 'Оплата за квартиру', icon: '🏠', color: '#ff8fc7' },
  { id: 'leisure', name: 'Досуг', icon: '🎭', color: '#f5c542' },
  { id: 'clothes', name: 'Одежда', icon: '👕', color: '#ffa6d5' },
  { id: 'other', name: 'Другое', icon: '✨', color: '#9fb3ad' }
];

const INCOME_CATS = [
  { id: 'salary', name: 'Зарплата', icon: '💼', color: '#3ee08f' },
  { id: 'deposit', name: 'Проценты по вкладу', icon: '🏦', color: '#b8ff6a' },
  { id: 'vkl', name: 'Вклад', icon: '🏦', color: '#b8ff6a' },
  { id: 'broker', name: 'Брокерский счёт', icon: '📈', color: '#5cc8ff' },
  { id: 'savings', name: 'Накопительный счёт', icon: '🪙', color: '#5cc8ff' },
  { id: 'vacation', name: 'Отпускные', icon: '🌴', color: '#ffe066' },
  { id: 'side', name: 'Подработка', icon: '💡', color: '#7dd3fc' },
  { id: 'gift', name: 'Подарок', icon: '🎁', color: '#ff8fc7' },
  { id: 'other-in', name: 'Другое', icon: '✨', color: '#9fb3ad' }
];

const ALL_CATS = [...EXPENSE_CATS, ...INCOME_CATS];
const CAT_MAP = Object.fromEntries(ALL_CATS.map(c => [c.id, c]));

/* Легаси-идентификаторы старых категорий связи → объединённая категория «Оплата услуг связи». */
const LEGACY_CATEGORY_ALIASES = {
  megafon: 'telecom',
  t2: 'telecom',
  mts: 'telecom',
  beeline: 'telecom'
};
Object.keys(LEGACY_CATEGORY_ALIASES).forEach(id => {
  CAT_MAP[id] = CAT_MAP[LEGACY_CATEGORY_ALIASES[id]];
});

const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_SHORT = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

const DEFAULT_AI = { mode: 'local', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: AI_ENV_KEY };
const CHAT_SUGGESTIONS = [
  'Куда уходят деньги?',
  'Как накопить больше?',
  'Проанализируй мой месяц',
  'Составь план бюджета',
  'Сравни с прошлым месяцем'
];

/* ---------------- helpers ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const pad2 = n => String(n).padStart(2, '0');

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    try { return window.crypto.randomUUID(); } catch (_) { /* fall through */ }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function ensureUuid(value) {
  return isUuid(value) ? String(value) : uid();
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function ymNow() {
  return todayISO().slice(0, 7);
}

function ymOf(dateStr) {
  return String(dateStr || '').slice(0, 7);
}

function addMonths(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS_NOM[m - 1]} ${y}`;
}

function monthShort(ym) {
  const [, m] = ym.split('-').map(Number);
  return MONTHS_SHORT[m - 1];
}

function makeDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function dateLabel(iso) {
  const d = makeDate(iso);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

function shortDate(iso) {
  const d = makeDate(iso);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const tail = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (tail > 1 && tail < 5) return few;
  if (tail === 1) return one;
  return many;
}

function fmtMoney(value, withCurrency = true) {
  const n = Number(value) || 0;
  const text = n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  return withCurrency ? `${text} ₽` : text;
}

function fmtShort(value) {
  const n = Math.abs(Number(value) || 0);
  if (n >= 1000000) return `${(n / 1000000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`;
  if (n >= 1000) return `${Math.round(n / 1000).toLocaleString('ru-RU')} тыс`;
  return Math.round(n).toLocaleString('ru-RU');
}

function parseAmount(text) {
  const clean = String(text).replace(/[^\d,.-]/g, '').replace(',', '.');
  const n = Number.parseFloat(clean);
  return Number.isFinite(n) ? n : 0;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function hexToRgba(hex, alpha) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function relativeDay(iso) {
  const today = todayISO();
  if (iso === today) return 'Сегодня';
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = `${y.getFullYear()}-${pad2(y.getMonth() + 1)}-${pad2(y.getDate())}`;
  if (iso === yesterday) return 'Вчера';
  return '';
}

/* ---------------- state ---------------- */
function freshState() {
  return {
    ops: [],
    settings: { ai: { ...DEFAULT_AI } },
    chat: []
  };
}

function normalizeState(raw) {
  const base = freshState();
  if (!raw || typeof raw !== 'object') return base;
  const ops = Array.isArray(raw.ops) ? raw.ops : [];
  const incomeIds = new Set(INCOME_CATS.map(c => c.id));
  base.ops = ops
    .filter(o => o && (o.type === 'expense' || o.type === 'income') && /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || '')))
    .map(o => {
      const category = o.type === 'income'
        ? (incomeIds.has(o.category) ? o.category : 'other-in')
        : (LEGACY_CATEGORY_ALIASES[o.category] || o.category || 'other');
      const categoryValid = o.type === 'income' ? incomeIds.has(category) : Boolean(CAT_MAP[category]);
      return {
        id: String(o.id || uid()),
        type: o.type,
        amount: round2(o.amount),
        category: categoryValid ? category : (o.type === 'income' ? 'other-in' : 'other'),
        date: String(o.date).slice(0, 10),
        note: String(o.note || '').slice(0, 160),
        createdAt: Number(o.createdAt) || Date.now(),
        updatedAt: Number(o.updatedAt) || 0
      };
    });
  if (raw.settings && raw.settings.ai) {
    base.settings.ai = { ...DEFAULT_AI, ...raw.settings.ai };
    base.settings.ai.mode = raw.settings.ai.mode === 'remote' ? 'remote' : 'local';
  }
  if (Array.isArray(raw.chat)) {
    base.chat = raw.chat
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-60)
      .map(m => ({ role: m.role, content: m.content.slice(0, 6000), ts: Number(m.ts) || Date.now() }));
  }
  return base;
}

function loadState() {
  const base = freshState();
  try {
    base.settings.ai.apiKey = AI_ENV_KEY || localStorage.getItem(AI_KEY_STORAGE) || '';
  } catch (err) {
    console.warn('Не удалось прочитать локальные настройки', err);
  }
  return base;
}

let state = loadState();
let storageBroken = false;

const ui = {
  view: 'dashboard',
  month: ymNow(),
  opsType: 'all',
  opsMonth: 'all',
  opsCategory: 'all',
  opsSearch: '',
  opsSort: 'date-desc',
  chartRange: 6,
  editingId: null,
  addType: 'expense',
  addCategory: 'products',
  typing: false,
  lastFocus: null
};

let pendingConfirm = null;
let chartSeq = 0;

function save() {
  try {
    localStorage.setItem(AI_KEY_STORAGE, state.settings.ai.apiKey || '');
    storageBroken = false;
  } catch (err) {
    if (!storageBroken) {
      storageBroken = true;
      toast('Не удалось сохранить API-ключ в браузере', 'err');
    }
    console.warn('Не удалось сохранить локальные настройки', err);
  }
}

function saveChat() {
  state.chat = state.chat.slice(-60);
  save();
}

/* ============================================================
   Supabase: профиль, операции и переписка
   ============================================================ */
function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function opToRow(op) {
  op.id = ensureUuid(op.id);
  return {
    id: op.id,
    user_id: currentUser.id,
    type: op.type,
    amount: op.amount,
    category: op.category,
    op_date: op.date,
    note: op.note || ''
  };
}

function rowToOp(row) {
  return {
    id: String(row.id),
    type: row.type,
    amount: Number(row.amount) || 0,
    category: row.category,
    date: String(row.op_date).slice(0, 10),
    note: String(row.note || '').slice(0, 160),
    createdAt: Date.parse(row.created_at) || Date.now(),
    updatedAt: Date.parse(row.updated_at) || 0
  };
}

async function dbLoadProfile() {
  const { data, error } = await sb
    .from('profiles')
    .select('display_name,email,theme,ai_mode,ai_base_url,ai_model')
    .eq('id', currentUser.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    await dbSaveProfile();
    applyTheme(currentTheme(), false);
    return;
  }
  state.settings.ai.mode = data.ai_mode === 'remote' ? 'remote' : 'local';
  state.settings.ai.baseUrl = data.ai_base_url || DEFAULT_AI.baseUrl;
  state.settings.ai.model = data.ai_model || DEFAULT_AI.model;
  if (data.theme === 'light' || data.theme === 'dark') applyTheme(data.theme, false);
}

async function dbLoadOps() {
  const { data, error } = await sb
    .from('operations')
    .select('id,type,amount,category,op_date,note,created_at,updated_at')
    .eq('user_id', currentUser.id)
    .order('op_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  state.ops = normalizeState({ ops: (data || []).map(rowToOp) }).ops;
}

async function dbLoadChat() {
  const { data, error } = await sb
    .from('chat_messages')
    .select('role,content,created_at')
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: false })
    .limit(60);
  if (error) throw error;
  state.chat = (data || []).reverse().map(row => ({
    role: row.role,
    content: String(row.content || '').slice(0, 6000),
    ts: Date.parse(row.created_at) || Date.now()
  }));
}

async function dbSaveProfile() {
  if (!currentUser || !sb || suppressProfileSync) return;
  try {
    const ai = state.settings.ai;
    const { error } = await sb.from('profiles').upsert({
      id: currentUser.id,
      email: currentUser.email || null,
      display_name: currentUser.user_metadata?.display_name || '',
      theme: currentTheme(),
      ai_mode: ai.mode === 'remote' ? 'remote' : 'local',
      ai_base_url: ai.baseUrl || DEFAULT_AI.baseUrl,
      ai_model: ai.model || DEFAULT_AI.model
    }, { onConflict: 'id' });
    if (error) throw error;
  } catch (err) {
    console.warn('Не удалось сохранить профиль', err);
  }
}

async function dbSyncOp(op) {
  if (!currentUser || !sb) return;
  try {
    const { error } = await sb.from('operations').upsert(opToRow(op), { onConflict: 'id' });
    if (error) throw error;
  } catch (err) {
    console.warn('Не удалось сохранить операцию', err);
    toast('Не удалось сохранить операцию в Supabase', 'err');
  }
}

async function dbDeleteOp(id) {
  if (!currentUser || !sb) return;
  try {
    const { error } = await sb.from('operations').delete().eq('id', id).eq('user_id', currentUser.id);
    if (error) throw error;
  } catch (err) {
    console.warn('Не удалось удалить операцию', err);
    toast('Не удалось удалить операцию из Supabase', 'err');
  }
}

async function dbReplaceOps() {
  if (!currentUser || !sb) return;
  try {
    const userId = currentUser.id;
    const { error: delError } = await sb.from('operations').delete().eq('user_id', userId);
    if (delError) throw delError;
    if (!state.ops.length) return;
    const rows = state.ops.map(opToRow);
    for (let i = 0; i < rows.length; i += 400) {
      const { error } = await sb.from('operations').insert(rows.slice(i, i + 400));
      if (error) throw error;
    }
  } catch (err) {
    console.warn('Не удалось синхронизировать операции', err);
    toast('Не удалось заменить операции в Supabase', 'err');
  }
}

async function dbAddChat(message) {
  if (!currentUser || !sb) return;
  try {
    const { error } = await sb.from('chat_messages').insert({
      user_id: currentUser.id,
      role: message.role,
      content: message.content,
      created_at: new Date(message.ts || Date.now()).toISOString()
    });
    if (error) throw error;
  } catch (err) {
    console.warn('Не удалось сохранить сообщение', err);
  }
}

async function dbClearChat() {
  if (!currentUser || !sb) return;
  try {
    const { error } = await sb.from('chat_messages').delete().eq('user_id', currentUser.id);
    if (error) throw error;
  } catch (err) {
    console.warn('Не удалось очистить переписку', err);
  }
}

async function dbClearAll() {
  if (!currentUser || !sb) return;
  try {
    const [ops, chat] = await Promise.all([
      sb.from('operations').delete().eq('user_id', currentUser.id),
      sb.from('chat_messages').delete().eq('user_id', currentUser.id)
    ]);
    if (ops.error) throw ops.error;
    if (chat.error) throw chat.error;
  } catch (err) {
    console.warn('Не удалось очистить данные', err);
    toast('Не удалось очистить данные в Supabase', 'err');
  }
}

async function loadRemoteData() {
  const apiKey = state.settings.ai.apiKey;
  state = freshState();
  state.settings.ai.apiKey = apiKey;

  const results = await Promise.allSettled([dbLoadProfile(), dbLoadOps(), dbLoadChat()]);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) {
    console.warn('Ошибка загрузки данных', failed.reason);
    toast('Часть данных не загрузилась. Проверьте соединение.', 'err');
  }
  if (!state.chat.length) ensureGreeting();
  save();
}

/* ============================================================
   Supabase Auth: вход, регистрация, восстановление пароля
   ============================================================ */
function setAuthMessage(text, kind = '') {
  const el = $('#authMessage');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
  el.className = `auth-alert${kind ? ` ${kind}` : ''}`;
}

function setAuthBusy(busy) {
  const el = $('#authLoading');
  if (el) el.hidden = !busy;
}

function showAuthForm(name) {
  const forms = {
    login: '#loginForm',
    register: '#registerForm',
    forgot: '#forgotForm',
    newpass: '#newPasswordForm'
  };
  Object.entries(forms).forEach(([key, selector]) => {
    const form = $(selector);
    if (form) form.hidden = key !== name;
  });
  $$('.auth-tab').forEach(tab => {
    const active = tab.dataset.authTab === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  const tabs = $('.auth-tabs');
  if (tabs) tabs.hidden = name !== 'login' && name !== 'register';
  const resend = $('#resendConfirm');
  if (resend) resend.hidden = true;
  if (name === 'forgot') {
    const email = $('#forgotEmail');
    if (email) email.value = $('#loginEmail')?.value || '';
  }
  setAuthMessage('');
  setTimeout(() => {
    const focus = name === 'newpass' ? $('#newPassword') : name === 'forgot' ? $('#forgotEmail') : null;
    if (focus) focus.focus();
  }, 80);
}

function passwordChecks(value) {
  const text = String(value || '');
  return {
    length: text.length >= 8,
    lower: /[a-z]/.test(text),
    upper: /[A-Z]/.test(text),
    digit: /\d/.test(text),
    special: /[^A-Za-z0-9]/.test(text),
    latin: text.length > 0 && /^[\x20-\x7E]+$/.test(text)
  };
}

function validatePassword(value) {
  return Object.values(passwordChecks(value)).every(Boolean);
}

function updatePasswordUI(value, rulesEl, strengthEl) {
  const checks = passwordChecks(value);
  if (rulesEl) {
    rulesEl.querySelectorAll('[data-rule]').forEach(item => {
      item.classList.toggle('ok', Boolean(checks[item.dataset.rule]));
    });
  }
  if (!strengthEl) return;
  const passed = Object.values(checks).filter(Boolean).length;
  const bar = strengthEl.querySelector('i');
  const label = strengthEl.querySelector('.pw-strength-text');
  const percent = Math.round((passed / 6) * 100);
  if (bar) {
    bar.style.width = `${percent}%`;
    bar.style.background = passed <= 2
      ? 'var(--grad-expense)'
      : passed <= 4
        ? 'linear-gradient(90deg, #ffe066, #5cc8ff)'
        : 'var(--grad-primary)';
  }
  if (label) {
    label.textContent = passed === 0
      ? 'Надёжность пароля'
      : passed <= 2 ? 'Слабый пароль' : passed <= 4 ? 'Средний пароль' : passed === 5 ? 'Хороший пароль' : 'Надёжный пароль';
  }
}

function authRedirectUrl() {
  if (!/^https?:$/.test(window.location.protocol)) return null;
  const { origin, pathname } = window.location;
  // Возвращаем адрес без index.html, чтобы он совпадал с Site URL в Supabase.
  return `${origin}${pathname.replace(/index\.html?$/i, '')}`;
}

function authErrorMessage(error) {
  const message = String(error?.message || error || '').toLowerCase();
  if (message.includes('invalid login credentials')) return 'Неверная почта или пароль.';
  if (message.includes('email not confirmed')) return 'Подтвердите почту по ссылке из письма, затем войдите.';
  if (message.includes('different from the old') || message.includes('should be different')) return 'Новый пароль должен отличаться от текущего.';
  if (message.includes('session missing') || message.includes('not authenticated') || message.includes('invalid claim')) return 'Ссылка уже использована или устарела. Запросите новое письмо для смены пароля.';
  if (message.includes('user already registered')) return 'Аккаунт с такой почтой уже есть. Войдите или восстановите пароль.';
  if (message.includes('email rate limit') || message.includes('over_email_send_rate_limit')) return 'Слишком много писем за короткое время. Встроенная почта Supabase ограничена несколькими письмами в час — подождите 10–15 минут и попробуйте снова.';
  if (message.includes('rate limit') || message.includes('too many')) return 'Слишком много попыток. Попробуйте через несколько минут.';
  if (message.includes('password')) return 'Пароль не принят. Используйте не менее 8 символов, латиницу, цифры и спецсимволы.';
  if (message.includes('failed to fetch') || message.includes('network')) return 'Нет связи с Supabase. Проверьте интернет и попробуйте снова.';
  return error?.message || 'Не удалось выполнить действие. Попробуйте ещё раз.';
}

function renderAccount() {
  const nameNode = $('#accountName');
  const emailNode = $('#accountEmail');
  const avatarNode = $('#accountAvatar');
  if (!nameNode || !emailNode) return;
  const name = currentUser?.user_metadata?.display_name
    || currentUser?.email?.split('@')[0]
    || 'Пользователь';
  nameNode.textContent = name;
  emailNode.textContent = currentUser?.email || '—';
  if (avatarNode) avatarNode.textContent = String(name).trim().charAt(0).toUpperCase() || 'A';
}

async function enterApp(session) {
  if (!session?.user) return;
  const sameUser = currentUser && currentUser.id === session.user.id && remoteReady;
  currentUser = session.user;
  document.body.classList.remove('auth-locked');
  renderAccount();
  if (sameUser) return;
  setAuthBusy(true);
  try {
    await loadRemoteData();
    remoteReady = true;
    renderAll();
    navigate('dashboard');
  } finally {
    setAuthBusy(false);
  }
}

async function handleSession(session) {
  if (recoveryMode || authLinkBroken) return;
  if (!session) {
    currentUser = null;
    remoteReady = false;
    document.body.classList.add('auth-locked');
    renderAccount();
    showAuthForm('login');
    return;
  }
  await enterApp(session);
}

async function signOut() {
  try {
    if (sb) await sb.auth.signOut();
  } catch (err) {
    console.warn('Не удалось выйти', err);
  }
  currentUser = null;
  remoteReady = false;
  state = loadState();
  document.body.classList.add('auth-locked');
  renderAccount();
  renderAll();
  showAuthForm('login');
  setAuthMessage('Вы вышли из аккаунта.', 'ok');
}

/* Выйти можно только после подтверждения пароля текущего аккаунта. */
async function signOutWithPassword() {
  const email = (currentUser && currentUser.email) || ($('#loginEmail') && $('#loginEmail').value || '').trim();
  const password = ($('#signOutPassword') && $('#signOutPassword').value) || ($('#loginPassword') && $('#loginPassword').value) || '';
  if (!sb) return;
  if (!email || !password) {
    showAuthForm('login');
    setAuthMessage('Выйти можно только после подтверждения пароля: введите логин и пароль.', 'err');
    return;
  }
  try {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  } catch (err) {
    setAuthMessage(authErrorMessage(err), 'err');
    return;
  }
  await signOut();
}

/* Face ID / Touch ID — вход через платформенный аутентификатор (WebAuthn / passkey).
   Требует клиента Supabase с поддержкой WebAuthn и зарегистрированного passkey. */
async function faceIdSupported() {
  try {
    return Boolean(
      window.PublicKeyCredential &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function' &&
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    );
  } catch (err) {
    return false;
  }
}

async function signInWithFaceId() {
  if (!sb) return;
  if (typeof sb.auth.signInWithPasskey !== 'function' || !(await faceIdSupported())) {
    setAuthMessage('Ваш браузер не поддерживает вход через Face ID / Touch ID. Используйте пароль.', 'err');
    return;
  }
  setAuthBusy(true);
  setAuthMessage('');
  try {
    const { data, error } = await sb.auth.signInWithPasskey({});
    if (error) throw error;
    if (data && data.session) await enterApp(data.session);
    else setAuthMessage('Не удалось получить сессию. Попробуйте ещё раз через несколько секунд.', 'err');
  } catch (err) {
    setAuthMessage(authErrorMessage(err), 'err');
  } finally {
    setAuthBusy(false);
  }
}

async function registerFaceId() {
  if (!sb) return;
  if (typeof sb.auth.registerPasskey !== 'function' || !(await faceIdSupported())) {
    setAuthMessage('Ваш браузер не поддерживает регистрацию Face ID / Touch ID.', 'err');
    return;
  }
  setAuthBusy(true);
  setAuthMessage('');
  try {
    const { data, error } = await sb.auth.registerPasskey({});
    if (error) throw error;
    setAuthMessage('Face ID / Touch ID добавлен. Теперь можно входить быстрее.', 'ok');
  } catch (err) {
    setAuthMessage(authErrorMessage(err), 'err');
  } finally {
    setAuthBusy(false);
  }
}

function bindAuthEvents() {
  if (!sb) {
    setAuthMessage('Не удалось загрузить Supabase. Проверьте подключение к интернету и обновите страницу.', 'err');
    return;
  }

  document.addEventListener('click', event => {
    const eye = event.target.closest('[data-eye]');
    if (eye) {
      const input = document.getElementById(eye.dataset.eye);
      if (input) {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        eye.textContent = show ? '🙈' : '👁';
        eye.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      }
      return;
    }
    const tab = event.target.closest('[data-auth-tab]');
    if (tab) {
      authLinkBroken = false;
      showAuthForm(tab.dataset.authTab === 'register' ? 'register' : 'login');
      return;
    }
    const passkey = event.target.closest('[data-auth-passkey], [data-auth-passkey-register]');
    if (passkey) {
      event.preventDefault();
      if (passkey.hasAttribute('data-auth-passkey-register')) registerFaceId();
      else signInWithFaceId();
      return;
    }
  });

  $('#forgotPassword')?.addEventListener('click', () => {
    authLinkBroken = false;
    showAuthForm('forgot');
  });
  $('#backToLogin')?.addEventListener('click', () => {
    authLinkBroken = false;
    showAuthForm('login');
  });
  $('#resendConfirm')?.addEventListener('click', async () => {
    if (!sb) return;
    const email = $('#loginEmail').value.trim() || $('#resendConfirm').dataset.email || '';
    if (!email) {
      setAuthMessage('Сначала укажите электронную почту.', 'err');
      return;
    }
    setAuthMessage('');
    setAuthBusy(true);
    try {
      const redirect = authRedirectUrl();
      const { error } = await sb.auth.resend({
        type: 'signup',
        email,
        options: redirect ? { emailRedirectTo: redirect } : undefined
      });
      if (error) throw error;
      $('#resendConfirm').hidden = true;
      setAuthMessage('Письмо отправлено повторно. Проверьте почту и папку «Спам».', 'ok');
    } catch (err) {
      setAuthMessage(authErrorMessage(err), 'err');
    } finally {
      setAuthBusy(false);
    }
  });

  $('#registerPassword')?.addEventListener('input', event => {
    updatePasswordUI(event.target.value, $('#registerRules'), $('#registerStrength'));
  });
  $('#newPassword')?.addEventListener('input', event => {
    updatePasswordUI(event.target.value, $('#newPasswordRules'), $('#newPasswordStrength'));
  });

  $('#loginForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sb) return;
    authLinkBroken = false;
    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;
    setAuthMessage('');
    setAuthBusy(true);
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await enterApp(data.session);
    } catch (err) {
      setAuthMessage(authErrorMessage(err), 'err');
      const resend = $('#resendConfirm');
      if (resend) {
        const unconfirmed = /email not confirmed/i.test(String(err?.message || ''));
        resend.hidden = !unconfirmed;
        resend.dataset.email = email;
      }
    } finally {
      setAuthBusy(false);
    }
  });

  $('#registerForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sb) return;
    authLinkBroken = false;
    const email = $('#registerEmail').value.trim();
    const password = $('#registerPassword').value;
    const confirm = $('#registerConfirm').value;
    const name = $('#registerName').value.trim();
    if (!validatePassword(password)) {
      setAuthMessage('Пароль должен содержать 8+ символов, заглавные и строчные латинские буквы, цифру и спецсимвол.', 'err');
      return;
    }
    if (password !== confirm) {
      setAuthMessage('Пароли не совпадают.', 'err');
      return;
    }
    const options = { data: { display_name: name } };
    const redirect = authRedirectUrl();
    if (redirect) options.emailRedirectTo = redirect;
    setAuthMessage('');
    setAuthBusy(true);
    try {
      const { data, error } = await sb.auth.signUp({ email, password, options });
      if (error) throw error;
      if (data.session) {
        await enterApp(data.session);
      } else {
        const identities = data.user?.identities;
        if (Array.isArray(identities) && identities.length === 0) {
          $('#loginEmail').value = email;
          showAuthForm('login');
          setAuthMessage('Эта почта уже зарегистрирована. Войдите с паролем или нажмите «Забыли пароль?».', 'err');
        } else {
          $('#loginEmail').value = email;
          showAuthForm('login');
          setAuthMessage('Аккаунт создан. Выполняем вход…', 'ok');
          const { data: signInData, error: signInError } = await sb.auth.signInWithPassword({ email, password });
          if (!signInError && signInData.session) {
            await enterApp(signInData.session);
          } else {
            setAuthMessage('Аккаунт создан. Проверьте почту, подтвердите адрес и войдите. Письмо приходит с noreply@mail.app.supabase.io — проверьте «Спам».', 'ok');
          }
        }
      }
    } catch (err) {
      setAuthMessage(authErrorMessage(err), 'err');
    } finally {
      setAuthBusy(false);
    }
  });

  $('#forgotForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sb) return;
    authLinkBroken = false;
    const email = $('#forgotEmail').value.trim();
    const redirect = authRedirectUrl();
    setAuthMessage('');
    setAuthBusy(true);
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email, redirect ? { redirectTo: redirect } : undefined);
      if (error) throw error;
      setAuthMessage('Если аккаунт с такой почтой существует, письмо со ссылкой уже отправлено. Проверьте «Спам».', 'ok');
    } catch (err) {
      setAuthMessage(authErrorMessage(err), 'err');
    } finally {
      setAuthBusy(false);
    }
  });

  $('#newPasswordForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sb) return;
    const password = $('#newPassword').value;
    const confirm = $('#newPasswordConfirm').value;
    if (!validatePassword(password)) {
      setAuthMessage('Пароль должен содержать 8+ символов, заглавные и строчные латинские буквы, цифру и спецсимвол.', 'err');
      return;
    }
    if (password !== confirm) {
      setAuthMessage('Пароли не совпадают.', 'err');
      return;
    }
    setAuthMessage('');
    setAuthBusy(true);
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      recoveryMode = false;
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      setAuthMessage('Пароль обновлён. Открываем приложение…', 'ok');
      const { data } = await sb.auth.getSession();
      await handleSession(data.session);
    } catch (err) {
      setAuthMessage(authErrorMessage(err), 'err');
    } finally {
      setAuthBusy(false);
    }
  });

  $('#accountPasswordForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!sb || !currentUser) return;
    const password = $('#accountNewPassword').value;
    const confirm = $('#accountNewPasswordConfirm').value;
    const message = $('#accountPasswordMessage');
    const submit = event.target.querySelector('button[type="submit"]');
    const show = (text, kind) => {
      if (!message) return;
      message.hidden = false;
      message.textContent = text;
      message.className = `pw-hint ${kind}`;
    };
    if (!validatePassword(password)) {
      show('Пароль должен содержать 8+ символов, заглавные и строчные латинские буквы, цифру и спецсимвол.', 'err');
      return;
    }
    if (password !== confirm) {
      show('Пароли не совпадают.', 'err');
      return;
    }
    if (submit) submit.disabled = true;
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      event.target.reset();
      show('Пароль обновлён. Используйте его при следующем входе.', 'ok');
    } catch (err) {
      show(authErrorMessage(err), 'err');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryMode = true;
      document.body.classList.add('auth-locked');
      showAuthForm('newpass');
      setAuthMessage('Ссылка подтверждена. Придумайте новый пароль для аккаунта.', 'ok');
      return;
    }
    if (event === 'SIGNED_OUT') {
      if (!recoveryMode && !authLinkBroken) setTimeout(() => handleSession(null), 0);
      return;
    }
    if (recoveryMode) return;
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      setTimeout(() => handleSession(session), 0);
    }
  });
}

function authLinkError() {
  for (const part of [INITIAL_AUTH_HASH, INITIAL_AUTH_SEARCH]) {
    if (!part) continue;
    const params = new URLSearchParams(part.replace(/^[#?]/, ''));
    const description = params.get('error_description');
    const code = params.get('error_code') || params.get('error');
    if (!description && !code) continue;
    if (/expired|otp_expired/i.test(`${code} ${description || ''}`)) {
      return 'Срок действия ссылки истёк или она уже использована. Запросите новое письмо.';
    }
    return description || 'Ссылка недействительна. Запросите новое письмо.';
  }
  return '';
}

async function bootstrapAuth() {
  if (!sb) return;
  const isRecovery = /type=recovery/i.test(INITIAL_AUTH_HASH) || /type=recovery/i.test(INITIAL_AUTH_SEARCH);
  if (isRecovery) {
    recoveryMode = true;
    document.body.classList.add('auth-locked');
    showAuthForm('newpass');
    setAuthMessage('Ссылка подтверждена. Придумайте новый пароль для аккаунта.', 'ok');
  } else {
    const linkError = authLinkError();
    if (linkError) {
      authLinkBroken = true;
      showAuthForm('forgot');
      setAuthMessage(linkError, 'err');
      return;
    }
    if (window.location.protocol === 'file:') {
      setAuthMessage('Приложение открыто как файл. Для входа и восстановления пароля запустите start-finflow.cmd и откройте http://localhost:3000/', 'err');
    }
  }
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    if (recoveryMode) return;
    await handleSession(data.session);
  } catch (err) {
    setAuthMessage(authErrorMessage(err), 'err');
  }
}

/* ---------------- вычисления ---------------- */
function opsInMonth(ym) {
  return state.ops.filter(o => o.date.startsWith(ym));
}

function opsForType(ops, type) {
  return type === 'all' ? ops : ops.filter(o => o.type === type);
}

function totals(ops) {
  let income = 0;
  let expense = 0;
  for (const op of ops) {
    if (op.type === 'income') income += op.amount;
    else expense += op.amount;
  }
  return { income: round2(income), expense: round2(expense), net: round2(income - expense), count: ops.length };
}

function categoryTotals(ops, type) {
  const map = new Map();
  for (const op of ops) {
    if (op.type !== type) continue;
    map.set(op.category, (map.get(op.category) || 0) + op.amount);
  }
  return Array.from(map, ([id, amount]) => {
    const cat = CAT_MAP[id] || CAT_MAP[type === 'income' ? 'other-in' : 'other'];
    return { id, name: cat.name, icon: cat.icon, color: cat.color, amount: round2(amount) };
  }).sort((a, b) => b.amount - a.amount);
}

function sortedOps(list) {
  return [...list].sort((a, b) => {
    if (ui.opsSort === 'date-asc') return a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
    if (ui.opsSort === 'amount-desc') return b.amount - a.amount || b.date.localeCompare(a.date);
    if (ui.opsSort === 'amount-asc') return a.amount - b.amount || b.date.localeCompare(a.date);
    return b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
  });
}

function monthlySeries(count) {
  const data = [];
  for (let i = count - 1; i >= 0; i--) {
    const ym = addMonths(ui.month, -i);
    const t = totals(opsInMonth(ym));
    data.push({ ym, label: monthShort(ym), full: monthLabel(ym), ...t });
  }
  return data;
}

function availableMonths() {
  const set = new Set(state.ops.map(o => ymOf(o.date)));
  set.add(ui.month);
  return Array.from(set).sort().reverse();
}

/* ---------------- тема ---------------- */
function applyTheme(theme, persist = true) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'light' ? '#d4e6ff' : '#050b10');
  const sw = $('#themeSwitch');
  if (sw) sw.setAttribute('aria-checked', String(next === 'dark'));
  if (persist) {
    try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* ignore */ }
    if (currentUser) void dbSaveProfile();
  }
}

function initTheme() {
  let saved = 'dark';
  try { saved = localStorage.getItem(THEME_KEY) || 'dark'; } catch (_) { /* ignore */ }
  applyTheme(saved, false);
}

/* ---------------- уведомления и модалки ---------------- */
function toast(message, kind = 'ok') {
  const wrap = $('#toasts');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = `toast ${kind === 'err' ? 'err' : ''}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 240);
  }, 2800);
}

function openModal(el) {
  if (!el) return;
  ui.lastFocus = document.activeElement;
  el.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal(el) {
  if (!el) return;
  el.hidden = true;
  if (!document.querySelector('.modal:not([hidden])')) {
    document.body.style.overflow = '';
  }
  if (ui.lastFocus && typeof ui.lastFocus.focus === 'function' && document.contains(ui.lastFocus)) {
    ui.lastFocus.focus();
  }
}

function openConfirm({ title, text, okLabel = 'Удалить', danger = true, onConfirm }) {
  $('#confirmTitle').textContent = title;
  $('#confirmText').innerHTML = text;
  const ok = $('#confirmOk');
  ok.textContent = okLabel;
  ok.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  pendingConfirm = typeof onConfirm === 'function' ? onConfirm : null;
  openModal($('#modal-confirm'));
}

/* ---------------- навигация и шапка ---------------- */
const VIEW_META = {
  dashboard: { eyebrow: 'Личный финансовый пульс', title: 'Обзор' },
  operations: { eyebrow: 'Все записи', title: 'Операции' },
  analytics: { eyebrow: 'Картина целиком', title: 'Аналитика' },
  chat: { eyebrow: 'Личный консультант', title: 'FinFlow AI' },
  settings: { eyebrow: 'Под капотом', title: 'Настройки' }
};

function fitChatShell() {
  const shell = $('.chat-shell');
  if (!shell) return;
  if (window.innerWidth > 820 || !$('#view-chat')?.classList.contains('active')) {
    shell.style.height = '';
    return;
  }
  const nav = $('.mobile-nav');
  const navVisible = nav && getComputedStyle(nav).display !== 'none';
  const navSpace = navVisible ? nav.getBoundingClientRect().height + 22 : 16;
  const top = shell.getBoundingClientRect().top + window.scrollY;
  const available = window.innerHeight - top - navSpace - 6;
  shell.style.height = `${Math.max(320, Math.round(available))}px`;
}

function navigate(page) {
  if (!VIEW_META[page]) return;
  if (document.body.classList.contains('auth-locked') && !recoveryMode) {
    showAuthForm('login');
    return;
  }
  ui.view = page;
  document.body.classList.toggle('chat-open', page === 'chat');
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${page}`));
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('.mobile-nav button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  const meta = VIEW_META[page];
  $('#topbarEyebrow').textContent = meta.eyebrow;
  $('#topbarHeading').textContent = meta.title;
  const switcher = $('#monthSwitcher');
  if (switcher) switcher.style.display = (page === 'operations' || page === 'settings') ? 'none' : 'flex';
  if (page === 'chat') {
    renderChat();
    setTimeout(() => {
      fitChatShell();
      scrollChatBottom();
      const input = $('#chatInput');
      if (input && window.innerWidth > 820) input.focus();
    }, 120);
  }
  if (page === 'dashboard') renderDashboard();
  if (page === 'analytics') renderAnalytics();
  if (page === 'operations') renderOperations();
  if (page === 'settings') renderSettings();
  updateChrome();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateChrome() {
  const t = totals(opsInMonth(ui.month));
  $('#miniBalance').textContent = fmtMoney(t.net);
  $('#miniBalance').style.color = t.net < 0 ? 'var(--expense)' : '';
  $('#miniIncome').textContent = `+ ${fmtShort(t.income)}`;
  $('#miniExpense').textContent = `− ${fmtShort(t.expense)}`;
  $('#monthLabel').textContent = monthLabel(ui.month);
  $('#navOpsCount').textContent = state.ops.length;
  $('#heroMonthBadge').textContent = monthLabel(ui.month);

  const subs = {
    dashboard: `${monthLabel(ui.month)} · ${t.count} ${plural(t.count, 'запись', 'записи', 'записей')}`,
    operations: `${state.ops.length} ${plural(state.ops.length, 'запись', 'записи', 'записей')} в журнале`,
    analytics: `${monthLabel(ui.month)} · доходы, расходы и структура`,
    chat: 'Задайте вопрос о своих деньгах',
    settings: 'Внешний вид, ИИ и резервные копии'
  };
  $('#topbarSub').textContent = subs[ui.view] || '';
}

function renderAll() {
  updateChrome();
  renderDashboard();
  renderOperations();
  renderAnalytics();
  renderSettings();
  renderChat();
}

/* ---------------- рендер: обзор ---------------- */
function renderDashboard() {
  const ops = opsInMonth(ui.month);
  const t = totals(ops);
  const prev = totals(opsInMonth(addMonths(ui.month, -1)));
  const catSums = categoryTotals(ops, 'expense');
  const incomeSums = categoryTotals(ops, 'income');

  const heroValue = $('#heroBalance');
  heroValue.textContent = fmtMoney(t.net);
  heroValue.classList.toggle('negative', t.net < 0);
  heroValue.classList.toggle('positive', t.net > 0);

  $('#heroIncome').textContent = fmtMoney(t.income);
  $('#heroExpense').textContent = fmtMoney(t.expense);

  const delta = $('#heroDelta');
  if (!t.count) {
    delta.textContent = 'Нет операций';
    delta.className = 'hero-delta';
  } else if (!prev.count) {
    delta.textContent = `${t.count} ${plural(t.count, 'операция', 'операции', 'операций')}`;
    delta.className = 'hero-delta';
  } else {
    const diff = t.net - prev.net;
    delta.textContent = `${diff >= 0 ? '+' : '−'}${fmtMoney(Math.abs(diff))} к прошлому месяцу`;
    delta.className = `hero-delta ${diff >= 0 ? 'in' : 'out'}`;
  }
  $('#heroHint').textContent = t.net < 0 ? 'Расходы больше доходов' : t.net > 0 ? 'Осталось после трат' : 'Доходы и расходы сравнялись';

  renderSparkline($('#heroSpark'), monthlySeries(6).map(m => m.net));

  $('#statIncome').textContent = fmtMoney(t.income);
  $('#statIncomeNote').textContent = incomeSums.length
    ? `${incomeSums.length} ${plural(incomeSums.length, 'источник', 'источника', 'источников')} дохода`
    : 'за выбранный месяц';
  $('#statExpense').textContent = fmtMoney(t.expense);
  $('#statExpenseNote').textContent = ops.filter(o => o.type === 'expense').length
    ? `${ops.filter(o => o.type === 'expense').length} ${plural(ops.filter(o => o.type === 'expense').length, 'трата', 'траты', 'трат')} за месяц`
    : 'за выбранный месяц';
  const rate = t.income > 0 ? Math.round((t.net / t.income) * 100) : 0;
  $('#statSave').textContent = `${rate}%`;
  $('#statSave').style.color = rate < 0 ? 'var(--expense)' : rate >= 20 ? 'var(--income)' : '';
  $('#statSaveNote').textContent = t.income > 0
    ? (rate >= 20 ? 'отличный темп накоплений' : rate >= 0 ? 'можно отложить больше' : 'расходы больше доходов')
    : 'появится с доходами';

  renderBars($('#dashChart'), monthlySeries(6), { net: false });

  renderDonut($('#dashDonut'), $('#dashLegend'), catSums, t.expense);

  const recent = sortedOps(state.ops).slice(0, 5);
  $('#recentList').innerHTML = recent.length
    ? recent.map(op => opRowHTML(op, { showDate: true })).join('')
    : `<div class="empty-state" style="padding:28px 12px">
         <span class="empty-emoji">🧾</span>
         <strong>Журнал пока пуст</strong>
         <p>Добавьте первую трату или доход, и здесь появится история.</p>
         <button class="btn btn-ghost btn-sm" data-action="open-add" data-type="expense">Добавить операцию</button>
       </div>`;

  $('#dashAdvice').innerHTML = dashboardAdvice(t, catSums, prev);
}

function dashboardAdvice(t, catSums, prev) {
  if (!t.count) {
    return `<p><strong>Начнём с первой записи.</strong> Добавьте зарплату или любую трату — и я покажу, куда уходят деньги, сколько остаётся и как ускорить накопления.</p>
      <div class="advice-highlight">💡 Чем больше операций, тем точнее аналитика и советы.</div>`;
  }
  const pieces = [];
  if (catSums.length) {
    const top = catSums[0];
    const share = t.expense ? Math.round((top.amount / t.expense) * 100) : 0;
    pieces.push(`<p><strong>Главная статья — «${esc(top.name)}»</strong>: ${fmtMoney(top.amount)} (${share}% трат).</p>`);
  }
  const rate = t.income > 0 ? Math.round((t.net / t.income) * 100) : 0;
  if (t.income > 0 && rate >= 20) {
    pieces.push(`<div class="advice-highlight">🌱 Вы сохранили <b>${rate}%</b> дохода — ${fmtMoney(t.net)}. Хороший темп, держите планку.</div>`);
  } else if (t.income > 0 && rate >= 0) {
    pieces.push(`<div class="advice-highlight">🎯 Осталось <b>${rate}%</b> дохода. Попробуйте отложить ещё немного до конца месяца.</div>`);
  } else if (t.income > 0) {
    pieces.push(`<div class="advice-highlight">⚠️ Расходы больше доходов на <b>${fmtMoney(Math.abs(t.net))}</b>. Стоит проверить крупные категории.</div>`);
  } else {
    pieces.push(`<div class="advice-highlight">✍️ Добавьте доходы, чтобы увидеть норму сбережений.</div>`);
  }
  if (prev.expense > 0 && t.expense > 0) {
    const diff = Math.round(((t.expense - prev.expense) / prev.expense) * 100);
    if (Math.abs(diff) >= 5) {
      pieces.push(`<p>Расходы ${diff > 0 ? 'выше' : 'ниже'} прошлого месяца на ${Math.abs(diff)}%.</p>`);
    }
  }
  return pieces.join('');
}

function opRowHTML(op, { showDate = false } = {}) {
  const cat = CAT_MAP[op.category] || CAT_MAP.other;
  const sign = op.type === 'income' ? '+' : '−';
  const title = op.note || cat.name;
  return `<div class="op-row" data-action="edit-op" data-id="${esc(op.id)}">
    <span class="op-ico" aria-hidden="true" data-icon="${cat.icon}" style="background:${hexToRgba(cat.color, .13)};border-color:${hexToRgba(cat.color, .28)}"></span>
    <div class="op-body">
      <div class="op-name">${esc(title)}</div>
      <div class="op-meta"><span>${esc(cat.name)}</span>${showDate ? `<span>${esc(shortDate(op.date))}</span>` : ''}${op.type === 'income' ? '<span>доход</span>' : ''}</div>
    </div>
    <div class="op-amount ${op.type}">${sign} ${fmtMoney(op.amount)}</div>
    <div class="op-actions">
      <button class="icon-btn" data-action="edit-op" data-id="${esc(op.id)}" aria-label="Редактировать">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" stroke="currentColor" stroke-width="1.7"/></svg>
      </button>
      <button class="icon-btn del" data-action="delete-op" data-id="${esc(op.id)}" aria-label="Удалить">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>
  </div>`;
}

/* ---------------- рендер: операции ---------------- */
function renderOperations() {
  const monthSelect = $('#opsMonth');
  if (monthSelect) {
    const months = availableMonths();
    if (ui.opsMonth !== 'all' && !months.includes(ui.opsMonth)) ui.opsMonth = 'all';
    monthSelect.innerHTML = `<option value="all">Все месяцы</option>` +
      months.map(ym => `<option value="${ym}">${esc(monthLabel(ym))}</option>`).join('');
    monthSelect.value = ui.opsMonth;
  }

  let list = state.ops.filter(op => {
    if (ui.opsType !== 'all' && op.type !== ui.opsType) return false;
    if (ui.opsMonth !== 'all' && !op.date.startsWith(ui.opsMonth)) return false;
    if (ui.opsCategory !== 'all' && op.category !== ui.opsCategory) return false;
    if (ui.opsSearch) {
      const hay = `${op.note} ${CAT_MAP[op.category]?.name || ''} ${op.amount}`.toLowerCase();
      if (!hay.includes(ui.opsSearch.toLowerCase())) return false;
    }
    return true;
  });
  list = sortedOps(list);

  const t = totals(list);
  const summary = $('#opsSummary');
  summary.innerHTML = `
    <span>Найдено: <strong>${list.length}</strong></span>
    <span class="sep"></span>
    <span>Доходы: <strong class="in">${fmtMoney(t.income)}</strong></span>
    <span>Расходы: <strong class="out">${fmtMoney(t.expense)}</strong></span>
    <span class="sep"></span>
    <span>Итог: <strong style="color:${t.net < 0 ? 'var(--expense)' : 'var(--income)'}">${fmtMoney(t.net)}</strong></span>`;

  const wrap = $('#opsList');
  if (!list.length) {
    const filtersActive = state.ops.length > 0;
    wrap.innerHTML = `<div class="empty-state">
      <span class="empty-emoji">${filtersActive ? '🔍' : '🧾'}</span>
      <strong>${filtersActive ? 'Ничего не нашлось' : 'Пока нет ни одной записи'}</strong>
      <p>${filtersActive ? 'Попробуйте изменить фильтры или поисковый запрос.' : 'Добавьте расход или доход — список сам отсортируется по дате.'}</p>
      ${filtersActive
        ? `<button class="btn btn-ghost" data-action="reset-ops-filters">Сбросить фильтры</button>`
        : `<button class="btn btn-primary" data-action="open-add" data-type="expense">Добавить операцию</button>
           <button class="btn btn-ghost" data-action="demo-data">Посмотреть на примере</button>`}
    </div>`;
    return;
  }

  const grouped = ui.opsSort === 'date-desc' || ui.opsSort === 'date-asc';
  if (grouped) {
    const groups = new Map();
    for (const op of list) {
      if (!groups.has(op.date)) groups.set(op.date, []);
      groups.get(op.date).push(op);
    }
    wrap.innerHTML = Array.from(groups.entries()).map(([date, dayOps]) => {
      const dt = totals(dayOps);
      const rel = relativeDay(date);
      return `<div class="day-group">
        <div class="day-head">
          <div class="day-date">${rel ? `${esc(rel)} · ` : ''}${esc(dateLabel(date))}<span>${esc(shortDate(date))}</span></div>
          <div class="day-total">${dt.income ? `<span class="in">+ ${fmtMoney(dt.income)}</span>` : ''}${dt.income && dt.expense ? ' · ' : ''}${dt.expense ? `<span class="out">− ${fmtMoney(dt.expense)}</span>` : ''}</div>
        </div>
        <div class="day-ops">${dayOps.map(op => opRowHTML(op)).join('')}</div>
      </div>`;
    }).join('');
  } else {
    wrap.innerHTML = `<div class="day-ops">${list.map(op => opRowHTML(op, { showDate: true })).join('')}</div>`;
  }
}

/* ---------------- рендер: аналитика ---------------- */
function renderAnalytics() {
  const ops = opsInMonth(ui.month);
  const t = totals(ops);
  const prev = totals(opsInMonth(addMonths(ui.month, -1)));
  const expenseOps = ops.filter(o => o.type === 'expense');

  $('#anIncome').textContent = fmtMoney(t.income);
  $('#anExpense').textContent = fmtMoney(t.expense);
  $('#anNet').textContent = fmtMoney(t.net);
  $('#anNet').style.color = t.net < 0 ? 'var(--expense)' : t.net > 0 ? 'var(--income)' : '';

  const dim = daysInMonth(ui.month);
  const daysPassed = ui.month === ymNow() ? Math.max(1, new Date().getDate()) : dim;
  const avg = t.expense / daysPassed;
  $('#anAvg').textContent = fmtMoney(avg);
  $('#anAvgNote').textContent = t.expense ? `в среднем за ${daysPassed} ${plural(daysPassed, 'день', 'дня', 'дней')}` : 'пока нет расходов';

  const incDiff = prev.income > 0 ? Math.round(((t.income - prev.income) / prev.income) * 100) : 0;
  $('#anIncomeNote').textContent = prev.income > 0
    ? `${incDiff >= 0 ? '+' : '−'}${Math.abs(incDiff)}% к прошлому месяцу`
    : `${t.count ? 'поступления за месяц' : 'добавьте доходы'}`;

  const expDiff = prev.expense > 0 ? Math.round(((t.expense - prev.expense) / prev.expense) * 100) : 0;
  $('#anExpenseNote').textContent = prev.expense > 0
    ? `${expDiff >= 0 ? '+' : '−'}${Math.abs(expDiff)}% к прошлому месяцу`
    : `${expenseOps.length} ${plural(expenseOps.length, 'трата', 'траты', 'трат')}`;

  $('#anNetNote').textContent = t.income > 0
    ? `${Math.round((t.net / t.income) * 100)}% дохода осталось`
    : 'доходы минус расходы';

  const analyticsSub = $('#analyticsSub');
  if (analyticsSub) analyticsSub.textContent = `${monthLabel(ui.month)} · доходы, расходы и структура`;
  $('#catMonthPill').textContent = monthLabel(ui.month);

  $$('[data-action="chart-range"]').forEach(b => b.classList.toggle('active', Number(b.dataset.range) === ui.chartRange));
  renderBars($('#trendChart'), monthlySeries(ui.chartRange), { net: true, tall: true });

  const cats = categoryTotals(ops, 'expense');
  const catBars = $('#catBars');
  if (!cats.length) {
    catBars.innerHTML = `<div class="empty-state" style="padding:34px 10px"><span class="empty-emoji">🫙</span><strong>Расходов за месяц нет</strong><p>Добавьте траты, чтобы увидеть структуру по категориям.</p><button class="btn btn-ghost btn-sm" data-action="open-add" data-type="expense">Добавить трату</button></div>`;
  } else {
    const max = cats[0].amount;
    catBars.innerHTML = cats.map(c => {
      const share = t.expense ? Math.round((c.amount / t.expense) * 100) : 0;
      const width = Math.max(3, Math.round((c.amount / max) * 100));
      return `<div class="cat-row">
        <div>
          <div class="cat-row-top">
            <span class="cat-name"><span class="cat-ico">${c.icon}</span><span>${esc(c.name)}</span></span>
            <span class="cat-amount">${fmtMoney(c.amount)}</span>
          </div>
          <div class="cat-track"><div class="cat-fill" style="width:${width}%;background:linear-gradient(90deg, ${hexToRgba(c.color, .55)}, ${c.color})"></div></div>
        </div>
        <div class="cat-pct"><b>${share}%</b>от трат</div>
      </div>`;
    }).join('');
  }

  const incomes = categoryTotals(ops, 'income');
  $('#incomeBreakdown').innerHTML = incomes.length
    ? incomes.map(c => `<div class="income-row">
        <span class="income-ico">${c.icon}</span>
        <span class="income-name">${esc(c.name)}</span>
        <span class="income-val">+ ${fmtMoney(c.amount)}</span>
      </div>`).join('')
    : `<div class="income-empty">За этот месяц доходы не записаны.</div>`;

  const insights = [];
  if (cats.length && t.expense) {
    const top = cats[0];
    insights.push(`Больше всего уходит на <b>«${esc(top.name)}»</b> — ${fmtMoney(top.amount)}, это ${Math.round((top.amount / t.expense) * 100)}% всех трат.`);
  }
  if (expenseOps.length) {
    const biggest = expenseOps.reduce((a, b) => (a.amount >= b.amount ? a : b));
    insights.push(`Самая крупная трата месяца — <b>${esc(biggest.note || CAT_MAP[biggest.category]?.name || 'расход')}</b> на ${fmtMoney(biggest.amount)}.`);
  }
  if (prev.expense > 0 && t.expense > 0) {
    const diff = Math.round(((t.expense - prev.expense) / prev.expense) * 100);
    insights.push(`Расходы ${diff >= 0 ? 'выросли' : 'снизились'} на <b>${Math.abs(diff)}%</b> по сравнению с прошлым месяцем.`);
  }
  if (t.income > 0) {
    const rate = Math.round((t.net / t.income) * 100);
    insights.push(t.net >= 0
      ? `После всех трат осталось <b>${fmtMoney(t.net)}</b> — это ${rate}% дохода.`
      : `Расходы превышают доходы на <b>${fmtMoney(Math.abs(t.net))}</b>.`);
  }
  if (!insights.length) insights.push('Добавьте операции за этот месяц, и здесь появятся наблюдения о ваших деньгах.');
  $('#insights').innerHTML = insights.map(text => `<li>${text}</li>`).join('');
}

/* ---------------- графики ---------------- */
function niceCeil(value) {
  const v = Math.max(1, Math.abs(value));
  const exp = Math.floor(Math.log10(v));
  const base = Math.pow(10, exp);
  const f = v / base;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * base;
}

function renderBars(el, data, { net = false, tall = false } = {}) {
  if (!el) return;
  const hasData = data.some(d => d.income > 0 || d.expense > 0);
  if (!hasData) {
    el.innerHTML = `<div class="chart-empty"><span style="font-size:24px">📈</span><strong>График ждёт данные</strong>Добавьте операции — и здесь появится динамика доходов и расходов.</div>`;
    return;
  }

  const W = Math.max(300, Math.round(el.clientWidth || 640));
  const H = Math.max(180, Math.round(el.clientHeight || (tall ? 300 : 236)));
  const pad = { l: 46, r: 14, t: 18, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const values = data.flatMap(d => [d.income, d.expense]);
  if (net) values.push(...data.map(d => d.net));
  const maxV = Math.max(0, ...values);
  const minV = Math.min(0, ...(net ? data.map(d => d.net) : [0]));
  const hi = maxV <= 0 ? 1000 : niceCeil(maxV);
  const lo = minV < 0 ? -niceCeil(-minV) : 0;
  const span = hi - lo || 1000;
  const y = v => pad.t + plotH - ((v - lo) / span) * plotH;

  const seq = ++chartSeq;
  const ticks = 4;
  let grid = '';
  for (let i = 0; i <= ticks; i++) {
    const val = lo + (span * i) / ticks;
    const yy = y(val);
    grid += `<line class="grid-line" x1="${pad.l}" y1="${yy.toFixed(1)}" x2="${W - pad.r}" y2="${yy.toFixed(1)}" ${Math.abs(val) < 0.001 ? 'opacity=".55"' : 'opacity=".28"'} />`;
    grid += `<text class="axis-text" x="${pad.l - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${fmtShort(val)}</text>`;
  }

  const groupW = plotW / data.length;
  const barW = Math.min(24, Math.max(6, groupW * 0.27));
  const gap = Math.max(2, Math.min(5, groupW * 0.05));
  let cols = '';
  data.forEach((d, i) => {
    const cx = pad.l + groupW * i + groupW / 2;
    const inX = cx - barW - gap / 2;
    const outX = cx + gap / 2;
    const inY = y(d.income);
    const outY = y(d.expense);
    const baseY = y(0);
    const inH = Math.max(0, baseY - inY);
    const outH = Math.max(0, baseY - outY);
    const title = `${d.full}: доходы ${fmtMoney(d.income)}, расходы ${fmtMoney(d.expense)}`;
    cols += `<g class="col"><title>${esc(title)}</title>
      <rect class="bar bar-in" x="${inX.toFixed(1)}" y="${inY.toFixed(1)}" width="${barW.toFixed(1)}" height="${inH.toFixed(1)}" rx="3" />
      <rect class="bar bar-out" x="${outX.toFixed(1)}" y="${outY.toFixed(1)}" width="${barW.toFixed(1)}" height="${outH.toFixed(1)}" rx="3" />
      <rect class="hit" x="${(pad.l + groupW * i).toFixed(1)}" y="${pad.t}" width="${groupW.toFixed(1)}" height="${plotH}" />
    </g>`;
  });

  let netLine = '';
  if (net) {
    const pts = data.map((d, i) => {
      const x = pad.l + groupW * i + groupW / 2;
      return [x, y(d.net)];
    });
    netLine = `<polyline class="net-line" points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" />` +
      pts.map((p, i) => `<circle class="net-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6"><title>${esc(data[i].full)}: чистый поток ${fmtMoney(data[i].net)}</title></circle>`).join('');
  }

  const labels = data.map((d, i) => {
    const x = pad.l + groupW * i + groupW / 2;
    return `<text class="axis-text" x="${x.toFixed(1)}" y="${H - 9}" text-anchor="middle">${esc(d.label)}</text>`;
  }).join('');

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="График доходов и расходов по месяцам">
    <defs>
      <linearGradient id="gi${seq}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--bar-in-top)" />
        <stop offset="1" stop-color="var(--bar-in-bottom)" />
      </linearGradient>
      <linearGradient id="go${seq}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--bar-out-top)" />
        <stop offset="1" stop-color="var(--bar-out-bottom)" />
      </linearGradient>
    </defs>
    ${grid}
    ${cols}
    ${netLine}
    ${labels}
  </svg>`;
  // уникальные заливки для этого графика
  el.querySelectorAll('.bar-in').forEach(r => r.setAttribute('fill', `url(#gi${seq})`));
  el.querySelectorAll('.bar-out').forEach(r => r.setAttribute('fill', `url(#go${seq})`));
}

function renderDonut(donutEl, legendEl, items, total) {
  if (!donutEl) return;
  if (!items.length || total <= 0) {
    donutEl.innerHTML = `<div class="chart-empty" style="height:100%;padding:0 8px;font-size:11.5px">Трат пока нет</div>`;
    if (legendEl) legendEl.innerHTML = '';
    return;
  }

  let slices = items.slice(0, 6);
  const rest = items.slice(6);
  if (rest.length) {
    slices = [...slices, {
      id: 'rest',
      name: 'Остальное',
      icon: '•',
      color: '#9fb3ad',
      amount: rest.reduce((sum, c) => sum + c.amount, 0)
    }];
  }

  const R = 38;
  const CIRC = 2 * Math.PI * R;
  let offset = 0;
  const paths = slices.map((c, i) => {
    const share = c.amount / total;
    const len = Math.max(0, share * CIRC - (slices.length > 1 ? 1.4 : 0));
    const seg = `<circle cx="50" cy="50" r="${R}" fill="none" stroke="${c.color}" stroke-width="13.5"
      stroke-dasharray="${len.toFixed(2)} ${(CIRC - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"
      stroke-linecap="butt"><title>${esc(c.name)}: ${fmtMoney(c.amount)}</title></circle>`;
    offset += share * CIRC;
    return seg;
  }).join('');

  donutEl.innerHTML = `<svg viewBox="0 0 100 100" role="img" aria-label="Структура расходов">${paths}</svg>
    <div class="donut-center"><span>Расходы</span><strong>${fmtShort(total)} ₽</strong></div>`;

  if (legendEl) {
    const shown = slices.slice(0, 6);
    legendEl.innerHTML = shown.map(c => {
      const share = Math.round((c.amount / total) * 100);
      return `<div class="legend-row">
        <span class="legend-dot" style="background:${c.color}"></span>
        <span class="legend-name">${esc(c.name)}</span>
        <span class="legend-val">${fmtMoney(c.amount)}</span>
        <span class="legend-pct">${share}%</span>
      </div>`;
    }).join('') + (slices.length > 6 ? `<div class="legend-more">+ ещё ${slices.length - 6}</div>` : '');
  }
}

function renderSparkline(el, values) {
  if (!el) return;
  const W = Math.max(140, Math.round(el.clientWidth || 280));
  const H = Math.max(60, Math.round(el.clientHeight || 100));
  const pad = 7;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const span = max - min || 1;
  const x = i => pad + (i / Math.max(1, values.length - 1)) * (W - pad * 2);
  const y = v => pad + (1 - (v - min) / span) * (H - pad * 2);
  const last = values[values.length - 1] || 0;
  const color = last >= 0 ? 'var(--income)' : 'var(--expense)';
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const line = `<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`;
  const area = `<path d="M${x(0).toFixed(1)},${H - pad} L${points.join(' L')} L${x(values.length - 1).toFixed(1)},${H - pad} Z" fill="${color}" opacity=".10" />`;
  const zeroY = y(0);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line x1="${pad}" y1="${zeroY.toFixed(1)}" x2="${W - pad}" y2="${zeroY.toFixed(1)}" stroke="var(--line-strong)" stroke-width="1" stroke-dasharray="3 4" />
    ${area}${line}
    <circle cx="${x(values.length - 1).toFixed(1)}" cy="${y(last).toFixed(1)}" r="3" fill="${color}" />
  </svg>`;
}

/* ---------------- рендер: чат ---------------- */
function greetingText() {
  return 'Привет! Я **FinFlow AI** — ваш советник по деньгам.\n\nРазбираю ваши доходы и расходы: покажу, куда уходит больше всего, сравню месяцы и помогу собрать план. С чего начнём?';
}

function pushChatMessage(message) {
  state.chat.push(message);
  saveChat();
  if (currentUser) void dbAddChat(message);
}

function ensureGreeting() {
  if (!state.chat.length) {
    pushChatMessage({ role: 'assistant', content: greetingText(), ts: Date.now() });
  }
}

function mdToHtml(text) {
  const safe = esc(text);
  const withBold = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return withBold.split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    let html = '';
    let inList = false;
    for (const line of lines) {
      const item = line.match(/^\s*[—\-•]\s+(.*)$/);
      if (item) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${item[1]}</li>`;
      } else {
        if (inList) { html += '</ul>'; inList = false; }
        if (line.trim()) html += `<p>${line}</p>`;
      }
    }
    if (inList) html += '</ul>';
    return html;
  }).join('');
}

function renderChat() {
  const body = $('#chatBody');
  if (!body) return;
  const ai = state.settings.ai;
  const badge = $('#chatModeBadge');
  if (badge) {
    badge.textContent = ai.mode === 'remote' ? 'Онлайн-режим' : 'Локальный режим · офлайн';
    badge.classList.toggle('online', ai.mode === 'remote');
  }

  let html = '';
  let lastDay = '';
  for (const msg of state.chat) {
    const d = new Date(msg.ts || Date.now());
    const dayKey = d.toDateString();
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      const label = d.toDateString() === new Date().toDateString()
        ? 'Сегодня'
        : `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
      html += `<div class="chat-day">${esc(label)}</div>`;
    }
    const isUser = msg.role === 'user';
    html += `<div class="msg ${isUser ? 'user' : ''}">
      <span class="msg-avatar">${isUser ? 'Я' : '✦'}</span>
      <div class="bubble">${mdToHtml(msg.content)}</div>
    </div>`;
  }
  if (ui.typing) {
    html += `<div class="msg"><span class="msg-avatar">✦</span><div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div></div>`;
  }
  body.innerHTML = html;

  const chips = $('#chatChips');
  if (chips) {
    chips.innerHTML = CHAT_SUGGESTIONS.map(text => `<button class="chat-chip" data-action="chat-suggest" data-text="${esc(text)}">${esc(text)}</button>`).join('');
  }
  if (ui.view === 'chat') scrollChatBottom();
}

function scrollChatBottom() {
  const body = $('#chatBody');
  if (body) body.scrollTop = body.scrollHeight;
}

function snapshot() {
  const ops = opsInMonth(ui.month);
  const t = totals(ops);
  const prev = totals(opsInMonth(addMonths(ui.month, -1)));
  const cats = categoryTotals(ops, 'expense');
  const incomes = categoryTotals(ops, 'income');
  const rate = t.income > 0 ? Math.round((t.net / t.income) * 100) : 0;
  return { ops, t, prev, cats, incomes, rate, month: monthLabel(ui.month).toLowerCase() };
}

function topList(cats, total, limit = 4) {
  return cats.slice(0, limit).map(c => {
    const share = total > 0 ? Math.round((c.amount / total) * 100) : 0;
    return `— ${c.name} — ${fmtMoney(c.amount)} (${share}%)`;
  }).join('\n');
}

function localAdvice(question) {
  const q = String(question).toLowerCase();
  const s = snapshot();
  const { t, prev, cats, incomes, rate } = s;

  if (!s.ops.length) {
    return `За ${s.month} пока нет записей, поэтому точных выводов не будет. Добавьте пару трат и доходов — это займёт минуту.\n\nЧто я смогу показать:\n— структуру расходов по категориям;\n— месячный баланс и норму сбережений;\n— сравнение с прошлым месяцем.\n\nНачните с зарплаты и аренды: это самые крупные строки бюджета.`;
  }

  if (/привет|здравств|добрый/.test(q)) {
    return `Здравствуйте! За ${s.month} у вас ${s.ops.length} ${plural(s.ops.length, 'запись', 'записи', 'записей')}: доходы ${fmtMoney(t.income)}, расходы ${fmtMoney(t.expense)}.\n\nСпросите про категории, накопления, сравнение месяцев или план бюджета — разберёмся вместе.`;
  }

  if (/накоп|сбереж|отлож|подушк|вклад|резерв|цел/.test(q)) {
    const target = Math.round(t.income * 0.2);
    const top = cats[0];
    let answer = `За ${s.month} вы сохранили **${fmtMoney(t.net)}** — это ${rate}% дохода.\n\n`;
    if (rate >= 20) {
      answer += `Это хороший темп: правило «откладывать 20%» выполнено. Чтобы ускориться:\n— автоматизируйте перевод на накопительный счёт в день зарплаты;\n— держите 3–6 месячных расходов в резерве (${fmtMoney(t.expense * 3)}–${fmtMoney(t.expense * 6)}).`;
    } else if (rate >= 0) {
      answer += `Цель — откладывать 20% дохода, то есть **${fmtMoney(target)}** в месяц. Осталось найти ${fmtMoney(Math.max(0, target - Math.max(0, t.net)))}.\n\n`;
      if (top) answer += `Начните с «${top.name}»: сокращение этой категории на 10% освободит ${fmtMoney(top.amount * 0.1)}.\n— Переведите накопления отдельным платежом сразу после зарплаты.\n— Заведите конверт на спонтанные траты и не выходите за него.`;
      else answer += '— Переведите 20% дохода отдельным платежом сразу после зарплаты.\n— Заведите отдельный счёт для накоплений.';
    } else {
      answer += `Расходы превышают доходы на **${fmtMoney(Math.abs(t.net))}**. Сначала стоит выровнять баланс.\n\n`;
      if (top) answer += `Крупнейшая категория — «${top.name}»: ${fmtMoney(top.amount)} (${Math.round((top.amount / t.expense) * 100)}% трат). Проверьте её в первую очередь.\n`;
      answer += '— Отложите крупные покупки на 48 часов.\n— Найдите одну подписку или регулярный платёж, который можно отменить.';
    }
    return answer;
  }

  if (/куда|категор|расход|трат|уход|потрат|структур/.test(q)) {
    if (!cats.length) return `За ${s.month} расходов нет — отличный повод направить свободные деньги в накопления.\n\nЕсли траты появятся, я разложу их по категориям и покажу перекосы.`;
    const top = cats[0];
    const share = Math.round((top.amount / t.expense) * 100);
    return `За ${s.month} вы потратили **${fmtMoney(t.expense)}**.\n\nТоп категорий:\n${topList(cats, t.expense)}\n\nБольше всего уходит на «${top.name}» — ${share}% расходов. ${share >= 40 ? 'Это заметная концентрация: проверьте, вписывается ли она в бюджет.' : 'Распределение выглядит довольно ровным.'}`;
  }

  if (/доход|зарплат|источник|поступлен|заработ/.test(q)) {
    if (!incomes.length) return `За ${s.month} доходы не записаны. Добавьте зарплату и другие поступления — тогда я смогу посчитать норму сбережений и долю каждого источника.`;
    const top = incomes[0];
    const share = Math.round((top.amount / t.income) * 100);
    return `За ${s.month} доходы составили **${fmtMoney(t.income)}**.\n\nИсточники:\n${topList(incomes, t.income, 5)}\n\n${share >= 80 ? `«${top.name}» даёт ${share}% дохода — есть зависимость от одного источника. Финансовая подушка здесь особенно важна.` : `Самый крупный источник — «${top.name}» (${share}%). Хорошо, что доходы распределены.`}`;
  }

  if (/бюджет|план|правил|50|пропорц/.test(q)) {
    const needFixed = ['housing', 'products', 'transport', 'internet', 'health'];
    const needs = cats.filter(c => needFixed.includes(c.id)).reduce((sum, c) => sum + c.amount, 0);
    const wants = cats.filter(c => !needFixed.includes(c.id)).reduce((sum, c) => sum + c.amount, 0);
    if (!t.income) return `Чтобы составить план по правилу 50/30/20, нужны доходы за месяц. Добавьте их — и я сравню фактические траты с ориентирами.\n\nОриентир: 50% — обязательное, 30% — желания, 20% — накопления.`;
    return `План на ${s.month} по правилу **50/30/20** от дохода ${fmtMoney(t.income)}:\n— обязательное (жильё, продукты, транспорт, связь) — ${fmtMoney(t.income * 0.5)};\n— желания (кафе, досуг, одежда) — ${fmtMoney(t.income * 0.3)};\n— накопления — ${fmtMoney(t.income * 0.2)}.\n\nСейчас: обязательное ≈ ${fmtMoney(needs)}, желания ≈ ${fmtMoney(wants)}, остаток ${fmtMoney(t.net)}.\n${needs > t.income * 0.5 ? `Обязательные расходы выше ориентира на ${fmtMoney(needs - t.income * 0.5)} — начните с них.` : 'Обязательная часть в норме. Приоритет — довести накопления до 20%.'}`;
  }

  if (/сравн|прошл|динамик|измен/.test(q)) {
    if (!prev.count) return `За ${monthGen(addMonths(ui.month, -1))} нет записей для сравнения. Добавьте операции за прошлый месяц — или сравним текущий месяц с будущим, когда накопится история.`;
    const diff = t.expense - prev.expense;
    const pct = prev.expense ? Math.round((diff / prev.expense) * 100) : 0;
    return `Сравнение с прошлым месяцем (${monthLabel(addMonths(ui.month, -1))}):\n— доходы: ${fmtMoney(prev.income)} → **${fmtMoney(t.income)}**;\n— расходы: ${fmtMoney(prev.expense)} → **${fmtMoney(t.expense)}** (${diff >= 0 ? '+' : '−'}${Math.abs(pct)}%);\n— остаток: ${fmtMoney(prev.net)} → **${fmtMoney(t.net)}**.\n\n${pct > 10 ? 'Расходы заметно выросли. Посмотрите, какая категория дала основной прирост.' : pct < -10 ? 'Расходы снизились — хороший результат, закрепите привычку.' : 'Динамика расходов спокойная.'}`;
  }

  if (/совет|эконом|оптимиз|сократ|улучш|снизить/.test(q)) {
    const tips = {
      products: 'Планируйте меню на неделю и ходите в магазин со списком — это обычно экономит 10–15% без потери качества.',
      health: 'Сравните цены на препараты и проверьте, есть ли аналоги дешевле. Но не экономьте на обязательном лечении.',
      restaurants: 'Задайте лимит на кафе, например 2 выхода в неделю. Разница «домашнее vs ресторан» быстро заметна.',
      online: 'Отложите товар в корзину на 48 часов. Если желание осталось — покупайте; часто импульс проходит.',
      transport: 'Сравните стоимость проездного и разовых поездок. На частых маршрутах проездной выгоднее.',
      internet: 'Проверьте тариф: возможно, платите за скорость, которая не используется. Смена тарифа может сэкономить 300–600 ₽ в месяц.',
      housing: 'Проверьте коммунальные платежи и подписки, связанные с жильём. Крупные пересмотры аренды стоит обсудить заранее.',
      leisure: 'Ищите бесплатные события и скидки на культурные программы — досуг не обязательно должен быть дорогим.',
      clothes: 'Правило 48 часов и правило «одна вещь — один образ» помогают не покупать лишнее.',
      other: 'Просмотрите прочие траты: часто там прячутся мелкие импульсивные покупки, которые в сумме дают заметную сумму.'
    };
    const top = cats[0];
    if (!top) return `За ${s.month} расходов нет, поэтому экономить не на чем — подумайте, как направить свободные деньги в накопления.`;
    const more = cats.slice(1, 3).map(c => `— «${c.name}» — ${fmtMoney(c.amount)}.`).join('\n');
    return `Начните с главного: «${top.name}» — ${fmtMoney(top.amount)} (${Math.round((top.amount / t.expense) * 100)}% трат).\n\n${tips[top.id] || tips.other}\n\nДальше по величине:\n${more || '— других заметных категорий нет.'}\n\nЦель: сократить эту категорию на 10% — это ${fmtMoney(top.amount * 0.1)} в месяц.`;
  }

  if (/анализ|итог|обзор|месяц|как дела|дела/.test(q)) {
    let answer = `Итоги за ${s.month}: доходы **${fmtMoney(t.income)}**, расходы **${fmtMoney(t.expense)}**, остаток **${fmtMoney(t.net)}** (${rate}% дохода).\n\n`;
    if (cats.length) answer += `Структура трат:\n${topList(cats, t.expense)}\n\n`;
    if (incomes.length) answer += `Доходы: ${incomes.map(c => `${c.name} — ${fmtMoney(c.amount)}`).join('; ')}.\n\n`;
    if (prev.count) {
      const diff = Math.round(((t.expense - prev.expense) / Math.max(1, prev.expense)) * 100);
      answer += `К прошлому месяцу расходы ${diff >= 0 ? 'выросли' : 'снизились'} на ${Math.abs(diff)}%. `;
    }
    answer += t.net >= 0 ? 'Баланс положительный — часть дохода можно направить в накопления.' : 'Баланс отрицательный: расходы опережают доходы.';
    return answer;
  }

  const top = cats[0];
  return `За ${s.month}: доходы ${fmtMoney(t.income)}, расходы ${fmtMoney(t.expense)}, остаток ${fmtMoney(t.net)}.\n\n${top ? `Крупнейшая категория — «${top.name}», ${fmtMoney(top.amount)} (${Math.round((top.amount / t.expense) * 100)}% трат).` : 'Расходов за месяц пока нет.'}\n\nМожно спросить конкретнее:\n— «куда уходят деньги?»\n— «как накопить больше?»\n— «составь план бюджета»\n— «сравни с прошлым месяцем».`;
}

function financialContext() {
  const s = snapshot();
  const catsText = s.cats.length ? s.cats.map(c => `${c.name} — ${fmtMoney(c.amount)}`).join(', ') : 'нет данных';
  const incomesText = s.incomes.length ? s.incomes.map(c => `${c.name} — ${fmtMoney(c.amount)}`).join(', ') : 'нет данных';
  return `Пользователь ведёт личный бюджет. Текущий просматриваемый месяц: ${monthLabel(ui.month)}.
Доходы: ${fmtMoney(s.t.income)}. Расходы: ${fmtMoney(s.t.expense)}. Остаток: ${fmtMoney(s.t.net)}. Норма сбережений: ${s.rate}%.
Расходы по категориям: ${catsText}.
Доходы по источникам: ${incomesText}.
Прошлый месяц: доходы ${fmtMoney(s.prev.income)}, расходы ${fmtMoney(s.prev.expense)}, остаток ${fmtMoney(s.prev.net)}.
Всего записей за месяц: ${s.ops.length}.`;
}

async function requestRemote(question, apiKeyOverride) {
  const ai = state.settings.ai;
  const base = ai.baseUrl.replace(/\/+$/, '');
  const history = state.chat.slice(-12).map(m => ({ role: m.role, content: m.content }));
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKeyOverride || ai.apiKey || AI_ENV_KEY}` },
    body: JSON.stringify({
      model: ai.model || 'gpt-4o-mini',
      temperature: 0.6,
      max_tokens: 700,
      messages: [
        {
          role: 'system',
          content: `Ты — FinFlow AI, дружелюбный и конкретный финансовый советник. Отвечай по-русски, кратко (до 200 слов), с опорой на цифры пользователя. Не выдумывай данные, которых нет. Не давай юридических гарантий. Используй **жирный** для ключевых сумм, списки начинай с «— ».\n\n${financialContext()}`
        },
        ...history
      ]
    })
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content || !String(content).trim()) throw new Error('Пустой ответ модели');
  return String(content).trim();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function askAI(text) {
  const message = String(text || '').trim();
  if (!message || ui.typing) return;
  pushChatMessage({ role: 'user', content: message, ts: Date.now() });
  renderChat();

  const ai = state.settings.ai;
  let effectiveAiKey = ai.apiKey || AI_ENV_KEY;
  if (ai.mode === 'remote' && !effectiveAiKey) {
    effectiveAiKey = await loadAiEnvKey();
    if (effectiveAiKey) state.settings.ai.apiKey = effectiveAiKey;
  }
  if (ai.mode === 'remote' && !effectiveAiKey) {
    await sleep(250);
    pushChatMessage({
      role: 'assistant',
      content: 'Онлайн-режим включён, но API-ключ не найден. Проверьте переменную окружения ZVENO_API хостинга или вставьте ключ в настройках. А пока я могу ответить в локальном режиме — просто переключите его там же.',
      ts: Date.now()
    });
    renderChat();
    return;
  }

  ui.typing = true;
  renderChat();
  try {
    let reply;
    if (ai.mode === 'remote') {
      reply = await requestRemote(message, effectiveAiKey);
    } else {
      await sleep(420 + Math.random() * 380);
      reply = localAdvice(message);
    }
    pushChatMessage({ role: 'assistant', content: reply, ts: Date.now() });
  } catch (err) {
    console.warn(err);
    pushChatMessage({
      role: 'assistant',
      content: `Не удалось получить ответ от онлайн-модели. ${err.message ? `Детали: ${err.message}.` : ''}\n\nПроверьте адрес API, модель и ключ в настройках. Локальный режим работает без интернета — переключитесь на него, если нужен ответ прямо сейчас.`,
      ts: Date.now()
    });
  } finally {
    ui.typing = false;
    renderChat();
    const input = $('#chatInput');
    if (input && window.innerWidth > 820) input.focus();
  }
}

/* ---------------- рендер: настройки ---------------- */
function renderSettings() {
  const sw = $('#themeSwitch');
  if (sw) sw.setAttribute('aria-checked', String(document.documentElement.getAttribute('data-theme') === 'dark'));

  const ai = state.settings.ai;
  $$('.mode-card').forEach(card => card.classList.toggle('active', card.dataset.mode === ai.mode));
  const pill = $('#aiStatusPill');
  if (pill) pill.textContent = ai.mode === 'remote' ? 'Онлайн' : 'Локально';
  const fields = $('#aiFields');
  if (fields) fields.classList.toggle('disabled', ai.mode !== 'remote');
  const keyField = $('#aiKeyField');
  if (keyField) keyField.hidden = !!AI_ENV_KEY;

  const active = document.activeElement;
  const editingFields = fields && fields.contains(active);
  if (!editingFields) {
    const base = $('#aiBaseUrl');
    const model = $('#aiModel');
    const key = $('#aiKey');
    if (base) base.value = ai.baseUrl;
    if (model) model.value = ai.model;
    if (key) key.value = ai.apiKey;
  }

  const months = new Set(state.ops.map(o => ymOf(o.date)));
  const allIncome = state.ops.filter(o => o.type === 'income').reduce((sum, o) => sum + o.amount, 0);
  const allExpense = state.ops.filter(o => o.type === 'expense').reduce((sum, o) => sum + o.amount, 0);
  const stats = $('#dataStats');
  if (stats) {
    stats.innerHTML = `<span>Операций: <b>${state.ops.length}</b></span>
      <span>Месяцев: <b>${months.size}</b></span>
      <span>Доходы всего: <b>${fmtMoney(allIncome)}</b></span>
      <span>Расходы всего: <b>${fmtMoney(allExpense)}</b></span>`;
  }
}

/* ---------------- форма операции ---------------- */
function categoriesFor(type) {
  return type === 'income' ? INCOME_CATS : EXPENSE_CATS;
}

function defaultDateForMonth() {
  if (ui.month === ymNow()) return todayISO();
  const dim = daysInMonth(ui.month);
  return `${ui.month}-${pad2(Math.min(new Date().getDate(), dim))}`;
}

function updateTypeSwitch() {
  $$('#opForm .type-switch button').forEach(b => b.classList.toggle('active', b.dataset.type === ui.addType));
}

function renderCatGrid() {
  const grid = $('#addCategories');
  if (!grid) return;
  const cats = categoriesFor(ui.addType);
  if (!cats.some(c => c.id === ui.addCategory)) ui.addCategory = cats[0].id;
  grid.innerHTML = cats.map(c => `<button type="button" class="cat-btn ${c.id === ui.addCategory ? 'active' : ''}"
      data-action="pick-category" data-cat="${c.id}" role="radio" aria-checked="${c.id === ui.addCategory}">
      <span>${c.icon}</span><span>${esc(c.name)}</span>
    </button>`).join('');
}

function openOpModal(op = null) {
  ui.editingId = op ? op.id : null;
  ui.addType = op ? op.type : (ui.addType === 'income' ? 'income' : 'expense');
  ui.addCategory = op ? op.category : categoriesFor(ui.addType)[0].id;

  $('#modalOpEyebrow').textContent = op ? 'Редактирование' : 'Новая запись';
  $('#modalOpTitle').textContent = op ? 'Изменить операцию' : 'Добавить операцию';
  $('#opSubmit').textContent = op ? 'Сохранить изменения' : 'Добавить запись';
  $('#opAmount').value = op ? op.amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : '';
  $('#opDate').value = op ? op.date : defaultDateForMonth();
  $('#opNote').value = op ? op.note : '';
  $('#opError').textContent = '';

  updateTypeSwitch();
  renderCatGrid();
  openModal($('#modal-op'));
  setTimeout(() => {
    const input = $('#opAmount');
    if (input) { input.focus(); input.select(); }
  }, 80);
}

function closeOpModal() {
  closeModal($('#modal-op'));
  ui.editingId = null;
}

function setAddType(type) {
  ui.addType = type === 'income' ? 'income' : 'expense';
  ui.addCategory = categoriesFor(ui.addType)[0].id;
  updateTypeSwitch();
  renderCatGrid();
  const err = $('#opError');
  if (err) err.textContent = '';
}

function showFormError(message) {
  const err = $('#opError');
  if (err) err.textContent = message;
  const card = $('.modal-card[role="dialog"]');
  if (card) {
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }
}

function handleOpSubmit(event) {
  event.preventDefault();
  const amount = round2(parseAmount($('#opAmount').value));
  const date = $('#opDate').value;
  const note = $('#opNote').value.trim();
  const category = ui.addCategory;

  if (!amount || amount <= 0) return showFormError('Введите сумму больше нуля.');
  if (amount > 1e11) return showFormError('Сумма выглядит слишком большой — проверьте её.');
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(makeDate(date).getTime())) {
    return showFormError('Выберите корректную дату.');
  }
  if (!CAT_MAP[category]) return showFormError('Выберите категорию.');
  const catType = INCOME_CATS.some(c => c.id === category) ? 'income' : 'expense';
  if (catType !== ui.addType) return showFormError('Категория не соответствует типу операции.');

  const existing = ui.editingId ? state.ops.find(o => o.id === ui.editingId) : null;
  const op = {
    id: existing ? existing.id : uid(),
    type: ui.addType,
    amount,
    category,
    date,
    note: note.slice(0, 160),
    createdAt: existing ? existing.createdAt : Date.now(),
    updatedAt: existing ? Date.now() : 0
  };

  if (existing) {
    state.ops = state.ops.map(o => (o.id === existing.id ? op : o));
  } else {
    state.ops.push(op);
  }
  save();
  void dbSyncOp(op);

  ui.month = ymOf(date);
  ui.opsMonth = 'all';
  closeOpModal();
  renderAll();
  syncOpsFilterUI();
  toast(existing
    ? `Операция обновлена · ${fmtMoney(amount)}`
    : `${ui.addType === 'income' ? 'Доход' : 'Расход'} добавлен · ${fmtMoney(amount)}`);
}

function findOp(id) {
  return state.ops.find(o => o.id === id);
}

function requestDeleteOp(id) {
  const op = findOp(id);
  if (!op) return;
  const cat = CAT_MAP[op.category] || CAT_MAP.other;
  const sign = op.type === 'income' ? '+' : '−';
  openConfirm({
    title: op.type === 'income' ? 'Удалить доход?' : 'Удалить трату?',
    text: `<b>${esc(cat.icon)} ${esc(cat.name)}</b><br>${esc(op.note || 'Без описания')}<br><br>${sign} ${fmtMoney(op.amount)} · ${esc(shortDate(op.date))}<br><span style="color:var(--muted)">Действие нельзя отменить.</span>`,
    okLabel: 'Удалить',
    onConfirm: () => {
      state.ops = state.ops.filter(o => o.id !== id);
      save();
      void dbDeleteOp(id);
      renderAll();
      toast('Запись удалена');
    }
  });
}

function syncOpsFilterUI() {
  $$('[data-action="ops-type"]').forEach(b => b.classList.toggle('active', b.dataset.type === ui.opsType));
  const search = $('#opsSearch');
  const cat = $('#opsCategory');
  const sort = $('#opsSort');
  if (search) search.value = ui.opsSearch;
  if (cat) cat.value = ui.opsCategory;
  if (sort) sort.value = ui.opsSort;
}

/* ---------------- экспорт / импорт / демо ---------------- */
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportCSV() {
  if (!state.ops.length) {
    toast('Нет операций для экспорта', 'err');
    return;
  }
  const rows = [['Дата', 'Тип', 'Категория', 'Описание', 'Сумма']];
  [...state.ops]
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
    .forEach(op => {
      const cat = CAT_MAP[op.category] || CAT_MAP.other;
      rows.push([op.date, op.type === 'income' ? 'Доход' : 'Расход', cat.name, op.note, String(op.amount).replace('.', ',')]);
    });
  const csv = '\uFEFF' + rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  downloadFile(`finflow-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
  toast('CSV скачан');
}

function exportJSON() {
  if (!state.ops.length) {
    toast('Нет данных для экспорта', 'err');
    return;
  }
  const payload = {
    app: 'finflow',
    version: 1,
    exportedAt: new Date().toISOString(),
    ops: state.ops
  };
  downloadFile(`finflow-backup-${todayISO()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  toast('Резервная копия скачана');
}

async function importJSONFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rawOps = Array.isArray(parsed) ? parsed : parsed?.ops;
    if (!Array.isArray(rawOps)) throw new Error('В файле нет массива операций');
    const normalized = normalizeState({ ops: rawOps }).ops;
    if (!normalized.length) throw new Error('Не найдено ни одной корректной операции');
    openConfirm({
      title: 'Импортировать данные?',
      text: `В файле <b>${normalized.length}</b> ${plural(normalized.length, 'операция', 'операции', 'операций')}. Текущие записи будут заменены.`,
      okLabel: 'Импортировать',
      danger: false,
      onConfirm: () => {
        state.ops = normalized.map(op => ({ ...op, id: ensureUuid(op.id) }));
        ui.month = ymNow();
        ui.opsMonth = 'all';
        save();
        void dbReplaceOps();
        renderAll();
        syncOpsFilterUI();
        toast(`Импортировано ${normalized.length} ${plural(normalized.length, 'запись', 'записи', 'записей')}`);
      }
    });
  } catch (err) {
    toast(`Не удалось импортировать: ${err.message}`, 'err');
  } finally {
    const input = $('#importFile');
    if (input) input.value = '';
  }
}

function makeDemoOps() {
  const ops = [];
  const now = new Date();
  const push = (type, category, date, amount, note) => {
    ops.push({
      id: uid(),
      type,
      category,
      date,
      amount: Math.round(amount),
      note,
      createdAt: Date.now() - (4 - Number(date.slice(8, 10))) * 1000 - ops.length,
      updatedAt: 0
    });
  };

  for (let back = 3; back >= 0; back--) {
    const base = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const y = base.getFullYear();
    const m = base.getMonth();
    const dim = new Date(y, m + 1, 0).getDate();
    const maxDay = back === 0 ? Math.max(1, now.getDate()) : dim;
    const salt = 3 - back;
    const day = raw => Math.min(Math.max(1, raw), maxDay);
    const date = raw => `${y}-${pad2(m + 1)}-${pad2(day(raw))}`;

    push('income', 'salary', date(5), 118000 + salt * 1400, 'Зарплата');
    if (salt % 2 === 0) push('income', 'deposit', date(28), 2180 + salt * 90, 'Проценты по вкладу');
    push('income', 'savings', date(20), 640 + salt * 35, 'Накопительный счёт');
    if (back === 2) push('income', 'vacation', date(18), 32000, 'Отпускные');
    push('income', 'side', date(22), 8000 + (back === 1 ? 2500 : 0), 'Подработка');
    if (back === 3) push('income', 'gift', date(9), 5000, 'Подарок на день рождения');

    push('expense', 'housing', date(10), 42000, 'Аренда квартиры');
    push('expense', 'internet', date(12), 900, 'Домашний интернет');

    const productDays = [3, 8, 14, 20, 26];
    const productNotes = ['Продукты на неделю', 'Пятёрочка', 'ВкусВилл', 'Рынок: овощи и фрукты', 'Продукты и бытовая химия'];
    productDays.forEach((d, i) => {
      push('expense', 'products', date(d), 1750 + i * 390 + salt * 120, productNotes[i]);
    });

    push('expense', 'health', date(17), 840 + salt * 40, 'Аптека');
    if (salt === 2) push('expense', 'health', date(19), 5200, 'Платная стоматология');

    push('expense', 'restaurants', date(6), 1650 + salt * 90, 'Кафе с друзьями');
    push('expense', 'restaurants', date(15), 2800 - salt * 60, 'Ужин в ресторане');
    if (back !== 3) push('expense', 'restaurants', date(23), 1250 + salt * 70, 'Кофе и десерт');

    push('expense', 'market', date(7), 2650 + salt * 180, 'Ozon: мелочи для дома');
    push('expense', 'market', date(18), 3400 - salt * 110, 'Wildberries: заказ одежды');
    if (back === 1) push('expense', 'market', date(25), 7900, 'Маркетплейс: техника');

    [2, 4, 9, 11, 16, 21, 24].forEach((d, i) => {
      push('expense', 'transport', date(d), i % 3 === 0 ? 65 : i % 3 === 1 ? 65 : 290, i % 3 === 2 ? 'Такси' : 'Метро и автобус');
    });

    push('expense', 'leisure', date(13), 900 + salt * 50, 'Кино');
    if (back === 0) push('expense', 'leisure', date(21), 3500, 'Театр: два билета');

    push('expense', 'clothes', date(19), 4800 + salt * 260, back === 2 ? 'Зимняя куртка' : 'Кроссовки');
    push('expense', 'other', date(27), 1700 + salt * 120, 'Подарок другу');
    if (back === 2) push('expense', 'other', date(8), 950, 'Хозтовары');
  }

  return ops;
}

function applyDemoData() {
  state.ops = makeDemoOps();
  ui.month = ymNow();
  ui.opsType = 'all';
  ui.opsMonth = 'all';
  ui.opsCategory = 'all';
  ui.opsSearch = '';
  ui.opsSort = 'date-desc';
  save();
  void dbReplaceOps();
  renderAll();
  syncOpsFilterUI();
  toast('Загружены демо-данные за 4 месяца');
}

function requestDemoData() {
  if (state.ops.length) {
    openConfirm({
      title: 'Загрузить пример?',
      text: 'Текущие операции будут заменены демонстрационными данными за последние четыре месяца.',
      okLabel: 'Загрузить',
      danger: false,
      onConfirm: applyDemoData
    });
  } else {
    applyDemoData();
  }
}

function requestClearData() {
  if (!state.ops.length) {
    toast('Данных и так нет');
    return;
  }
  openConfirm({
    title: 'Очистить все данные?',
    text: `Будет удалено <b>${state.ops.length}</b> ${plural(state.ops.length, 'операция', 'операции', 'операций')} и история чата. Резервную копию можно скачать в блоке «Данные».`,
    okLabel: 'Очистить всё',
    onConfirm: async () => {
      state.ops = [];
      state.chat = [];
      save();
      renderAll();
      await dbClearAll();
      ensureGreeting();
      renderAll();
      toast('Все данные очищены');
    }
  });
}

/* ---------------- настройки ИИ ---------------- */
function readAIForm() {
  return {
    mode: state.settings.ai.mode,
    baseUrl: ($('#aiBaseUrl')?.value || DEFAULT_AI.baseUrl).trim(),
    model: ($('#aiModel')?.value || DEFAULT_AI.model).trim(),
    apiKey: (($('#aiKey')?.value || '').trim() || AI_ENV_KEY)
  };
}

function saveAISettings() {
  const cfg = readAIForm();
  if (!/^https?:\/\/.+/i.test(cfg.baseUrl)) {
    toast('Адрес API должен начинаться с http:// или https://', 'err');
    return;
  }
  try { new URL(cfg.baseUrl); } catch (_) {
    toast('Некорректный адрес API', 'err');
    return;
  }
  state.settings.ai = {
    mode: cfg.mode,
    baseUrl: cfg.baseUrl.replace(/\/+$/, ''),
    model: cfg.model || DEFAULT_AI.model,
    apiKey: cfg.apiKey
  };
  save();
  void dbSaveProfile();
  renderSettings();
  renderChat();
  toast(cfg.mode === 'remote' && !cfg.apiKey ? 'Сохранено. Добавьте ключ для онлайн-ответов' : 'Настройки ИИ сохранены');
}

async function testAIConnection(button) {
  const out = $('#aiTestResult');
  if (!out) return;
  const cfg = readAIForm();
  out.className = 'ai-test';
  out.textContent = '';
  if (cfg.mode === 'local') {
    out.textContent = 'Локальный режим работает без подключения и API-ключей.';
    out.classList.add('ok');
    return;
  }
  if (!cfg.apiKey) {
    out.textContent = 'Сначала введите API-ключ.';
    out.classList.add('err');
    return;
  }
  if (!/^https?:\/\/.+/i.test(cfg.baseUrl)) {
    out.textContent = 'Некорректный адрес API.';
    out.classList.add('err');
    return;
  }
  const original = button ? button.textContent : '';
  if (button) { button.disabled = true; button.textContent = 'Проверяем…'; }
  out.textContent = 'Отправляем тестовый запрос…';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model || DEFAULT_AI.model,
        messages: [{ role: 'user', content: 'Ответь одним словом: ок' }],
        max_tokens: 5
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    out.textContent = 'Связь есть — модель отвечает.';
    out.classList.add('ok');
  } catch (err) {
    out.textContent = err.name === 'AbortError'
      ? 'Таймаут: сервер не ответил за 20 секунд.'
      : `Не удалось подключиться: ${err.message}`;
    out.classList.add('err');
  } finally {
    clearTimeout(timer);
    if (button) { button.disabled = false; button.textContent = original || 'Проверить связь'; }
  }
}

function requestClearChat() {
  if (!state.chat.length) return;
  openConfirm({
    title: 'Очистить переписку?',
    text: 'История сообщений с советником будет удалена. Операции это не затронет.',
    okLabel: 'Очистить',
    onConfirm: async () => {
      state.chat = [];
      renderChat();
      await dbClearChat();
      ensureGreeting();
      renderChat();
      toast('Переписка очищена');
    }
  });
}

/* ---------------- события ---------------- */
function bindEvents() {
  document.addEventListener('click', event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (!action) return;
    event.preventDefault();

    switch (action) {
      case 'nav':
        navigate(target.dataset.page);
        break;
      case 'toggle-theme': {
        const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        applyTheme(next);
        renderSettings();
        toast(next === 'light' ? 'Светлая тема включена' : 'Тёмная тема включена');
        break;
      }
      case 'month-prev':
        ui.month = addMonths(ui.month, -1);
        renderAll();
        break;
      case 'month-next':
        ui.month = addMonths(ui.month, 1);
        renderAll();
        break;
      case 'month-current':
        ui.month = ymNow();
        renderAll();
        toast(`Текущий месяц: ${monthLabel(ui.month)}`);
        break;
      case 'open-add':
        ui.addType = target.dataset.type === 'income' ? 'income' : 'expense';
        openOpModal(null);
        break;
      case 'add-type':
        setAddType(target.dataset.type);
        break;
      case 'pick-category':
        if (target.dataset.cat && CAT_MAP[target.dataset.cat]) {
          ui.addCategory = target.dataset.cat;
          renderCatGrid();
          $('#opError').textContent = '';
        }
        break;
      case 'quick-amount': {
        const input = $('#opAmount');
        const value = Number(target.dataset.value) || 0;
        const current = parseAmount(input.value);
        const next = Math.round((current + value) * 100) / 100;
        input.value = next.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
        $('#opError').textContent = '';
        input.focus();
        break;
      }
      case 'clear-amount':
        $('#opAmount').value = '';
        $('#opAmount').focus();
        break;
      case 'close-modal':
        closeOpModal();
        break;
      case 'edit-op': {
        const op = findOp(target.dataset.id);
        if (op) openOpModal(op);
        break;
      }
      case 'delete-op':
        requestDeleteOp(target.dataset.id);
        break;
      case 'close-confirm':
        pendingConfirm = null;
        closeModal($('#modal-confirm'));
        break;
      case 'confirm-delete': {
        const fn = pendingConfirm;
        pendingConfirm = null;
        closeModal($('#modal-confirm'));
        if (fn) fn();
        break;
      }
      case 'ops-type':
        ui.opsType = target.dataset.type || 'all';
        syncOpsFilterUI();
        renderOperations();
        break;
      case 'reset-ops-filters':
        ui.opsType = 'all';
        ui.opsMonth = 'all';
        ui.opsCategory = 'all';
        ui.opsSearch = '';
        ui.opsSort = 'date-desc';
        syncOpsFilterUI();
        renderOperations();
        break;
      case 'chart-range':
        ui.chartRange = Number(target.dataset.range) === 12 ? 12 : 6;
        renderAnalytics();
        break;
      case 'export-csv':
        exportCSV();
        break;
      case 'export-json':
        exportJSON();
        break;
      case 'import-json':
        $('#importFile').click();
        break;
      case 'demo-data':
        requestDemoData();
        break;
      case 'clear-data':
        requestClearData();
        break;
      case 'open-ai-settings':
        navigate('settings');
        setTimeout(() => {
          const card = $('#aiSettingsCard');
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.style.borderColor = 'var(--income-line)';
            setTimeout(() => { card.style.borderColor = ''; }, 1800);
          }
        }, 220);
        break;
      case 'ai-mode':
        state.settings.ai.mode = target.dataset.mode === 'remote' ? 'remote' : 'local';
        save();
        void dbSaveProfile();
        renderSettings();
        renderChat();
        toast(state.settings.ai.mode === 'remote' ? 'Онлайн-режим выбран' : 'Локальный режим выбран');
        break;
      case 'save-ai':
        saveAISettings();
        break;
      case 'test-ai':
        testAIConnection(target);
        break;
      case 'toggle-key': {
        const key = $('#aiKey');
        if (key) {
          const show = key.type === 'password';
          key.type = show ? 'text' : 'password';
          target.textContent = show ? '🙈' : '👁';
          target.setAttribute('aria-label', show ? 'Скрыть ключ' : 'Показать ключ');
        }
        break;
      }
      case 'clear-chat':
        requestClearChat();
        break;
      case 'chat-suggest':
        askAI(target.dataset.text);
        break;
      case 'sign-out':
        signOutWithPassword();
        break;
      default:
        break;
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (!$('#modal-op').hidden) closeOpModal();
      else if (!$('#modal-confirm').hidden) {
        pendingConfirm = null;
        closeModal($('#modal-confirm'));
      }
      return;
    }
  });

  $('#opForm').addEventListener('submit', handleOpSubmit);

  $('#chatForm').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('#chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.style.height = 'auto';
    askAI(text);
  });

  $('#chatInput').addEventListener('input', event => {
    const input = event.target;
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  });

  $('#chatInput').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('#chatForm').requestSubmit();
    }
  });

  $('#opsSearch').addEventListener('input', event => {
    ui.opsSearch = event.target.value.trim();
    renderOperations();
  });

  $('#opsMonth').addEventListener('change', event => {
    ui.opsMonth = event.target.value;
    renderOperations();
  });

  $('#opsCategory').addEventListener('change', event => {
    ui.opsCategory = event.target.value;
    renderOperations();
  });

  $('#opsSort').addEventListener('change', event => {
    ui.opsSort = event.target.value;
    renderOperations();
  });

  $('#importFile').addEventListener('change', event => {
    importJSONFile(event.target.files && event.target.files[0]);
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      renderDashboard();
      renderAnalytics();
      fitChatShell();
    }, 160);
  });

  window.addEventListener('load', () => {
    fitChatShell();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => fitChatShell()).catch(() => {});
    }
  });
}

function buildOpsCategorySelect() {
  const select = $('#opsCategory');
  if (!select) return;
  select.innerHTML = `<option value="all">Все категории</option>
    <optgroup label="Расходы">${EXPENSE_CATS.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>
    <optgroup label="Доходы">${INCOME_CATS.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>`;
  select.value = ui.opsCategory;
}

async function init() {
  initTheme();
  buildOpsCategorySelect();
  bindEvents();
  bindAuthEvents();
  syncOpsFilterUI();
  applyTheme(document.documentElement.getAttribute('data-theme') || 'dark', false);
  await bootstrapAuth();
  renderAll();
  navigate('dashboard');
}

init();
