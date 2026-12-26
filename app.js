// Splitty: shared expense splitter. Saves locally; syncs to Supabase when signed in (cloud.js).

const STORAGE_KEY = 'splitty_v2_state';

const CURRENCIES = {
  INR: { code: 'INR', symbol: '₹', locale: 'en-IN', label: 'Indian Rupee', flag: 'INR' },
  USD: { code: 'USD', symbol: '$', locale: 'en-US', label: 'US Dollar', flag: 'USD' },
  EUR: { code: 'EUR', symbol: '€', locale: 'en-IE', label: 'Euro', flag: 'EUR' },
  GBP: { code: 'GBP', symbol: '£', locale: 'en-GB', label: 'British Pound', flag: 'GBP' }
};

const GROUP_ICONS = [
  'plane', 'home', 'utensils', 'laptop', 'car', 'shopping-bag',
  'music', 'compass', 'coffee', 'gift', 'dumbbell', 'heart'
];

const GROUP_COLORS = ['#E2E8F0', '#94A3B8', '#34D399', '#38BDF8', '#FBBF24', '#F87171', '#CBD5E1', '#64748B'];
const OLD_COLORS = ['#4f6bed', '#2f8f6b', '#c2703d', '#b4534f', '#7a62b3', '#3c87a6', '#8a7a3b', '#6b7280'];

const CATEGORIES = {
  stay: { label: 'Stay & Rent', icon: 'home', color: '#E2E8F0' },
  food: { label: 'Food & Dining', icon: 'utensils', color: '#FFB800' },
  travel: { label: 'Travel & Transit', icon: 'car', color: '#38BDF8' },
  utilities: { label: 'Utilities & Bills', icon: 'zap', color: '#10E89A' },
  entertainment: { label: 'Entertainment', icon: 'film', color: '#FF38B8' },
  shopping: { label: 'Shopping', icon: 'shopping-bag', color: '#FF7849' },
  gear: { label: 'Gear & Work', icon: 'laptop', color: '#00D4FF' },
  other: { label: 'Other', icon: 'tag', color: '#A855F7' }
};

const AVATAR_COLORS = GROUP_COLORS;

const PHOTO_RE = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const cleanPhoto = v => (typeof v === 'string' && PHOTO_RE.test(v) ? v : undefined);

// Silhouette avatar in a colour picked from the person's id and name; an uploaded photo replaces it.
function avatarHtml(seed, name, photo, cls = 'avatar-sm') {
  let h = 0;
  for (const c of `${seed}|${name}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = (h * 137) % 360;
  const inner = cleanPhoto(photo)
    ? `<img src="${photo}" alt="" />`
    : `<svg class="person" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="hsl(${hue} 100% 94%)"/><circle cx="32" cy="22" r="12" fill="hsl(${hue} 85% 60%)"/><path d="M7 50.500C13 43 22 38 32 38s19 5 25 12.500C51 58.500 42 63 32 63S13 58.500 7 50.500z" fill="hsl(${hue} 85% 60%)"/></svg>`;
  return `<div class="avatar ${cls}" title="${escapeHtml(name)}">${inner}</div>`;
}
function memberAvatar(group, id, cls) {
  const m = group?.members.find(x => x.id === id);
  return avatarHtml(id, getMemberName(group, id), m?.isMe ? state.profile.photo : m?.photo, cls);
}
// Crops to a square and shrinks to 128px so photos stay small in storage and sync.
function pickPhoto(done) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
  input.onchange = async () => {
    try {
      const img = await createImageBitmap(input.files[0]);
      const side = Math.min(img.width, img.height);
      const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 128);
      x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
      done(c.toDataURL('image/jpeg', 0.85));
    } catch { showToast('Could not read that image.', 'error'); }
  };
  input.click();
}

// ===== AUDIO =====
let audioCtx = null;
function playTone(type = 'tap') {
  if (!state.settings.soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (type === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.13);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.start(now); osc.stop(now + 0.25);
    } else if (type === 'delete') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(250, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.12);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now); osc.stop(now + 0.15);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, now);
      gain.gain.setValueAtTime(0.022, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.start(now); osc.stop(now + 0.06);
    }
  } catch (e) { /* Ignore */ }
}

// ===== HELPERS & DEMO STATE =====
function uid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}
function localISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isoDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localISO(d);
}
// Integer-cent helpers to eliminate floating-point precision drift.
function toCents(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) : 0;
}
function fromCents(c) { return Math.round(c) / 100; }
function parseStrictCents(raw) {
  if (raw === null || raw === undefined) return { ok: false, cents: 0, extraDecimals: false };
  const s = String(raw).trim();
  if (s === '') return { ok: false, cents: 0, extraDecimals: false };
  const v = Number(s);
  if (!Number.isFinite(v) || v < 0) return { ok: false, cents: 0, extraDecimals: false };
  const dec = s.includes('.') ? s.split('.')[1].length : 0;
  return { ok: true, cents: Math.round(v * 100), extraDecimals: dec > 2 };
}
function toBasisPoints(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return { ok: false, bp: 0 };
  const v = Number(s);
  if (!Number.isFinite(v) || v < 0 || v > 100) return { ok: false, bp: 0 };
  return { ok: true, bp: Math.round(v * 100) }; // 100.00% === 10000 bp
}
// Validates imported JSON strictly before prompting user confirmation.
function validateImportedBackup(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.groups) || !Array.isArray(p.expenses)) {
    return { ok: false, error: 'Backup must contain valid "groups" and "expenses" arrays.' };
  }
  const groupMembers = new Map();
  for (const g of p.groups) {
    if (!g || typeof g !== 'object' || !g.id || !String(g.name || '').trim() || !Array.isArray(g.members)) {
      return { ok: false, error: 'One or more groups are missing an id, name, or members list.' };
    }
    const gid = String(g.id).replace(/[^\w-]/g, '');
    if (!gid || groupMembers.has(gid)) return { ok: false, error: 'Duplicate or invalid group ID found.' };
    const mset = new Set();
    for (const m of g.members) {
      if (!m || typeof m !== 'object' || !m.id || !String(m.name || '').trim()) {
        return { ok: false, error: `Group "${g.name}" contains an invalid member entry.` };
      }
      const mid = String(m.id).replace(/[^\w-]/g, '');
      if (!mid || mset.has(mid)) return { ok: false, error: `Duplicate member ID in group "${g.name}".` };
      mset.add(mid);
    }
    groupMembers.set(gid, mset);
  }
  for (const e of p.expenses) {
    if (!e || typeof e !== 'object' || !e.id || !e.groupId || !String(e.title || '').trim()) {
      return { ok: false, error: 'One or more expenses are missing required fields.' };
    }
    const gid = String(e.groupId).replace(/[^\w-]/g, '');
    const mset = groupMembers.get(gid);
    if (!mset) return { ok: false, error: `Expense "${e.title}" references a missing group.` };
    const paidBy = String(e.paidBy || '').replace(/[^\w-]/g, '');
    if (!paidBy || !mset.has(paidBy)) return { ok: false, error: `Expense "${e.title}" references a missing payer.` };
    const amt = Number(e.amount);
    if (!Number.isFinite(amt) || amt <= 0) return { ok: false, error: `Expense "${e.title}" has an invalid amount.` };
    if (!e.splits || typeof e.splits !== 'object') return { ok: false, error: `Expense "${e.title}" is missing split data.` };
    let splitSum = 0;
    for (const [mk, v] of Object.entries(e.splits)) {
      const mid = String(mk).replace(/[^\w-]/g, '');
      if (!mid || !mset.has(mid)) return { ok: false, error: `Expense "${e.title}" split references a missing member.` };
      const sv = Number(v);
      if (!Number.isFinite(sv) || sv < 0) return { ok: false, error: `Expense "${e.title}" contains an invalid split amount.` };
      splitSum += toCents(sv);
    }
    if (Math.abs(splitSum - toCents(amt)) > 0) {
      return { ok: false, error: `Split amounts for "${e.title}" do not match the expense total.` };
    }
  }
  if (Array.isArray(p.settlements)) {
    for (const s of p.settlements) {
      if (!s || typeof s !== 'object' || !s.groupId) return { ok: false, error: 'Invalid settlement entry.' };
      const gid = String(s.groupId).replace(/[^\w-]/g, '');
      const mset = groupMembers.get(gid);
      if (!mset) return { ok: false, error: 'A settlement references a missing group.' };
      const from = String(s.from || '').replace(/[^\w-]/g, '');
      const to = String(s.to || '').replace(/[^\w-]/g, '');
      if (!from || !to || from === to || !mset.has(from) || !mset.has(to)) {
        return { ok: false, error: 'A settlement references missing or identical members.' };
      }
      const amt = Number(s.amount);
      if (!Number.isFinite(amt) || amt <= 0) return { ok: false, error: 'A settlement has a negative or invalid amount.' };
    }
  }
  const clean = sanitizeState(p);
  return clean ? { ok: true, state: clean } : { ok: false, error: 'Malformed backup data.' };
}
function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv(filename, headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  rows.forEach(r => lines.push(r.map(csvEscape).join(',')));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
}
function copyTextSafe(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}
function settlementMessage(group, st) {
  const fromN = getMemberName(group, st.from);
  const toN = getMemberName(group, st.to);
  return `Hey! Here's the remaining settlement for ${group.name}:\n${fromN} → ${toN}: ${formatMoney(st.amount)}\nThanks!`;
}
function memberDepsCount(groupId, memberId) {
  const expenses = state.expenses.filter(e => e.groupId === groupId && (e.paidBy === memberId || e.splits?.[memberId] !== undefined)).length;
  const settlements = state.settlements.filter(x => x.groupId === groupId && (x.from === memberId || x.to === memberId)).length;
  return { expenses, settlements, total: expenses + settlements };
}

const DEFAULT_SETTINGS = { currency: 'INR', soundEnabled: false, animationsEnabled: true, compactRows: false, sidebarCollapsed: false, theme: 'dark', accent: '#E2E8F0', showStats: true, showChart: true, showRecent: true, showGroups: true };

// Imported and synced data is put into HTML, so ids, colours and icon names are restricted.
function sanitizeState(p) {
  if (!p || !Array.isArray(p.groups) || !Array.isArray(p.expenses)) return null;
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const id = v => String(v ?? '').replace(/[^\w-]/g, '');
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : localISO());
  const color = v => {
    const c = String(v || '').toLowerCase(), old = OLD_COLORS.indexOf(c);
    return old >= 0 ? GROUP_COLORS[old] : (/^#[0-9a-f]{6}$/.test(c) ? c : GROUP_COLORS[0]);
  };
  const name = String(p.profile?.name || 'You');
  const settings = { ...DEFAULT_SETTINGS, ...(p.settings || {}) };
  if (!/^#[0-9a-f]{6}$/i.test(settings.accent)) settings.accent = DEFAULT_SETTINGS.accent;
  return {
    profile: { name, shortName: name.trim().split(/\s+/)[0] || 'You', photo: cleanPhoto(p.profile?.photo) },
    settings,
    groups: list(p.groups).map(g => ({ ...g, id: id(g.id), name: String(g.name || 'Group'), color: color(g.color), icon: GROUP_ICONS.includes(g.icon) ? g.icon : 'users', members: list(g.members).map(m => ({ ...m, id: id(m.id), name: String(m.name || 'Member'), photo: cleanPhoto(m.photo) })) })),
    expenses: list(p.expenses).map(e => ({ ...e, id: id(e.id), groupId: id(e.groupId), paidBy: id(e.paidBy), title: String(e.title || 'Expense'), amount: num(e.amount), date: date(e.date), splits: Object.fromEntries(Object.entries(e.splits || {}).map(([k, v]) => [id(k), num(v)])) })),
    settlements: list(p.settlements).map(x => ({ ...x, id: id(x.id), groupId: id(x.groupId), from: id(x.from), to: id(x.to), amount: num(x.amount), date: date(x.date) })),
    activity: list(p.activity).map(a => ({ ...a, id: id(a.id), groupId: id(a.groupId), type: id(a.type), text: String(a.text || ''), date: date(a.date) }))
  };
}

function createDemoState(profileName = 'You', currency = 'INR') {
  const shortName = (profileName || 'You').trim().split(/\s+/)[0] || 'You';
  const gGoa = {
    id: 'g_goa', name: 'Goa Weekend', icon: 'plane', color: GROUP_COLORS[0], createdAt: isoDaysAgo(22),
    members: [
      { id: 'p_me', name: shortName, isMe: true },
      { id: 'p_maya', name: 'Maya' },
      { id: 'p_rohan', name: 'Rohan' },
      { id: 'p_priya', name: 'Priya' }
    ]
  };
  const gFlat = {
    id: 'g_flat', name: 'Indiranagar Flat', icon: 'home', color: '#2f8f6b', createdAt: isoDaysAgo(60),
    members: [
      { id: 'p_me', name: shortName, isMe: true },
      { id: 'p_kabir', name: 'Kabir' },
      { id: 'p_sneha', name: 'Sneha' }
    ]
  };
  const gSupper = {
    id: 'g_supper', name: 'Supper Club', icon: 'utensils', color: '#c2703d', createdAt: isoDaysAgo(35),
    members: [
      { id: 'p_me', name: shortName, isMe: true },
      { id: 'p_maya', name: 'Maya' },
      { id: 'p_vikram', name: 'Vikram' }
    ]
  };
  const gStudio = {
    id: 'g_studio', name: 'Studio Gear', icon: 'laptop', color: '#3c87a6', createdAt: isoDaysAgo(40),
    members: [
      { id: 'p_me', name: shortName, isMe: true },
      { id: 'p_vikram', name: 'Vikram' }
    ]
  };

  const expenses = [
    { id: 'e_1', groupId: 'g_goa', title: 'Beachfront Villa Booking', amount: 18400, paidBy: 'p_me', date: isoDaysAgo(3), category: 'stay', splitMethod: 'equal', splits: { p_me: 4600, p_maya: 4600, p_rohan: 4600, p_priya: 4600 } },
    { id: 'e_2', groupId: 'g_goa', title: 'Airport Taxi & Scooters', amount: 3600, paidBy: 'p_rohan', date: isoDaysAgo(2), category: 'travel', splitMethod: 'equal', splits: { p_me: 900, p_maya: 900, p_rohan: 900, p_priya: 900 } },
    { id: 'e_3', groupId: 'g_goa', title: 'Sunset Shack Dinner', amount: 4250, paidBy: 'p_maya', date: isoDaysAgo(1), category: 'food', splitMethod: 'custom', splits: { p_me: 1200, p_maya: 1050, p_rohan: 1100, p_priya: 900 } },
    { id: 'e_4', groupId: 'g_flat', title: 'Fiber Internet Bill', amount: 1499, paidBy: 'p_me', date: isoDaysAgo(5), category: 'utilities', splitMethod: 'equal', splits: { p_me: 499.67, p_kabir: 499.67, p_sneha: 499.66 } },
    { id: 'e_5', groupId: 'g_flat', title: 'Electricity & Water', amount: 4800, paidBy: 'p_kabir', date: isoDaysAgo(7), category: 'utilities', splitMethod: 'percentage', splits: { p_me: 1680, p_kabir: 1680, p_sneha: 1440 } },
    { id: 'e_6', groupId: 'g_flat', title: 'Groceries & Coffee', amount: 2640, paidBy: 'p_sneha', date: isoDaysAgo(4), category: 'food', splitMethod: 'equal', splits: { p_me: 880, p_kabir: 880, p_sneha: 880 } },
    { id: 'e_7', groupId: 'g_supper', title: 'Artisan Pizza Night', amount: 3150, paidBy: 'p_vikram', date: isoDaysAgo(6), category: 'food', splitMethod: 'equal', splits: { p_me: 1050, p_maya: 1050, p_vikram: 1050 } },
    { id: 'e_8', groupId: 'g_supper', title: 'Live Jazz Tickets', amount: 2400, paidBy: 'p_me', date: isoDaysAgo(10), category: 'entertainment', splitMethod: 'equal', splits: { p_me: 800, p_maya: 800, p_vikram: 800 } },
    { id: 'e_9', groupId: 'g_studio', title: 'USB-C Microphone', amount: 8500, paidBy: 'p_me', date: isoDaysAgo(12), category: 'gear', splitMethod: 'percentage', splits: { p_me: 4250, p_vikram: 4250 } }
  ];

  const settlements = [
    { id: 's_1', groupId: 'g_goa', from: 'p_priya', to: 'p_me', amount: 2000, date: isoDaysAgo(1), note: 'Partial villa transfer' }
  ];

  const activity = [
    { id: 'a_1', type: 'settlement', date: isoDaysAgo(1), groupId: 'g_goa', text: `Priya settled with ${shortName} in Goa Weekend` },
    { id: 'a_2', type: 'expense', date: isoDaysAgo(1), groupId: 'g_goa', text: 'Maya added "Sunset Shack Dinner"' },
    { id: 'a_3', type: 'expense', date: isoDaysAgo(2), groupId: 'g_goa', text: 'Rohan added "Airport Taxi & Scooters"' },
    { id: 'a_4', type: 'expense', date: isoDaysAgo(3), groupId: 'g_goa', text: `${shortName} added "Beachfront Villa Booking"` },
    { id: 'a_5', type: 'expense', date: isoDaysAgo(4), groupId: 'g_flat', text: 'Sneha added "Groceries & Coffee"' }
  ];

  return {
    profile: { name: profileName, shortName },
    settings: { ...DEFAULT_SETTINGS, currency },
    groups: [gGoa, gFlat, gSupper, gStudio],
    expenses,
    settlements,
    activity
  };
}

function createEmptyState(profileName = 'You', currency = 'INR') {
  const shortName = (profileName || 'You').trim().split(/\s+/)[0] || 'You';
  return {
    profile: { name: profileName, shortName },
    settings: { ...DEFAULT_SETTINGS, currency },
    groups: [], expenses: [], settlements: [], activity: []
  };
}

function loadState() {
  try {
    const saved = sanitizeState(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    if (saved) return saved;
  } catch (e) { /* corrupt or blocked storage */ }
  return createEmptyState('You');
}

function saveState(s = state) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch (e) { showToast('Could not save in this browser.', 'error'); }
  window.cloud?.queueSave();
}

let state = loadState();
let ui = {
  route: 'overview',
  activeGroupId: null,
  balancesTab: 'settlements',
  chartRange: 'month',
  expenseSearch: '',
  expenseGroupFilter: 'all',
  expenseCategoryFilter: 'all',
  expenseDateFilter: 'all',
  expenseSort: 'newest'
};
let spendingChart = null;

// ===== FORMATTING & MATH =====
function getCurrency() { return CURRENCIES[state.settings.currency] || CURRENCIES.INR; }
function formatMoney(amount, opts = {}) {
  const cur = getCurrency();
  const val = Number(amount) || 0;
  const abs = Math.abs(val);
  const hasCents = Math.abs(abs - Math.round(abs)) >= 0.005;
  const str = new Intl.NumberFormat(cur.locale, {
    style: 'currency', currency: cur.code,
    minimumFractionDigits: hasCents || opts.forceDecimals ? 2 : 0,
    maximumFractionDigits: 2
  }).format(abs);
  if (opts.signed && Math.abs(val) >= 0.005) return (val > 0 ? '+' : '-') + str;
  return (val < -0.005 ? '-' : '') + str;
}
function formatDate(iso, short = false) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', short ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
function initials(name) {
  const parts = (name || '?').trim().split(/\s+/);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : parts[0].slice(0, 2).toUpperCase();
}
function avatarStyle(seed) {
  let hash = 0;
  const str = String(seed || '');
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function getGroup(id) { return state.groups.find(g => g.id === id) || null; }
function getMemberName(group, memberId) {
  if (!group) return 'Unknown';
  const m = group.members.find(x => x.id === memberId);
  if (!m) return 'Former Member';
  return m.isMe ? state.profile.shortName : m.name;
}
function getMyIdInGroup(group) {
  if (!group || !group.members.length) return null;
  const me = group.members.find(m => m.isMe);
  return me ? me.id : group.members[0].id;
}
function calculateEqualSplits(total, ids) {
  const out = {};
  if (!ids.length) return out;
  const tc = toCents(total);
  const base = Math.floor(tc / ids.length);
  let rem = tc - base * ids.length;
  ids.forEach(id => { out[id] = fromCents(base + (rem > 0 ? 1 : 0)); if (rem > 0) rem--; });
  return out;
}
function computeGroupBalances(groupId) {
  const g = getGroup(groupId);
  if (!g) return {};
  const bal = {};
  g.members.forEach(m => { bal[m.id] = 0; });
  state.expenses.filter(e => e.groupId === groupId).forEach(e => {
    if (bal[e.paidBy] === undefined) bal[e.paidBy] = 0;
    let sum = 0;
    Object.entries(e.splits || {}).forEach(([pid, amt]) => {
      const c = toCents(amt);
      if (bal[pid] === undefined) bal[pid] = 0;
      bal[pid] -= c;
      sum += c;
    });
    bal[e.paidBy] += sum || toCents(e.amount);
  });
  state.settlements.filter(s => s.groupId === groupId).forEach(s => {
    const c = toCents(s.amount);
    if (bal[s.from] === undefined) bal[s.from] = 0;
    if (bal[s.to] === undefined) bal[s.to] = 0;
    bal[s.from] += c;
    bal[s.to] -= c;
  });
  const out = {};
  Object.entries(bal).forEach(([k, v]) => { out[k] = fromCents(v); });
  return out;
}
function simplifyGroupSettlements(groupId) {
  const bm = computeGroupBalances(groupId);
  const debtors = [], creditors = [];
  Object.entries(bm).forEach(([id, v]) => {
    const c = toCents(v);
    if (c < 0) debtors.push({ id, c: -c });
    else if (c > 0) creditors.push({ id, c });
  });
  debtors.sort((a, b) => b.c - a.c);
  creditors.sort((a, b) => b.c - a.c);
  const tx = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].c, creditors[j].c);
    if (pay > 0) tx.push({ from: debtors[i].id, to: creditors[j].id, amount: fromCents(pay) });
    debtors[i].c -= pay; creditors[j].c -= pay;
    if (debtors[i].c <= 0) i++;
    if (creditors[j].c <= 0) j++;
  }
  return tx;
}
function computeGlobalSummary() {
  let owe = 0, owed = 0, spend = 0;
  state.expenses.forEach(e => { spend += toCents(e.amount); });
  const perGroup = state.groups.map(g => {
    const balances = computeGroupBalances(g.id);
    const myId = getMyIdInGroup(g);
    const myBal = myId ? (balances[myId] || 0) : 0;
    const mc = toCents(myBal);
    if (mc < 0) owe += -mc;
    if (mc > 0) owed += mc;
    const groupSpend = state.expenses.filter(e => e.groupId === g.id).reduce((s, e) => s + toCents(e.amount), 0);
    return { group: g, totalSpend: fromCents(groupSpend), myBalance: myBal, balances, settlements: simplifyGroupSettlements(g.id) };
  });
  return { totalOwe: fromCents(owe), totalOwedToMe: fromCents(owed), netBalance: fromCents(owed - owe), totalSpend: fromCents(spend), perGroup };
}
function logActivity(type, groupId, text) {
  state.activity.unshift({ id: uid('a'), type, groupId, text, date: localISO() });
  if (state.activity.length > 80) state.activity.length = 80;
}

