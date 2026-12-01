/* 今晚吃什么 —— 界面层 */
(function () {
  const C = window.Core, DISH = C.DISH, ING = C.ING;
  const LS = 'dinner.v1';
  const KIND = { meat: '荤', half: '半荤', veg: '素', onepot: '面饭' };
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const p2 = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const num = n => Math.round(n * 10) / 10;
  const unitTxt = v => String(Math.round(v * 10) / 10);
  const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------------- 状态 ---------------- */
  function seedInventory() {
    const d = (n) => C.addD(today(), n);
    return [
      { key: 'brown_rice', g: 5000, exp: d(180) }, { key: 'garlic', g: 250, exp: d(45) },
      { key: 'ginger', g: 200, exp: d(25) }, { key: 'scallion', g: 300, exp: d(12) },
      { key: 'egg', g: 1650, exp: d(21) }, { key: 'wood_ear', g: 80, exp: d(300) },
      { key: 'flour', g: 1000, exp: d(200) }
    ].map(x => ({ id: uid(), ...x }));
  }
  const DEF = () => ({
    v: 5, tab: 'week', weekStart: C.mondayOf(today()), day0: today(),
    plans: {}, history: {}, inventory: seedInventory(), pantry: {}, custom: [], archived: [], customIng: [],
    profiles: [{ id: 'p1', name: '我', portion: 1 }],
    settings: {
      weekdayMax: 40, weekendMax: 60, riceGrams: 130, spicyNights: 3,
      meatPerWeek: 3, staple: 'brown', eatersDefault: 1, autoExec: 'auto', shopLead: 9
    },
    skuOverride: {}, checked: {}, batch: 0, seen: false, priceFactor: 1, paid: {}, ordered: {},
    eatersByDate: {}, dropped: {}, buyEdits: {}, buyDate: {}, addOn: {}
  });
  let S;
  try { S = JSON.parse(localStorage.getItem(LS)) || DEF(); } catch (e) { S = DEF(); }
  Object.keys(DEF()).forEach(k => { if (S[k] === undefined) S[k] = DEF()[k]; });
  Object.keys(DEF().settings).forEach(k => { if (S.settings[k] === undefined) S.settings[k] = DEF().settings[k]; });
  /* 构建号：读 version.txt，让"手机上到底是哪一版"一眼能看出来 */
  let BUILD = '';
  /* 版本号只改这一处；构建号由 version.txt 带进来 */
  const APP_VER = 'v1.5';
  try {
    if (typeof fetch === 'function') {
      fetch('version.txt?t=' + Date.now()).then(r => (r && r.ok ? r.text() : '')).then(t => {
        const v = (t || '').trim();
        /* 只认 6 位以上的纯数字构建号，免得把 404 页面当成版本号 */
        if (/^\d{6,}$/.test(v)) {
          BUILD = v;
          if (S.tab === 'set') viewSet();
        }
      }).catch(() => {});
    }
  } catch (e) {}

  /* 老版本迁移 */
  if (!S.v || S.v < 2) {
    if (S.settings.weekendMax > 60) S.settings.weekendMax = 60;   // 120 太松，会把大菜排到周末
    S.v = 2;
  }
  if (!S.v || S.v < 3) {
    /* v2 存的是"每顿几碗"，改成克：一碗糙米按 48g、白米按 50g 生米算 */
    const st = C.STAPLE[S.settings.staple] ? S.settings.staple : 'brown';
    if (S.settings.riceGrams == null) {
      S.settings.riceGrams = Math.round((S.settings.ricePerMeal == null ? 2 : S.settings.ricePerMeal) * C.STAPLE[st].rawPerBowl);
    }
    delete S.settings.ricePerMeal;
    S.v = 3;
  }
  if (!S.v || S.v < 4) {
    /* v4：历史改成"过一天拍一张快照"，不再拿当前计划回算。
       老计划的 created 一律记成今天 —— 之前的日子本来就没按那个计划吃过。 */
    S.history = S.history || {};
    Object.values(S.plans || {}).forEach(p => { if (p && !p.created) p.created = today(); });
    S.v = 4;
  }
  if (!S.v || S.v < 5) {
    /* v5：哪天几个人吃改成"按日期记"，这样重排也不会丢；老的 m.eaters 收进 eatersByDate */
    S.eatersByDate = S.eatersByDate || {};
    Object.values(S.plans || {}).forEach(p => {
      (p.days || []).forEach(m => {
        if (m && m.eaters && m.eaters.length && !S.eatersByDate[m.date]) S.eatersByDate[m.date] = m.eaters.slice();
      });
    });
    S.v = 5;
  }
  C.hydrateCustom(S);   // 用户自己收进菜谱的菜要能被排期和采购认出来
  /* 日程页以"今天"为顶，每次打开都重新对齐到本周一，跨周不用手动翻 */
  S.weekStart = C.mondayOf(today());
  /* 库存记录补唯一 id：以前按下标删，列表按到期日排序后会删错行 */
  S.archived = S.archived || [];
  (S.inventory || []).forEach(x => { if (!x.id) x.id = uid(); });
  /* 自定义食材：买了菜谱里没有的东西（藕、秋葵、某个牌子的酸奶），也要能进库存 */
  const ING_CATS = ['肉禽蛋', '水产', '蔬菜', '菌菇', '豆制品', '水果', '主食', '乳品', '调料', '其他'];
  function hydrateIng() {
    (S.customIng || []).forEach(it => { if (it && it.key && !C.ING[it.key]) C.ING[it.key] = it; });
  }
  hydrateIng();
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { toast('存储失败：空间不足'); } };

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
  }
  const plan = ws => S.plans[ws];
  const mealAt = (ws, date) => { const p = plan(ws); return p && p.days.find(m => m.date === date); };

  /* ---------------- 顶部 ---------------- */
  const TITLES = { week: '今晚吃什么', shop: '采购清单', lib: '菜谱库', inv: '食品库存', set: '设置' };
  function renderTop() {
    const ws = S.weekStart, we = C.addD(ws, 6);
    $('#title').textContent = TITLES[S.tab] || '今晚吃什么';
    const wk = `${ws.slice(5).replace('-', '.')} – ${we.slice(5).replace('-', '.')}`;
    let s = (S.tab === 'week' || S.tab === 'shop') ? wk : '';
    if (S.tab === 'week') {
      const m = mealForDate(today());
      const d = m && m.dishes && m.dishes[0] ? DISH[m.dishes[0]] : null;
      s = d ? `今天吃 ${d.name}${m.status === 'out' ? '（外食）' : ''}` : (m && m.status === 'out' ? '今天外食' : '今天还没定');
      const n = (S.plans[ws] || { days: [] }).days.filter(x => x.status === 'cook' && x.dishes.length).length;
      s += ` · 这周已排 ${n} 顿`;
    }
    if (S.tab === 'shop') {
      const sh = C.shopping(ws, S);
      const t = sh.batches.reduce((a, b) => a + b.pay, 0);
      if (sh.batches.length) s += ` · 预计 ${C.yuan(t)}`;
    }
    if (S.tab === 'lib') s = `${Object.keys(DISH).length} 道家常菜`;
    if (S.tab === 'inv') s = S.inventory.length ? `${S.inventory.length} 样在库` : '还没有记录';
    $('#subtitle').textContent = s;
    const nav = S.tab === 'shop';                       // 日程页是连续滚动，不再左右翻页
    $('#btnPrev').style.display = $('#btnNext').style.display = nav ? '' : 'none';
    document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  }

  /* ---------------- 本周 ---------------- */
  function freshBadge(m) {
    const age = m.age || 0;
    if (m.status !== 'cook') return '';
    /* 食材全在库存里的时候，"到货第 N 天"没有意义（你并不需要这单买东西） */
    if (C.mealInStock(S, m)) return '<span class="badge ok">库存够</span>';
    if (age === 0) return '<span class="badge">刚送到</span>';
    if (age <= 1) return '';
    return `<span class="badge warn">到货第 ${age + 1} 天</span>`;
  }
  function mealCard(m) {
    const ds = (m.dishes || []).map(id => DISH[id]).filter(Boolean);
    const d = ds[0] || null;
    const [y, mo, da] = m.date.split('-');
    const isToday = m.date === today();
    let inner;
    if (m.status === 'out') {
      inner = `<div class="dish-line"><span class="dish-name" style="color:#9a8d84">外食 🍽</span></div>
        <div class="dish-meta">这顿不做饭，食材会剩下来</div>`;
    } else if (!d) {
      inner = `<div class="empty-day">还没安排 · 点一下选菜</div>`;
    } else {
      const meta = [];
      const st = C.stapleOf(S, m);
      const sc = C.mealScale(S, m);
      meta.push(`${C.mealKcal(S, m)} kcal`);
      meta.push(`${Math.max(...ds.map(x => x.min))} 分钟`);
      meta.push(KIND[d.kind]);
      if (m.rice) meta.push(sc > 1 ? `${st.name} ${m.rice} 碗/人` : `${st.name} ${m.rice} 碗`);
      if (ds.length > 1) meta.push(`${ds.length} 道菜`);
      if (ds.some(x => x.spice >= 2)) meta.push('辣');
      inner = `<div class="dish-line"><span class="dish-name">${ds.map(x => esc(x.name)).join(' ＋ ')}</span>
          ${ds.some(x => x.spice >= 2) ? '<span class="badge spicy">辣</span>' : ''}
        </div><div class="dish-meta">${meta.join(' · ')}</div>`;
    }
    return `<div class="card day-card" data-act="meal" data-arg="${m.date}">
      <div class="day-head">
        <span class="day-name">${C.WEEK_CN[C.dow(m.date)]}</span>
        <span class="day-date">${mo}.${da}</span>
        ${isToday ? '<span class="badge">今天</span>' : ''}
        <span class="sp"></span>${m.done ? '<span class="badge ok">✓ 已做</span>' : ''}${freshBadge(m)}${m.locked ? '<span class="badge">🔒 锁定</span>' : ''}      </div>${inner}</div>`;
  }
  /* 任意一天的那顿（跨周自动找） */
  function mealForDate(date) {
    const p = plan(C.mondayOf(date));
    return p ? p.days.find(m => m.date === date) || null : null;
  }
  /* 往后补排：把"今天起 14 天"跨到的每一周都排上（最多 3 周）；已经过去的周不补 */
  function ensureAhead() {
    let changed = false;
    const cur = C.mondayOf(today());
    const last = C.mondayOf(C.addD(today(), 13));   // 14 天窗口的最后一格
    for (let ws = cur; ws <= last; ws = C.addD(ws, 7)) {
      if (!S.plans[ws]) { S.plans[ws] = applyEaters(C.generate(ws, S)); changed = true; }
    }
    if (changed) save();
  }
  /* 生成/重排之后，把"哪天几个人吃"的设定重新贴回去（要不一重排就丢了） */
  function applyEaters(plan) {
    if (!plan || !plan.days) return plan;
    plan.days.forEach(m => {
      const ids = (S.eatersByDate || {})[m.date];
      if (ids && ids.length) m.eaters = ids.slice();
      else if (m.eaters && !((S.eatersByDate || {})[m.date])) delete m.eaters;
    });
    return plan;
  }
  /* 自动执行：过了的日子按计划算已经吃过/已经买过，库存自己滚起来，不用每天点 */
  function syncAuto() {
    if ((S.settings.autoExec || 'auto') !== 'auto') return false;
    const t = today();
    let changed = false;
    const buys = {};
    const sh = C.shopping(S.weekStart, S);
    const hour = new Date().getHours();
    const shopHour = S.settings.shopHour == null ? 18 : +S.settings.shopHour;
    (sh.batches || []).forEach(b => {
      /* 今天的单要等到傍晚（默认 18 点后）才算买过，白天还留给你自己下单/改 */
      const due = b.deliver < t || (b.deliver === t && hour >= shopHour);
      if (b.items.length && due && !(S.ordered || {})[b.deliver]) buys[b.deliver] = b;
    });
    const dates = {};
    Object.keys(buys).forEach(d => { dates[d] = 1; });
    Object.keys(S.plans || {}).forEach(ws => (S.plans[ws].days || []).forEach(m => {
      if (m.date < t && m.status === 'cook' && (m.dishes || []).length && !m.done) dates[m.date] = 1;
    }));
    Object.keys(dates).sort().forEach(d => {
      const b = buys[d];
      if (b) {
        const added = [];
        b.items.forEach(x => { const g = x.packs * x.specG; C.addInv(S, x.key, g); added.push({ key: x.key, g }); });
        S.ordered = S.ordered || {};
        S.ordered[d] = { at: d, total: b.pay, added, auto: true };
        changed = true;
      }
      const m = mealForDate(d);
      if (m && m.date < t && m.status === 'cook' && (m.dishes || []).length && !m.done) {
        const r = C.consumeInv(S, C.mealNeeds(S, m));
        m.done = true; m.deducted = r.used;
        changed = true;
      }
    });
    return changed;
  }

  /* 历史快照：过一天就拍一张，之后重排菜单不会改动它 */
  function syncHistory() {
    const t = today();
    S.history = S.history || {};
    let changed = false;
    Object.keys(S.plans || {}).forEach(ws => {
      const p = S.plans[ws];
      if (!p || !p.days) return;
      const from = p.created || t;          // 计划没建立之前的日子不算"吃过"
      p.days.forEach(m => {
        if (!(m.date < t && m.date >= from)) return;
        const d = m.dishes && m.dishes[0] ? DISH[m.dishes[0]] : null;
        const out = m.status === 'out';
        if (!d && !out) return;
        const old = S.history[m.date];
        if (!old) { S.history[m.date] = { name: d ? d.name : '外食', kcal: d ? C.mealKcal(S, m) : 0, out, done: !!m.done }; changed = true; }
        else if (m.done && !old.done) { old.done = true; changed = true; }
      });
    });
    return changed;
  }
  /* 过去 N 天：只读历史快照，不再从当前计划回算 */
  function pastStats(n) {
    const out = { days: [], kcal: 0, done: 0, spend: 0, shopN: 0 };
    const t = today();
    Object.keys(S.history || {}).forEach(date => {
      const gap = C.dspan(date, t);
      if (gap <= 0 || gap > n) return;
      const x = S.history[date] || {};
      out.days.push({ date, name: x.name || '', kcal: x.kcal || 0, done: !!x.done, out: !!x.out });
      out.kcal += x.kcal || 0;
      if (x.done) out.done++;
    });
    out.days.sort((a, b) => (a.date < b.date ? 1 : -1));
    Object.keys(S.ordered || {}).forEach(k => {
      const gap = C.dspan(k, t);
      if (gap > 0 && gap <= n + 6) { out.spend += (S.ordered[k].total || 0); out.shopN++; }
    });
    return out;
  }
  let histOpen = false;
  function viewWeek() {
    ensureAhead();                        // 今天起 14 天跨到的周都排上，滚动就是连续的
    const days = [];
    for (let i = 0; i < 14; i++) days.push(C.addD(today(), i));
    const hist = pastStats(14);
    const cook = days.map(d => mealForDate(d)).filter(m => m && m.status === 'cook' && m.dishes.length);
    const cost = cook.reduce((a, m) => { const d = DISH[m.dishes[0]]; return a + (d ? C.dishCost(d) : 0); }, 0);
    const histCard = (hist.days.length || hist.spend) ? `
      <div class="card" style="padding:11px 14px" data-act="hist">
        <div class="row"><span class="muted">过去 14 天 · ${hist.days.length} 顿 · ${hist.kcal} kcal${hist.spend ? ` · 买菜 ${C.yuan(hist.spend)}` : ''}</span>
        <span class="sp"></span><span class="muted">${histOpen ? '收起' : '查看'}</span></div>
        ${histOpen ? `<div style="margin-top:6px">${hist.days.map(x => `<div class="row" style="padding:3px 0">
            <span class="muted" style="width:56px">${C.md(x.date)}</span>
            <span style="flex:1">${esc(x.name)}${x.done ? ' <span class="badge ok">✓</span>' : ''}</span>
            <span class="muted">${x.kcal} kcal</span></div>`).join('')}
          ${hist.spend ? `<div class="muted" style="margin-top:6px">这 ${hist.shopN} 次买菜共 ${C.yuan(hist.spend)}（实付）</div>` : ''}</div>` : ''}
      </div>` : '';
    let html = histCard + `
      <div class="card" style="padding:11px 14px">
        <div class="row"><span class="muted">往后 14 天 · ${cook.length} 顿 · 食材约 ${C.yuan(cost)}</span>
        <span class="sp"></span><button class="btn" style="padding:6px 11px;font-size:13px" data-act="regen">重排</button></div>
      </div>`;
    let lastWeek = '';
    /* 到货天数现在是"这天离它所属那一单的送达到底几天"，由波次算出来 */
    const ageMap = {};
    (C.shopping(S.weekStart, S).batches || []).forEach(b => {
      (b.days || []).forEach(d => { ageMap[d] = C.dspan(b.deliver, d); });
    });
    days.forEach(date => {
      const ws = C.mondayOf(date);
      if (ws !== lastWeek) {
        html += `<div class="sec-title">${C.md(ws)} 那一周</div>`;
        lastWeek = ws;
      }
      const m = mealForDate(date) || { date, status: 'empty', dishes: [], rice: 0 };
      if (ageMap[date] != null) m.age = ageMap[date];
      html += mealCard(m);
    });
    html += `<div class="muted center" style="margin:14px 0 6px">点一下改这顿 · <b>左滑锁定</b> · <b>长按解锁</b></div>`;
    $('#view').innerHTML = html;
    bindCardGestures();
  }

  /* 列表上的手势：左滑 = 锁定这顿，长按 = 解锁。做完把紧接着的那次点击吃掉，免得顺带打开抽屉 */
  let gestureAt = 0;
  function setLock(date, on) {
    const m = mealForDate(date); if (!m) return;
    m.locked = on; gestureAt = Date.now(); save(); render();
    toast(on ? '已锁定这顿（重排不会动它）' : '已解锁这顿');
  }
  function bindCardGestures() {
    const cards = document.querySelectorAll ? document.querySelectorAll('.day-card[data-arg]') : [];
    if (!cards || !cards.forEach) return;
    cards.forEach(card => {
      const date = card.dataset.arg;
      let x0 = 0, y0 = 0, moved = false, timer = null;
      const stop = () => { if (timer) { clearTimeout(timer); timer = null; } };
      card.addEventListener('touchstart', e => {
        const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; moved = false;
        stop();
        timer = setTimeout(() => { timer = null; if (!moved) setLock(date, false); }, 560);
      }, { passive: true });
      card.addEventListener('touchmove', e => {
        const t = e.touches[0];
        if (Math.abs(t.clientX - x0) > 10 || Math.abs(t.clientY - y0) > 10) moved = true;
        if (Math.abs(t.clientY - y0) > 16) stop();
      }, { passive: true });
      card.addEventListener('touchend', e => {
        stop();
        const t = e.changedTouches && e.changedTouches[0]; if (!t) return;
        const dx = t.clientX - x0, dy = t.clientY - y0;
        if (dx < -50 && Math.abs(dy) < 40) setLock(date, true);
      }, { passive: true });
      card.addEventListener('touchcancel', stop, { passive: true });
    });
  }

  /* ---------------- 采购 ---------------- */
  let shopBatch = -1;                     // -1 = 自动选"还没下单的那一单"
  const usesOpen = {};                    // 采购行展开「哪道菜用了它」
  /* 默认停在"还没下单的那一单"，别一进来就是一车过去的菜 */
  function firstOpenBatch() {
    const sh = C.shopping(S.weekStart, S);
    const i = sh.batches.findIndex(x => !x.past);
    return i < 0 ? 0 : i;
  }
  function viewShop() {
    const sh = C.shopping(S.weekStart, S);
    if (shopBatch < 0 || shopBatch >= sh.batches.length) shopBatch = firstOpenBatch();
    if (!sh.batches.length) {
      $('#view').innerHTML = `<div class="card" style="text-align:center;padding:22px">
        <div style="margin-bottom:6px">还没有排菜，先排一周</div>
        <button class="btn primary" data-act="goto" data-arg="week">去排菜</button></div>`;
      return;
    }
    const bi = shopBatch;
    const b = sh.batches[bi];
    const past = !!b.past;
    const checked = S.checked[S.weekStart + ':' + bi] || {};
    const pct = Math.min(100, b.total / 39 * 100);
    const items = b.items.map(x => {
      const on = past ? false : checked[x.key];
      const pack = x.rest >= x.specG * 0.45
        ? `<span class="badge warn">整包 ${x.specG}g · 剩 ${x.rest}g</span>` : '';
      const early = x.early ? `<span class="badge ok">提前到这一单</span>` : '';
      const us = x.uses || [];
      const ukey = bi + ':' + x.key;
      const uOpen = !!usesOpen[ukey];
      const uSum = us.map(u => u.name).join('、');
      return `<div class="item">
        <div style="flex:1;min-width:0">
          <div class="nm">${esc(x.name)} ×${x.packs} ${pack}${early}</div>
          <div class="sk">${esc(x.sku)}${x.real ? '' : ' · 估价'} · 这单用 ${x.gross}g${x.carry ? `（上单剩 ${x.carry}g 已抵扣）` : ''}${x.early ? ` · 本来在「${esc(x.early)}」` : ''}${b.swaps && b.swaps[x.key] ? ` · 顶替${esc((C.ING[b.swaps[x.key]] || {}).name || '')}` : ''}</div>
          ${us.length ? `<div class="uses"><span class="link" data-act="uses" data-arg="${ukey}">${uOpen ? '收起' : '用在 ' + us.length + ' 道菜'}</span>
            ${uOpen ? `<div class="use-list">${us.map(u => `<div class="row" style="padding:2px 0"><span>${esc(u.name)}</span><span class="sp"></span><span class="muted">${u.g}g</span></div>`).join('')}</div>`
                    : `<span class="muted" style="margin-left:8px">${esc(uSum.length > 24 ? uSum.slice(0, 24) + '…' : uSum)}</span>`}</div>` : ''}
        </div>
        <div style="text-align:right;flex:0 0 auto">
          <div class="pr">${C.yuan(x.unit * x.packs)}</div>
          ${past ? '' : `<button class="link" data-act="drop" data-arg="${bi}:${x.key}" style="margin-top:6px">不买了</button>`}
        </div></div>`;
    }).join('');
    /* 被"不买了"划掉的行，留着让人能恢复 */
    const dropList = (b.dropped || []).map(x =>
      `<div class="row" style="padding:6px 0"><span class="muted" style="text-decoration:line-through">${esc(x.sku)} ×${x.packs}</span>
        <span class="sp"></span><button class="link" data-act="undrop" data-arg="${bi}:${x.key}">恢复</button></div>`).join('');
    const f = !past && b.gap > 0 && b.items.length ? C.fillers(b).slice(0, 4) : [];
    const fSum = f.reduce((a, x) => a + x.price, 0);
    const fAll = b.total + fSum;
    const fix = f.find(x => x.price >= b.gap);            // 加它就能过 39
    const sumCard = past ? `
      <div class="card sum-card" style="opacity:.8">
        <div class="row">
          <div><div class="muted">${b.note}</div><div class="sum-num">${C.yuan(b.total)}</div></div>
          <span class="sp"></span>
          <div style="text-align:right">${b.ship ? `<span class="badge warn">运费 ¥3</span>` : `<span class="badge">免运费</span>`}
            <div class="muted" style="margin-top:4px">共 ${b.items.reduce((a, x) => a + x.packs, 0)} 件</div></div>
        </div>
        <div class="muted" style="margin-top:6px">这一单的下单日（${C.md(b.deliver)}）已经过去了，下面只是那车菜的参考明细。真要改计划，请改还没下单的那几单。</div>
        <div class="covers">当时吃 ${b.covers.length} 顿：${b.covers.map(c =>
          `<span class="${c.week === 'adj' ? 'adj' : ''}">${C.WEEK_CN[C.dow(c.date)]} ${C.md(c.date)}</span>`).join(' · ')}</div>
      </div>` : b.items.length ? `
      <div class="card sum-card">
        <div class="row">
          <div><div class="muted">${b.note}</div><div class="sum-num">${C.yuan(b.total)}</div></div>
          <span class="sp"></span>
          <div style="text-align:right">${b.ship ? `<span class="badge warn">运费 ¥3</span>` : `<span class="badge">免运费</span>`}
            <div class="muted" style="margin-top:4px">共 ${b.items.reduce((a, x) => a + x.packs, 0)} 件</div></div>
        </div>
        <div class="bar"><i class="${b.total < 39 ? 'low' : ''}" style="width:${pct}%"></i></div>
        <div class="muted">${b.total >= 39 ? '已满 ¥39，免运费'
          : (fix ? `还差 ${C.yuan(39 - b.total)} —— 加 ${esc(fix.name)} ¥${fix.price} 就够（合计 ${C.yuan(b.total + fix.price)}）`
                 : `还差 ${C.yuan(39 - b.total)} 免运费（现在 +¥3）`)}</div>
        <div class="muted" style="margin-top:4px">${b.factor !== 1
          ? `已按实付校准 ×${b.factor.toFixed(2)}（标价合计 ${C.yuan(b.rawTotal)}）`
          : '金额按七鲜标价估算'} · <span class="link" data-act="paid" data-arg="${bi}">回填实付</span></div>
        <div class="covers">这一单吃 ${b.covers.length} 顿：${b.covers.map(c =>
          `<span class="${c.week === 'adj' ? 'adj' : ''}">${C.WEEK_CN[C.dow(c.date)]} ${C.md(c.date)}</span>`).join(' · ')}</div>
        ${b.earlyCount ? `<div class="muted" style="margin-top:4px">其中 ${b.earlyCount} 样是你手动从后面几单<b>提前买</b>的：${b.items.filter(x => x.early).map(x => esc(x.name)).join('、')}（<span class="link" data-act="unearly" data-arg="${bi}">撤销</span>）</div>` : ''}
      </div>` : `
      <div class="card sum-card">
        <div style="font-size:15px;font-weight:600;margin-bottom:4px">这一单不用下单</div>
        <div class="muted">${b.note}。这几顿要用的食材，家里还有或者上一单的整包够用，不用再花钱。</div>
        <div class="covers">本来要吃 ${b.covers.length} 顿：${b.covers.map(c =>
          `<span class="${c.week === 'adj' ? 'adj' : ''}">${C.WEEK_CN[C.dow(c.date)]} ${C.md(c.date)}</span>`).join(' · ')}</div>
      </div>`;
    /* 下单日：自动算的那个，允许手动挪到「今天～第一天要用菜」之间 */
    const firstUse = (b.days && b.days[0]) || b.deliver;
    const dateCard = (!past && b.items.length) ? `
      <div class="card" style="padding:10px 14px;margin-top:8px">
        <div class="row"><span>下单日</span><span class="sp"></span>
          <b>${C.md(b.deliver)}</b>${b.manual ? ' <span class="badge">你改的</span>' : ''}</div>
        <div class="muted" style="margin-top:4px">${b.manual
          ? `自动算的是 ${C.md(b.order)}；这单最晚能拖到 ${C.md(firstUse)}（那天就要用菜了）。`
          : `按保质期自动算的：这单最早 ${C.md(firstUse)} 要用菜，所以安排 ${C.md(b.deliver)} 送到。`}</div>
        <div class="row" style="margin-top:8px">
          <button class="link" data-act="buydate" data-arg="${bi}">改下单日</button>
          ${b.manual ? `<button class="link" data-act="buyreset" data-arg="${bi}" style="margin-left:14px">恢复自动（${C.md(b.order)}）</button>` : ''}
        </div>
      </div>` : '';
    const earlyCard = (!past && b.items.length && b.gap > 0 && (b.earlyCand || []).length) ? `
      <div class="sec-title">还差 ${C.yuan(b.gap)}：也可以从后面几单里提前买</div>
      <div class="card" style="padding:8px 14px">
        ${b.earlyCand.map(x => `<div class="row" style="padding:5px 0"><span>${esc(x.name)}</span>
          <span class="muted" style="margin-left:6px">${esc(x.from)}</span><span class="sp"></span>
          <b>¥${x.price}</b><button class="link" data-act="early" data-arg="${bi}:${x.key}" style="margin-left:12px">提前买</button></div>`).join('')}
        <div class="muted" style="margin-top:6px;border-top:1px dashed var(--line);padding-top:6px">
          默认<b>不会</b>替你提前买。不加也行，就是多花 ¥3 运费。</div>
      </div>` : '';
    /* 一行摘要 + 折叠块：要买的东西永远在第一屏，其余都收进 <details> */
    const fold = (title, body) => body ? `<details class="fold"><summary>${title}</summary><div class="fold-body">${body}</div></details>` : '';
    const nPacks = b.items.reduce((a, x) => a + x.packs, 0);
    const headLine = b.ghost ? '' : `<div class="shop-head">
        <div class="row"><b style="font-size:21px">${C.yuan(b.total)}</b>
          <span class="muted" style="margin-left:8px">${nPacks} 件</span>
          <span class="sp"></span>
          ${b.ship ? '<span class="badge warn">运费 ¥3</span>' : (b.items.length ? '<span class="badge">免运费</span>' : '')}</div>
        <div class="muted" style="margin-top:2px">${!b.items.length ? '这一单不用下单'
          : (b.total >= 39 ? '已满 ¥39' : `还差 ${C.yuan(39 - b.total)} 免运费`)} · 下单日 ${C.md(b.deliver)}${b.manual ? '（你改的）' : ''}</div>
      </div>`;
    const ghostCard = b.ghost ? `<div class="card" style="padding:12px 14px">
        <div class="row"><b>${esc(b.name)} 那单已经记进库存</b><span class="sp"></span>
          <span class="muted">¥${(b.paidTotal || 0).toFixed(2)}</span></div>
        <div class="muted" style="margin-top:4px">按实际买到的 ${(b.added || []).length} 样入库了。现在这天的菜已经不用再买，所以不在这里列出来。</div>
        <div class="row" style="margin-top:10px"><button class="btn block" data-act="buy" data-arg="${bi}">撤销这单（把库存退回去）</button></div>
      </div>` : '';

    /* 用字符串拼，别在模板字符串里再套模板字符串（反引号会把外层提前结束） */
    const fBody = f.length ? '<div style="padding-top:2px">' + f.map(x =>
      '<div class="row" style="padding:5px 0"><span>' + esc(x.name) + '</span>' +
      (x === fix ? ' <span class="badge">加它就够</span>' : '') +
      '<span class="sp"></span><span class="muted">' + esc(x.spec) + '</span>' +
      '<b style="margin-left:8px">¥' + x.price + '</b></div>').join('') +
      '<div class="muted" style="margin-top:6px;border-top:1px dashed var(--line);padding-top:6px">全加 ¥' +
      fSum.toFixed(2) + ' → 合计 ' + C.yuan(fAll) + (fAll >= 39 ? '，免运费' : '，仍差 ' + C.yuan(39 - fAll)) + '</div></div>' : '';
    const earlyBody = (b.earlyCand || []).length ? b.earlyCand.map(x =>
      '<div class="row" style="padding:5px 0"><span>' + esc(x.name) + '</span>' +
      '<span class="muted" style="margin-left:6px">' + esc(x.from) + '</span><span class="sp"></span>' +
      '<b>¥' + x.price + '</b><button class="link" data-act="early" data-arg="' + bi + ':' + x.key +
      '" style="margin-left:12px">提前买</button></div>').join('') +
      '<div class="muted" style="margin-top:6px;border-top:1px dashed var(--line);padding-top:6px">默认<b>不会</b>替你提前买。不加也行，就是多花 ¥3 运费。</div>' : '';
    const flexBody = (b.flex || []).length ? '<div class="muted">这 ' + b.flex.length + ' 样是给「' +
      [...new Set(b.flex.map(x => x.dish))].map(esc).join('、') + '」留的，做的时候冰箱里有什么放什么，所以没算进这单：</div>' +
      b.flex.map(x => '<div class="row" style="padding:3px 0;font-size:13px"><span>' + esc(x.name) +
        '</span><span class="sp"></span><span class="muted">' + x.dish + ' · ' + x.g + 'g</span></div>').join('') : '';
    const optBody = b.opt.map(x => '<div class="row" style="padding:4px 0"><span class="muted">' + esc(x.name) +
      '</span><span class="sp"></span><span class="muted">' + x.g + 'g</span></div>').join('');
    const haveBody = b.have.map(h => '<div class="row" style="padding:4px 0;font-size:13px"><span>' + esc(h.name) +
      '</span><span class="sp"></span><span class="muted">' + h.note + (h.g ? ' · ' + h.g + 'g' : '') + '</span></div>').join('') || '<span class="muted">—</span>';
    const restockBody = '<div class="row"><span>' + b.restock.map(r => esc(r.name)).join('、') + '</span></div>' +
      '<div class="muted" style="margin-top:6px">这几样在七鲜没有固定规格，所以只提醒、没算进金额。像生抽、豆瓣酱这类有规格的调料，你在「库存」里标了待补就会直接进上面的清单并计价。</div>';
    const buyBlock = '<div class="row" style="margin:14px 0"><button class="btn primary block" data-act="openbuy" data-arg="' + bi + '">' +
      (b.ordered ? '这单已记进库存（点一下撤销）' : '按实际买到的填价格 → 记进库存') + '</button></div>' +
      '<div class="row" style="margin-top:-6px;margin-bottom:14px"><button class="btn block" data-act="copy" data-arg="' + bi + '">复制清单</button></div>' +
      '<div class="hint">点上面那个按钮会先让你按实际买到的数量和价格逐样填一遍，填完才入库——这样库存里是真实克数、以后估价也按你真实的券后价算（现在是 ' +
      (b.factor === 1 ? '标价' : '标价的 ' + Math.round(b.factor * 100) + '%') + '）。' +
      (S.settings.autoExec === 'auto' ? '现在是「自动执行」：过了下单日会自动按标价入库，想自己填就在设置里关掉自动。' : '') + '</div>';

    const parts = [];
    if (sh.batches.every(x => !x.items.length)) parts.push('<div class="hint" style="margin-bottom:10px">这一周的食材家里都有，<b>不用下单</b>。</div>');
    parts.push('<div class="hint" style="margin-bottom:8px">接下来要买 ' + sh.batches.length + ' 次：' +
      sh.batches.map((x, i) => '<span class="link" data-act="batch" data-arg="' + i + '">' + esc(x.name) +
        (x.items.length ? ' ' + C.yuan(x.total) : '（不用买）') + '</span>').join(' · ') + '</div>');
    parts.push('<div class="batch-tabs">' + sh.batches.map((x, i) =>
      '<button class="chip ' + (i === bi ? 'on' : '') + '" data-act="batch" data-arg="' + i + '">' + x.name + '</button>').join('') + '</div>');
    parts.push(headLine);
    parts.push(ghostCard);
    if (!b.ghost) {
      parts.push('<div class="sec-title">要买 ' + b.items.length + ' 样' + (past ? '（当时）' : '') + '</div>');
      if (!past && !b.ordered) parts.push('<div class="muted" style="margin:-4px 2px 8px">不想买的点这一行右边的「不买了」，它就从这单里划掉，金额和库存都跟着变（随时能恢复）。</div>');
      parts.push('<div class="card">' + (items || '<div class="muted">这一单不用买生鲜</div>') + '</div>');
      if (dropList) parts.push('<div class="card" style="padding:8px 14px;margin-top:8px"><div class="muted" style="margin-bottom:2px">你划掉的（不影响金额）</div>' + dropList + '</div>');
      parts.push(fold('金额 · 覆盖哪几顿 · 回填实付', sumCard + (b.earlyCount ? '<div class="muted" style="margin-top:6px">其中 ' + b.earlyCount + ' 样是你手动从后面几单<b>提前买</b>的：' + b.items.filter(x => x.early).map(x => esc(x.name)).join('、') + '（<span class="link" data-act="unearly" data-arg="' + bi + '">撤销</span>）</div>' : '')));
      parts.push(fold('下单日 ' + C.md(b.deliver) + (b.manual ? '（你改的）' : ''), dateCard));
      parts.push(fold('凑单建议（耐放的，凑满 ¥39 免运费）', fBody));
      parts.push(fold('从后面几单提前买（还差 ' + C.yuan(b.gap) + '）', earlyBody));
      if (flexBody) parts.push(fold('打扫冰箱的菜（蔬菜不另买）', flexBody));
      if (optBody) parts.push(fold('可选加的（' + b.opt.length + '）', optBody));
      parts.push(fold('家里还有 / 常备（' + b.have.length + ' 样不用买）', haveBody));
      if (b.restock && b.restock.length) parts.push(fold('该补的调料', restockBody));
      parts.push(past ? '<div class="hint" style="margin:14px 0">这一单已经过去了。要看接下来买什么，点上面那一排日期，或者翻到下一周。</div>' : buyBlock);
    }
    $('#view').innerHTML = parts.join('');
  }

  /* ---------------- 菜库 ---------------- */
  let libQ = '', libKind = '', libTab = 'mine', newPage = 0;
  const customIds = () => new Set((S.custom || []).map(d => d.id));
  const archIds = () => new Set(S.archived || []);
  const dishById = id => DISH[id] || (C.SUGGEST || []).find(x => x.id === id);
  /* 我的菜谱：原始 53 道去掉移出的，再加上自己收编的 */
  const isMine = d => (!d.src || d.src !== 'suggest' || customIds().has(d.id)) && !archIds().has(d.id);
  /* 推荐菜按固定顺序一屏 8 道，「换一批」是往后翻一屏，真的换成别的菜 */
  const NEW_PER = 8;
  function viewLib() {
    const all = Object.values(DISH);
    const mine = all.filter(isMine);
    const arch = (S.archived || []).map(dishById).filter(Boolean);
    const pool = (C.SUGGEST || []).slice().sort((a, b) => (a.id < b.id ? -1 : 1))
      .filter(d => !customIds().has(d.id) && !archIds().has(d.id));
    const hit = list => list.filter(d =>
      (!libKind || d.kind === libKind) &&
      (!libQ || d.name.includes(libQ) || d.ing.some(i => i.name.includes(libQ))));
    const freshAll = hit(pool);
    const pages = Math.max(1, Math.ceil(freshAll.length / NEW_PER));
    const pg = newPage % pages;
    const base = libTab === 'new'
      ? freshAll.slice(pg * NEW_PER, pg * NEW_PER + NEW_PER)
      : hit(libTab === 'arch' ? arch : mine);
    const list = base;
    const tip = libTab === 'new' ? ' · 没做过的，试过觉得行就收进菜谱'
      : libTab === 'arch' ? ' · 移出来的菜不参与自动排期，想吃了再加回去'
        : ' · 不想再吃的点「移出」';
    const countTxt = libTab === 'new'
      ? `第 ${pg + 1}/${pages} 批 · 共 ${freshAll.length} 道推荐${libQ || libKind ? '（已筛选）' : ''}`
      : `${list.length} 道${tip}`;
    $('#view').innerHTML = `
      <div class="chips" style="margin-bottom:8px">
        <button class="chip ${libTab === 'mine' ? 'on' : ''}" data-act="libtab" data-arg="mine">我的菜谱 ${mine.length}</button>
        <button class="chip ${libTab === 'arch' ? 'on' : ''}" data-act="libtab" data-arg="arch">备选库 ${arch.length}</button>
        <button class="chip ${libTab === 'new' ? 'on' : ''}" data-act="libtab" data-arg="new">新菜推荐 ${freshAll.length}</button>
      </div>
      <input type="text" id="libq" placeholder="搜菜名或食材，比如：茄子" value="${esc(libQ)}">
      ${libTab === 'new' ? `<button class="btn ghost" style="margin-top:8px" data-act="newfresh">换一批（按 id 往后翻，36 道里轮换）</button>` : ''}
      <div class="chips" style="margin-top:10px">
        ${['', 'meat', 'half', 'veg', 'onepot'].map(k =>
          `<button class="chip ${libKind === k ? 'on' : ''}" data-act="libkind" data-arg="${k}">${k ? KIND[k] : '全部'}</button>`).join('')}
      </div>
      <div class="muted" style="margin:2px 2px 8px">${countTxt}</div>
      ${list.map(d => `<div class="card" style="padding:11px 14px" data-act="dish" data-arg="${d.id}">
        <div class="row"><span class="dish-name" style="font-size:15.5px">${esc(d.name)}</span>
        ${d.src === 'suggest' && !customIds().has(d.id) ? '<span class="badge warn">未尝试</span>' : ''}
        ${d.spice >= 2 ? '<span class="badge spicy">辣</span>' : ''}
        <span class="sp"></span><span class="muted">${d.kcal} kcal</span></div>
        <div class="dish-meta">${KIND[d.kind]} · ${d.min} 分钟 · ${d.ing.length} 种食材 · ${C.yuan(C.dishCost(d))}
          ${libTab === 'mine' ? `<span class="link" data-act="archive" data-arg="${d.id}">移出</span>` : ''}
          ${libTab === 'arch' ? `<span class="link" data-act="restore" data-arg="${d.id}">加回菜谱</span>` : ''}
          ${libTab === 'new' ? `<span class="link" data-act="addcustom" data-arg="${d.id}">加进我的菜谱</span>` : ''}
        </div>
      </div>`).join('') || '<div class="card"><div class="muted" style="text-align:center;padding:16px 0">这里面还没有菜</div></div>'}`;
    const q = $('#libq');
    q.oninput = e => { libQ = e.target.value; viewLib(); $('#libq').focus(); };
  }

  /* ---------------- 库存 ---------------- */
  /* 能数个数就显示个数（3 枚 ≈ 165g），否则只显示克数；太轻的东西（木耳 1.2g/朵）只给克数 */
  function invText(it, g) {
    if (it.unit && it.per && it.per >= 15) return `${num(Math.round(g / it.per * 10) / 10)}${it.unit}（${num(g)}g）`;
    return `${num(g)}g`;
  }
  const PANTRY = () => Object.values(ING).filter(i => i.pantry && !i.sku);
  function viewInv() {
    const items = S.inventory.slice().sort((a, b) => (a.exp || '').localeCompare(b.exp || ''));
    const soon = items.filter(i => i.exp && C.dspan(today(), i.exp) <= 2);
    const pt = PANTRY();
    const low = pt.filter(i => S.pantry[i.key] === 'low');
    $('#view').innerHTML = `
      ${soon.length ? `<div class="hint" style="margin-bottom:10px">临期 ${soon.length} 样：${soon.map(x => esc((ING[x.key] || {}).name || x.key)).join('、')} —— 优先安排吃掉</div>` : ''}
      <div class="card">${items.map(x => {
        const it = ING[x.key] || {};
        const left = x.exp ? C.dspan(today(), x.exp) : null;
        const soon2 = left !== null && left <= 2;
        return `<div class="item" data-act="editinv" data-arg="${x.id}">
          <div style="flex:1"><div class="nm">${esc(it.name || x.key)}</div>
          <div class="sk">${invText(it, x.g)}${x.exp ? ` · <span style="${soon2 ? 'color:#b7791f' : ''}">${left < 0 ? '已过期' : left + ' 天后到期'}</span>` : ''}</div></div>
          <button class="btn" style="padding:5px 10px;font-size:12px" data-act="delinv" data-arg="${x.id}">删</button>
        </div>`;
      }).join('') || '<div class="muted">还没有记录。买回来的东西先记一笔，排菜时自动扣。</div>'}</div>
      <div class="hint" style="margin-bottom:10px">点任意一条可以改数量、改保质期。</div>
      <button class="btn primary block" data-act="addinv">＋ 记一笔库存</button>
      <div class="sec-title">常备调料（点一下切换）</div>
      <div class="card">
        <div class="chips wrap" style="margin:0">
          ${pt.map(it => `<button class="chip ${S.pantry[it.key] === 'low' ? 'low' : ''}" data-act="ptoggle" data-arg="${it.key}">${esc(it.name)}${S.pantry[it.key] === 'low' ? ' · 待补' : ''}</button>`).join('')}
        </div>
        <div class="muted" style="margin-top:8px">深色的表示快用完了：下一单会在清单里提醒你补，但不会算进凑单金额。</div>
      </div>
      <div class="hint" style="margin-top:10px">牛肉这类一次买 2–3kg 的，记「还能放 60 天」放冷冻；排菜时会先扣库存，不会重复买。</div>`;
  }

  /* ---------------- 设置 ---------------- */
  function viewSet() {
    const s = S.settings;
    $('#view').innerHTML = `
      <div class="sec-title">吃饭的人</div>
      <div class="card">
        ${S.profiles.map((p, i) => `<div class="row" style="padding:6px 0">
          <input type="text" value="${esc(p.name)}" data-act="pname" data-arg="${i}" style="flex:1">
          <select data-act="pportion" data-arg="${i}" style="width:96px">
            ${[0.6, 0.8, 1, 1.3, 1.6].map(v => `<option value="${v}" ${v === p.portion ? 'selected' : ''}>${v} 人份</option>`).join('')}
          </select>
          ${S.profiles.length > 1 ? `<button class="link" style="margin-left:6px;background:none;border:0;color:#c0563a" data-act="delprofile" data-arg="${i}">删除</button>` : ''}</div>`).join('')}
        <button class="btn block" style="margin-top:8px" data-act="addprofile">＋ 加一个人</button>
      </div>
      <div class="sec-title">排期偏好</div>
      <div class="card">
        <label class="fld">一周做几顿荤菜</label>
        <div class="chips" style="margin:0 0 2px">
          ${[1, 2, 3, 4, 5].map(n => `<button class="chip ${s.meatPerWeek === n ? 'on' : ''}" data-act="setmeat" data-arg="${n}">${n} 顿</button>`).join('')}
        </div>
        <div class="muted" style="margin-bottom:10px">荤菜会排到工作日、两天不挨着；周末默认安排快手的素菜或面饭。</div>
        <label class="fld">默认主食</label>
        <div class="chips" style="margin:0 0 2px">
          ${Object.keys(C.STAPLE).map(k => `<button class="chip ${s.staple === k ? 'on' : ''}" data-act="setstaple" data-arg="${k}">${C.STAPLE[k].name}</button>`).join('')}
        </div>
        <div class="muted" style="margin-bottom:10px">单顿可以在当天抽屉里临时换。</div>
        <label class="fld">默认几个人吃</label>
        <div class="chips" style="margin:0 0 2px">
          ${[1, 2, 3, 4].map(n => `<button class="chip ${(s.eatersDefault || 1) === n ? 'on' : ''}" data-act="seteaters" data-arg="${n}">${n} 人</button>`).join('')}
        </div>
        <div class="muted" style="margin-bottom:10px">没单独指定"谁吃"的日子按这个算。某天只有两个人吃、或者来客人，在那天的抽屉里点「谁吃」勾一下——重排不会给你改回去。</div>
        <label class="fld">采购节奏</label>
        <div class="chips" style="margin:0 0 2px">
          <button class="chip ${s.shopMode !== 'week' ? 'on' : ''}" data-act="shopmode" data-arg="auto">按保质期分单</button>
          <button class="chip ${s.shopMode === 'week' ? 'on' : ''}" data-act="shopmode" data-arg="week">一周只买一次</button>
        </div>
        <div class="muted" style="margin-bottom:10px">「按保质期分单」会算好哪天该补一次菜，叶菜不会放到第 5 天；「一周只买一次」就是一车买齐一周。</div>
        <label class="fld">最多提前几天买</label>
        <div class="chips" style="margin:0 0 2px">
          ${[0, 1, 2, 3, 4].map(n => `<button class="chip ${(+s.shopLead || 0) === n ? 'on' : ''}" data-act="setlead" data-arg="${n}">${n === 0 ? '当天才买' : n + ' 天'}</button>`).join('')}
          <button class="chip ${(+s.shopLead || 0) >= 5 ? 'on' : ''}" data-act="setlead" data-arg="9">不限（按保质期）</button>
        </div>
        <div class="muted" style="margin-bottom:10px">默认「不限」：一张单会带到"再往后就放坏了"为止，所以能一单吃好几天。填 0 就是当天缺当天买；填 1–4 会限制单里最多提前几天。无论哪个档，每张单都保证至少有一两样是<strong>当天就要用又缺的</strong>。</div>
        <label class="fld">库存怎么记</label>
        <div class="chips" style="margin:0 0 2px">
          <button class="chip ${(s.autoExec || 'auto') === 'auto' ? 'on' : ''}" data-act="autoexec" data-arg="auto">自动执行（推荐）</button>
          <button class="chip ${s.autoExec === 'manual' ? 'on' : ''}" data-act="autoexec" data-arg="manual">每步手动确认</button>
        </div>
        <div class="muted" style="margin-bottom:10px">「自动执行」：排好的日子过了就按计划算吃过、下单日到了就按标价自动入库，你不用每天点按钮；想手动核对就切到「每步手动确认」。</div>
        <label class="fld">工作日最多做多久（分钟）</label>
        <input type="number" value="${s.weekdayMax}" data-act="setnum" data-arg="weekdayMax">
        <label class="fld">周末最多做多久（分钟）</label>
        <input type="number" value="${s.weekendMax}" data-act="setnum" data-arg="weekendMax">
        <label class="fld">每顿吃多少米（生米克数）</label>
        <div class="row" style="gap:8px">
          <input type="number" value="${s.riceGrams}" data-act="setrice" style="flex:1">
          <span class="muted" style="white-space:nowrap">≈ ${Math.round(s.riceGrams / C.STAPLE[s.staple || 'brown'].rawPerBowl * 10) / 10} 碗${C.STAPLE[s.staple || 'brown'].name}</span>
        </div>
        <div class="muted" style="margin-bottom:10px">1 碗熟饭按 150g 算：白米约 50g 生米、糙米约 48g（糙米蒸的时候吸水更多）。</div>
        <label class="fld">同样这些米，煮熟后称出来多少克（可留空）</label>
        <div class="row" style="gap:8px">
          <input type="number" value="${s.cookedGrams || ''}" placeholder="比如 356" data-act="setcooked" style="flex:1">
          <span class="muted" style="white-space:nowrap">克熟饭</span>
        </div>
        <div class="muted" style="margin-bottom:10px">${(() => {
          const raw = +s.riceGrams || 0, cook = +s.cookedGrams || 0;
          if (!raw || !cook) return '填了以后能算出你自己的吸水倍率，还有你那只碗到底多大。';
          const ratio = Math.round(cook / raw * 100) / 100;
          const bowl = Math.round(cook / (raw / C.STAPLE[s.staple || 'brown'].rawPerBowl));
          return `吸水 ${ratio} 倍（${raw}g 生米 → ${cook}g 熟饭）；按你的饭量算，一碗熟饭大约 ${bowl}g。热量仍按生米算，不受影响。`;
        })()}</div>
      </div>
      <div class="sec-title">价格</div>
      <div class="card">
        <div class="row"><span>按实付校准</span><span class="sp"></span>
          <b>×${(S.priceFactor || 1).toFixed(2)}</b></div>
        <div class="muted" style="margin-top:6px">在「采购」里点「回填实付」填一次真实扣款，所有金额就按你的券后价估。${
          S.priceFactor && S.priceFactor !== 1 ? '' : '现在还是七鲜标价。'}</div>
        ${S.priceFactor && S.priceFactor !== 1 ? '<button class="btn block" style="margin-top:8px" data-act="resetprice">恢复标价</button>' : ''}
      </div>
      <div class="sec-title">数据</div>
      <div class="card">
        <button class="btn block" data-act="export">导出备份（JSON）</button>
        <button class="btn block" style="margin-top:8px" data-act="import">导入备份</button>
        <button class="btn block" style="margin-top:8px;color:#c0392b" data-act="reset">清空所有数据</button>
        <div class="muted" style="margin-top:8px">数据只存在这台手机的浏览器里，换设备请先导出。</div>
      </div>
      <div class="sec-title">关于</div>
      <div class="card muted" style="font-size:12.5px;line-height:1.7">
        ${APP_VER} · 构建 ${esc(BUILD || '…')} · 菜谱 ${Object.keys(DISH).length} 道 + ${(C.SUGGEST || []).length} 道新菜推荐，不想吃的可以移进备选库；采购单按保质期自动分单，价格为七鲜标价（¥39 免运费，未满 +¥3），可回填实付校准。<br>
        数字都是查表算的：卡路里按食材克数 × 每 100g 热量（含主食）；成本按整包价折算。
      </div>`;
    document.querySelectorAll('[data-act=pname]').forEach(el => el.onchange = e => { S.profiles[+el.dataset.arg].name = e.target.value; save(); });
    document.querySelectorAll('[data-act=pportion]').forEach(el => el.onchange = e => { S.profiles[+el.dataset.arg].portion = +e.target.value; save(); });
    document.querySelectorAll('[data-act=setnum]').forEach(el => el.onchange = e => { S.settings[el.dataset.arg] = +e.target.value; save(); });
    document.querySelectorAll('[data-act=setrice]').forEach(el => el.onchange = e => ACT.setrice(e.target.value));
    document.querySelectorAll('[data-act=setcooked]').forEach(el => el.onchange = e => ACT.setcooked(e.target.value));
  }

  /* ---------------- 渲染 ---------------- */
  const TABS = ['week', 'shop', 'lib', 'inv', 'set'];
  function syncHash() { try { if (location.hash !== '#' + S.tab) history.replaceState(null, '', '#' + S.tab); } catch (e) {} }
  /* 老备份导入的库存可能没有 id，渲染前补齐（删改都靠 id，不再靠下标） */
  function ensureInvIds() {
    (S.inventory || []).forEach(x => { if (!x.id) x.id = uid(); });
    if (!Array.isArray(S.archived)) S.archived = [];
  }
  function render() {
    ensureInvIds();
    /* 换天了才重新对到本周一：平时保留用户自己点左右翻出来的那一周 */
    const t = today();
    if (S.day0 !== t) { S.day0 = t; S.weekStart = C.mondayOf(t); }
    if (S.tab === 'week' || S.tab === 'shop') ensureAhead();
    if (syncAuto()) save();
    if (syncHistory()) save();
    renderTop();
    ({ week: viewWeek, shop: viewShop, lib: viewLib, inv: viewInv, set: viewSet }[S.tab] || viewWeek)();
    syncHash();
  }

  /* ---------------- 抽屉 ---------------- */
  /* 抽屉打开时压一条浏览历史：安卓侧滑/返回键先关抽屉，而不是直接退出应用 */
  let histDepth = 0, histClosing = false;
  function pushHist() {
    if (histDepth > 8) return;
    try { history.pushState({ sh: histDepth + 1 }, ''); histDepth++; } catch (e) {}
  }
  function popHist() {
    if (!histDepth) return;
    histClosing = true;
    try { history.back(); } catch (e) { histClosing = false; histDepth = 0; }
  }
  try {
    window.addEventListener('popstate', () => {
      if (histClosing) { histClosing = false; histDepth = Math.max(0, histDepth - 1); return; }
      if (histDepth > 0) { histDepth--; hideSheet(true); }
    });
  } catch (e) {}

  function showSheet(html) {
    const sh = $('#sheet'); sh.innerHTML = `<div class="grab"></div>${html}`;
    $('#backdrop').classList.add('on'); sh.classList.add('on'); sh.scrollTop = 0;
    pushHist();
  }
  function hideSheet(fromPop) {
    $('#sheet').classList.remove('on'); $('#backdrop').classList.remove('on');
    if (!fromPop) popHist();          // 点关闭：把刚才压的那条历史退掉
  }
  $('#backdrop').onclick = () => hideSheet();

  /* 开工：把两三道菜的工序排成一条时间轴，边做边看 */
  function sheetFlow(date) {
    const m = mealForDate(date) || { date, dishes: [] };
    const p = C.wfPlan(S, m);
    if (!p.steps.length) { sheetMeal(date); toast('这天还没排菜'); return; }
    const [y, mo, da] = date.split('-');
    const start = new Date();
    const clock = min => {
      const d2 = new Date(start.getTime() + min * 60000);
      return ('0' + d2.getHours()).slice(-2) + ':' + ('0' + d2.getMinutes()).slice(-2);
    };
    const rows = p.steps.map((s, i) => {
      const st = `<span class="wf-t">${clock(s.start)}</span>`;
      const dur = `<span class="wf-d">${s.dur} 分</span>`;
     	return `<div class="wf-row ${s.hands ? '' : 'passive'}">
        <div class="wf-head">${st}<b>${esc(s.label)}</b>${s.hands ? '' : '<span class="wf-badge">后台</span>'}${dur}</div>
        <div class="wf-sub">${esc(s.dish)}${s.hands ? '' : ' · 不用管，到点再回来'}</div>
      </div>`;
    }).join('');
    showSheet(`
      <h2>开工 · ${C.WEEK_CN[C.dow(date)]} ${+mo}月${+da}日</h2>
      <div class="sheet-sub">总共 ${p.total} 分钟 · ${p.total < 45 ? clock(p.total) + ' 前后能吃上' : clock(p.total) + ' 左右能吃上'}</div>
      ${p.prep.length ? `<div class="hint" style="margin:0 0 10px">${p.prep.map(x => `「${esc(x.dish)}」${esc(x.what)}，得提前 ${x.lead} 分钟开始。`).join('')}</div>` : ''}
      <div class="wf-list">${rows}</div>
      <div class="hint" style="padding:8px 4px 4px">灰底是"不用管"的步骤（蒸、焖）：这段时间正好去切配。菜出锅时间已经尽量贴着上桌，米饭会先好，多焖几分钟没关系。</div>
      <button class="btn" data-act="meal" data-arg="${date}">回到这顿</button>`);
  }

  function sheetMeal(date) {
    const m = mealForDate(date) || { date, status: 'empty', dishes: [], rice: 0 };
    const ds = (m.dishes || []).map(id => dishById(id)).filter(Boolean);
    const d = ds[0] || null;
    const st = C.stapleOf(S, m);
    const [y, mo, da] = date.split('-');
    const eaters = C.mealEaters(S, m);
    const sc = C.mealScale(S, m);
    const who = (S.profiles || []).filter(p => eaters.indexOf(p.id) >= 0).map(p => p.name).join('、');
    showSheet(`
      <h2>${C.WEEK_CN[C.dow(date)]} ${+mo}月${+da}日</h2>
      <div class="sheet-sub">${m.status === 'out' ? '外食（原来排的菜还留着，改回家吃会恢复）' : d ? ds.map(x => esc(x.name)).join(' ＋ ') + ' · ' + C.mealKcal(S, m) + ' kcal · ' + Math.max(...ds.map(x => x.min)) + ' 分钟' : '还没安排'}</div>
      ${ds.map((x, i) => `<div class="act-list">
        <button class="act" data-act="dish" data-arg="${x.id}|${date}"><span class="em">📖</span>${ds.length > 1 ? (i === 0 ? '主菜：' : '配菜：') : ''}${esc(x.name)} 的食材 / 做法</button>
        <div class="row" style="gap:8px;padding:6px 2px 2px">
          <button class="btn ghost" style="flex:1" data-act="pickslot" data-arg="${date}|${i}">换这${i === 0 ? '道主菜' : '道配菜'}</button>
          <button class="btn ghost" style="flex:1" data-act="dishlock" data-arg="${date}|${x.id}">${(m.dishLocks || []).indexOf(x.id) >= 0 ? '🔒 已锁' : '锁定这道'}</button>
        </div>
      </div>`).join('')}
      <div class="act-list">
        ${ds.length === 1 ? `<button class="act" data-act="addside" data-arg="${date}"><span class="em">➕</span>再加一道配菜</button>` : ''}
        ${ds.length && m.status !== 'out' ? `<button class="act" data-act="flow" data-arg="${date}"><span class="em">🍳</span>开始做饭（看流程 · ${C.wfPlan(S, m).total} 分钟）</button>` : ''}
        <button class="act" data-act="picker" data-arg="${date}"><span class="em">🔄</span>${ds.length > 1 ? '两道一起换' : (d ? '换掉这道菜（重新挑一道）' : '选一道菜')}</button>
        ${m.status === 'out' ? '' : `<button class="act" data-act="done" data-arg="${date}"><span class="em">✅</span>${m.done ? '已经做了（点一下撤销）' : '这顿做了 → 从库存扣掉'}</button>`}
        <button class="act" data-act="out" data-arg="${date}"><span class="em">🍽</span>${m.status === 'out' ? '改成在家吃' : (date === today() ? '今天出去吃' : '这天出去吃')}</button>
        <button class="act" data-act="lock" data-arg="${date}"><span class="em">🔒</span>${m.locked ? '解锁这顿' : '锁定这顿（重排时不动）'}</button>
        <button class="act" data-act="eaters" data-arg="${date}"><span class="em">👥</span>${who ? who + ' 吃' : '这顿谁吃'}（${eaters.length || 1} 人 · ${sc} 份，点一下改）</button>
        <button class="act" data-act="rice" data-arg="${date}"><span class="em">🍚</span>${st.name}：每人 ${m.rice || 0} 碗${m.rice ? `（合计生米 ${Math.round(m.rice * st.rawPerBowl * sc)}g）` : ''}</button>
        <button class="act" data-act="staple" data-arg="${date}"><span class="em">🌾</span>这顿换成${st.id === 'brown' ? '白米饭' : '糙米饭'}</button>
        <button class="act danger" data-act="clear" data-arg="${date}"><span class="em">🗑</span>清空这顿</button>
      </div>`);
  }

  /* 这顿谁吃：勾人，不是改数字 —— 三个人时才能指定"今天 A 和我吃" */
  function sheetEaters(date) {
    const m = mealForDate(date) || mealAt(C.mondayOf(date), date) || { date, dishes: [] };
    const cur = C.mealEaters(S, m);
    const sc = C.portionOf(S, cur);
    const ps = S.profiles || [];
    const [y, mo, da] = date.split('-');
    showSheet(`
      <h2>这顿谁吃</h2>
      <div class="sheet-sub">${C.WEEK_CN[C.dow(date)]} ${+mo}月${+da}日 · ${cur.length} 人，合计 ${sc} 份</div>
      <div class="act-list">
        ${ps.map(p => `<button class="act" data-act="etoggle" data-arg="${date}|${p.id}"><span class="em">${cur.indexOf(p.id) >= 0 ? '☑' : '☐'}</span>${esc(p.name)} · ${p.portion} 人份</button>`).join('')}
      </div>
      <div class="act-list">
        <button class="act" data-act="equick" data-arg="${date}|1"><span class="em">1️⃣</span>只要一个人吃</button>
        ${ps.length > 1 ? `<button class="act" data-act="equick" data-arg="${date}|${ps.length}"><span class="em">👨‍👩‍👧</span>所有人（${ps.length} 人）</button>` : ''}
      </div>
      <div class="hint" style="padding:2px 6px 12px">菜量和米量都按"份数"放大：1 人份 = 一个人正常饭量，饭量 1.3 的人算 1.3 份。两个人吃（≥1.8 份）会自动配成两道菜。</div>
      <button class="btn" data-act="meal" data-arg="${date}">回到这顿</button>`);
  }
  /* 两个人吃要多一道：挑一道跟主菜互补、不太费时的 */
  function secondDish(mainId, date) {
    const main = dishById(mainId); if (!main) return null;
    const kinds = main.kind === 'meat' ? ['veg', 'half'] : main.kind === 'veg' ? ['half', 'meat', 'veg'] : ['veg', 'half'];
    const mp = C.mainProtein(main);
    const m = mealForDate(date);
    const taken = new Set((m && m.dishes) || []);
    const list = Object.values(DISH).filter(d => !taken.has(d.id) && kinds.indexOf(d.kind) >= 0 &&
      C.mainProtein(d) !== mp && d.min <= 30 && (S.archived || []).indexOf(d.id) < 0);
    if (!list.length) return null;
    return list[Math.floor(Math.random() * list.length)];
  }
  /* 改这顿的人：写进按日期的表里，重排不会丢 */
  function setEaters(date, ids) {
    const m = mealForDate(date) || mealAt(C.mondayOf(date), date);
    if (!m) return;
    m.eaters = ids.slice();
    S.eatersByDate = S.eatersByDate || {};
    S.eatersByDate[date] = ids.slice();
    const sc = C.portionOf(S, ids);
    if (sc >= 1.8 && (m.dishes || []).length === 1 && m.dishes[0]) {
      const add = secondDish(m.dishes[0], date);
      if (add) { m.dishes.push(add.id); if (add.min > (m.min || 0)) m.min = add.min; toast('两个人吃，又给你配了一道 ' + add.name); }
    }
    save();
  }

  function sheetDish(id, eaters) {
    const d = dishById(id); if (!d) return;
    const k = Math.max(1, eaters || 1);
    const ing = d.ing.map(x => {
      const u = x.unit || '';
      const gramLike = u === 'g' || u === 'ml' || u === '';
      const raw = x.qty && !gramLike ? `${unitTxt(x.qty * k)}${u}` : '';
      const have = C.invQty(S, x.key, today());
      const alt = (C.altsOf(d, x.key) || []).map(kk => (C.ING[kk] || {}).name).filter(Boolean);
      const tips = [];
      if (x.opt) tips.push(have > 0 ? `家里有 ${Math.round(have)}g，想加就放` : '家里没有，不加也行');
      if (alt.length) tips.push('也可以换成 ' + alt.join(' / '));
      if (!x.opt && have > 0) tips.push(`家里有 ${Math.round(have)}g`);
      const note = tips.length ? ` <span class="muted">· ${tips.join(' · ')}</span>` : '';
      return `<tr><td>${esc(x.name)}${x.opt ? ' <span class="muted">(可选)</span>' : ''}${note}</td>
        <td>${raw ? raw + ' · ' : ''}${num(x.g * k)}g</td></tr>`;
    }).join('');
    const sea = d.season.map(x => {
      const u = x.unit || '';
      const gramLike = u === 'g' || u === 'ml' || u === '';   // 单位本身就是克，别再重复一遍
      const raw = x.qty && !gramLike ? `${unitTxt(x.qty * k)}${u}` : '';
      return `<tr><td>${esc(x.name)}</td><td>${raw ? raw + ' · ' : ''}${num(x.g * k)}g</td></tr>`;
    }).join('');
    const needCookRice = d.ing.some(x => x.key === 'rice_cooked');
    showSheet(`
      <h2>${esc(d.name)}</h2>
      <div class="kv">
        <span><b>${d.kcal * k}</b> kcal / ${k} 份</span><span><b>${d.min}</b> 分钟</span>
        <span><b>${KIND[d.kind]}</b></span>${d.spice ? `<span>辣度 <b>${d.spice}</b>/3</span>` : ''}
        <span>食材约 <b>${C.yuan(C.dishCost(d) * k)}</b></span>
      </div>
      ${needCookRice ? '<div class="hint" style="margin-bottom:10px">这顿用隔夜米饭：前一晚多煮 1 碗，第二天直接炒。</div>' : ''}
      <div class="sec-title">食材（${k} 人份）</div>
      <table class="tbl">${ing}</table>
      <div class="sec-title">调料（常备）</div>
      <table class="tbl">${sea}</table>
      <div class="sec-title">做法</div>
      <ol class="steps">${d.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      ${d.src === 'suggest' && !customIds().has(d.id) ? `<div class="row" style="margin-top:14px"><button class="btn primary block" data-act="addcustom" data-arg="${d.id}">加进我的菜谱</button></div>` : ''}
      ${archIds().has(d.id) ? `<div class="row" style="margin-top:14px"><button class="btn primary block" data-act="restore" data-arg="${d.id}">加回菜谱</button></div>` : ''}
      <div class="row" style="margin-top:14px"><button class="btn ghost block" data-act="editdish" data-arg="${d.id}">✏️ 改这道菜（食材 / 调料 / 做法）</button></div>
      <div class="row" style="margin-top:8px"><button class="btn block" data-act="close">关闭</button></div>`);
  }

  /* 编辑菜谱：三块文本，改完解析回结构 */
  function linesOf(arr, fmt) { return arr.map(fmt).join('\n'); }
  /* 食材名 → key；菜谱里没有的就新建一个自定义食材 */
  function keyOfName(name) {
    const hit = Object.values(C.ING).find(i => i.name === name);
    if (hit) return hit.key;
    const key = 'xc' + Math.random().toString(36).slice(2, 8);
    const obj = { key, name, cat: '其他', shelf: 7, freeze: 0, unit: null, per: null, sku: null, pantry: false, kcal: 0, custom: true };
    S.customIng = S.customIng || []; S.customIng.push(obj); C.ING[key] = obj;
    return key;
  }
  const SEASON_G = { '勺': 12, '茶匙': 5, '碗': 150, '朵': 4, '片': 3, '根': 1.5, '段': 1.5, '块': 10, '个': 50, '颗': 5, 'g': 1, 'ml': 1 };
  function parseRows(txt, isSeason) {
    const out = [];
    (txt || '').split('\n').forEach(line => {
      const s = line.trim(); if (!s) return;
      const opt = /可选/.test(s);
      const clean = s.replace(/[（(]\s*可选\s*[)）]/g, ' ').replace(/\s+/g, ' ').trim();
      const m = clean.match(/^(.+?)\s+([\d.]+)\s*(\S*)$/);
      if (!m) { out.push({ bad: s }); return; }
      const name = m[1].trim();
      const num1 = +m[2] || 0;
      const unit = m[3] || 'g';
      const key = keyOfName(name);
      if (isSeason) {
        const per = SEASON_G[unit] == null ? (unit === 'g' || unit === 'ml' ? 1 : 5) : SEASON_G[unit];
        out.push({ key, name, qty: num1, unit, g: Math.round(num1 * per * 10) / 10 });
      } else {
        /* 第一个数字是克数；后面若还跟了“1.5根”这种，就同时记下个数 */
        let qty = 0, u = 'g';
        const um = String(m[3] || '').match(/^([\d.]+)\s*(\S*)$/);
        if (um) { qty = +um[1] || 0; u = um[2] || 'g'; }
        out.push({ key, name, g: num1, qty, unit: u, opt });
      }
    });
    return out;
  }
  function sheetEditDish(id) {
    const d = dishById(id); if (!d) return;
    const ingTxt = linesOf(d.ing, x => `${x.name} ${Math.round(x.g * 10) / 10}${x.unit && x.unit !== 'g' ? ' ' + (x.qty || '') + x.unit : ''}`);
    const seaTxt = linesOf(d.season, x => `${x.name} ${x.qty ? unitTxt(x.qty) + (x.unit || '') : num(x.g) + 'g'}`);
    const stpTxt = linesOf(d.steps, s => s);
    showSheet(`
      <h2>改菜谱</h2>
      <div class="sheet-sub">${esc(d.name)} · 一行一样，改完点保存</div>
      <div class="muted" style="margin:10px 2px 4px">名称 / 分钟 / 每份热量</div>
      <div class="row" style="gap:8px">
        <input type="text" id="ed-name" value="${esc(d.name)}" style="flex:2">
        <input type="number" id="ed-min" value="${d.min}" style="flex:1">
        <input type="number" id="ed-kcal" value="${d.kcal}" style="flex:1">
      </div>
      <div class="muted" style="margin:12px 2px 4px">食材（名称 + 克数，可加“ 3瓣”这种个数写法）</div>
      <textarea id="ed-ing" rows="6">${esc(ingTxt)}</textarea>
      <div class="muted" style="margin:12px 2px 4px">调料（名称 + 数量/单位）</div>
      <textarea id="ed-sea" rows="4">${esc(seaTxt)}</textarea>
      <div class="muted" style="margin:12px 2px 4px">做法（一行一步）</div>
      <textarea id="ed-stp" rows="7">${esc(stpTxt)}</textarea>
      <div class="row" style="margin-top:14px;gap:8px">
        <button class="btn primary block" data-act="savedish" data-arg="${d.id}">保存</button>
      </div>
      <div class="row" style="margin-top:8px"><button class="btn ghost block" data-act="dish" data-arg="${d.id}">取消</button></div>`);
  }

  let pickQ = '', pickKind = '';
  let pickSlot = null;          // { date, idx } —— 只换某一道（0 = 主菜，1 = 配菜）
  let pickDate = null;          // 面板当前是哪天：分类/搜索重绘时要靠它，不能依赖别处传参
  function sheetPicker(date) {
    if (date) pickDate = date;
    date = pickDate;
    const cur = mealForDate(date);
    const list = Object.values(DISH).filter(d => !archIds().has(d.id)).filter(d =>
      (!pickKind || d.kind === pickKind) &&
      (!pickQ || d.name.includes(pickQ) || d.ing.some(i => i.name.includes(pickQ))));
    const slotTxt = (pickSlot && pickSlot.date === date)
      ? (pickSlot.idx === 0 ? '（只换主菜，配菜不动）' : '（只换配菜，主菜不动）') : '';
    const rows = list.slice(0, 60).map(d => {
      const b = C.batchesOf(S.weekStart)[C.batchIndexOf(S.weekStart, date)];
      const age = C.dspan(b.deliver, date);
      const risky = C.shelfOf(d) < age + 1;
      return `<div class="pick-item" data-act="pick" data-arg="${date}|${d.id}">
        <div style="flex:1"><div class="nm">${esc(d.name)}</div>
        <div class="mt">${KIND[d.kind]} · ${d.min}分 · ${d.kcal}kcal${risky ? ' · <span style="color:#b7791f">保质期可能不够</span>' : ''}</div></div>
        <span class="muted">${C.yuan(C.dishCost(d))}</span></div>`;
    }).join('');
    showSheet(`
      <h2>换一道菜${slotTxt}</h2>
      <div class="sheet-sub">${date} · ${cur && cur.status === 'out' ? '当前是外食' : ''}</div>
      <input type="text" id="pickq" placeholder="搜菜名或食材" value="${esc(pickQ)}">
      <div class="chips" style="margin-top:10px">
        ${['', 'meat', 'half', 'veg', 'onepot'].map(k =>
          `<button class="chip ${pickKind === k ? 'on' : ''}" data-act="pickkind" data-arg="${k}">${k ? KIND[k] : '全部'}</button>`).join('')}
      </div>
      <div style="margin-top:6px">${rows}</div>`);
    const q = $('#pickq');
    q.oninput = e => { pickQ = e.target.value; sheetPicker(date); $('#pickq').focus(); };
  }

  function sheetAddInv() {
    const opts = Object.values(ING).filter(i => i.sku).map(i => `<option value="${i.key}">${esc(i.name)}</option>`).join('');
    const mine = (S.customIng || []).map(i => `<option value="${i.key}">${esc(i.name)}</option>`).join('');
    showSheet(`
      <h2>记一笔库存</h2>
      <div class="sheet-sub">比如：鸡蛋 10 枚、牛肉 2000g 冷冻 60 天</div>
      <label class="fld">食材</label>
      <select id="invkey">${opts}${mine}<option value="__new__">＋ 菜谱里没有的，新建一个…</option></select>
      <div id="newbox" style="display:none">
        <label class="fld">它叫什么</label><input type="text" id="newname" placeholder="比如：藕、秋葵、无糖酸奶">
        <label class="fld">归类</label>
        <select id="newcat">${ING_CATS.map(c => `<option value="${c}">${c}</option>`).join('')}</select>
        <div class="hint" style="margin-top:6px">归到「肉禽蛋／水产／蔬菜」这类会出现在采购清单的排序里；以后菜谱用不到它，只用来记库存也行。</div>
      </div>
      <label class="fld">数量</label>
      <div class="row" style="gap:8px">
        <input type="number" id="invg" value="1" style="flex:1">
        <select id="invunit" style="width:104px"></select>
      </div>
      <label class="fld">还能放几天</label><input type="number" id="invdays" value="7">
      <div class="row" style="margin-top:14px"><button class="btn primary block" data-act="saveinv">保存</button></div>`);
    const sel = $('#invkey'), un = $('#invunit'), gEl = $('#invg'), dEl = $('#invdays');
    const box = $('#newbox');
    const sync = () => {
      const isNew = sel.value === '__new__';
      box.style.display = isNew ? 'block' : 'none';
      const it = isNew ? {} : (ING[sel.value] || {});
      const units = ['g'].concat(it.unit ? [it.unit] : []);
      un.innerHTML = units.map(u => `<option value="${u}">${u === 'g' ? '克' : u}</option>`).join('');
      gEl.value = isNew ? 500 : (it.unit && it.per ? 1 : (it.sku && it.sku.specG ? it.sku.specG : 500));
      dEl.value = isNew ? 7 : (it.freeze > 0 ? Math.min(60, it.freeze) : (it.shelf || 7));
    };
    sel.onchange = sync; sync();
  }

  function sheetEditInv(id) {
    const x = (S.inventory || []).find(v => v.id === id); if (!x) return;
    const it = ING[x.key] || {};
    const byPiece = it.unit && it.per && it.per >= 15;
    const days = x.exp ? Math.max(0, C.dspan(today(), x.exp)) : 7;
    showSheet(`
      <h2>${esc(it.name || x.key)}</h2>
      <div class="sheet-sub">${x.exp ? '现在记的是 ' + x.exp + ' 到期' : '没记保质期'}</div>
      <label class="fld">数量</label>
      <div class="row" style="gap:8px">
        <input type="number" id="edg" value="${byPiece ? Math.round(x.g / it.per * 10) / 10 : x.g}" style="flex:1">
        <select id="edunit" style="width:104px">
          ${(byPiece ? [it.unit, 'g'] : ['g']).map(u => `<option value="${u}">${u === 'g' ? '克' : u}</option>`).join('')}
        </select>
      </div>
      <label class="fld">还能放几天</label><input type="number" id="eddays" value="${days}">
      <div class="row" style="margin-top:14px"><button class="btn primary block" data-act="saveedit" data-arg="${id}">保存</button></div>
      <div class="row" style="margin-top:8px"><button class="btn danger block" data-act="delinv" data-arg="${id}">删除这条</button></div>`);
  }

  /* 逐样回填：实际买了几包、实际花了多少钱（这一步在入库之前） */
  function sheetBuy(bi) {
    const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
    if (!b) return;
    S.buyEdits = S.buyEdits || {};
    const ed = S.buyEdits[b.deliver] = S.buyEdits[b.deliver] || {};
    const rows = b.items.map((x, i) => {
      const e = ed[x.key] || {};
      const packs0 = e.packs != null ? e.packs : x.packs;
      const specG = x.specG || 0;
      const defG = specG ? Math.round(packs0 * specG) : Math.max(1, Math.round(x.gross || x.need || 100));
      const grams0 = e.grams != null ? e.grams : (e.packs != null && specG ? Math.round(e.packs * specG) : defG);
      const price = e.price != null ? e.price : Math.round(x.unit * packs0 * 100) / 100;
      const per = specG
        ? `1 份约 ${specG}g · 预估 ${packs0} 份（${Math.round(packs0 * specG)}g）`
        : `没有固定规格，直接按克数填`;
      return `<div style="padding:10px 0;border-bottom:1px dashed var(--line)">
        <div class="nm" style="font-size:15px">${esc(x.sku)}</div>
        <div class="muted" style="margin:2px 0 6px">${per} = ${C.yuan(x.unit * packs0)}${ed[x.key] ? ' · 已改' : ''}</div>
        <div class="row" style="gap:8px">
          <label class="muted" style="flex:0 0 34px">克数</label>
          <input type="number" class="bq" data-key="${x.key}" value="${grams0}" min="0" step="10" style="flex:0 0 92px">
          <label class="muted" style="flex:0 0 34px;text-align:right">实付</label>
          <input type="number" class="bp" data-key="${x.key}" value="${price}" min="0" step="0.01" style="flex:1">
        </div>
      </div>`;
    }).join('');
    showSheet(`
      <h2>按实际买到的填一遍</h2>
      <div class="sheet-sub">${b.name} · ${b.note} · 预估 ${C.yuan(b.pay)}</div>
      <div class="hint" style="margin-bottom:6px">克数按你实际称到／包装上写的净含量填，填 0 表示这条没买（会从这单划掉）。这样库存里就是真实克数，单价也按你填的实付重新折算。</div>
      <div class="card" style="margin:10px 0;padding:0 14px">${rows || '<div class="muted">这单没有要买的</div>'}</div>
      <div class="row" style="margin-top:10px"><button class="btn primary block" data-act="dobuy" data-arg="${bi}">确认入库</button></div>`);
  }

  /* ---------------- 动作 ---------------- */
  const riceFor = kind => (kind === 'onepot' ? 0 : C.constraints(S).riceDefault);

  function sheetPaid() {
    const sh = C.shopping(S.weekStart, S), b = sh.batches[shopBatch];
    const est = b.total, raw = b.rawTotal || est;
    showSheet(`
      <h2>回填实付</h2>
      <div class="sheet-sub">${b.name} · ${b.deliver} · 预估 ${C.yuan(est)}（标价 ${C.yuan(raw)}）</div>
      <label class="fld">七鲜实际付了多少钱</label>
      <input type="number" id="paidv" value="${est.toFixed(2)}" step="0.01">
      <div class="hint" style="margin-top:8px">填完以后，所有金额都按这个比例缩放（含运费前的标价口径），下次估价就更准。</div>
      <div class="row" style="margin-top:14px"><button class="btn primary block" data-act="setpaid">保存校准</button></div>`);
    const el = $('#paidv'); el.focus(); el.select();
  }

  function setMeal(date, patch) {
    const ws = C.mondayOf(date);                       // 按这一天所在的那一周存，跨周也对
    const p = S.plans[ws] || (S.plans[ws] = { weekStart: ws, days: [] });
    let m = p.days.find(x => x.date === date);
    if (!m) { m = { date, dishes: [], status: 'empty', locked: false, rice: 0 }; p.days.push(m); p.days.sort((a, b) => a.date.localeCompare(b.date)); }
    Object.assign(m, patch);
    if (m.dishes && m.dishes.length) {
      const d = DISH[m.dishes[0]];
      m.kind = d.kind; m.min = d.min; m.protein = C.mainProtein(d);
      m.age = C.dspan(C.batchesOf(ws)[C.batchIndexOf(ws, date)].deliver, date);
    }
    save(); render();
  }

  function regenerate() {
    /* 重排的范围＝"今天起 14 天"跨到的所有周（最多 3 周）；翻到更远时就排翻到的那周 */
    const cur = C.mondayOf(today());
    const lastWin = C.mondayOf(C.addD(today(), 13));
    const from = S.weekStart > cur ? S.weekStart : cur;
    const weeks = [];
    for (let ws = from; ws <= lastWin; ws = C.addD(ws, 7)) weeks.push(ws);
    if (!weeks.length) weeks.push(S.weekStart);
    weeks.forEach(ws => {
      const old = plan(ws);
      /* 锁定的整顿、外食、清空都要原样保留 —— 以前只留"有菜的"，外食+锁定一重排就变回一道菜 */
      const locked = old ? old.days.filter(m => m.locked) : [];
      const np = applyEaters(C.generate(ws, S));
      const lockedDates = new Set(locked.map(m => m.date));
      locked.forEach(lm => {
        const slot = np.days.find(x => x.date === lm.date);
        if (slot) {
          slot.dishes = (lm.dishes || []).slice();
          slot.status = lm.status || (slot.dishes.length ? 'cook' : 'empty');
          slot.locked = true;
          slot.rice = lm.rice || 0;
          slot.staple = lm.staple;
          slot.dishLocks = (lm.dishLocks || []).slice();
          slot.done = !!lm.done;
          if (slot.dishes.length) {
            const d0 = DISH[slot.dishes[0]];
            if (d0) { slot.kind = d0.kind; slot.min = d0.min; slot.protein = C.mainProtein(d0); }
          }
        }
      });
      /* 只锁了某一道的那些天：留下来的那几道不动，缺的位置补一道互补的 */
      np.days.forEach(m => {
        if (lockedDates.has(m.date)) return;
        const om = old && old.days.find(x => x.date === m.date);
        const locks = (om && om.dishLocks) || [];
        if (!locks.length) return;
        const need = (C.mealScale(S, m) >= 1.8 ? 2 : 1);
        /* 锁住的那道必须留着，缺的位置再补一道互补的 */
        const want = locks.filter(id => DISH[id]);
        while (want.length < need) {
          const add = secondDish(want[0] || m.dishes[0], m.date);
          if (!add || want.indexOf(add.id) >= 0) break;
          want.push(add.id);
        }
        m.dishes = want.slice(0, Math.max(need, want.length));
        m.dishLocks = locks.slice();
        if (want.length) { const d0 = DISH[want[0]]; if (d0) { m.kind = d0.kind; m.min = d0.min; m.protein = C.mainProtein(d0); } }
      });
      const usedByLocked = new Set();
      np.days.forEach(m => { if (lockedDates.has(m.date)) (m.dishes || []).forEach(id => usedByLocked.add(id)); });
      np.days.forEach(m => {
        if (lockedDates.has(m.date)) return;
        if (m.status !== 'cook' || !m.dishes.length) return;
        if (usedByLocked.has(m.dishes[0])) {
          const alt = Object.values(DISH).filter(d => !usedByLocked.has(d.id) && d.min <= (C.dow(m.date) % 6 === 0 ? S.settings.weekendMax : S.settings.weekdayMax));
          if (alt.length) { m.dishes = [alt[Math.floor(Math.random() * alt.length)].id]; const d = DISH[m.dishes[0]]; m.protein = C.mainProtein(d); m.rice = riceFor(d.kind); }
        }
      });
      /* 外食那天不参与采购/库存，菜只是"留着备用" */
      S.plans[ws] = np;
    });
    save(); render();
    toast('往后两周都排好了');
  }

  const ACT = {
    meal: d => sheetMeal(d),
    flow: d => sheetFlow(d),
    dish: a => { const [id, date] = String(a).split('|'); const m = date ? mealForDate(date) : null; sheetDish(id, m ? C.dishScale(S, m) : 1); },
    close: () => hideSheet(),
    picker: d => { pickSlot = null; sheetPicker(d); },
    pickkind: k => { pickKind = k; sheetPicker(pickDate); },
    /* 只换某一道：idx 0 = 主菜，1 = 配菜，另一道不动 */
    pickslot: a => { const [date, idx] = String(a).split('|'); pickSlot = { date, idx: +idx }; pickKind = ''; pickQ = ''; sheetPicker(date); },
    /* 单独锁一道菜：重排时这道保留，另一道还可以换 */
    dishlock: a => {
      const [date, id] = String(a).split('|');
      const m = mealForDate(date); if (!m) return;
      const locks = (m.dishLocks || []).slice();
      const i = locks.indexOf(id);
      if (i >= 0) locks.splice(i, 1); else locks.push(id);
      m.dishLocks = locks;
      save(); sheetMeal(date);
      toast(i >= 0 ? '这道解锁了' : '这道锁住了，重排时不会动');
    },
    addside: d => {
      const m = mealForDate(d); if (!m || !m.dishes.length) return;
      const add = secondDish(m.dishes[0], d);
      if (!add) return toast('没有合适的配菜了');
      m.dishes.push(add.id);
      if (add.min > (m.min || 0)) m.min = add.min;
      save(); sheetMeal(d);
      toast('加了一道 ' + add.name);
    },
    pick: a => {
      const [date, id] = a.split('|'); const d = DISH[id];
      const m0 = mealForDate(date);
      if (pickSlot && pickSlot.date === date) {
        /* 只替换那一道，另一道原样留着 */
        const idx = pickSlot.idx;
        const cur = ((m0 && m0.dishes) || []).slice();
        const oldId = cur[idx];
        if (idx < cur.length) cur[idx] = id; else cur.push(id);
        const dishIds = cur.slice(0, 2);
        pickSlot = null;
        setMeal(date, { dishes: dishIds, status: 'cook' });
        const m1 = mealForDate(date);
        /* 被换掉的那道如果原来锁着，锁跟着作废；另一道的锁留着 */
        if (m1 && m1.dishLocks && oldId) m1.dishLocks = m1.dishLocks.filter(x => x !== oldId);
        save(); hideSheet(); sheetMeal(date);
        toast('换好了：' + dishIds.map(x => (DISH[x] || {}).name).filter(Boolean).join(' ＋ '));
        return;
      }
      setMeal(date, { dishes: [id], status: 'cook', rice: riceFor(d.kind) });
      const m = mealForDate(date);
      if (m && C.mealScale(S, m) >= 1.8) {
        const add = secondDish(id, date);
        if (add) { m.dishes.push(add.id); if (add.min > (m.min || 0)) m.min = add.min; }
      }
      save(); hideSheet(); toast('已换成 ' + d.name);
    },
    out: d => {
      const m = mealForDate(d);
      const to = m && m.status === 'out' ? 'cook' : 'out';
      setMeal(d, { status: to });
      hideSheet();
      toast(to === 'out' ? '这顿外食（菜还留着，改回来就恢复）' : '改回在家吃');
    },
    lock: d => { const m = mealForDate(d); setMeal(d, { locked: !(m && m.locked) }); hideSheet(); },
    rice: d => { const m = mealForDate(d); setMeal(d, { rice: ((m && m.rice) || 0) + 1 > 4 ? 0 : ((m && m.rice) || 0) + 1 }); sheetMeal(d); },
    staple: d => {
      const m = mealForDate(d);
      const cur = C.stapleOf(S, m).id;
      setMeal(d, { staple: cur === 'brown' ? 'white' : 'brown' });
      sheetMeal(d);
      toast(cur === 'brown' ? '这顿换成白米饭' : '这顿换成糙米饭');
    },
    clear: d => { setMeal(d, { dishes: [], status: 'empty', rice: 0 }); hideSheet(); },
    regen: () => { if (plan(S.weekStart) && !confirm('重新排会覆盖没锁定的安排，继续？')) return; regenerate(); },
    batch: i => { shopBatch = +i; viewShop(); },
    uses: a => { usesOpen[a] = !usesOpen[a]; viewShop(); },
    chk: a => { const [bi, key] = a.split(':'); const k = S.weekStart + ':' + bi; S.checked[k] = S.checked[k] || {}; S.checked[k][key] = !S.checked[k][key]; save(); viewShop(); },
    libkind: k => { libKind = k; viewLib(); },
    libtab: k => { libTab = k; viewLib(); },
    newfresh: () => { newPage += 1; libQ = ''; viewLib(); try { window.scrollTo(0, 0); } catch (e) {} },
    hist: () => { histOpen = !histOpen; viewWeek(); },
    eaters: d => sheetEaters(d),
    etoggle: a => {
      const [date, pid] = a.split('|');
      const m = mealForDate(date) || mealAt(C.mondayOf(date), date);
      if (!m) return;
      const cur = C.mealEaters(S, m).slice();
      const i = cur.indexOf(pid);
      if (i >= 0) { if (cur.length === 1) return toast('至少留一个人吃饭'); cur.splice(i, 1); }
      else cur.push(pid);
      setEaters(date, cur);
      sheetEaters(date);
    },
    equick: a => {
      const [date, n] = a.split('|');
      const ps = (S.profiles || []).slice(0, +n);
      setEaters(date, ps.map(p => p.id));
      sheetEaters(date);
    },
    editdish: id => sheetEditDish(id),
    savedish: id => {
      const d = dishById(id); if (!d) return;
      const name = ($('#ed-name').value || '').trim() || d.name;
      const mins = +$('#ed-min').value || d.min;
      const rows = parseRows($('#ed-ing').value, false);
      const bad = rows.filter(x => x.bad);
      const ing = rows.filter(x => !x.bad);
      if (bad.length) return toast('食材这行看不懂：' + bad[0].bad);
      if (!ing.length) return toast('食材不能是空的');
      const sea = parseRows($('#ed-sea').value, true).filter(x => !x.bad);
      const steps = ($('#ed-stp').value || '').split('\n').map(s => s.trim()).filter(Boolean);
      const kcal = Math.round(ing.reduce((a, x) => {
        const it = C.ING[x.key];
        return a + (it && it.kcal ? x.g / 100 * it.kcal : 0);
      }, 0));
      const nd = Object.assign({}, d, {
        name, min: mins, ing, season: sea, steps,
        kcal: kcal > 0 ? kcal : d.kcal,
        src: d.src || 'custom'
      });
      S.custom = (S.custom || []).filter(x => x.id !== id);
      S.custom.push(nd);
      C.hydrateCustom(S);
      save();
      sheetDish(id, 1);
      toast('已保存，采购和热量都跟着更新了');
    },
    addcustom: id => {
      const d = (C.SUGGEST || []).find(x => x.id === id);
      if (!d || customIds().has(id)) return;
      S.custom = S.custom || [];
      S.custom.push(d);
      C.hydrateCustom(S);
      save();
      libTab = 'mine'; libKind = ''; libQ = '';
      viewLib();
      toast(`${d.name} 已加进菜谱`);
    },
    openbuy: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      if (b.ordered) return ACT.buy(+bi);          // 已经入过库，点一下是撤销
      if (!b.items.length) return toast('这单没有要买的东西');
      sheetBuy(+bi);
    },
    /* 逐样回填后入库：数量 0 视为没买 */
    dobuy: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      const read = cls => {
        const out = {};
        try {
          const list = document.querySelectorAll('.' + cls) || [];
          for (let i = 0; i < list.length; i++) {
            const el = list[i];
            const k = el.dataset && el.dataset.key;
            if (k && el.value !== '' && el.value != null) out[k] = +el.value;
          }
        } catch (e) {}
        return out;
      };
      const qty = read('bq'), pri = read('bp');
      const ed = ((S.buyEdits || {})[b.deliver]) || {};
      const added = [], rows = [];
      let actual = 0, est = 0;
      b.items.forEach(x => {
        const specG = x.specG || 0;
        let grams = qty[x.key];
        if (grams == null && ed[x.key]) {
          grams = ed[x.key].grams != null ? ed[x.key].grams
            : (ed[x.key].packs != null ? ed[x.key].packs * specG : null);
        }
        if (grams == null) grams = specG ? x.packs * specG : Math.max(1, Math.round(x.gross || x.need || 100));
        const price = pri[x.key] != null ? pri[x.key] : (ed[x.key] && ed[x.key].price != null ? ed[x.key].price : x.unit * x.packs);
        est += x.unit * x.packs;
        if (!(grams > 0)) {                            // 没买：从这单划掉
          S.dropped = S.dropped || {};
          (S.dropped[b.deliver] = S.dropped[b.deliver] || {})[x.key] = true;
          return;
        }
        const g = Math.round(grams);
        C.addInv(S, x.key, g);
        added.push({ key: x.key, g });
        rows.push({ key: x.key, grams: g, packs: specG ? Math.round((g / specG) * 100) / 100 : 0, price: Math.round(price * 100) / 100 });
        actual += price;
      });
      S.ordered = S.ordered || {};
      S.ordered[b.deliver] = { at: today(), total: Math.round(actual * 100) / 100, added, rows };
      /* 买回来的调料：把「待补充」标回充足 */
      S.pantry = S.pantry || {};
      added.forEach(x => {
        const it = C.ING[x.key];
        if (it && it.cat === '调料') delete S.pantry[x.key];
      });
      /* 用真实总价校准以后的估价 */
      if (actual > 0 && est > 0) {
        const f = Math.max(0.5, Math.min(1.3, actual / est));
        S.priceFactor = Math.round(f * 1000) / 1000;
      }
      delete (S.buyEdits || {})[b.deliver];
      save(); hideSheet(); viewShop();
      toast(added.length ? `已入库 ${added.length} 样，实付 ${C.yuan(actual)}` : '这单什么都没买');
    },
    /* 手动把后面某单的一行提前买进这一单 */
    early: a => {
      const [bi, key] = a.split(':');
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b || !key) return;
      S.addOn = S.addOn || {};
      const list = (S.addOn[b.order] = S.addOn[b.order] || []);
      if (list.indexOf(key) < 0) list.push(key);
      save(); viewShop(); toast('已提前加进这一单');
    },
    unearly: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      if (S.addOn) delete S.addOn[b.order];
      save(); viewShop(); toast('已撤回，这些还在后面那单里');
    },
    /* 改下单日：给"今天～第一天要用菜"之间的日子选一个 */
    buydate: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      const first = (b.days && b.days[0]) || b.deliver;
      const days = [];
      for (let d = C.todayStr(); d <= first; d = C.addD(d, 1)) days.push(d);
      showSheet(`<div class="sheet-title">改下单日</div>
        <div class="muted" style="margin:-4px 0 10px">这单最晚 ${C.md(first)} 要送到（那天要用菜）。想更早买、把菜放冰箱也行。</div>
        <div class="chips wrap" style="margin:0">
          ${days.map(d => `<button class="chip ${d === b.deliver ? 'on' : ''}" data-act="setbuydate" data-arg="${bi}:${d}">${C.WEEK_CN[C.dow(d)]} ${C.md(d)}</button>`).join('')}
        </div>
        <div class="row" style="margin-top:14px">
          <button class="btn block" data-act="hide">取消</button>
        </div>`);
    },
    setbuydate: a => {
      const [bi, d] = a.split(':');
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b || !d) return;
      S.buyDate = S.buyDate || {};
      if (d === b.order) delete S.buyDate[b.order]; else S.buyDate[b.order] = d;
      /* 改了日期，原来"已入库"的标记就对不上了，先清掉免得错乱 */
      if (b.ordered && S.ordered) delete S.ordered[b.deliver];
      hideSheet();
      save(); viewShop();
      toast('下单日改成 ' + C.md(d));
    },
    buyreset: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      if (S.buyDate) delete S.buyDate[b.order];
      save(); viewShop(); toast('已恢复自动排的下单日');
    },
    hide: () => hideSheet(),
    drop: a => {
      const [bi, key] = a.split(':');
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      S.dropped = S.dropped || {};
      (S.dropped[b.deliver] = S.dropped[b.deliver] || {})[key] = true;
      save(); viewShop(); toast('这一行不买了，金额已扣掉');
    },
    undrop: a => {
      const [bi, key] = a.split(':');
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      const d = (S.dropped || {})[b.deliver];
      if (d) { delete d[key]; if (!Object.keys(d).length) delete S.dropped[b.deliver]; }
      save(); viewShop(); toast('已放回清单');
    },
    buy: bi => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+bi];
      if (!b) return;
      S.ordered = S.ordered || {};
      if (b.ordered) {                       // 点第二次 = 撤销
        const rec = S.ordered[b.deliver];
        if (rec && rec.added) {
          const back = {};
          rec.added.forEach(x => { back[x.key] = (back[x.key] || 0) + x.g; });
          C.consumeInv(S, back);
        }
        delete S.ordered[b.deliver];
        save(); viewShop(); toast('已撤销，库存扣回去了'); return;
      }
      if (!b.items.length) return toast('这单没有要买的东西');
      const added = [];
      b.items.forEach(x => {
        const g = x.packs * x.specG;
        C.addInv(S, x.key, g);
        added.push({ key: x.key, g });
      });
      /* 买回来的调料：库存页那些"待补充"标记可以撤掉了 */
      S.pantry = S.pantry || {};
      const wasLow = [];
      b.items.forEach(x => {
        const it = C.ING[x.key];
        if (it && it.cat === '调料' && S.pantry[x.key] === 'low') { delete S.pantry[x.key]; wasLow.push(it.name); }
      });
      S.ordered[b.deliver] = { at: today(), total: b.pay, added };
      save(); viewShop();
      toast(`已记进库存：${added.length} 样${wasLow.length ? '（' + wasLow.join('、') + ' 已标回充足）' : ''}`);
    },
    done: d => {
      const m = mealForDate(d);
      if (!m || !(m.dishes || []).length) return toast('这顿还没排菜');
      if (m.done) {                          // 撤销：把扣掉的加回去
        const back = m.deducted || {};
        Object.keys(back).forEach(k => C.addInv(S, k, back[k]));
        setMeal(d, { done: false, deducted: null });
        save(); sheetMeal(d); toast('已撤销，库存加回去了'); return;
      }
      const needs = C.mealNeeds(S, m);
      /* 可选加的食材：家里有就顺手用掉（不确定你加没加，按"有就用"）。不报缺货。 */
      (m.dishes || []).forEach(id => {
        const d = DISH[id]; if (!d) return;
        const sc = C.dishScale(S, m);
        (d.ing || []).forEach(x => {
          if (!x.opt) return;
          const have = C.invQty(S, x.key, m.date || today());
          if (have > 0) needs[x.key] = Math.min(have, x.g * sc);
        });
      });
      const r = C.consumeInv(S, needs);
      setMeal(d, { done: true, deducted: r.used });
      save(); sheetMeal(d);
      const n = Object.keys(r.used).length, s = Object.keys(r.short).length;
      toast(s ? `已扣库存 ${n} 样，其中 ${s} 样库存不够` : `已扣库存 ${n} 样`);
    },
    paid: i => sheetPaid(+i),
    setpaid: () => {
      const v = +$('#paidv').value;
      if (!(v > 0)) return toast('填一下实付金额');
      const sh = C.shopping(S.weekStart, S), b = sh.batches[shopBatch];
      const f = Math.max(0.5, Math.min(1.3, v / (b.rawTotal || b.total || 1)));
      S.priceFactor = Math.round(f * 1000) / 1000;
      S.paid = S.paid || {};
      S.paid[S.weekStart + ':' + (b.order || shopBatch)] = { est: b.total, paid: Math.round(v * 100) / 100, at: today() };
      save(); hideSheet(); viewShop();
      toast(`已校准：以后按标价的 ${Math.round(S.priceFactor * 100)}% 估`);
    },
    resetprice: () => { S.priceFactor = 1; S.paid = {}; save(); viewShop(); toast('已恢复七鲜标价'); },
    setrice: v => { S.settings.riceGrams = Math.max(30, Math.min(500, +v || 130)); save(); viewSet(); },
    setcooked: v => {
      const n = +v;
      if (!v || !(n > 0)) delete S.settings.cookedGrams;
      else S.settings.cookedGrams = Math.max(50, Math.min(2000, Math.round(n)));
      save(); viewSet();
    },
    setmeat: n => { S.settings.meatPerWeek = +n; save(); viewSet(); },
    shopmode: m => { S.settings.shopMode = m === 'week' ? 'week' : 'auto'; shopBatch = 0; save(); viewSet(); },
    setlead: n => { S.settings.shopLead = Math.max(0, Math.min(4, +n || 0)); shopBatch = 0; save(); viewSet(); },
    autoexec: m => {
      S.settings.autoExec = m === 'manual' ? 'manual' : 'auto';
      save(); render(); viewSet();
      toast(S.settings.autoExec === 'auto' ? '以后自动按计划扣库存' : '改回每步手动确认');
    },
    setstaple: k => { S.settings.staple = k; save(); viewSet(); },
    seteaters: n => { S.settings.eatersDefault = +n; save(); viewSet(); },
    goto: t => { S.tab = t; if (t === 'shop') shopBatch = -1; save(); render(); },
    addprofile: () => { S.profiles.push({ id: 'p' + Date.now(), name: '家人', portion: 1 }); save(); viewSet(); },
    delprofile: i => {
      if (S.profiles.length <= 1) return toast('至少留一个人');
      const gone = S.profiles[+i];
      S.profiles.splice(+i, 1);
      /* 从各天的"谁吃"里去掉，别留孤儿 id */
      Object.values(S.plans || {}).forEach(p => (p.days || []).forEach(m => {
        if (m.eaters) { m.eaters = m.eaters.filter(x => x !== gone.id); if (!m.eaters.length) delete m.eaters; }
      }));
      /* 按日期记的那份也要清，不然重排又会把这个已经删掉的人贴回来 */
      Object.keys(S.eatersByDate || {}).forEach(d => {
        S.eatersByDate[d] = (S.eatersByDate[d] || []).filter(x => x !== gone.id);
        if (!S.eatersByDate[d].length) delete S.eatersByDate[d];
      });
      if ((S.settings.eatersDefault || 1) > S.profiles.length) S.settings.eatersDefault = S.profiles.length;
      save(); viewSet(); renderTop(); toast(`已删除 ${gone.name}`);
    },
    addinv: () => sheetAddInv(),
    saveinv: () => {
      let key = $('#invkey').value;
      const v = +$('#invg').value || 0;
      const u = $('#invunit').value;
      const days = +$('#invdays').value || 7;
      if (key === '__new__') {
        const nm = ($('#newname').value || '').trim();
        if (!nm) return toast('先给它起个名字');
        const cat = $('#newcat').value;
        key = 'x' + Date.now().toString(36);
        const made = { key, name: nm, cat, shelf: days, freeze: 0, unit: null, per: null, sku: null, pantry: false, kcal: 0, custom: true };
        S.customIng = S.customIng || [];
        S.customIng.push(made);
        C.ING[key] = made;
      }
      const it = ING[key] || {};
      const g = u === 'g' || !it.per ? v : Math.round(v * it.per * 10) / 10;
      S.inventory.push({ id: uid(), key, g, exp: C.addD(today(), days) });
      save(); hideSheet(); render();
      toast(it.custom ? '已记录，下次能直接选它' : '已记录');
    },
    archive: id => {
      const d = dishById(id); if (!d) return;
      S.archived = S.archived || [];
      if (S.archived.indexOf(id) < 0) S.archived.push(id);
      save();
      const inPlan = (plan(S.weekStart) || { days: [] }).days.some(m => (m.dishes || []).indexOf(id) >= 0);
      libTab = 'mine'; viewLib();
      toast(inPlan ? `${d.name} 已移出（本周计划里还在，想换掉点那顿）` : `${d.name} 已移到备选库`);
    },
    restore: id => {
      S.archived = (S.archived || []).filter(x => x !== id);
      save(); hideSheet();
      if (S.tab === 'lib') { libTab = 'arch'; viewLib(); } else render();
      toast('已加回菜谱');
    },
    editinv: id => sheetEditInv(id),
    saveedit: id => {
      const x = (S.inventory || []).find(v => v.id === id); if (!x) return;
      const it = ING[x.key] || {};
      const v = +$('#edg').value || 0, u = $('#edunit').value;
      x.g = (u === 'g' || !it.per) ? v : Math.round(v * it.per * 10) / 10;
      x.exp = C.addD(today(), Math.max(0, +$('#eddays').value || 0));
      save(); hideSheet(); render(); toast('已更新');
    },
    ptoggle: key => { if (S.pantry[key] === 'low') delete S.pantry[key]; else S.pantry[key] = 'low'; save(); viewInv(); },
    delinv: id => {
      const x = (S.inventory || []).find(v => v.id === id);
      S.inventory = (S.inventory || []).filter(v => v.id !== id);
      save(); hideSheet(); render();
      toast(x ? `已删除 ${(ING[x.key] || {}).name || x.key}` : '已删除');
    },
    export: () => {
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `晚饭计划-${today()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    },
    import: () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
      inp.onchange = () => {
        const f = inp.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = () => { try { const o = JSON.parse(r.result); Object.assign(S, o); save(); render(); toast('已导入'); } catch (e) { toast('文件读不出来'); } };
        r.readAsText(f);
      };
      inp.click();
    },
    reset: () => { if (confirm('确定清空所有计划和库存？')) { S = DEF(); save(); render(); } },
    copy: i => {
      const sh = C.shopping(S.weekStart, S), b = sh.batches[+i];
      const txt = C.copyText(b);
      const done = () => toast('已复制，去七鲜粘贴搜');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, () => fallbackCopy(txt, done));
      else fallbackCopy(txt, done);
    }
  };
  let CURRENT_PICK = null;
  function fallbackCopy(txt, cb) {
    const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); cb(); } catch (e) { toast('复制失败，长按选择'); }
    document.body.removeChild(ta);
  }

  document.addEventListener('click', e => {
    if (Date.now() - gestureAt < 450) { gestureAt = 0; return; }   // 刚左滑/长按过，这次点击不算
    const el = e.target.closest('[data-act]');
    if (!el || !ACT[el.dataset.act]) return;
    /* 输入框/下拉框靠 onchange 走，别在点击时把它们当成动作触发（否则点一下就被重置） */
    if (el.matches('input, select, textarea')) return;
    const a = el.dataset.act;
    if (a === 'picker') CURRENT_PICK = el.dataset.arg;
    ACT[a](el.dataset.arg);
  });
  document.querySelectorAll('#tabbar button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; if (S.tab === 'shop') shopBatch = -1; save(); render(); window.scrollTo(0, 0); });
  $('#btnPrev').onclick = () => { S.weekStart = C.addD(S.weekStart, -7); shopBatch = -1; save(); render(); };
  $('#btnNext').onclick = () => { S.weekStart = C.addD(S.weekStart, 7); shopBatch = -1; save(); render(); };

  const h0 = (() => { try { return (location.hash || '').replace('#', ''); } catch (e) { return ''; } })();
  if (TABS.indexOf(h0) >= 0) { S.tab = h0; if (h0 === 'shop') shopBatch = -1; }
  render();
  if (!S.seen) { S.seen = true; save(); }
  try {
    window.addEventListener('hashchange', () => {
      const h = (location.hash || '').replace('#', '');
      if (TABS.indexOf(h) >= 0 && h !== S.tab) { S.tab = h; render(); }
    });
  } catch (e) {}
  // 调试入口：?ui=dish:d_xxx / meal:2026-11-02 / pick:2026-11-02，?demo=1 自动排一周，方便截图和验收
  try {
    const qs = new URLSearchParams(location.search);
    if (qs.get('demo') && !S.plans[S.weekStart]) regenerate();
    const ui = qs.get('ui');
    if (ui) {
      if (ui.startsWith('dish:')) sheetDish(ui.slice(5), 1);
      else if (ui.startsWith('edit:')) sheetEditDish(ui.slice(5));
      else if (ui.startsWith('lib:')) { S.tab = 'lib'; libTab = ui.slice(4) || 'mine'; render(); }
      else if (ui === 'addp') { S.profiles.push({ id: 'px' + Date.now(), name: '家人', portion: 1 }); S.tab = 'set'; save(); render(); }
      else if (ui === 'two') {
        /* 截图用：造一个"两个人吃"的场景 —— 家里两个人，明天和后天一起吃 */
        if (S.profiles.length < 2) S.profiles.push({ id: 'p2x', name: '家人', portion: 1 });
        const d1 = C.addD(today(), 1), d2 = C.addD(today(), 2);
        const ids = S.profiles.slice(0, 2).map(p => p.id);
        S.eatersByDate[d1] = ids; S.eatersByDate[d2] = ids;
        [d1, d2].forEach(d => { const m = mealForDate(d); if (m) setEaters(d, ids); });
        S.tab = 'week'; save(); render();
      }
      else if (ui.startsWith('buydate:')) ACT.buydate(+ui.slice(8));
      else if (ui.startsWith('buy')) {
        const i = (C.shopping(S.weekStart, S).batches || []).findIndex(x => x.items.length);
        if (i >= 0) { shopBatch = i; sheetBuy(i); }
      }
      else if (ui.startsWith('eaters:')) sheetEaters(ui.slice(7));
      else if (ui === 'twosheet') {
        if (S.profiles.length < 2) S.profiles.push({ id: 'p2x', name: '家人', portion: 1 });
        const d1 = C.addD(today(), 1);
        const ids = S.profiles.slice(0, 2).map(p => p.id);
        S.eatersByDate[d1] = ids; setEaters(d1, ids);
        S.tab = 'week'; save(); render(); sheetEaters(d1);
      }
      else if (ui === 'flex') {
        const d1 = C.addD(today(), 1), pw = C.mondayOf(d1);
        if (!S.plans[pw]) S.plans[pw] = C.generate(pw, S);
        const mm = S.plans[pw].days.find(x => x.date === d1);
        if (mm) { mm.status = 'cook'; mm.dishes = ['d49']; mm.rice = 0; }
        S.tab = 'shop'; save(); render();
      }
      else if (ui === 'twomeal') {
        if (S.profiles.length < 2) S.profiles.push({ id: 'p2x', name: '家人', portion: 1 });
        const d1 = C.addD(today(), 1);
        const ids = S.profiles.slice(0, 2).map(p => p.id);
        S.eatersByDate[d1] = ids; setEaters(d1, ids);
        S.tab = 'week'; save(); render(); sheetMeal(d1);
      }
      else if (ui === 'uses') {
        /* 截图用：把第一张单里所有"用在几道菜"都展开 */
        S.tab = 'shop'; shopBatch = -1; render();
        const sh0 = C.shopping(S.weekStart, S);
        const bi0 = Math.min(Math.max(shopBatch, 0), sh0.batches.length - 1);
        (sh0.batches[bi0].items || []).forEach(x => { usesOpen[bi0 + ':' + x.key] = true; });
        viewShop();
      }
      else if (ui.startsWith('meal:')) sheetMeal(ui.slice(5));
      else if (ui.startsWith('flow:')) sheetFlow(ui.slice(5));
      else if (ui.startsWith('buy:')) sheetBuy(ui.slice(4));
      else if (ui.startsWith('pick:')) sheetPicker(ui.slice(5));
    }
  } catch (e) {}

  // 测试钩子（浏览器里无副作用，node 里用来驱动渲染做断言）
  window.__app = {
    ACT, render, sheetDish, sheetMeal, sheetPicker, sheetFlow, sheetBuy, sheetEaters,
    showSheet, hideSheet,
    get state() { return S; }, set state(v) { S = v; }, save
  };
})();