function memberInUse(groupId, memberId) {
  return state.expenses.some(e => e.groupId === groupId && (e.paidBy === memberId || e.splits?.[memberId] !== undefined)) ||
    state.settlements.some(x => x.groupId === groupId && (x.from === memberId || x.to === memberId));
}

// ===== TOAST & MODALS =====
function showToast(msg, type = 'success') {
  window.showToast = showToast;
  const c = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icon = type === 'error' ? 'alert-circle' : (type === 'info' ? 'info' : 'check-circle-2');
  const color = type === 'error' ? 'var(--coral)' : (type === 'info' ? 'var(--cyan)' : 'var(--lime)');
  el.innerHTML = `<i data-lucide="${icon}" style="width:17px;height:17px;color:${color};flex-shrink:0;"></i><span>${escapeHtml(msg)}</span>`;
  c.appendChild(el);
  if (window.lucide) lucide.createIcons({ nodes: [el] });
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(-8px)'; setTimeout(() => el.remove(), 220); }, 3000);
}
let lastFocusedEl = null;
function openModal(html, cls = '') {
  lastFocusedEl = document.activeElement;
  const bd = document.getElementById('modalBackdrop');
  const mc = document.getElementById('modalContent');
  mc.className = `modal ${cls}`;
  mc.innerHTML = html;
  bd.classList.add('open');
  bd.setAttribute('aria-hidden', 'false');
  if (window.lucide) lucide.createIcons({ nodes: [mc] });
  const first = mc.querySelector('input:not([disabled]), select:not([disabled]), button:not([disabled])');
  if (first) setTimeout(() => first.focus(), 20);
}
function closeModal() {
  const bd = document.getElementById('modalBackdrop');
  if (window.SplittyMotion?.isEnabled() && bd.classList.contains('open')) {
    bd.classList.add('closing');
    setTimeout(() => {
      bd.classList.remove('open', 'closing');
      bd.setAttribute('aria-hidden', 'true');
    }, 240);
  } else {
    bd.classList.remove('open', 'closing');
    bd.setAttribute('aria-hidden', 'true');
  }
  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    try { lastFocusedEl.focus(); } catch {}
  }
  lastFocusedEl = null;
}
function confirmDialog({ title, message, confirmText = 'Delete', danger = true, onConfirm }) {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">${escapeHtml(title)}</h3><button class="btn btn-icon btn-ghost" data-close-modal><i data-lucide="x"></i></button></div>
    <p style="margin:0;color:var(--text-secondary);font-size:13.5px;line-height:1.55;">${escapeHtml(message)}</p>
    <div class="modal-footer">
      <button class="btn" data-close-modal>Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirmActionBtn">${escapeHtml(confirmText)}</button>
    </div>
  `, 'modal-sm');
  document.getElementById('confirmActionBtn').addEventListener('click', () => { closeModal(); onConfirm(); });
}

// ===== PREFS & NAV =====
function applyPreferences() {
  const shell = document.getElementById('appShell');
  const sidebar = document.getElementById('sidebar');
  const col = !!state.settings.sidebarCollapsed;
  sidebar.classList.toggle('collapsed', col);
  shell.classList.toggle('sidebar-collapsed', col);
  document.body.classList.toggle('reduce-motion', !state.settings.animationsEnabled);
  const dark = state.settings.theme === 'dark' || (state.settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', state.settings.accent);
  document.body.classList.toggle('compact-rows', !!state.settings.compactRows);

  const iconEl = document.getElementById('collapseIcon');
  if (iconEl) iconEl.setAttribute('data-lucide', col ? 'panel-left-open' : 'panel-left-close');
  const nameEl = document.getElementById('sidebarProfileName');
  const avEl = document.getElementById('sidebarAvatar');
  if (nameEl) nameEl.textContent = state.profile.name || 'Guest User';
  if (avEl) avEl.innerHTML = avatarHtml('p_me', state.profile.shortName, state.profile.photo, '');
  const status = document.getElementById('syncStatus');
  if (status) status.textContent = window.cloud?.status() || 'Saved on this device';
  document.getElementById('navGroupsCount').textContent = state.groups.length;
  document.getElementById('navExpensesCount').textContent = state.expenses.length;
}

function navigate(route, groupId = null) {
  playTone('tap');
  ui.route = route;
  ui.activeGroupId = groupId;
  document.querySelectorAll('.nav-item, .mob-nav-btn').forEach(btn => {
    const t = btn.getAttribute('data-nav');
    btn.classList.toggle('active', t === route || (route === 'group-detail' && t === 'groups'));
  });
  render();
  window.SplittyMotion?.liquidMorph(document.getElementById('mainContent'));
  window.scrollTo({ top: 0, behavior: state.settings.animationsEnabled ? 'smooth' : 'auto' });
}

// ===== VIEW RENDERERS =====
function render() {
  applyPreferences();
  const c = document.getElementById('mainContent');
  if (spendingChart) { spendingChart.destroy(); spendingChart = null; }
  let html = '';
  if (ui.route === 'overview') html = renderOverview();
  else if (ui.route === 'groups') html = renderGroupsPage();
  else if (ui.route === 'group-detail') html = renderGroupDetail(ui.activeGroupId);
  else if (ui.route === 'expenses') html = renderExpensesPage();
  else if (ui.route === 'balances') html = renderBalancesPage();
  else if (ui.route === 'settings') html = renderSettingsPage();
  else html = renderOverview();

  c.innerHTML = `<div class="view-enter">${html}</div>`;
  if (window.lucide) lucide.createIcons({ nodes: [c, document.getElementById('sidebar')] });
  bindViewEvents();
  if (ui.route === 'overview') renderSpendingChart();
  if (window.SplittyMotion) {
    window.SplittyMotion.syncEnabled(!!state.settings.animationsEnabled);
    window.SplittyMotion.initLivingBg();
    window.SplittyMotion.updateNavGlide();
    window.SplittyMotion.attachMagneticAndGlint(c);
    const reactorCanvas = document.getElementById('reactorCanvas');
    if (reactorCanvas) {
      window.SplittyMotion.mountReactor(reactorCanvas, reactorCanvas.dataset.mode || 'zero');
    } else {
      window.SplittyMotion.stopReactor();
    }
    window.SplittyMotion.animateCounters(c, formatMoney);
    if (!window.__splittySeeded) {
      window.__splittySeeded = true;
      window.SplittyMotion.seedSettledGroups(state.groups.map(g => [g.id, simplifyGroupSettlements(g.id).length === 0]));
    }
  }
}

function renderAvatarStack(group, max = 3) {
  const list = group.members.slice(0, max);
  const extra = group.members.length - max;
  return `<div class="avatar-stack">
    ${list.map(m => {
      const n = m.isMe ? state.profile.shortName : m.name;
      return `${memberAvatar(group, m.id)}`;
    }).join('')}
    ${extra > 0 ? `<div class="avatar-more">+${extra}</div>` : ''}
  </div>`;
}

function renderGroupCard(item) {
  const g = item.group;
  const bal = item.myBalance;
  const pillCls = bal > 0.01 ? 'pill-lime' : (bal < -0.01 ? 'pill-coral' : 'pill-neutral');
  const balTxt = bal > 0.01 ? `Owed ${formatMoney(bal)}` : (bal < -0.01 ? `Owe ${formatMoney(-bal)}` : 'Settled');
  return `
    <div class="group-card glass" data-open-group="${g.id}" role="button" tabindex="0" aria-label="Open group ${escapeHtml(g.name)}">
      <div class="group-card-top">
        <div class="group-icon-box" style="background:${g.color}24;color:${g.color};">
          <i data-lucide="${escapeHtml(g.icon || 'users')}"></i>
        </div>
        <div style="min-width:0;flex:1;">
          <div class="group-name">${escapeHtml(g.name)}</div>
          <div class="group-meta">${g.members.length} ${g.members.length === 1 ? 'member' : 'members'}</div>
        </div>
        ${renderAvatarStack(g, 3)}
      </div>
      <div class="group-card-stats">
        <div>
          <div class="group-total-label">Total spending</div>
          <div class="group-total-val">${formatMoney(item.totalSpend)}</div>
        </div>
        <span class="pill ${pillCls}">${balTxt}</span>
      </div>
    </div>
  `;
}

function renderExpenseRow(exp, showGroup = true, compact = false) {
  const g = getGroup(exp.groupId);
  const cat = CATEGORIES[exp.category] || CATEGORIES.other;
  const payer = g ? getMemberName(g, exp.paidBy) : 'Unknown';
  const myId = g ? getMyIdInGroup(g) : null;
  const myShare = myId && exp.splits && exp.splits[myId] ? Number(exp.splits[myId]) : 0;
  const paidByMe = myId && exp.paidBy === myId;
  const badge = paidByMe && myShare < exp.amount
    ? `<span class="pill pill-lime">Lent ${formatMoney(exp.amount - myShare)}</span>`
    : (!paidByMe && myShare > 0 ? `<span class="pill pill-coral">Share ${formatMoney(myShare)}</span>` : '');

  return `
    <div class="tx-row" ${compact ? `data-edit-expense="${exp.id}" style="cursor:pointer;" title="Click to edit"` : ''}>
      <div class="tx-icon" style="background:${cat.color}22;color:${cat.color};">
        <i data-lucide="${escapeHtml(cat.icon)}"></i>
      </div>
      <div class="tx-main">
        <div class="tx-title">${escapeHtml(exp.title)}</div>
        <div class="tx-sub">
          ${showGroup && g ? `<span>${escapeHtml(g.name)}</span><span class="tx-dot">•</span>` : ''}
          <span>${escapeHtml(payer)}</span>
          <span class="tx-dot">•</span>
          <span>${formatDate(exp.date, compact)}</span>
        </div>
      </div>
      <div class="tx-right">
        <div class="tx-amount">${formatMoney(exp.amount)}</div>
        ${badge}
      </div>
      ${!compact ? `
        <div class="tx-actions">
          <button class="btn btn-icon btn-ghost btn-sm" data-dup-expense="${exp.id}" title="Duplicate" aria-label="Duplicate expense"><i data-lucide="copy"></i></button><button class="btn btn-icon btn-ghost btn-sm" data-edit-expense="${exp.id}" title="Edit" aria-label="Edit expense"><i data-lucide="pencil"></i></button>
          <button class="btn btn-icon btn-ghost btn-sm" data-delete-expense="${exp.id}" title="Delete"><i data-lucide="trash-2"></i></button>
        </div>` : ''}
    </div>
  `;
}

function renderOverview() {
  const s = computeGlobalSummary();
  const recent = [...state.expenses].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 4);
  const cfg = state.settings;
  const stat = (label, value, cls = '') => `<div class="kpi-card"><div class="kpi-label">${label}</div><div class="kpi-value ${cls}">${value}</div></div>`;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Overview</h1>
      </div>
      <div class="header-actions">
        <button class="btn" id="createGroupBtn"><i data-lucide="folder-plus"></i>New Group</button>
        <button class="btn btn-primary" id="addExpenseBtn"><i data-lucide="plus"></i>Add Expense</button>
      </div>
    </div>

    ${cfg.showStats ? (() => {
      const net = s.totalOwedToMe - s.totalOwe;
      const mode = Math.abs(net) < 0.01 ? 'zero' : (net > 0 ? 'positive' : 'negative');
      const rColor = mode === 'positive' ? 'var(--lime)' : (mode === 'negative' ? 'var(--coral)' : 'var(--text-primary)');
      const rGlow = mode === 'positive' ? 'rgba(52,211,153,0.34)' : (mode === 'negative' ? 'rgba(248,113,113,0.34)' : 'rgba(226,232,240,0.22)');
      const rIcon = mode === 'positive' ? 'trending-up' : (mode === 'negative' ? 'trending-down' : 'check-circle-2');
      const rSub = mode === 'positive' ? 'You are net owed across your active groups' : (mode === 'negative' ? 'You have outstanding balances to settle' : 'Everything is balanced across all groups');
      const netPrefix = net > 0.005 ? '+' : '';
      return `
      <section class="reactor-card" style="--reactor-color:${rColor};--reactor-glow:${rGlow};">
        <div class="reactor-orb">
          <canvas class="reactor-canvas" id="reactorCanvas" data-mode="${mode}" aria-hidden="true"></canvas>
          <div class="reactor-core"><i data-lucide="${rIcon}"></i></div>
        </div>
        <div class="reactor-meta">
          <div class="reactor-eyebrow">Net Balance Reactor</div>
          <div class="reactor-value" data-count-to="${net}" data-count-prefix="${netPrefix}">${netPrefix}${formatMoney(net)}</div>
          <div class="reactor-sub">${rSub}</div>
        </div>
        <span class="reactor-pill">${state.groups.length} active group${state.groups.length === 1 ? '' : 's'}</span>
      </section>
      <section class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">You owe</div><div class="kpi-value ${s.totalOwe > 0 ? 'coral' : ''}" data-count-to="${s.totalOwe}">${formatMoney(s.totalOwe)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Owed to you</div><div class="kpi-value ${s.totalOwedToMe > 0 ? 'lime' : ''}" data-count-to="${s.totalOwedToMe}">${formatMoney(s.totalOwedToMe)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Total spent</div><div class="kpi-value" data-count-to="${s.totalSpend}">${formatMoney(s.totalSpend)}</div></div>
      </section>`;
    })() : ''}

    <section class="grid-2-main">
      ${cfg.showChart && state.expenses.length ? `<div class="panel glass">
        <div class="panel-header">
          <div><h2 class="panel-title">Spending by Category</h2></div>
          <div class="segmented">
            <button class="seg-btn ${ui.chartRange === 'week' ? 'active' : ''}" data-chart-range="week">7D</button>
            <button class="seg-btn ${ui.chartRange === 'month' ? 'active' : ''}" data-chart-range="month">30D</button>
            <button class="seg-btn ${ui.chartRange === 'all' ? 'active' : ''}" data-chart-range="all">All</button>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="spendingChart"></canvas></div>
      </div>` : ''}

      ${cfg.showRecent ? `<div class="panel glass">
        <div class="panel-header">
          <div><h2 class="panel-title">Recent Expenses</h2></div>
          <button class="btn btn-sm btn-ghost" data-nav="expenses">View all <i data-lucide="arrow-right"></i></button>
        </div>
        ${recent.length ? `<div class="tx-list">${recent.map(e => renderExpenseRow(e, true, true)).join('')}</div>`
          : `<div class="empty-state" style="padding:26px;"><p class="empty-title">No expenses yet</p><button class="btn btn-primary btn-sm" id="emptyAddExpBtn">Add Expense</button></div>`}
      </div>` : ''}
    </section>

    ${cfg.showGroups ? `<section>
      <div class="panel-header" style="margin-bottom:14px;">
        <div><h2 class="panel-title" style="font-size:17px;">Your Groups</h2></div>
        <button class="btn btn-sm btn-ghost" data-nav="groups">All groups <i data-lucide="arrow-right"></i></button>
      </div>
      ${s.perGroup.length ? `<div class="groups-grid">${s.perGroup.map(renderGroupCard).join('')}</div>`
        : `<div class="panel glass empty-state"><div class="empty-icon"><i data-lucide="users"></i></div><p class="empty-title">No groups yet</p><button class="btn btn-primary" id="emptyCreateGrpBtn"><i data-lucide="plus"></i>Create Group</button></div>`}
    </section>` : ''}
  `;
}

function renderSpendingChart() {
  const canvas = document.getElementById('spendingChart');
  if (!canvas || !window.Chart) return;
  const cutoff = new Date();
  if (ui.chartRange === 'week') cutoff.setDate(cutoff.getDate() - 7);
  else if (ui.chartRange === 'month') cutoff.setDate(cutoff.getDate() - 30);
  else cutoff.setFullYear(2000);
  const cIso = localISO(cutoff);

  const totals = {};
  state.expenses.filter(e => (e.date || '') >= cIso).forEach(e => {
    const k = e.category || 'other';
    totals[k] = (totals[k] || 0) + (Number(e.amount) || 0);
  });
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const labels = entries.length ? entries.map(([k]) => (CATEGORIES[k]?.label || k).split(' ')[0]) : ['Empty'];
  const values = entries.length ? entries.map(([, v]) => Math.round(v * 100) / 100) : [0];
  const css = getComputedStyle(document.documentElement);
  const colors = state.settings.accent;
  const muted = css.getPropertyValue('--text-secondary').trim();
  const line = css.getPropertyValue('--line').trim();

  spendingChart = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderRadius: 4, borderSkipped: false, maxBarThickness: 44 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          cornerRadius: 6,
          callbacks: { label: ctx => ` ${formatMoney(ctx.raw)}` }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, autoSkip: false, font: { size: 11 } } },
        y: { beginAtZero: true, grid: { color: line }, ticks: { color: muted, font: { size: 11 }, callback: v => getCurrency().symbol + (v >= 1000 ? (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k' : v) } }
      }
    }
  });
}

function renderGroupsPage() {
  const s = computeGlobalSummary();
  return `
    <div class="page-header">
      <div><h1 class="page-title">Groups</h1></div>
      <div class="header-actions"><button class="btn btn-primary" id="createGroupBtn"><i data-lucide="plus"></i>New Group</button></div>
    </div>
    ${s.perGroup.length ? `<div class="groups-grid">${s.perGroup.map(renderGroupCard).join('')}</div>`
      : `<div class="panel glass empty-state"><div class="empty-icon"><i data-lucide="folder-plus"></i></div><p class="empty-title">No groups yet</p><button class="btn btn-primary" id="emptyCreateGrpBtn"><i data-lucide="plus"></i>New Group</button></div>`}
  `;
}

function renderGroupDetail(groupId) {
  const g = getGroup(groupId);
  if (!g) return `<div class="panel glass empty-state"><p class="empty-title">Group not found</p><button class="btn btn-primary" data-nav="groups">Back to Groups</button></div>`;
  const balances = computeGroupBalances(g.id);
  const settlements = simplifyGroupSettlements(g.id);
  const exps = state.expenses.filter(e => e.groupId === g.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const totalSpend = exps.reduce((a, e) => a + (Number(e.amount) || 0), 0);
  const myId = getMyIdInGroup(g);
  const myBal = myId ? (balances[myId] || 0) : 0;
  const maxAbs = Math.max(1, ...Object.values(balances).map(v => Math.abs(v)));

  return `
    <button class="back-link" data-nav="groups"><i data-lucide="arrow-left" style="width:15px;height:15px;"></i>Back to Groups</button>
    <div class="group-hero glass">
      <div class="group-hero-left">
        <div class="group-icon-box" style="width:52px;height:52px;border-radius:16px;background:${g.color}24;color:${g.color};">
          <i data-lucide="${escapeHtml(g.icon || 'users')}" style="width:24px;height:24px;"></i>
        </div>
        <div>
          <h1 class="page-title" style="font-size:24px;">${escapeHtml(g.name)}</h1>
          <div style="display:flex;align-items:center;gap:10px;margin-top:6px;flex-wrap:wrap;">
            ${renderAvatarStack(g, 5)}
            <span style="font-size:12.5px;color:var(--text-secondary);">${g.members.length} members · ${exps.length} expenses</span>
          </div>
        </div>
      </div>
      <div class="header-actions">
        <button class="btn btn-sm" id="exportGroupCsvBtn" title="Export group expenses CSV"><i data-lucide="download"></i>CSV</button><button class="btn btn-sm" id="editGroupBtn"><i data-lucide="pencil"></i>Edit</button>
        <button class="btn btn-sm btn-danger" id="deleteGroupBtn"><i data-lucide="trash-2"></i>Delete</button>
        <button class="btn btn-primary" id="addGroupExpenseBtn"><i data-lucide="plus"></i>Add Expense</button>
      </div>
    </div>

    <section class="kpi-grid" style="grid-template-columns:repeat(3, minmax(0, 1fr));">
      <div class="kpi-card glass kpi-purple"><div class="kpi-top"><span class="kpi-label">Total spent</span><div class="kpi-icon purple"><i data-lucide="wallet"></i></div></div><div class="kpi-value">${formatMoney(totalSpend)}</div></div>
      <div class="kpi-card glass ${myBal > 0.01 ? 'kpi-lime' : (myBal < -0.01 ? 'kpi-coral' : 'kpi-cyan')}"><div class="kpi-top"><span class="kpi-label">Your balance</span><div class="kpi-icon ${myBal > 0.01 ? 'lime' : (myBal < -0.01 ? 'coral' : 'cyan')}"><i data-lucide="scale"></i></div></div><div class="kpi-value ${myBal > 0.01 ? 'lime' : (myBal < -0.01 ? 'coral' : 'cyan')}">${formatMoney(myBal, { signed: true })}</div></div>
      <div class="kpi-card glass kpi-cyan"><div class="kpi-top"><span class="kpi-label">Transfers needed</span><div class="kpi-icon cyan"><i data-lucide="arrow-left-right"></i></div></div><div class="kpi-value">${settlements.length}</div></div>
    </section>

    <section class="grid-2-main">
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel glass">
          <div class="panel-header"><div><h2 class="panel-title">Suggested Settlements</h2></div></div>
          ${settlements.length ? `<div style="display:flex;flex-direction:column;gap:10px;">
            ${settlements.map((s, idx) => `
              <div class="settlement-row">
                <div class="settlement-flow">
                  ${memberAvatar(g, s.from)}
                  <span style="font-weight:600;font-size:13px;">${escapeHtml(getMemberName(g, s.from))}</span>
                  <i data-lucide="arrow-right" style="width:14px;height:14px;color:var(--text-muted);"></i>
                  ${memberAvatar(g, s.to)}
                  <span style="font-weight:600;font-size:13px;">${escapeHtml(getMemberName(g, s.to))}</span>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <strong style="color:var(--lime);font-variant-numeric:tabular-nums;">${formatMoney(s.amount)}</strong>
                  <button class="btn btn-sm" data-copy-settle-idx="${idx}" data-copy-settle-group="${g.id}" title="Copy settlement message" aria-label="Copy settlement message"><i data-lucide="share-2"></i></button><button class="btn btn-lime btn-sm" data-settle-idx="${idx}" data-settle-group="${g.id}">Settle</button>
                </div>
              </div>
            `).join('')}
          </div>` : `<div class="empty-state" style="padding:18px;"><div class="empty-icon" style="background:var(--lime-soft);color:var(--lime);"><i data-lucide="check-circle-2"></i></div><p class="empty-title">All settled up!</p></div>`}
        </div>

        <div class="panel glass">
          <div class="panel-header"><div><h2 class="panel-title">Group Expenses</h2></div></div>
          ${exps.length ? `<div class="tx-list">${exps.map(e => renderExpenseRow(e, false)).join('')}</div>`
            : `<div class="empty-state" style="padding:20px;"><p class="empty-title">No expenses yet</p><button class="btn btn-primary btn-sm" id="emptyGroupAddExp">Add Expense</button></div>`}
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel glass">
          <div class="panel-header"><div><h2 class="panel-title">Member Balances</h2></div></div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            ${g.members.map(m => {
              const bal = balances[m.id] || 0;
              const pct = Math.min(100, Math.round((Math.abs(bal) / maxAbs) * 100));
              const col = bal > 0.01 ? 'var(--lime)' : (bal < -0.01 ? 'var(--coral)' : 'var(--line)');
              const n = m.isMe ? `${state.profile.shortName} (You)` : m.name;
              return `<div class="balance-item">
                ${memberAvatar(g, m.id)}
                <div style="flex:1;min-width:0;">
                  <div style="display:flex;justify-content:space-between;font-size:13px;">
                    <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(n)}</span>
                    <span style="font-weight:700;font-variant-numeric:tabular-nums;color:${bal > 0.01 ? 'var(--lime)' : (bal < -0.01 ? 'var(--coral)' : 'var(--text-secondary)')};">${formatMoney(bal, { signed: true })}</span>
                  </div>
                  <div class="balance-bar-track"><div class="balance-bar-fill" style="width:${Math.abs(bal) > 0.01 ? Math.max(8, pct) : 0}%;background:${col};"></div></div>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>

        <div class="panel glass">
          <div class="panel-header"><div><h2 class="panel-title">Members</h2></div><button class="btn btn-sm" id="quickAddMemberBtn"><i data-lucide="user-plus"></i>Add</button></div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${g.members.map(m => {
              const n = m.isMe ? `${state.profile.shortName} (You)` : m.name;
              return `<div class="member-row">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                  ${memberAvatar(g, m.id)}
                  <span style="font-size:13px;font-weight:500;">${escapeHtml(n)}</span>
                </div>
                ${m.isMe ? `<span class="pill pill-purple" style="font-size:10.5px;">You</span>` : `<div style="display:flex;gap:4px;">
                  <button class="btn btn-icon btn-ghost btn-sm" data-photo-member="${m.id}" title="Upload photo" aria-label="Upload photo for ${escapeHtml(n)}"><i data-lucide="image-up"></i></button>
                  <button class="btn btn-icon btn-ghost btn-sm" data-rename-member="${m.id}" title="Rename" aria-label="Rename ${escapeHtml(n)}"><i data-lucide="pencil"></i></button>
                  <button class="btn btn-icon btn-ghost btn-sm" data-remove-member="${m.id}" title="Remove" aria-label="Remove ${escapeHtml(n)}"><i data-lucide="user-minus"></i></button>
                </div>`}
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>
    </section>
  `;
}

function getFilteredExpenses() {
  const q = ui.expenseSearch.trim().toLowerCase();
  const now = new Date();
  return state.expenses.filter(exp => {
    if (ui.expenseGroupFilter !== 'all' && exp.groupId !== ui.expenseGroupFilter) return false;
    if (ui.expenseCategoryFilter !== 'all' && exp.category !== ui.expenseCategoryFilter) return false;
    if (ui.expenseDateFilter !== 'all') {
      const days = ui.expenseDateFilter === '7d' ? 7 : (ui.expenseDateFilter === '30d' ? 30 : 365);
      const cut = new Date(now); cut.setDate(cut.getDate() - days);
      if ((exp.date || '') < localISO(cut)) return false;
    }
    if (q) {
      const g = getGroup(exp.groupId);
      const hay = `${exp.title} ${g?.name || ''} ${g ? getMemberName(g, exp.paidBy) : ''} ${CATEGORIES[exp.category]?.label || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => {
    if (ui.expenseSort === 'oldest') return (a.date || '').localeCompare(b.date || '');
    if (ui.expenseSort === 'highest') return Number(b.amount) - Number(a.amount);
    if (ui.expenseSort === 'lowest') return Number(a.amount) - Number(b.amount);
    return (b.date || '').localeCompare(a.date || '');
  });
}

function renderExpensesPage() {
  const filtered = getFilteredExpenses();
  const sum = filtered.reduce((a, e) => a + (Number(e.amount) || 0), 0);
  return `
    <div class="page-header">
      <div><h1 class="page-title">Expenses</h1><p class="page-subtitle">${filtered.length} transactions &nbsp;·&nbsp; ${formatMoney(sum)}</p></div>
      <div class="header-actions"><button class="btn btn-primary" id="addExpenseBtn"><i data-lucide="plus"></i>Add Expense</button></div>
    </div>
    <div class="filter-bar glass">
      <div class="search-box"><i data-lucide="search"></i><input type="text" class="input" id="expenseSearchInput" placeholder="Search" value="${escapeHtml(ui.expenseSearch)}" /></div>
      <select class="select" id="expenseGroupFilter">
        <option value="all" ${ui.expenseGroupFilter === 'all' ? 'selected' : ''}>All groups</option>
        ${state.groups.map(g => `<option value="${g.id}" ${ui.expenseGroupFilter === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
      </select>
      <select class="select" id="expenseCategoryFilter">
        <option value="all" ${ui.expenseCategoryFilter === 'all' ? 'selected' : ''}>All categories</option>
        ${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${ui.expenseCategoryFilter === k ? 'selected' : ''}>${escapeHtml(v.label)}</option>`).join('')}
      </select>
      <select class="select" id="expenseDateFilter">
        <option value="all" ${ui.expenseDateFilter === 'all' ? 'selected' : ''}>Any date</option>
        <option value="7d" ${ui.expenseDateFilter === '7d' ? 'selected' : ''}>Last 7 days</option>
        <option value="30d" ${ui.expenseDateFilter === '30d' ? 'selected' : ''}>Last 30 days</option>
        <option value="365d" ${ui.expenseDateFilter === '365d' ? 'selected' : ''}>Last 12 months</option>
      </select>
      <select class="select" id="expenseSortSelect">
        <option value="newest" ${ui.expenseSort === 'newest' ? 'selected' : ''}>Newest</option>
        <option value="oldest" ${ui.expenseSort === 'oldest' ? 'selected' : ''}>Oldest</option>
        <option value="highest" ${ui.expenseSort === 'highest' ? 'selected' : ''}>Highest</option>
        <option value="lowest" ${ui.expenseSort === 'lowest' ? 'selected' : ''}>Lowest</option>
      </select>
    </div>
    <div class="panel glass">
      ${filtered.length ? `<div class="tx-list">${filtered.map(e => renderExpenseRow(e, true)).join('')}</div>`
        : `<div class="empty-state"><div class="empty-icon"><i data-lucide="search-x"></i></div><p class="empty-title">No matching expenses</p><button class="btn btn-sm" id="clearFiltersBtn">Reset Filters</button></div>`}
    </div>
  `;
}

function renderBalancesPage() {
  const s = computeGlobalSummary();
  const allS = [];
  s.perGroup.forEach(item => item.settlements.forEach((st, idx) => allS.push({ group: item.group, st, idx })));

  return `
    <div class="page-header">
      <div><h1 class="page-title">Balances</h1></div>
      <div class="segmented">
        <button class="seg-btn ${ui.balancesTab === 'settlements' ? 'active' : ''}" data-bal-tab="settlements">Settlements</button>
        <button class="seg-btn ${ui.balancesTab === 'activity' ? 'active' : ''}" data-bal-tab="activity">Activity</button>
      </div>
    </div>

    ${ui.balancesTab === 'settlements' ? `
      ${allS.length ? `<div class="flow-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-size:13px;font-weight:700;color:var(--text-primary);">Live Settlement Flow</span>
          <span class="pill pill-neutral" style="font-size:10.5px;">${allS.length} pending transfer${allS.length === 1 ? '' : 's'}</span>
        </div>
        ${allS.map(x => `
          <div class="flow-row">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">${memberAvatar(x.group, x.st.from)}<span style="font-size:12.5px;font-weight:600;white-space:nowrap;">${escapeHtml(getMemberName(x.group, x.st.from))}</span></div>
            <div class="flow-track" aria-hidden="true">
              <svg class="flow-svg" viewBox="0 0 180 28" preserveAspectRatio="none">
                <defs><linearGradient id="flowGrad" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="rgba(248,113,113,0.85)"/><stop offset="50%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="rgba(52,211,153,0.95)"/></linearGradient></defs>
                <path class="flow-line-bg" d="M 2 14 Q 90 2, 178 14" />
                <path class="flow-line-anim" d="M 2 14 Q 90 2, 178 14" />
              </svg>
              <span class="flow-amount-pill">${formatMoney(x.st.amount)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;min-width:0;"><span style="font-size:12.5px;font-weight:600;white-space:nowrap;">${escapeHtml(getMemberName(x.group, x.st.to))}</span>${memberAvatar(x.group, x.st.to)}</div>
            <button class="btn btn-sm btn-ghost" data-settle-flow-gid="${x.group.id}" data-settle-flow-from="${x.st.from}" data-settle-flow-to="${x.st.to}" aria-label="Record settlement">Settle</button>
          </div>
        `).join('')}
      </div>` : ''}
      <section class="grid-2-main">
        <div class="panel glass">
          <h2 class="panel-title" style="margin-bottom:14px;">Net Position</h2>
          <div class="ring-wrap">
            <div style="flex:1;min-width:190px;display:flex;flex-direction:column;gap:11px;">
              <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-secondary);">Owed to you</span><strong style="color:var(--lime);font-variant-numeric:tabular-nums;">${formatMoney(s.totalOwedToMe)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span style="color:var(--text-secondary);">You owe</span><strong style="color:${s.totalOwe > 0.01 ? 'var(--coral)' : 'var(--text-primary)'};font-variant-numeric:tabular-nums;">${formatMoney(s.totalOwe)}</strong></div>
              <div style="border-top:1px solid var(--line);padding-top:9px;display:flex;justify-content:space-between;align-items:center;">
                <span style="font-weight:600;">Net balance</span>
                <strong style="font-size:19px;color:${s.netBalance > 0.01 ? 'var(--lime)' : (s.netBalance < -0.01 ? 'var(--coral)' : 'var(--cyan)')};font-variant-numeric:tabular-nums;">${formatMoney(s.netBalance, { signed: true })}</strong>
              </div>
            </div>
          </div>
        </div>
        <div class="panel glass">
          <h2 class="panel-title" style="margin-bottom:14px;">By Group</h2>
          ${s.perGroup.length ? `<div style="display:flex;flex-direction:column;gap:9px;">
            ${s.perGroup.map(item => {
              const b = item.myBalance;
              return `<div class="balance-item" style="cursor:pointer;" data-open-group="${item.group.id}">
                <div class="group-icon-box" style="width:34px;height:34px;border-radius:10px;background:${item.group.color}24;color:${item.group.color};"><i data-lucide="${escapeHtml(item.group.icon || 'users')}" style="width:16px;height:16px;"></i></div>
                <div style="flex:1;"><div style="font-weight:600;">${escapeHtml(item.group.name)}</div><div style="font-size:11.5px;color:var(--text-muted);">${item.settlements.length} pending</div></div>
                <span class="pill ${b > 0.01 ? 'pill-lime' : (b < -0.01 ? 'pill-coral' : 'pill-neutral')}">${formatMoney(b, { signed: true })}</span>
              </div>`;
            }).join('')}
          </div>` : `<p style="color:var(--text-muted);margin:0;">No groups yet.</p>`}
        </div>
      </section>
      <section class="panel glass">
        <div class="panel-header"><div><h2 class="panel-title">Suggested Settlements (${allS.length})</h2><div class="panel-subtitle">Fewest transfers to bring every group to zero</div></div><button class="btn btn-sm" id="exportSettlementsCsvBtn"><i data-lucide="file-spreadsheet"></i>CSV</button></div>
        ${allS.length ? `<div style="display:flex;flex-direction:column;gap:10px;">
          ${allS.map(({ group, st, idx }) => `
            <div class="settlement-row">
              <div class="settlement-flow">
                <span class="pill" style="background:${group.color}22;color:${group.color};">${escapeHtml(group.name)}</span>
                ${memberAvatar(group, st.from)}
                <span style="font-weight:600;">${escapeHtml(getMemberName(group, st.from))}</span>
                <i data-lucide="arrow-right" style="width:14px;height:14px;color:var(--text-muted);"></i>
                ${memberAvatar(group, st.to)}
                <span style="font-weight:600;">${escapeHtml(getMemberName(group, st.to))}</span>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <strong style="color:var(--lime);font-variant-numeric:tabular-nums;">${formatMoney(st.amount)}</strong>
                <button class="btn btn-sm" data-copy-settle-idx="${idx}" data-copy-settle-group="${group.id}" title="Copy settlement message" aria-label="Copy settlement message"><i data-lucide="share-2"></i>Copy</button><button class="btn btn-lime btn-sm" data-settle-idx="${idx}" data-settle-group="${group.id}">Mark settled</button>
              </div>
            </div>
          `).join('')}
        </div>` : `<div class="empty-state" style="padding:24px;"><div class="empty-icon" style="background:var(--lime-soft);color:var(--lime);"><i data-lucide="check-check"></i></div><p class="empty-title">Everyone is settled!</p></div>`}
      </section>
      <section class="panel glass">
        <div class="panel-header"><div><h2 class="panel-title">Settlement History (${state.settlements.length})</h2><div class="panel-subtitle">Recorded full and partial settlements — reverse if entered by mistake</div></div></div>
        ${state.settlements.length ? `<div class="tx-list">
          ${state.settlements.map(rec => {
            const g = getGroup(rec.groupId);
            const fromN = g ? getMemberName(g, rec.from) : 'Member';
            const toN = g ? getMemberName(g, rec.to) : 'Member';
            return `<div class="tx-row">
              <div class="tx-icon settled"><i data-lucide="check-circle-2"></i></div>
              <div class="tx-main">
                <div class="tx-title">${escapeHtml(fromN)} → ${escapeHtml(toN)}</div>
                <div class="tx-sub">${g ? `<span>${escapeHtml(g.name)}</span><span class="tx-dot">•</span>` : ''}<span>${formatDate(rec.date)}</span>${rec.partial ? '<span class="tx-dot">•</span><span class="pill pill-amber">Partial</span>' : ''}</div>
              </div>
              <div class="tx-right"><div class="tx-amount lime">${formatMoney(rec.amount)}</div></div>
              <div class="tx-actions"><button class="btn btn-icon btn-ghost btn-sm" data-reverse-settlement="${rec.id}" title="Reverse settlement" aria-label="Reverse settlement"><i data-lucide="undo-2"></i></button></div>
            </div>`;
          }).join('')}
        </div>` : `<div class="empty-state" style="padding:18px;"><p class="empty-desc">No settlements recorded yet.</p></div>`}
      </section>
    ` : `
      <div class="panel glass">
        <div class="panel-header"><h2 class="panel-title">Activity History</h2></div>
        ${state.activity.length ? `<div class="tx-list">
          ${state.activity.map(a => {
            const g = getGroup(a.groupId);
            const icon = a.type === 'settlement' ? 'check-circle-2' : (a.type === 'group' ? 'users' : 'receipt');
            return `<div class="tx-row">
              <div class="tx-icon ${a.type === 'settlement' ? 'settled' : ''}" style="${a.type === 'group' ? 'background:var(--purple-soft);color:var(--accent);' : (a.type === 'expense' ? 'background:var(--cyan-soft);color:var(--cyan);' : '')}"><i data-lucide="${icon}"></i></div>
              <div class="tx-main"><div class="tx-title">${escapeHtml(a.text)}</div><div class="tx-sub">${g ? `<span>${escapeHtml(g.name)}</span><span class="tx-dot">•</span>` : ''}<span>${formatDate(a.date)}</span></div></div>
              <span class="pill ${a.type === 'settlement' ? 'pill-lime' : (a.type === 'group' ? 'pill-purple' : 'pill-cyan')}">${escapeHtml(a.type)}</span>
            </div>`;
          }).join('')}
        </div>` : `<div class="empty-state"><p class="empty-title">No activity yet</p></div>`}
      </div>
    `}
  `;
}

function renderSettingsPage() {
  return `
    <div class="page-header">
      <div><h1 class="page-title">Settings</h1></div>
    </div>
    <div class="settings-grid">
      ${window.cloud?.accountPanel() || ''}
      <div class="panel glass">
        <h2 class="panel-title" style="margin-bottom:14px;">Profile & Currency</h2>
        <div class="setting-row" style="flex-direction:column;align-items:stretch;gap:8px;">
          <div class="group-card-top">${avatarHtml('p_me', state.profile.shortName, state.profile.photo, '')}<button class="btn btn-sm" id="photoBtn">Upload photo</button>${state.profile.photo ? '<button class="btn btn-sm btn-ghost" id="photoRemoveBtn">Remove</button>' : ''}</div>
          <label class="setting-label" for="profileNameInput">Your display name</label>
          <div style="display:flex;gap:8px;"><input type="text" class="input" id="profileNameInput" value="${escapeHtml(state.profile.name)}" /><button class="btn btn-primary btn-sm" id="saveProfileBtn">Save</button></div>
        </div>
        <div class="setting-row">
          <div><div class="setting-label">Currency</div><div class="setting-desc">Changing currency changes the displayed currency symbol and formatting only. It does not convert existing amounts.</div></div>
          <select class="select" id="currencySelect">${Object.values(CURRENCIES).map(c => `<option value="${c.code}" ${state.settings.currency === c.code ? 'selected' : ''}>${c.label} (${c.symbol})</option>`).join('')}</select>
        </div>
      </div>

      <div class="panel glass">
        <h2 class="panel-title">Appearance</h2>
        <div class="setting-row"><div class="setting-label">Theme</div><select class="select" id="themeSelect">${['system', 'light', 'dark'].map(v => `<option value="${v}" ${state.settings.theme === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></div>
        <div class="setting-row"><div class="setting-label">Accent color</div><input type="color" id="accentInput" value="${state.settings.accent}" aria-label="Accent color" /></div>
        ${[['showStats', 'Show totals'], ['showChart', 'Show spending chart'], ['showRecent', 'Show recent expenses'], ['showGroups', 'Show groups on overview']].map(([k, label]) => `<div class="setting-row"><div class="setting-label">${label}</div><label class="switch"><input type="checkbox" data-pref="${k}" ${state.settings[k] ? 'checked' : ''} /><span class="switch-slider"></span></label></div>`).join('')}
        <div class="setting-row"><div><div class="setting-label">Compact rows</div></div><label class="switch"><input type="checkbox" id="toggleCompact" ${state.settings.compactRows ? 'checked' : ''} /><span class="switch-slider"></span></label></div>
        <div class="setting-row"><div><div class="setting-label">Sound effects</div></div><label class="switch"><input type="checkbox" id="toggleSound" ${state.settings.soundEnabled ? 'checked' : ''} /><span class="switch-slider"></span></label></div>
        <div class="setting-row"><div><div class="setting-label">Animations</div></div><label class="switch"><input type="checkbox" id="toggleAnim" ${state.settings.animationsEnabled ? 'checked' : ''} /><span class="switch-slider"></span></label></div>
      </div>

      <div class="panel glass">
        <h2 class="panel-title" style="margin-bottom:14px;">Backup & Data</h2>
        <div class="setting-row"><div><div class="setting-label">Export expenses CSV</div><div class="setting-desc">Spreadsheet of all expenses</div></div><button class="btn btn-sm" id="exportExpensesCsvBtn"><i data-lucide="file-spreadsheet"></i>CSV</button></div>
        <div class="setting-row"><div><div class="setting-label">Export JSON backup</div></div><button class="btn btn-sm" id="exportJsonBtn"><i data-lucide="download"></i>Export</button></div>
        <div class="setting-row"><div><div class="setting-label">Import JSON backup</div></div><button class="btn btn-sm" id="importJsonBtn"><i data-lucide="upload"></i>Import</button></div>
        <div class="setting-row"><div><div class="setting-label">Load sample data</div></div><button class="btn btn-sm" id="loadDemoBtn"><i data-lucide="refresh-cw"></i>Load</button></div>
        <div class="setting-row"><div><div class="setting-label" style="color:var(--coral);">Clear all data</div></div><button class="btn btn-sm btn-danger" id="clearDataBtn"><i data-lucide="trash-2"></i>Clear</button></div>
      </div>
    </div>
  `;
}

// ===== MODALS: GROUP, EXPENSE, SETTLEMENT, PROMPT =====
function openGroupModal(editGroupId = null) {
  const existing = editGroupId ? getGroup(editGroupId) : null;
  let selectedIcon = existing ? existing.icon : 'plane';
  let selectedColor = existing ? existing.color : GROUP_COLORS[0];
  let tempMembers = existing ? existing.members.map(m => ({ ...m })) : [{ id: 'p_me', name: state.profile.shortName, isMe: true }];

  openModal(`
    <div class="modal-header"><h3 class="modal-title">${existing ? 'Edit Group' : 'New Group'}</h3><button class="btn btn-icon btn-ghost" data-close-modal><i data-lucide="x"></i></button></div>
    <div class="form-group"><label class="form-label" for="grpNameInput">Group name</label><input type="text" class="input" id="grpNameInput" placeholder="e.g., Goa Trip, Apartment 4B" value="${escapeHtml(existing ? existing.name : '')}" /></div>
    <div class="form-group"><label class="form-label">Icon</label><div class="picker-grid" id="iconPicker">${GROUP_ICONS.map(ic => `<button type="button" class="icon-option ${ic === selectedIcon ? 'selected' : ''}" data-icon="${ic}"><i data-lucide="${ic}" style="width:17px;height:17px;"></i></button>`).join('')}</div></div>
    <div class="form-group"><label class="form-label">Color</label><div class="picker-grid" id="colorPicker">${GROUP_COLORS.map(c => `<button type="button" class="color-swatch ${c === selectedColor ? 'selected' : ''}" style="background:${c};" data-color="${c}"></button>`).join('')}</div></div>
    <div class="form-group">
      <label class="form-label">Members (${tempMembers.length})</label>
      <div style="display:flex;gap:8px;"><input type="text" class="input" id="newMemberInput" placeholder="Add name..." /><button type="button" class="btn btn-sm" id="addMemberTempBtn">Add</button></div>
      <div class="chip-list" id="tempMembersList"></div>
    </div>
    <div class="modal-footer"><button class="btn" data-close-modal>Cancel</button><button class="btn btn-primary" id="saveGroupBtn">${existing ? 'Save Changes' : 'Create Group'}</button></div>
  `);

  const refreshChips = () => {
    const el = document.getElementById('tempMembersList');
    el.innerHTML = tempMembers.map((m, i) => `<span class="member-chip">${escapeHtml(m.isMe ? state.profile.shortName + ' (You)' : m.name)}${!m.isMe ? `<button type="button" data-del-temp="${i}"><i data-lucide="x" style="width:13px;height:13px;"></i></button>` : ''}</span>`).join('');
    el.querySelectorAll('[data-del-temp]').forEach(b => b.addEventListener('click', () => { const i = Number(b.dataset.delTemp);
      if (existing && memberInUse(existing.id, tempMembers[i].id)) { showToast(`${tempMembers[i].name} has expenses or payments in this group.`, 'error'); return; }
      tempMembers.splice(i, 1); refreshChips(); }));
    if (window.lucide) lucide.createIcons({ nodes: [el] });
  };
  refreshChips();

  document.querySelectorAll('#iconPicker [data-icon]').forEach(b => b.addEventListener('click', () => {
    selectedIcon = b.dataset.icon;
    document.querySelectorAll('#iconPicker .icon-option').forEach(x => x.classList.remove('selected'));
    b.classList.add('selected');
  }));
  document.querySelectorAll('#colorPicker [data-color]').forEach(b => b.addEventListener('click', () => {
    selectedColor = b.dataset.color;
    document.querySelectorAll('#colorPicker .color-swatch').forEach(x => x.classList.remove('selected'));
    b.classList.add('selected');
  }));
  const memInp = document.getElementById('newMemberInput');
  const addTemp = () => {
    const v = memInp.value.trim();
    if (!v) return;
    const exists = tempMembers.some(m => (m.isMe ? state.profile.shortName : m.name).trim().toLowerCase() === v.toLowerCase());
    if (exists) { showToast(`"${v}" is already in this group.`, 'error'); return; }
    tempMembers.push({ id: uid('p'), name: v }); memInp.value = ''; refreshChips(); memInp.focus();
  };
  document.getElementById('addMemberTempBtn').addEventListener('click', addTemp);
  memInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTemp(); } });

  document.getElementById('saveGroupBtn').addEventListener('click', () => {
    const name = document.getElementById('grpNameInput').value.trim();
    if (!name) { showToast('Enter a group name.', 'error'); return; }
    if (existing) {
      existing.name = name; existing.icon = selectedIcon; existing.color = selectedColor; existing.members = tempMembers;
      logActivity('group', existing.id, `Updated "${name}"`);
      saveState(); closeModal(); playTone('success'); showToast(`Updated "${name}"`); render();
    } else {
      const g = { id: uid('g'), name, icon: selectedIcon, color: selectedColor, createdAt: localISO(), members: tempMembers };
      state.groups.unshift(g);
      logActivity('group', g.id, `Created "${name}"`);
      saveState(); closeModal(); playTone('success'); showToast(`Created "${name}"`); navigate('group-detail', g.id);
    }
  });
}

function openExpenseModal({ editExpenseId = null, presetGroupId = null, duplicateExpenseId = null } = {}) {
  if (!state.groups.length) { showToast('Create a group first.', 'info'); openGroupModal(); return; }
  const existing = editExpenseId ? state.expenses.find(e => e.id === editExpenseId) : null;
  const source = existing || (duplicateExpenseId ? state.expenses.find(e => e.id === duplicateExpenseId) : null);
  let groupId = source ? source.groupId : (presetGroupId || state.groups[0].id);
  let currentGroup = getGroup(groupId) || state.groups[0];
  let splitMethod = source ? (source.splitMethod || 'equal') : 'equal';
  const validSourceIds = source ? Object.keys(source.splits || {}).filter(id => currentGroup.members.some(m => m.id === id)) : [];
  let includedIds = new Set(validSourceIds.length ? validSourceIds : currentGroup.members.map(m => m.id));
  let customValues = {}, pctValues = {};

  const seed = (totalAmt) => {
    const saved = source && groupId === source.groupId ? (source.splits || {}) : {};
    const ids = Array.from(includedIds);
    if (!ids.length) return;
    const even = calculateEqualSplits(totalAmt, ids);
    const basePct = Math.floor(10000 / ids.length) / 100;
    const rem = Math.round((100 - basePct * ids.length) * 100) / 100;
    ids.forEach((id, i) => {
      customValues[id] = saved[id] !== undefined ? Number(saved[id]) : even[id];
      pctValues[id] = totalAmt > 0 && saved[id] !== undefined ? Number(((saved[id] / totalAmt) * 100).toFixed(2)) : Number((basePct + (i === 0 ? rem : 0)).toFixed(2));
    });
  };
  seed(source ? Number(source.amount) : 0);

  openModal(`
    <div class="modal-header"><h3 class="modal-title">${existing ? 'Edit Expense' : (duplicateExpenseId ? 'Duplicate Expense' : 'Add Expense')}</h3><button class="btn btn-icon btn-ghost" data-close-modal><i data-lucide="x"></i></button></div>
    <div class="form-group"><label class="form-label" for="expTitle">Title</label><input type="text" class="input" id="expTitle" placeholder="e.g., Dinner, Cab, Groceries" value="${escapeHtml(existing ? existing.title : (source ? source.title + ' (Copy)' : ''))}" /></div>
    <div class="form-row-2">
      <div class="form-group"><label class="form-label" for="expAmount">Amount (${getCurrency().symbol})</label><input type="number" step="0.01" min="0" class="input" id="expAmount" placeholder="0.00" value="${source ? source.amount : ''}" /></div>
      <div class="form-group"><label class="form-label" for="expDate">Date</label><input type="date" class="input" id="expDate" value="${existing ? existing.date : localISO()}" /></div>
    </div>
    <div class="form-row-2">
      <div class="form-group"><label class="form-label" for="expGroup">Group</label><select class="select" style="width:100%;" id="expGroup">${state.groups.map(g => `<option value="${g.id}" ${g.id === groupId ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label" for="expCategory">Category</label><select class="select" style="width:100%;" id="expCategory">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${(existing ? existing.category : 'food') === k ? 'selected' : ''}>${escapeHtml(v.label)}</option>`).join('')}</select></div>
    </div>
    <div class="form-group"><label class="form-label" for="expPaidBy">Paid by</label><select class="select" style="width:100%;" id="expPaidBy"></select></div>
    <div class="form-group">
      <div class="form-label"><span>Split method</span><button type="button" class="btn btn-ghost btn-sm" id="splitEvenlyHelperBtn" style="padding:2px 6px;font-size:11px;">Split evenly</button></div>
      <div class="segmented" style="width:100%;">
        <button type="button" class="seg-btn ${splitMethod === 'equal' ? 'active' : ''}" style="flex:1;" data-split-tab="equal">Equal</button>
        <button type="button" class="seg-btn ${splitMethod === 'custom' ? 'active' : ''}" style="flex:1;" data-split-tab="custom">Custom (${getCurrency().symbol})</button>
        <button type="button" class="seg-btn ${splitMethod === 'percentage' ? 'active' : ''}" style="flex:1;" data-split-tab="percentage">Percent (%)</button>
      </div>
    </div>
    <div class="form-group"><label class="form-label">Participants</label><div id="participantsSplitContainer"></div><div id="splitValidationStatus"></div></div>
    <div class="modal-footer"><button class="btn" data-close-modal>Cancel</button><button class="btn btn-primary" id="saveExpenseBtn">${existing ? 'Update' : 'Save Expense'}</button></div>
  `);

  const amtEl = document.getElementById('expAmount');
  const grpEl = document.getElementById('expGroup');
  const paidEl = document.getElementById('expPaidBy');
  const listEl = document.getElementById('participantsSplitContainer');
  const statusEl = document.getElementById('splitValidationStatus');

  const refreshPaid = () => {
    const prev = source && groupId === source.groupId ? source.paidBy : getMyIdInGroup(currentGroup);
    paidEl.innerHTML = currentGroup.members.map(m => `<option value="${m.id}" ${m.id === prev ? 'selected' : ''}>${escapeHtml(m.isMe ? state.profile.shortName + ' (You)' : m.name)}</option>`).join('');
  };

  const titleEl = document.getElementById('expTitle');
  const dateEl = document.getElementById('expDate');
  const saveBtn = document.getElementById('saveExpenseBtn');
  const setSaveState = (ok) => { if (saveBtn) saveBtn.disabled = !ok; };

  const validate = () => {
    const titleOk = Boolean(titleEl?.value.trim());
    const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(dateEl?.value || '');
    const amtParsed = parseStrictCents(amtEl.value);
    const ids = currentGroup.members.filter(m => includedIds.has(m.id)).map(m => m.id);
    if (!ids.length) {
      statusEl.className = 'split-status invalid';
      statusEl.innerHTML = '<span>Pick at least 1 participant</span>';
      setSaveState(false); return { valid: false, splits: {} };
    }
    if (!amtParsed.ok || amtParsed.cents <= 0) {
      statusEl.className = 'split-status invalid';
      statusEl.innerHTML = '<span>Enter a positive amount</span>';
      setSaveState(false); return { valid: false, splits: {} };
    }
    const totalCents = amtParsed.cents;
    const total = fromCents(totalCents);
    const note = amtParsed.extraDecimals ? ' (rounded to 2 decimals)' : '';
    const formReady = titleOk && dateOk && Boolean(paidEl.value);

    if (splitMethod === 'equal') {
      const sp = calculateEqualSplits(total, ids);
      statusEl.className = 'split-status valid';
      statusEl.innerHTML = `<span>Equal (${ids.length})${note}</span><strong>${formatMoney(total / ids.length)} each</strong>`;
      setSaveState(formReady); return { valid: formReady, splits: sp };
    }
    if (splitMethod === 'custom') {
      let sumC = 0; const sp = {};
      for (const id of ids) {
        const parsed = parseStrictCents(customValues[id] ?? '');
        if (!parsed.ok) {
          statusEl.className = 'split-status invalid';
          statusEl.innerHTML = `<span>Enter a valid non-negative amount for ${escapeHtml(getMemberName(currentGroup, id))}</span>`;
          setSaveState(false); return { valid: false, splits: {} };
        }
        sumC += parsed.cents; sp[id] = fromCents(parsed.cents);
      }
      const diff = totalCents - sumC; const ok = diff === 0;
      statusEl.className = `split-status ${ok ? 'valid' : 'invalid'}`;
      statusEl.innerHTML = `<span>Sum: ${formatMoney(fromCents(sumC))}${note}</span><strong>${ok ? 'Exact match' : (diff > 0 ? `${formatMoney(fromCents(diff))} left` : `${formatMoney(fromCents(-diff))} over`)}</strong>`;
      setSaveState(ok && formReady); return { valid: ok && formReady, splits: sp };
    }
    let sumBp = 0; const bpMap = {};
    for (const id of ids) {
      const parsed = toBasisPoints(pctValues[id] ?? '');
      if (!parsed.ok) {
        statusEl.className = 'split-status invalid';
        statusEl.innerHTML = `<span>Percentage for ${escapeHtml(getMemberName(currentGroup, id))} must be 0–100%</span>`;
        setSaveState(false); return { valid: false, splits: {} };
      }
      sumBp += parsed.bp; bpMap[id] = parsed.bp;
    }
    const diffBp = 10000 - sumBp; const ok = diffBp === 0;
    const sp = {};
    if (ok) {
      let acc = 0;
      ids.forEach((id, i) => {
        if (i === ids.length - 1) sp[id] = fromCents(totalCents - acc);
        else { const c = Math.floor((totalCents * bpMap[id]) / 10000); sp[id] = fromCents(c); acc += c; }
      });
    }
    statusEl.className = `split-status ${ok ? 'valid' : 'invalid'}`;
    statusEl.innerHTML = `<span>Total: ${(sumBp / 100).toFixed(2)}%${note}</span><strong>${ok ? 'Exact 100%' : (diffBp > 0 ? `${(diffBp / 100).toFixed(2)}% left` : `${(-diffBp / 100).toFixed(2)}% over`)}</strong>`;
    setSaveState(ok && formReady); return { valid: ok && formReady, splits: sp };
  };
  titleEl?.addEventListener('input', validate);
  dateEl?.addEventListener('input', validate);
  paidEl?.addEventListener('change', validate);

  const renderParts = () => {
    const total = Number(amtEl.value) || 0;
    const eq = calculateEqualSplits(total, currentGroup.members.filter(m => includedIds.has(m.id)).map(m => m.id));
    listEl.innerHTML = currentGroup.members.map(m => {
      const on = includedIds.has(m.id);
      const ctrl = splitMethod === 'equal'
        ? `<span style="font-weight:600;font-variant-numeric:tabular-nums;">${on ? formatMoney(eq[m.id] || 0) : '—'}</span>`
        : (splitMethod === 'custom'
          ? `<input type="number" step="0.01" min="0" class="input split-input" data-custom-id="${m.id}" value="${customValues[m.id] ?? ''}" ${on ? '' : 'disabled'} placeholder="0.00" />`
          : `<input type="number" step="0.1" min="0" max="100" class="input split-input" data-pct-id="${m.id}" value="${pctValues[m.id] ?? ''}" ${on ? '' : 'disabled'} placeholder="%" />`);
      return `<div class="participant-split-row"><label><input type="checkbox" data-inc-id="${m.id}" ${on ? 'checked' : ''} /><span>${escapeHtml(m.isMe ? state.profile.shortName + ' (You)' : m.name)}</span></label>${ctrl}</div>`;
    }).join('');
    listEl.querySelectorAll('[data-inc-id]').forEach(cb => cb.addEventListener('change', () => { cb.checked ? includedIds.add(cb.dataset.incId) : includedIds.delete(cb.dataset.incId); renderParts(); }));
    listEl.querySelectorAll('[data-custom-id]').forEach(inp => inp.addEventListener('input', () => { customValues[inp.dataset.customId] = inp.value; validate(); }));
    listEl.querySelectorAll('[data-pct-id]').forEach(inp => inp.addEventListener('input', () => { pctValues[inp.dataset.pctId] = inp.value; validate(); }));
    validate();
  };

  refreshPaid(); renderParts();
  amtEl.addEventListener('input', () => { splitMethod === 'equal' ? renderParts() : validate(); });
  grpEl.addEventListener('change', () => {
    groupId = grpEl.value; currentGroup = getGroup(groupId);
    includedIds = new Set(currentGroup.members.map(m => m.id));
    customValues = {}; pctValues = {}; seed(Number(amtEl.value) || 0);
    refreshPaid(); renderParts();
  });
  document.querySelectorAll('[data-split-tab]').forEach(t => t.addEventListener('click', () => {
    splitMethod = t.dataset.splitTab;
    document.querySelectorAll('[data-split-tab]').forEach(x => x.classList.toggle('active', x === t));
    if (splitMethod !== 'equal') seed(Number(amtEl.value) || 0);
    renderParts();
  }));
  document.getElementById('splitEvenlyHelperBtn').addEventListener('click', () => {
    const ids = currentGroup.members.filter(m => includedIds.has(m.id)).map(m => m.id);
    if (!ids.length) return;
    const eq = calculateEqualSplits(Number(amtEl.value) || 0, ids);
    ids.forEach(id => customValues[id] = eq[id]);
    const bp = Math.floor(10000 / ids.length) / 100;
    const rm = Math.round((100 - bp * ids.length) * 100) / 100;
    ids.forEach((id, i) => pctValues[id] = Number((bp + (i === 0 ? rm : 0)).toFixed(2)));
    renderParts();
  });
  document.getElementById('saveExpenseBtn').addEventListener('click', () => {
    const title = document.getElementById('expTitle').value.trim();
    const amount = Number(amtEl.value) || 0;
    const date = document.getElementById('expDate').value || localISO();
    const category = document.getElementById('expCategory').value;
    const paidBy = paidEl.value;
    if (!title) { showToast('Enter an expense title.', 'error'); return; }
    const res = validate();
    if (!res.valid) { showToast('Split amounts must balance.', 'error'); return; }
    if (existing) {
      Object.assign(existing, { title, amount: fromCents(toCents(amount)), date, groupId, category, paidBy, splitMethod, splits: res.splits });
      logActivity('expense', groupId, `Updated "${title}" (${formatMoney(existing.amount)})`);
      showToast(`Updated "${title}"`);
    } else {
      const e = { id: uid('e'), groupId, title, amount: fromCents(toCents(amount)), paidBy, date, category, splitMethod, splits: res.splits };
      state.expenses.unshift(e);
      logActivity('expense', groupId, `${getMemberName(currentGroup, paidBy)} added "${title}" (${formatMoney(e.amount)})`);
      showToast(`Added "${title}"`);
    }
    const btnEl = document.getElementById('saveExpenseBtn');
    saveState();
    window.SplittyMotion?.burstParticles(btnEl);
    if (groupId && simplifyGroupSettlements(groupId).length > 0) {
      window.SplittyMotion?.markGroupSettledState(groupId, false);
    }
    closeModal(); playTone('success'); render();
  });
}

function openSettlementModal(groupId, settlement) {
  const g = getGroup(groupId);
  if (!g) return;
  const live = simplifyGroupSettlements(g.id).find(s => s.from === settlement.from && s.to === settlement.to);
  if (!live) { showToast('This balance is already settled.', 'info'); render(); return; }
  const maxCents = toCents(live.amount);
  const fromN = getMemberName(g, live.from), toN = getMemberName(g, live.to);
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Record Settlement</h3><button class="btn btn-icon btn-ghost" data-close-modal aria-label="Close"><i data-lucide="x"></i></button></div>
    <p style="margin:0;color:var(--text-secondary);font-size:13.5px;">Record that <strong style="color:var(--text-primary);">${escapeHtml(fromN)}</strong> paid <strong style="color:var(--text-primary);">${escapeHtml(toN)}</strong> in <strong>${escapeHtml(g.name)}</strong>. Outstanding: <strong style="color:var(--lime);">${formatMoney(live.amount)}</strong>.</p>
    <div class="form-row-2">
      <div class="form-group"><label class="form-label" for="settleAmt">Amount (${getCurrency().symbol})</label><input type="number" step="0.01" min="0.01" max="${fromCents(maxCents)}" class="input" id="settleAmt" value="${fromCents(maxCents)}" /></div>
      <div class="form-group"><label class="form-label" for="settleDate">Date</label><input type="date" class="input" id="settleDate" value="${localISO()}" /></div>
    </div>
    <div class="form-error" id="settleErr" role="alert"></div>
    <div class="form-note">Direction is locked (${escapeHtml(fromN)} → ${escapeHtml(toN)}). Partial settlements are allowed. No real money is transferred.</div>
    <div class="modal-footer"><button class="btn" data-close-modal>Cancel</button><button class="btn btn-lime" id="confirmSettleBtn"><i data-lucide="check"></i>Confirm Settlement</button></div>
  `, 'modal-sm');
  const amtInput = document.getElementById('settleAmt');
  const errEl = document.getElementById('settleErr');
  const confirmBtn = document.getElementById('confirmSettleBtn');
  const checkAmt = () => {
    const parsed = parseStrictCents(amtInput.value);
    if (!parsed.ok || parsed.cents <= 0) { errEl.textContent = 'Enter a positive amount.'; confirmBtn.disabled = true; return null; }
    if (parsed.cents > maxCents) { errEl.textContent = `Cannot exceed outstanding balance (${formatMoney(fromCents(maxCents))}).`; confirmBtn.disabled = true; return null; }
    errEl.textContent = parsed.cents < maxCents ? `Partial settlement — ${formatMoney(fromCents(maxCents - parsed.cents))} will remain.` : '';
    confirmBtn.disabled = false; return parsed.cents;
  };
  amtInput.addEventListener('input', checkAmt); checkAmt();
  confirmBtn.addEventListener('click', () => {
    const latest = simplifyGroupSettlements(g.id).find(s => s.from === live.from && s.to === live.to);
    const parsed = checkAmt();
    if (!latest || !parsed || parsed > toCents(latest.amount)) { showToast('Outstanding balance changed. Try again.', 'error'); closeModal(); render(); return; }
    const isPartial = parsed < toCents(latest.amount);
    const date = document.getElementById('settleDate').value || localISO();
    const rec = { id: uid('s'), groupId: g.id, from: live.from, to: live.to, amount: fromCents(parsed), date, partial: isPartial };
    state.settlements.unshift(rec);
    logActivity('settlement', g.id, `${fromN} paid ${formatMoney(rec.amount)} to ${toN}${isPartial ? ' (partial)' : ''}`);
    saveState();
    window.SplittyMotion?.burstParticles(confirmBtn, { palette: ['#34D399', '#6EE7B7', '#FFFFFF'] });
    closeModal(); playTone('success');
    if (simplifyGroupSettlements(g.id).length === 0) {
      window.SplittyMotion?.markGroupSettledState(g.id, true, g.name);
    } else {
      showToast(isPartial ? `Recorded partial settlement (${formatMoney(rec.amount)})` : `Settled ${formatMoney(rec.amount)}`);
    }
    render();
  });
}

function openPromptModal({ title, label, placeholder = '', initialValue = '', onSubmit }) {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">${escapeHtml(title)}</h3><button class="btn btn-icon btn-ghost" data-close-modal><i data-lucide="x"></i></button></div>
    <div class="form-group"><label class="form-label" for="promptInput">${escapeHtml(label)}</label><input type="text" class="input" id="promptInput" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(initialValue)}" /></div>
    <div class="modal-footer"><button class="btn" data-close-modal>Cancel</button><button class="btn btn-primary" id="promptSaveBtn">Save</button></div>
  `, 'modal-sm');
  const inp = document.getElementById('promptInput');
  inp.focus();
  const go = () => { const v = inp.value.trim(); if (!v) return; closeModal(); onSubmit(v); };
  document.getElementById('promptSaveBtn').addEventListener('click', go);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
}

// ===== EVENT BINDING =====
function bindViewEvents() {
  document.querySelectorAll('[data-open-group]').forEach(el => el.addEventListener('click', () => navigate('group-detail', el.dataset.openGroup)));
  document.querySelectorAll('#mainContent [data-nav]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.nav)));
  document.getElementById('createGroupBtn')?.addEventListener('click', () => openGroupModal());
  document.getElementById('emptyCreateGrpBtn')?.addEventListener('click', () => openGroupModal());
  document.getElementById('addExpenseBtn')?.addEventListener('click', () => openExpenseModal());
  document.getElementById('emptyAddExpBtn')?.addEventListener('click', () => openExpenseModal());
  document.getElementById('addGroupExpenseBtn')?.addEventListener('click', () => openExpenseModal({ presetGroupId: ui.activeGroupId }));
  document.getElementById('emptyGroupAddExp')?.addEventListener('click', () => openExpenseModal({ presetGroupId: ui.activeGroupId }));
  document.getElementById('editGroupBtn')?.addEventListener('click', () => openGroupModal(ui.activeGroupId));

  document.getElementById('deleteGroupBtn')?.addEventListener('click', () => {
    const g = getGroup(ui.activeGroupId); if (!g) return;
    confirmDialog({
      title: `Delete "${g.name}"?`,
      message: `Removes the group and its ${state.expenses.filter(e => e.groupId === g.id).length} expenses locally.`,
      onConfirm: () => {
        state.groups = state.groups.filter(x => x.id !== g.id);
        state.expenses = state.expenses.filter(e => e.groupId !== g.id);
        state.settlements = state.settlements.filter(s => s.groupId !== g.id);
        state.activity = state.activity.filter(a => a.groupId !== g.id);
        saveState(); playTone('delete'); showToast(`Deleted "${g.name}"`, 'info'); navigate('groups');
      }
    });
  });

  document.getElementById('quickAddMemberBtn')?.addEventListener('click', () => {
    const g = getGroup(ui.activeGroupId); if (!g) return;
    openPromptModal({ title: 'Add Member', label: 'Name', placeholder: 'e.g., Ananya', onSubmit: name => {
      if (g.members.some(m => (m.isMe ? state.profile.shortName : m.name).trim().toLowerCase() === name.toLowerCase())) {
        showToast(`"${name}" is already in ${g.name}.`, 'error'); return;
      }
      g.members.push({ id: uid('p'), name }); saveState(); playTone('success'); showToast(`Added ${name}`); render();
    } });
  });
  document.querySelectorAll('[data-photo-member]').forEach(btn => btn.addEventListener('click', () => {
    const m = getGroup(ui.activeGroupId)?.members.find(x => x.id === btn.dataset.photoMember); if (!m) return;
    pickPhoto(url => { m.photo = url; saveState(); render(); });
  }));
  document.getElementById('photoBtn')?.addEventListener('click', () => pickPhoto(url => { state.profile.photo = url; saveState(); render(); }));
  document.getElementById('photoRemoveBtn')?.addEventListener('click', () => { delete state.profile.photo; saveState(); render(); });
  document.querySelectorAll('[data-rename-member]').forEach(btn => btn.addEventListener('click', () => {
    const g = getGroup(ui.activeGroupId); const m = g?.members.find(x => x.id === btn.dataset.renameMember); if (!m) return;
    openPromptModal({ title: 'Rename Member', label: 'New name', initialValue: m.name, onSubmit: name => {
      const cleaned = name.trim();
      if (!cleaned) return;
      if (g.members.some(x => x.id !== m.id && x.name.trim().toLowerCase() === cleaned.toLowerCase())) {
        showToast(`"${cleaned}" already exists in this group.`, 'error');
        return;
      }
      m.name = cleaned; saveState(); showToast('Renamed'); render();
    } });
  }));
  document.querySelectorAll('[data-remove-member]').forEach(btn => btn.addEventListener('click', () => {
    const g = getGroup(ui.activeGroupId); const m = g?.members.find(x => x.id === btn.dataset.removeMember); if (!m) return;
    const deps = memberDepsCount(g.id, m.id); if (deps.total > 0) { showToast(`${m.name} is linked to ${deps.expenses} expense(s) and ${deps.settlements} settlement(s). Remove those first to preserve history.`, 'error'); return; }
    confirmDialog({ title: `Remove ${m.name}?`, message: `Remove ${m.name} from ${g.name}? `, onConfirm: () => { g.members = g.members.filter(x => x.id !== m.id); saveState(); playTone('delete'); showToast(`Removed ${m.name}`, 'info'); render(); } });
  }));

  document.querySelectorAll('[data-dup-expense]').forEach(btn => btn.addEventListener('click', e => { e.stopPropagation(); openExpenseModal({ duplicateExpenseId: btn.dataset.dupExpense }); }));
  document.querySelectorAll('[data-edit-expense]').forEach(btn => btn.addEventListener('click', e => { e.stopPropagation(); openExpenseModal({ editExpenseId: btn.dataset.editExpense }); }));
  document.querySelectorAll('[data-settle-flow-gid]').forEach(btn => btn.addEventListener('click', () => {
    const gid = btn.dataset.settleFlowGid;
    const from = btn.dataset.settleFlowFrom;
    const to = btn.dataset.settleFlowTo;
    const live = simplifyGroupSettlements(gid).find(t => t.from === from && t.to === to);
    if (live) openSettlementModal(gid, live);
  }));
  document.querySelectorAll('[data-copy-settle-idx]').forEach(btn => btn.addEventListener('click', () => {
    const g = getGroup(btn.dataset.copySettleGroup);
    const st = g && simplifyGroupSettlements(g.id)[Number(btn.dataset.copySettleIdx)];
    if (!st) return;
    const msg = settlementMessage(g, st);
    if (navigator.share) {
      navigator.share({ title: `Splitty — ${g.name}`, text: msg }).catch(() => copyTextSafe(msg).then(() => showToast('Settlement message copied')));
    } else {
      copyTextSafe(msg).then(() => { playTone('tap'); showToast('Settlement message copied'); });
    }
  }));
  document.querySelectorAll('[data-reverse-settlement]').forEach(btn => btn.addEventListener('click', () => {
    const rec = state.settlements.find(x => x.id === btn.dataset.reverseSettlement);
    if (!rec) return;
    const g = getGroup(rec.groupId);
    const fromN = g ? getMemberName(g, rec.from) : 'Member';
    const toN = g ? getMemberName(g, rec.to) : 'Member';
    confirmDialog({
      title: 'Reverse settlement?',
      message: `Undo ${fromN} → ${toN} (${formatMoney(rec.amount)})? Balances will immediately recalculate.`,
      confirmText: 'Reverse',
      onConfirm: () => {
        state.settlements = state.settlements.filter(x => x.id !== rec.id);
        logActivity('settlement', rec.groupId, `Reversed ${formatMoney(rec.amount)} settlement (${fromN} → ${toN})`);
        saveState(); playTone('delete'); showToast('Settlement reversed', 'info'); render();
      }
    });
  }));
  document.getElementById('exportExpensesCsvBtn')?.addEventListener('click', () => {
    const rows = state.expenses.map(e => { const g = getGroup(e.groupId); return [e.date, g?.name || '', e.title, CATEGORIES[e.category]?.label || e.category, g ? getMemberName(g, e.paidBy) : '', e.amount, e.splitMethod || 'equal']; });
    downloadCsv(`splitty-expenses-${localISO()}.csv`, ['Date', 'Group', 'Title', 'Category', 'Paid By', 'Amount', 'Split Method'], rows);
    playTone('success'); showToast('Exported expenses CSV');
  });
  document.getElementById('exportGroupCsvBtn')?.addEventListener('click', () => {
    const g = getGroup(ui.activeGroupId); if (!g) return;
    const rows = state.expenses.filter(e => e.groupId === g.id).map(e => [e.date, e.title, CATEGORIES[e.category]?.label || e.category, getMemberName(g, e.paidBy), e.amount, e.splitMethod || 'equal']);
    downloadCsv(`splitty-${g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${localISO()}.csv`, ['Date', 'Title', 'Category', 'Paid By', 'Amount', 'Split Method'], rows);
    playTone('success'); showToast('Exported group CSV');
  });
  document.getElementById('exportSettlementsCsvBtn')?.addEventListener('click', () => {
    const rows = state.settlements.map(s => { const g = getGroup(s.groupId); return [s.date, g?.name || '', g ? getMemberName(g, s.from) : '', g ? getMemberName(g, s.to) : '', s.amount, s.partial ? 'Partial' : 'Full']; });
    downloadCsv(`splitty-settlements-${localISO()}.csv`, ['Date', 'Group', 'From', 'To', 'Amount', 'Type'], rows);
    playTone('success'); showToast('Exported settlements CSV');
  });
  document.querySelectorAll('[data-delete-expense]').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const exp = state.expenses.find(x => x.id === btn.dataset.deleteExpense); if (!exp) return;
    confirmDialog({ title: 'Delete expense?', message: `Remove "${exp.title}" (${formatMoney(exp.amount)})?`, onConfirm: () => { state.expenses = state.expenses.filter(x => x.id !== exp.id); saveState(); playTone('delete'); showToast('Expense deleted', 'info'); render(); } });
  }));
  document.querySelectorAll('[data-settle-idx]').forEach(btn => btn.addEventListener('click', () => {
    const s = simplifyGroupSettlements(btn.dataset.settleGroup)[Number(btn.dataset.settleIdx)];
    if (s) openSettlementModal(btn.dataset.settleGroup, s);
  }));
  document.querySelectorAll('[data-chart-range]').forEach(btn => btn.addEventListener('click', () => {
    ui.chartRange = btn.dataset.chartRange;
    document.querySelectorAll('[data-chart-range]').forEach(b => b.classList.toggle('active', b === btn));
    if (spendingChart) spendingChart.destroy(); renderSpendingChart();
  }));
  document.querySelectorAll('[data-bal-tab]').forEach(btn => btn.addEventListener('click', () => { ui.balancesTab = btn.dataset.balTab; render(); }));

  const searchEl = document.getElementById('expenseSearchInput');
  if (searchEl) searchEl.addEventListener('input', () => {
    ui.expenseSearch = searchEl.value; const pos = searchEl.selectionStart; render();
    const next = document.getElementById('expenseSearchInput'); if (next) { next.focus(); next.setSelectionRange(pos, pos); }
  });
  document.getElementById('expenseGroupFilter')?.addEventListener('change', e => { ui.expenseGroupFilter = e.target.value; render(); });
  document.getElementById('expenseCategoryFilter')?.addEventListener('change', e => { ui.expenseCategoryFilter = e.target.value; render(); });
  document.getElementById('expenseDateFilter')?.addEventListener('change', e => { ui.expenseDateFilter = e.target.value; render(); });
  document.getElementById('expenseSortSelect')?.addEventListener('change', e => { ui.expenseSort = e.target.value; render(); });
  document.getElementById('clearFiltersBtn')?.addEventListener('click', () => { ui.expenseSearch = ''; ui.expenseGroupFilter = 'all'; ui.expenseCategoryFilter = 'all'; ui.expenseDateFilter = 'all'; render(); });

  document.getElementById('saveProfileBtn')?.addEventListener('click', () => {
    const v = document.getElementById('profileNameInput').value.trim(); if (!v) return;
    state.profile.name = v; state.profile.shortName = v.split(/\s+/)[0];
    saveState(); playTone('success'); showToast('Profile saved'); render();
  });
  document.getElementById('currencySelect')?.addEventListener('change', e => { state.settings.currency = e.target.value; saveState(); playTone('tap'); showToast(`Currency: ${e.target.value}`); render(); });
  document.getElementById('themeSelect')?.addEventListener('change', e => { state.settings.theme = e.target.value; saveState(); render(); });
  document.getElementById('accentInput')?.addEventListener('change', e => { state.settings.accent = e.target.value; saveState(); render(); });
  document.querySelectorAll('[data-pref]').forEach(el => el.addEventListener('change', () => { state.settings[el.dataset.pref] = el.checked; saveState(); }));
  window.cloud?.bind();
  document.getElementById('toggleCompact')?.addEventListener('change', e => { state.settings.compactRows = e.target.checked; saveState(); applyPreferences(); });
  document.getElementById('toggleSound')?.addEventListener('change', e => { state.settings.soundEnabled = e.target.checked; saveState(); if (e.target.checked) playTone('tap'); });
  document.getElementById('toggleAnim')?.addEventListener('change', e => { state.settings.animationsEnabled = e.target.checked; saveState(); applyPreferences(); });

  document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `splitty-backup-${localISO()}.json`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); playTone('success'); showToast('Backup exported');
  });
  document.getElementById('importJsonBtn')?.addEventListener('click', () => document.getElementById('importFileInput').click());
  document.getElementById('loadDemoBtn')?.addEventListener('click', () => confirmDialog({
    title: 'Load sample data?', message: 'Replaces your current data with sample groups.', confirmText: 'Load', danger: false,
    onConfirm: () => { const ks = { ...state.settings }; const photo = state.profile.photo; state = createDemoState(state.profile.name, state.settings.currency); state.profile.photo = photo; state.settings = ks; saveState(); playTone('success'); showToast('Sample data loaded'); navigate('overview'); }
  }));
  document.getElementById('clearDataBtn')?.addEventListener('click', () => confirmDialog({
    title: 'Clear all data?', message: 'Permanently erases all groups, expenses and settlements from your account and this browser.', confirmText: 'Clear Everything',
    onConfirm: () => { const ks = { ...state.settings }; const photo = state.profile.photo; state = createEmptyState(state.profile.name, state.settings.currency); state.profile.photo = photo; state.settings = ks; saveState(); playTone('delete'); showToast('Data cleared', 'info'); navigate('overview'); }
  }));
}

// ===== BOOTSTRAP =====
document.querySelectorAll('[data-nav]').forEach(el => el.addEventListener('click', () => navigate(el.dataset.nav)));
document.getElementById('collapseSidebarBtn').addEventListener('click', () => {
  state.settings.sidebarCollapsed = !state.settings.sidebarCollapsed;
  saveState(); applyPreferences();
  if (window.lucide) lucide.createIcons({ nodes: [document.getElementById('sidebar')] });
  setTimeout(() => { if (spendingChart) spendingChart.resize(); }, 250);
});
document.getElementById('mobAddExpenseBtn').addEventListener('click', () => openExpenseModal());
document.getElementById('modalBackdrop').addEventListener('click', e => {
  if (e.target.id === 'modalBackdrop' || e.target.closest('[data-close-modal]')) closeModal();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
document.getElementById('importFileInput').addEventListener('change', e => {
  const f = e.target.files?.[0]; if (!f) return;
  const r = new FileReader();
  r.onload = ev => {
    try {
      const parsed = JSON.parse(String(ev.target.result));
      const check = validateImportedBackup(parsed);
      if (!check.ok) { showToast(check.error, 'error'); return; }
      confirmDialog({
        title: 'Replace existing data?',
        message: `Import ${check.state.groups.length} groups, ${check.state.expenses.length} expenses, and ${check.state.settlements.length} settlements? Your current local data will be replaced.`,
        confirmText: 'Import Backup',
        danger: false,
        onConfirm: () => {
          state = check.state;
          saveState(); playTone('success'); showToast('Backup imported'); navigate('overview');
        }
      });
    } catch { showToast('Invalid JSON file. Please choose a valid Splitty backup.', 'error'); }
  };
  r.readAsText(f); e.target.value = '';
});

// Keyboard accessibility for clickable cards & modal Tab focus trapping.
document.addEventListener('keydown', e => {
  const modal = document.getElementById('modalBackdrop');
  if (e.key === 'Tab' && modal?.classList.contains('open')) {
    const focusables = [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    if (focusables.length) {
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][tabindex="0"]')) {
    e.preventDefault(); e.target.click();
  }
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());
render();
