/* 番茄小说网作家后台自动化脚本
 * 设计原则：不依赖 class 名（番茄用的是构建后随机化的类名），
 * 一律按「可见文本 / placeholder / 结构位置」定位，并且每步失败都回传
 * 当前页面的按钮与输入框清单，方便第一次运行时据此修正。
 */
(function () {
  const FQ = {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = (el) => ((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, ' ').trim();
  const norm = (s) => (s || '').replace(/[\s\u3000\u00a0]/g, '');
  const area = (el) => {
    const r = el.getBoundingClientRect();
    return r.width * r.height;
  };

  // 后台界面上的固定文案，绝不是书名 / 卷名 —— 只靠字号筛会被这些按钮污染
  const UI_WORD =
    /^(章节管理|新建章节|创建章节|新建书|新建作品|创建新书|作品管理|作品相关|创作中心|首页|数据中心|评论管理|消息|设置|帮助|退出登录|退出|全部|搜索|搜索章节|筛选|排序|更多|编辑|删除|查看|上传|下载|发布|已发布|连载中|已完结|签约|未签约|草稿|审核中|待审核|审核状态|新建|分卷管理|编辑分卷|确定|取消)$/;
  const UI_NOISE =
    /(章节管理|新建章节|创建章节|审核状态|搜索章节|编辑分卷|作品管理|作品相关|连载模式|完本模式|签约状态|字数统计|上一页|下一页|每页|共\s*\d+\s*条|已发布|连载中|已完结|万字)/;

  function vis(el, allowHidden) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    if (!allowHidden && parseFloat(st.opacity || '1') < 0.05) return false;
    return true;
  }

  // 只认「最内层」元素：子元素文字和自己一样就不算，避免点到整块容器
  function inner(el) {
    for (const c of el.children) if (T(c) === T(el)) return false;
    return true;
  }

  function pool(allowHidden) {
    const sel = 'button,a,div,span,p,li,label,td,[role="button"],[role="option"],[role="radio"],h1,h2,h3,h4';
    return [...document.querySelectorAll(sel)].filter((e) => vis(e, allowHidden) && inner(e));
  }

  function isDisabled(el) {
    let cur = el;
    for (let i = 0; i < 4 && cur; i++) {
      if (cur.disabled === true) return true;
      if (cur.getAttribute && cur.getAttribute('aria-disabled') === 'true') return true;
      const cls = (cur.className || '') + '';
      if (/\bdisabled\b|is-disabled|-disabled/i.test(cls)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function findByText(texts, opts) {
    opts = opts || {};
    const want = Array.isArray(texts) ? texts : [texts];
    const list = pool(opts.allowHidden);
    let best = null;
    for (const el of list) {
      if (opts.skipDisabled && isDisabled(el)) continue;
      const t = T(el);
      if (!t) continue;
      for (const w of want) {
        const hit = opts.exact ? t === w : t === w || t.indexOf(w) >= 0;
        if (!hit) continue;
        const r = el.getBoundingClientRect();
        if (r.width > (opts.maxW || 460) || r.height > (opts.maxH || 140)) continue;
        const a = r.width * r.height;
        if (!best || a < best.area) best = { el, area: a, text: t };
      }
    }
    return best;
  }

  // 诊断用：失败时把页面上能点的东西带回去
  function buttons(limit) {
    const out = [];
    for (const el of pool(false)) {
      const t = T(el);
      if (!t || t.length > 24) continue;
      if (out.indexOf(t) >= 0) continue;
      out.push(t);
      if (out.length >= (limit || 40)) break;
    }
    return out;
  }

  function inputs() {
    return [...document.querySelectorAll('input,textarea')]
      .filter((e) => vis(e))
      .slice(0, 12)
      .map((e) => ({
        ph: e.getAttribute('placeholder') || '',
        type: e.getAttribute('type') || e.tagName.toLowerCase(),
        val: e.value || '',
      }));
  }

  function clickText(texts, opts) {
    const hit = findByText(texts, opts);
    if (!hit) return { ok: false, why: 'not-found', buttons: buttons() };
    hit.el.scrollIntoView({ block: 'center' });
    hit.el.click();
    return { ok: true, text: hit.text };
  }

  // React 受控组件必须走原生 setter + input 事件，直接改 value 不生效
  function setValue(el, val) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    el.focus();
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return el.value;
  }

  function editorEl() {
    const cands = [...document.querySelectorAll('[contenteditable="true"],.ProseMirror,textarea')]
      .filter((e) => vis(e) && !e.closest('[contenteditable="false"]'));
    if (!cands.length) return null;
    cands.sort((a, b) => area(b) - area(a));
    return cands[0];
  }

  // ---------- 页面状态 ----------

  FQ.ready = function () {
    return { url: location.href, title: document.title, hasBody: !!document.body };
  };

  // 是否已经在某个写作/管理页
  // 注意：书籍列表页的书卡上也有「章节管理」四个字，不能拿它当判据，
  // 只有出现「新建章节」按钮或分卷下拉才算真的在章节管理页。
  // 另外编辑页顶部也显示「书名 第二卷：名字」和分卷下拉，所以必须再排掉编辑页/发布页。
  FQ.stage = function () {
    const t = T(document.body);
    const hasNew = !!findByText(['新建章节'], { maxW: 280, maxH: 90 });
    const hasVol = pool(false).some((e) => isVol(T(e)));
    const hasTitle = !!document.querySelector('input[placeholder*="标题"],textarea[placeholder*="标题"]');
    const hasBody = !!editorEl();
    const hasPub = t.indexOf('发布设置') >= 0;
    const hasCorrect = t.indexOf('智能纠错') >= 0;
    const inEditor = hasTitle || hasPub;
    const manage = (hasNew || hasVol) && !inEditor;
    return {
      url: location.href,
      newChapter: hasNew,
      volume: hasVol,
      editor: hasTitle,
      bodyEditor: hasBody,
      publish: hasPub,
      correct: hasCorrect,
      manage: manage,
      books: /book-manage/.test(location.href) && !manage && !inEditor,
    };
  };

  FQ.probe = function () {
    return {
      url: location.href,
      title: document.title,
      stage: FQ.stage(),
      buttons: buttons(60),
      inputs: inputs(),
      hasEditor: !!editorEl(),
      bodySample: T(document.body).slice(0, 300),
    };
  };

  // ---------- 书籍管理页 ----------

  // 一张书卡里挑书名：只认最内层、字号最大的那段文字，且排除所有固定文案
  function titleIn(card) {
    // 优先用后台语义类名（番茄两种书卡：.info-content-title / .completion-book-item-title）
    const hint = card.querySelector(
      '.info-content-title,.completion-book-item-title,[class*="item-title"],[class*="book-title"],[class*="book-name"]'
    );
    if (hint) {
      const ht = T(hint);
      if (ht && ht.length >= 2 && ht.length <= 30 && !UI_WORD.test(ht) && !UI_NOISE.test(ht)) return ht;
    }
    let best = null;
    for (const e of card.querySelectorAll('*')) {
      if (!vis(e, true)) continue;
      if (!inner(e)) continue;
      // 按钮区里的文案（作品相关 / 章节管理 / 创建章节）不是书名
      if (e.closest && e.closest('button,[role="button"],[class*="right-btns"],[class*="btn"]')) continue;
      const t = T(e);
      if (!t || t.length < 2 || t.length > 30) continue;
      if (UI_WORD.test(t) || UI_NOISE.test(t)) continue;
      if (/^\s*第\s*[0-9０-９一二三四五六七八九十百千]{1,6}\s*章/.test(t)) continue;  // 章节标题
      if (/最近更新|^共\s*\d/.test(t)) continue;
      if (/\d{4}-\d{1,2}-\d{1,2}/.test(t)) continue;            // 日期
      if (/^\d+(\.\d+)?\s*(万|千|字|个|章|人)?$/.test(t)) continue; // 纯数字/统计
      const st = getComputedStyle(e);
      const fs = parseFloat(st.fontSize) || 0;
      const fw = parseInt(st.fontWeight) || 400;
      if (fs < 13) continue;
      const score = fs * 10 + (fw >= 500 ? 6 : 0) - t.length * 0.15;
      if (!best || score > best.score) best = { t: t, score: score };
    }
    return best ? best.t : null;
  }

  FQ.books = function () {
    const out = [];
    const push = (raw) => {
      const t = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length < 2 || t.length > 30) return;
      if (UI_WORD.test(t) || UI_NOISE.test(t)) return;
      if (/^\s*第\s*[0-9０-９一二三四五六七八九十百千]{1,6}\s*章/.test(t)) return;  // 章节标题不是书名
      if (/最近更新/.test(t)) return;
      // 导航条/侧栏被整段拼起来时会带好几个空格（「小说网 作家课堂 作家福利 …」），
      // 真实书名最多一个空格，直接扔掉
      if ((t.match(/\s/g) || []).length >= 2) return;
      if (out.indexOf(t) < 0) out.push(t);
    };

    // 甲案（首选）：走语义类名。番茄后台有两种书卡——
    // 连载中 .home-book-item（书名 .info-content-title）、
    // 已完结 .completion-book-item（书名 .completion-book-item-title），
    // 书名和「作品相关/章节管理/创建章节」按钮是完全分开的两块结构。
    const cards = [...document.querySelectorAll(
      '.home-book-item,.completion-book-item,[class*="book-card"]'
    )].filter((e) => vis(e, true));
    for (const c of cards) push(titleIn(c));
    if (out.length) return out;

    // 乙案：以「章节管理」按钮为锚点，向上爬到"整张书卡"这一层。
    // 关键：按钮自己那一排（.right-btns）也满足"只有一个章节管理"，
    // 所以要一路爬到最外层仍然只含一个章节管理的容器，并且它得够"胖"（含统计数据）。
    const anchors = pool(true).filter((e) => T(e) === '章节管理');
    const picked = [];
    for (const a of anchors) {
      let cur = a;
      let card = null;
      for (let i = 0; i < 10 && cur.parentElement; i++) {
        cur = cur.parentElement;
        const txt = T(cur);
        if (txt.length > 400) break;
        if ((txt.match(/章节管理/g) || []).length !== 1) break;   // 已经爬到多本书的外层
        if (txt.length < 20) continue;                            // 按钮排而已
        card = cur;                                               // 继续往上，取最外层
      }
      if (card && picked.indexOf(card) < 0) picked.push(card);
    }
    for (const c of picked) push(titleIn(c));
    if (out.length) return out;

    // 丙案（最后兜底）：字号 + 卡片特征
    const seen = {};
    for (const e of pool(false)) {
      const t = T(e);
      if (!t || t.length < 2 || t.length > 40) continue;
      if (UI_WORD.test(t) || UI_NOISE.test(t)) continue;
      if (/^\s*第\s*[0-9０-９一二三四五六七八九十百千]{1,6}\s*章/.test(t)) continue;
      if (/最近更新/.test(t)) continue;
      if (e.closest && e.closest('button,[role="button"],[class*="right-btns"],[class*="btn"]')) continue;
      const st = getComputedStyle(e);
      const fs = parseFloat(st.fontSize) || 0;
      if (fs < 13) continue;
      let p = e;
      let ok = false;
      for (let i = 0; i < 8 && p; i++) {
        const pt = T(p);
        if (pt.indexOf('章节管理') >= 0 || /已发布|连载模式|完本模式|签约/.test(pt)) {
          ok = true;
          break;
        }
        p = p.parentElement;
      }
      if (!ok || seen[t]) continue;
      seen[t] = 1;
      push(t);            // 走同一套过滤：导航拼接文本、章节行都不要
    }
    return out;
  };


  // 鼠标移到书卡上，「章节管理」按钮才会出现
  FQ.openBook = async function (title) {
    if (!title) return { ok: false, why: 'no-title' };
    const nodes = [...document.querySelectorAll('div,li,section')]
      .filter((e) => vis(e) && T(e).indexOf(title) >= 0)
      .sort((a, b) => area(a) - area(b));
    if (!nodes.length) return { ok: false, why: 'book-not-found', books: FQ.books() };

    // 从最贴近书名的那层往上爬，找到真正承载按钮的卡片
    let card = null;
    for (const n of nodes.slice(0, 12)) {
      let cur = n;
      for (let i = 0; i < 6 && cur; i++) {
        if (T(cur).indexOf('章节管理') >= 0) {
          card = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (card) break;
    }
    if (!card) {
      // 按钮是 hover 后才渲染的，先拿书名往上两层的容器当悬停目标
      card = nodes[0];
      for (let i = 0; i < 3 && card.parentElement; i++) {
        if (area(card) > 60000) break;
        card = card.parentElement;
      }
    }
    card.scrollIntoView({ block: 'center' });
    for (const t of ['mouseover', 'mouseenter', 'mousemove']) {
      card.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: 10, clientY: 10 }));
    }
    await sleep(450);
    const btn = findByText(['章节管理'], { allowHidden: true, maxW: 240, maxH: 70 });
    if (!btn) return { ok: false, why: 'no-manage-button', buttons: buttons() };
    btn.el.click();
    return { ok: true };
  };

  // ---------- 章节管理页：选卷 ----------

  // 卷名形如「第二卷：圣歌与暗金」。
  // 老版本只要求"整段文本里出现一次 第X卷"，于是「第二卷：圣歌与暗金 审核状态 全部
  // 搜索章节 设置编辑分卷新建章节」这种外层容器也被当成卷名。现在收紧：
  //   · 必须是 第X卷 开头，之后可选一个冒号 + 卷名
  //   · 卷名里不允许有空格（容器拼接必然带空格）、不允许超过 16 字
  //   · 不允许命中任何后台固定文案
  const VOL_RE = /^第([0-9０-９]{1,4}|[一二三四五六七八九十百零〇]{1,6})卷\s*(?:[:：]\s*(.*))?$/;

  function volName(t) {
    if (!t) return null;
    const s = String(t).replace(/\s+/g, ' ').trim();
    if (s.length > 24) return null;
    if (UI_NOISE.test(s) || UI_WORD.test(s)) return null;
    const m = s.match(VOL_RE);
    if (!m) return null;
    const name = (m[2] || '').trim();
    if (/\s/.test(name)) return null;
    if (name.length > 16) return null;
    return s;
  }

  function isVol(t) {
    return volName(t) !== null;
  }

  // 是否在下拉浮层里的「选项」。优先靠 role=option（语义属性不会被打包随机化），
  // 退化再用文本特征区分——触发器在页面流里，选项在浮层里。
  function isOptionEl(el) {
    let cur = el;
    for (let i = 0; i < 6 && cur; i++) {
      const role = cur.getAttribute && cur.getAttribute('role');
      if (role === 'option') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function volEls() {
    return pool(false).filter((e) => isVol(T(e)));
  }

  // 触发器 = 不在 role=option 浮层里的那个（页面上通常只有一个）
  function volTrigger() {
    const els = volEls();
    return els.find((e) => !isOptionEl(e)) || els[0] || null;
  }

  // 卷序号，用来把下拉里的乱序（新版在前）排成 第一卷、第二卷…
  function volNo(s) {
    const m = String(s || '').match(/^第([0-9０-９]{1,4}|[一二三四五六七八九十百零〇]{1,6})卷/);
    if (!m) return 9999;
    const d = m[1].replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    if (/^\d+$/.test(d)) return parseInt(d, 10);
    const num = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    let total = 0;
    let cur = 0;
    for (const ch of d) {
      if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
      else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
      else if (num[ch] !== undefined) cur = num[ch];
    }
    return total + cur;
  }

  function volList(arr) {
    const out = [];
    for (const t of arr) {
      const n = volName(t);
      if (n && out.indexOf(n) < 0) out.push(n);
    }
    out.sort((a, b) => volNo(a) - volNo(b));
    return out;
  }

  // 读全部分卷。下拉没展开时只有一个触发器，此时点开它枚举选项，读完再点回去收起，
  // 这样界面状态确定（pickVolume 永远从"收起"开始，不会因为误点把已展开的菜单关掉）。
  FQ.volumes = async function () {
    let els = volEls();
    let opts = els.filter(isOptionEl).map(T);
    let weOpened = false;
    if (opts.length <= 1) {
      const trg = volTrigger();
      if (!trg) return [];
      trg.click();
      await sleep(520);
      weOpened = true;
      els = volEls();
      opts = els.filter(isOptionEl).map(T);
      if (opts.length <= 1) {
        // 有些模板没有 role=option：退化成"去掉触发器后剩下的"
        const rest = els.filter((e) => e !== volTrigger());
        opts = rest.length ? rest.map(T) : els.map(T);
      }
      const t2 = volTrigger();
      if (t2) { t2.click(); await sleep(220); }   // 收起
    }
    const list = volList(opts);
    // 触发器上显示的当前卷也补进来（浮层只渲染可视区域时可能漏掉它）
    const trg = volTrigger();
    if (trg) {
      const cur = volName(T(trg));
      if (cur && list.indexOf(cur) < 0) list.push(cur);
      if (cur) list.sort((a, b) => volNo(a) - volNo(b));
    }
    return list;
  };

  // 合成 click 很多 React 下拉不认（option 常监听 pointerdown/mousedown），
  // 这里走完整事件序列再兜一个原生 click。
  function realClick(el) {
    const r = el.getBoundingClientRect();
    const base = {
      bubbles: true, cancelable: true, view: window,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
    };
    try { el.dispatchEvent(new PointerEvent('pointerdown', base)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mousedown', base));
    try { el.dispatchEvent(new PointerEvent('pointerup', base)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mouseup', base));
    el.click();
  }

  FQ.pickVolume = async function (name) {
    const want = String(name || '').replace(/\s+/g, '');
    let opts = [];

    // 最多试 3 轮：点开触发器 → 枚举选项；单卷书点完也只有一项，交给下面兜底
    for (let attempt = 0; attempt < 3; attempt++) {
      const els = volEls();
      if (!els.length && !volTrigger()) return { ok: false, why: 'no-volume', buttons: buttons() };

      let cand = els.filter(isOptionEl);
      if (cand.length <= 1) {
        const trg = volTrigger();
        const rest = els.filter((e) => e !== trg);
        if (rest.length > 1) cand = rest;          // 无 role=option 的模板
      }
      if (cand.length > 1) { opts = cand; break; }

      const trg = volTrigger();
      if (!trg) break;
      realClick(trg);
      await sleep(520);
    }

    if (!opts.length) {
      // 单卷书 / 菜单没展开：只要当前卷就是要的卷，也算成功
      const cur = FQ.currentVolume();
      if (want && cur && cur.replace(/\s+/g, '') === want) return { ok: true, picked: cur, single: true, verified: true };
      return { ok: false, why: 'volume-not-found', options: cur ? [cur] : [] };
    }

    let target = null;
    if (want) target = opts.find((e) => T(e).replace(/\s+/g, '') === want);
    if (!target && want) target = opts.find((e) => T(e).replace(/\s+/g, '').indexOf(want) >= 0);
    if (!target) {
      if (want) return { ok: false, why: 'volume-not-found', options: opts.map(T) };
      target = opts[opts.length - 1];
    }
    target.scrollIntoView({ block: 'center' });
    realClick(target);
    await sleep(600);
    // 关键：回读触发器文本。合成点击可能没被下拉组件接受（state 没变），
    // 或选中后又被页面回落——不回读就会"假成功"，章节传错卷。
    const cur = FQ.currentVolume();
    const curKey = (cur || '').replace(/\s+/g, '');
    if (want && (!curKey || curKey.indexOf(want) < 0)) {
      return {
        ok: false, why: 'volume-mismatch',
        picked: cur || '', wanted: T(target), options: opts.map(T),
      };
    }
    return { ok: true, picked: cur || T(target), verified: true, options: opts.map(T) };
  };

  FQ.currentVolume = function () {
    const trg = volTrigger();
    if (!trg) return '';
    return volName(T(trg)) || '';
  };

  // ---------- 编辑页头部分卷：头部「第X卷」触发器 → 分卷弹窗 → 选卷 → 确定 ----------
  // 实测：新建章节继承的是页面的「当前卷」，章节管理页选的卷不一定带过来，
  // 所以进编辑页后要再核对一次，不对就在这页的「分卷」弹窗里换。

  // 分卷弹窗容器：从「确定」按钮往上找同时包含「分卷」标题的祖先。
  // 坑：不能只找含「分卷」文本的祖先——底部一行「新建分卷/取消/确定」也含「分卷」，
  // 会把 footer 误当弹窗，选项不在里面，筛选出来是空的（表现为 no-options）。
  function volDialog() {
    const ok = findByText(['确定'], { exact: true, maxW: 260, maxH: 90 });
    if (!ok) return null;
    // 首选：包含独立「分卷」标题元素的最小祖先
    const ttl = findByText(['分卷'], { exact: true, maxW: 300, maxH: 90 });
    let n = ok.el;
    for (let i = 0; i < 10 && n && n !== document.body; i++) {
      if (ttl && n.contains(ttl.el)) return n;
      n = n.parentElement;
    }
    // 兜底：包含 ≥2 个卷名元素的最小祖先（footer 只有「新建分卷」，会被「新建」排除）
    n = ok.el;
    for (let i = 0; i < 10 && n && n !== document.body; i++) {
      const hits = pool(false).filter(
        (e) => n.contains(e) && isVol(T(e)) && T(e).indexOf('新建') < 0
      ).length;
      if (hits >= 2) return n;
      n = n.parentElement;
    }
    return null;
  }

  FQ.editorVolume = function () {
    const trg = volTrigger();
    return trg ? (volName(T(trg)) || '') : '';
  };

  FQ.pickEditorVolume = async function (name) {
    const want = String(name || '').replace(/\s+/g, '');
    if (!want) return { ok: false, why: 'no-target' };

    // 已经是目标卷 → 直接成功
    const cur0 = FQ.editorVolume();
    if (cur0 && cur0.replace(/\s+/g, '').indexOf(want) >= 0)
      return { ok: true, picked: cur0, verified: true, already: true };

    const trg = volTrigger();
    if (!trg) return { ok: false, why: 'no-trigger', buttons: buttons() };

    // 弹窗可能上次尝试后还开着：先探测，开着就别再点触发器（会把它关掉）
    let dlg = volDialog();
    if (!dlg) {
      realClick(trg);
      await sleep(700);
      dlg = volDialog();
    }
    if (!dlg) return { ok: false, why: 'no-dialog', buttons: buttons() };

    // 弹窗内的卷选项：卷名元素，排除「新建分卷」这类控件
    const opts = pool(false).filter(
      (e) => dlg.contains(e) && isVol(T(e)) && T(e).indexOf('新建') < 0
    );
    if (!opts.length) return { ok: false, why: 'no-options', buttons: buttons() };

    const target =
      opts.find((e) => T(e).replace(/\s+/g, '') === want) ||
      opts.find((e) => T(e).replace(/\s+/g, '').indexOf(want) >= 0);
    if (!target) return { ok: false, why: 'volume-not-found', options: opts.map(T) };

    target.scrollIntoView({ block: 'center' });
    realClick(target);
    await sleep(300);

    // 点「确定」提交
    const okBtn = findByText(['确定'], { exact: true, maxW: 260, maxH: 90 });
    if (!okBtn) return { ok: false, why: 'no-confirm', buttons: buttons() };
    realClick(okBtn.el);
    await sleep(700);

    // 回读头部触发器文本核验（弹窗可能没接受合成点击）
    const cur = FQ.editorVolume();
    const curKey = (cur || '').replace(/\s+/g, '');
    if (!curKey || curKey.indexOf(want) < 0)
      return { ok: false, why: 'volume-mismatch', picked: cur || '', wanted: T(target) };
    return { ok: true, picked: cur, verified: true };
  };

  FQ.newChapter = function () {
    return clickText(['新建章节'], { maxW: 320, maxH: 90 });
  };

  FQ.chapterRows = function () {
    // 章节列表里每行标题形如「第25章 25矿道」
    const out = [];
    for (const e of pool(false)) {
      const t = T(e);
      if (!/^第?\d{1,4}\s*章?/.test(t) || t.length > 60) continue;
      out.push(t);
    }
    return out.slice(0, 40);
  };

  // ---------- 新建章：填章号 / 标题 / 正文 ----------

  // 番茄编辑页头部实测结构：
  //   .serial-editor-title
  //     .serial-editor-title-left  → <span>第</span><span class="left-input"><input></span><span>章</span>
  //     .serial-editor-title-right → <input placeholder="请输入标题">
  // 章号框没有 placeholder，只能按结构找；标题框有 placeholder，可作兜底锚点。
  function chapterFields() {
    let noEl = null;
    let titleEl = null;
    const row = document.querySelector('.serial-editor-title');
    if (row) {
      noEl = row.querySelector('.serial-editor-title-left input');
      titleEl =
        row.querySelector('input[placeholder*="标题"]') ||
        row.querySelector('.serial-editor-title-right input');
    }
    const all = [...document.querySelectorAll('input')].filter((e) => vis(e));
    if (!titleEl) {
      titleEl = all.find((e) => /标题/.test(e.getAttribute('placeholder') || '')) || null;
    }
    if (!noEl && titleEl) {
      // 退化成「标题框前面那个可见 input」
      const i = all.indexOf(titleEl);
      for (let k = i - 1; k >= 0; k--) {
        if (/选择|搜索|查询/.test(all[k].getAttribute('placeholder') || '')) continue;
        noEl = all[k];
        break;
      }
    }
    if (noEl === titleEl) noEl = null;
    return { noEl: noEl || null, titleEl: titleEl || null };
  }

  // 编辑页是否真的挂好了：两个输入框 + 正文编辑器都在。
  // 番茄是 SPA，会先渲染一版骨架再换成真编辑器 —— 太早写进去会被重建冲掉，
  // 表现为「日志说写好了，页面上却是空的」。
  let readyStamp = 0;
  FQ.editReady = function () {
    try {
      const f = chapterFields();
      const body = editorEl();
      if (!f.noEl || !f.titleEl || !body) return { ready: false, why: 'fields-missing' };
      if (!f.noEl.isConnected || !f.titleEl.isConnected) return { ready: false, why: 'detached' };
      if (!f.noEl.__fqStamp) f.noEl.__fqStamp = ++readyStamp;
      if (!f.titleEl.__fqStamp) f.titleEl.__fqStamp = ++readyStamp;
      return {
        ready: true,
        sig: f.noEl.__fqStamp + ':' + f.titleEl.__fqStamp,
        no: f.noEl.value,
        title: f.titleEl.value,
      };
    } catch (e) {
      return { ready: false, why: String(e).slice(0, 80) };
    }
  };

  // 就绪且「连续两次探测是同一批元素」→ 才算稳定
  let stableSig = '';
  let stableAt = 0;
  FQ.editStable = function (needMs) {
    const r = FQ.editReady();
    if (!r.ready) {
      stableSig = '';
      stableAt = 0;
      return r;
    }
    const now = Date.now();
    if (r.sig !== stableSig) {
      stableSig = r.sig;
      stableAt = now;
      return { ready: false, why: 'settling', sig: r.sig };
    }
    return { ready: true, sig: r.sig, stableMs: now - stableAt, no: r.no, title: r.title,
             needMs: needMs || 0 };
  };

  // 回读页面上的章号 / 标题 / 正文字数（确认真的写进去了、且没被重渲染冲掉）
  FQ.formState = function () {
    try {
      const f = chapterFields();
      const body = editorEl();
      return {
        no: f.noEl ? f.noEl.value : null,
        title: f.titleEl ? f.titleEl.value : null,
        chars: body ? norm(body.innerText || body.value || '').length : 0,
        sig: f.noEl && f.titleEl
          ? (f.noEl.__fqStamp || 0) + ':' + (f.titleEl.__fqStamp || 0)
          : '',
      };
    } catch (e) {
      return { no: null, title: null, chars: 0, sig: '' };
    }
  };

  FQ.fillChapter = function (no, title) {
    const res = { ok: false, no: null, title: null, sig: '', inputs: [] };
    try {
      const f = chapterFields();
      res.inputs = inputs();
      if (!f.noEl && !f.titleEl) {
        res.why = 'no-fields';
        res.buttons = buttons();
        return res;
      }
      if (f.noEl && no != null) {
        setValue(f.noEl, String(no));
        res.no = f.noEl.value;
      }
      if (f.titleEl && title != null) {
        setValue(f.titleEl, title);
        res.title = f.titleEl.value;
      }
      res.sig = f.noEl && f.titleEl
        ? (f.noEl.__fqStamp || 0) + ':' + (f.titleEl.__fqStamp || 0)
        : '';
      res.ok = res.no !== null || res.title !== null;
    } catch (e) {
      res.why = String(e).slice(0, 120);
    }
    return res;
  };

  FQ.fillBody = async function (text) {
    const el = editorEl();
    if (!el) return { ok: false, why: 'no-editor', inputs: inputs() };

    el.scrollIntoView({ block: 'center' });
    el.focus();
    el.click();
    await sleep(120);

    // 选中全部旧内容再插入，避免残留占位符
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('delete', false, null);
    } catch (e) {}

    let used = 'execCommand';
    try {
      document.execCommand('insertText', false, text);
    } catch (e) {
      used = 'none';
    }

    const got = () => norm(el.innerText || el.value || '');
    // insertText 常把换行吃掉，字数对不上就改用逐段写入
    if (got().length < norm(text).length * 0.9) {
      used = 'paragraphs';
      const esc = (s) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        setValue(el, text);
      } else {
        el.innerHTML = text
          .split('\n')
          .filter((l) => l.trim() !== '')
          .map((l) => '<p>' + esc(l) + '</p>')
          .join('');
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })
        );
      }
    }
    await sleep(150);
    return { ok: true, used: used, chars: got().length, want: norm(text).length };
  };

  FQ.bodyState = function () {
    const el = editorEl();
    const titleEl = [...document.querySelectorAll('input,textarea')].find(
      (e) => vis(e) && /标题/.test(e.getAttribute('placeholder') || '')
    );
    return {
      chars: el ? norm(el.innerText || el.value || '').length : 0,
      title: titleEl ? titleEl.value : '',
      url: location.href,
    };
  };

  // 番茄的校验失败提示条（例：「标题至少输入5个字，章节序号只支持阿拉伯数字」
  // 「正文至少输入1000字」）。等发布设置时看到它就不该继续干等。
  FQ.tipText = function () {
    try {
      const list = [...document.querySelectorAll('div,span,p')].filter((e) => {
        const t = (e.innerText || '').trim();
        if (t.length < 4 || t.length > 60) return false;
        return /(至少输入|只支持|不能为空|不得超过)/.test(t) && vis(e);
      });
      return list.length ? (list[0].innerText || '').trim() : '';
    } catch (e) {
      return '';
    }
  };

  // ---------- 各种「下一步 / 弹窗」 ----------

  FQ.next = function () {
    return clickText(['下一步'], { skipDisabled: true, maxW: 240, maxH: 80 });
  };

  // 错别字提示弹窗：「检测到你还有错别字未修改，是否确定提交?」
  // 注意：编辑页右侧面板平时就有「暂无错别字」，所以只认「未修改」这种弹窗专用措辞
  FQ.typoDialog = function () {
    const hit = [...document.querySelectorAll('div,section')].find(
      (e) => vis(e) && /错别字未修改|还有错别字|未修改的错别字/.test(T(e)) && T(e).length < 260
    );
    if (!hit) return { shown: false };
    const cancel = findByText(['取消'], { exact: true, maxW: 240, maxH: 80 });
    const submit = findByText(['提交'], { exact: true, maxW: 240, maxH: 80 });
    return { shown: true, hasCancel: !!cancel, hasSubmit: !!submit, kind: 'typo' };
  };

  FQ.cancelTypo = function () {
    return clickText(['取消'], { maxW: 240, maxH: 80 });
  };

  // 智能纠错页：有「替换全部」就点，风险数字也在这里读
  // 注意：编辑页右侧面板也有「智能纠错」标题，所以判据用底部那组操作按钮
  FQ.correctState = function () {
    const body = T(document.body);
    const replaceBtn = findByText(['替换全部'], { maxW: 260, maxH: 80 });
    const ignoreBtn = findByText(['忽略全部'], { maxW: 260, maxH: 80 });
    if (!replaceBtn && !ignoreBtn && body.indexOf('智能纠错') < 0) return { shown: false };
    if (!replaceBtn && !ignoreBtn) return { shown: false };
    let risks = 0;
    const m = body.match(/风险提示\s*[\(（]\s*(\d+)\s*[\)）]/);
    if (m) risks = parseInt(m[1], 10);
    const c = body.match(/智能纠错\s*[\(（]\s*(\d+)\s*[\)）]/);
    return {
      shown: true,
      replaceable: !!replaceBtn && !isDisabled(replaceBtn.el),
      replaceText: replaceBtn ? replaceBtn.text : '',
      corrections: c ? parseInt(c[1], 10) : 0,
      risks: risks,
    };
  };

  FQ.replaceAll = function () {
    const btn = findByText(['替换全部'], { maxW: 260, maxH: 80 });
    if (!btn) return { ok: false, why: 'no-replace-button' };
    if (isDisabled(btn.el)) return { ok: true, skipped: 'disabled' };
    // 和分卷下拉一样走完整事件序列，避免 React 按钮只认 pointer/mouse 事件
    realClick(btn.el);
    return { ok: true };
  };

  FQ.detectDialog = function () {
    const body = T(document.body);
    if (body.indexOf('内容检测') < 0 || body.indexOf('全面检测') < 0) return { shown: false };
    return {
      shown: true,
      full: !!findByText(['全面检测'], { maxW: 260, maxH: 80 }),
      basic: !!findByText(['仅基础检测'], { maxW: 260, maxH: 80 }),
    };
  };

  FQ.fullDetect = function () {
    return clickText(['全面检测'], { maxW: 260, maxH: 80 });
  };

  // 全面检测结果：出现「风险」「违规」字样且不是「风险提示 (0)」就认为有风险
  FQ.riskState = function () {
    const body = T(document.body);
    const m = body.match(/风险提示\s*[\(（]\s*(\d+)\s*[\)）]/);
    const n = m ? parseInt(m[1], 10) : 0;
    const warn =
      /检测到(风险|敏感|违规)/.test(body) ||
      /内容存在风险/.test(body) ||
      /疑似(违规|风险)/.test(body);
    const publish = body.indexOf('发布设置') >= 0;
    return { risks: n, warn: warn, publishShown: publish };
  };

  // ---------- 发布设置 ----------

  FQ.publishState = function () {
    const body = T(document.body);
    const shown = body.indexOf('发布设置') >= 0;
    if (!shown) return { shown: false, buttons: buttons(30) };
    const ins = [...document.querySelectorAll('input')].filter((e) => vis(e));
    return {
      shown: true,
      confirm: !!findByText(['确认发布'], { maxW: 260, maxH: 80 }),
      inputs: ins.map((e) => ({
        ph: e.getAttribute('placeholder') || '',
        type: e.getAttribute('type') || '',
        val: e.value || '',
      })),
    };
  };

  // 发布设置里的日期/时间是 Arco 的 Picker：直接改 input.value 只会改「显示」，
  // Arco 内部状态没变，提交时用的还是旧值（踩过一次：日志说 11-06 19:00，
  // 实际发出去的是默认的 11-05 19:05）。所以必须点面板，并且校验要看面板高亮。
  //
  // 打开面板只能用 input.click()：focus()+mousedown 反而会把「刚打开」又关掉。
  async function openPicker(input, isOpen) {
    if (isOpen && isOpen()) return true;
    input.click();
    await sleep(320);
    if (!isOpen || isOpen()) return true;
    input.click();
    await sleep(300);
    return !isOpen || isOpen();
  }

  function firstVisible(sel) {
    return [...document.querySelectorAll(sel)].filter((e) => vis(e))[0] || null;
  }

  // 日历面板：靠「可见的 header」定位，再往上取到 .arco-picker
  function datePanel() {
    const h = firstVisible('.arco-picker-header');
    if (!h) return null;
    return h.closest('.arco-picker') || h.parentElement;
  }

  function timePanel() {
    const l = firstVisible('.arco-timepicker-list');
    if (!l) return null;
    return l.closest('.arco-timepicker') || l.parentElement;
  }

  // 收起浮层：再点一次输入框（Arco 的 picker 是开/关切换），比点别处可靠
  async function closePickers() {
    for (let i = 0; i < 3; i++) {
      const dOpen = !!datePanel();
      const tOpen = !!timePanel();
      if (!dOpen && !tOpen) return true;
      const el = dOpen
        ? [...document.querySelectorAll('input')].filter(vis)
            .find((e) => /日期/.test(e.getAttribute('placeholder') || ''))
        : [...document.querySelectorAll('input')].filter(vis)
            .find((e) => /时间/.test(e.getAttribute('placeholder') || ''));
      if (!el) return false;
      el.click();
      await sleep(260);
    }
    return !datePanel() && !timePanel();
  }

  async function pickDateByPanel(input, dateStr) {
    const y = Number(dateStr.slice(0, 4));
    const mo = Number(dateStr.slice(5, 7));
    const d = String(Number(dateStr.slice(8, 10)));
    for (let attempt = 0; attempt < 2; attempt++) {
      await openPicker(input, datePanel);
      const panel = datePanel();
      if (!panel) return false;

      for (let i = 0; i < 24; i++) {
        const h = panel.querySelector('.arco-picker-header');
        const m = ((h && h.innerText) || '').replace(/\s+/g, '').match(/(\d{4})年(\d{1,2})月/);
        if (!m) break;
        const cur = Number(m[1]) * 12 + Number(m[2]);
        const want = y * 12 + mo;
        if (cur === want) break;
        const icons = [...panel.querySelectorAll('.arco-picker-header-icon')];
        const sel = cur > want
          ? 'svg.serial-icon-left,svg.arco-icon-left'
          : 'svg.serial-icon-right,svg.arco-icon-right';
        const btn = icons.find((ic) => ic.querySelector(sel));
        if (!btn) break;
        btn.click();
        await sleep(120);
      }

      const cell = [...panel.querySelectorAll('[class*="cell"]')]
        .filter((c) => vis(c) && /in-view/.test(c.className || ''))
        .find((c) => (c.innerText || '').trim() === d);
      if (!cell) return false;
      (cell.querySelector('.arco-picker-date-value') || cell).click();
      await sleep(350);
      if (input.value === dateStr) return true;
    }
    return false;
  }

  // 读 React 受控组件的真实值（input.value 只是显示，可能被手写 value 骗过）。
  // 拿不到就返回 null，调用方退回显示值判断。
  function reactValue(el) {
    try {
      const k = Object.keys(el).find((x) => x.indexOf('__reactProps') === 0);
      const p = k ? el[k] : null;
      if (p && typeof p.value === 'string') return p.value;
      return null;
    } catch (e) {
      return null;
    }
  }

  // 点浮层里的「确定」：Arco 带 footer 的 TimePicker 必须点确定才会把面板里的
  // 临时选择提交成真正的值（只点小时/分钟只是改面板高亮，输入框和状态都不变）。
  // 定位顺序：浮层根(.arco-trigger) → footer → 文字匹配 → 最后一个按钮兜底。
  async function confirmPicker(panel) {
    const root = panel.closest('.arco-trigger') || panel;
    const visible = (el) => vis(el);
    const norm = (s) => (s || '').replace(/\s+/g, '');
    let btn = [...root.querySelectorAll('button')].filter(visible)
      .find((b) => norm(b.textContent) === '确定');
    if (!btn) {
      const footer = root.querySelector('.arco-timepicker-footer, .arco-picker-footer');
      if (footer) {
        const fb = [...footer.querySelectorAll('button')].filter(visible);
        btn = fb[fb.length - 1] || null;
      }
    }
    if (!btn) {
      const all = [...root.querySelectorAll('button')].filter(visible);
      btn = all.length ? all[all.length - 1] : null;
    }
    if (!btn) return false;
    btn.click();
    await sleep(260);
    return true;
  }

  async function pickTimeByPanel(input, timeStr) {
    const hh = timeStr.slice(0, 2);
    const mi = timeStr.slice(3, 5) || '00';
    for (let attempt = 0; attempt < 3; attempt++) {
      await openPicker(input, timePanel);
      const panel = timePanel();
      if (!panel) continue;
      const lists = [...panel.querySelectorAll('.arco-timepicker-list')].filter(vis);
      if (lists.length < 2) return false;
      const pick = async (list, txt) => {
        const li = [...list.querySelectorAll('li')]
          .find((c) => (c.innerText || '').trim() === txt);
        if (!li) return false;
        (li.querySelector('.arco-timepicker-cell-inner') || li).click();
        await sleep(150);
        return true;
      };
      if (!(await pick(lists[0], hh))) return false;
      if (!(await pick(lists[1], mi))) return false;
      await sleep(120);

      // ← 关键：必须点确定，否则值根本没提交（老版本漏了这步，日志说改了、实际没改）
      if (!(await confirmPicker(panel))) return false;
      // 点完确定面板会收起；再等一次重渲染后回读，值必须是目标
      await sleep(300);
      if ((input.value || '').indexOf(timeStr) === 0) return true;
    }
    return false;
  }

  // 面板高亮是否等于目标（true/false；没有面板返回 null）
  async function dayHighlighted(dateStr) {
    const panel = datePanel();
    if (!panel) return null;
    const d = String(Number(dateStr.slice(8, 10)));
    const sel = [...panel.querySelectorAll('[class*="select"]')].filter(vis)
      .map((c) => (c.innerText || '').trim());
    const h = panel.querySelector('.arco-picker-header');
    const m = ((h && h.innerText) || '').replace(/\s+/g, '').match(/(\d{4})年(\d{1,2})月/);
    const headOk = !m
      || (Number(m[1]) === Number(dateStr.slice(0, 4)) && Number(m[2]) === Number(dateStr.slice(5, 7)));
    return sel.indexOf(d) >= 0 && headOk;
  }

  async function timeHighlighted(timeStr) {
    const panel = timePanel();
    if (!panel) return null;
    const sel = [...panel.querySelectorAll('.arco-timepicker-cell-selected')].filter(vis)
      .map((c) => (c.innerText || '').trim());
    return sel.length >= 2 && sel[0] === timeStr.slice(0, 2) && sel[1] === (timeStr.slice(3, 5) || '00');
  }

  // 调试用：单独跑日期/时间选择，返回耗时（真机排障时很有用）
  FQ._internals = { openPicker, closePickers, datePanel, timePanel, pickDateByPanel, pickTimeByPanel, dayHighlighted, timeHighlighted, confirmPicker, reactValue };
  FQ._pickDate = async (d) => {
    const el = [...document.querySelectorAll('input')].filter(vis)
      .find((e) => /日期/.test(e.getAttribute('placeholder') || ''));
    if (!el) return { err: 'no input' };
    const t0 = Date.now();
    const r = await pickDateByPanel(el, d);
    return { r, ms: Date.now() - t0, val: el.value, panel: !!datePanel() };
  };
  FQ._pickTime = async (t) => {
    const el = [...document.querySelectorAll('input')].filter(vis)
      .find((e) => /时间/.test(e.getAttribute('placeholder') || ''));
    if (!el) return { err: 'no input' };
    const t0 = Date.now();
    const r = await pickTimeByPanel(el, t);
    return { r, ms: Date.now() - t0, val: el.value, panel: !!timePanel() };
  };

  FQ.setPublish = async function (dateStr, timeStr) {
    const res = { ok: true, steps: [] };
    const body = () => T(document.body);

    // 发布设置弹窗：后面全部在这个容器里做结构化定位，别在大页面上按文案扫
    const modal = [...document.querySelectorAll('.arco-modal-wrapper')].filter(vis)[0]
      || document.querySelector('.arco-modal-wrapper');
    const root = modal || document;

    // 1) 是否使用AI → 选「否」（label 上的 click 才会触发 React 的 onChange）
    let aiDone = false;
    const radioNo = [...root.querySelectorAll('.arco-radio')]
      .find((r) => (r.innerText || '').trim() === '否')
      || [...root.querySelectorAll('input[type="radio"]')]
        .find((i) => /否/.test((i.parentElement && i.parentElement.innerText) || ''));
    if (radioNo) {
      const inp = radioNo.tagName === 'INPUT' ? radioNo : radioNo.querySelector('input[type="radio"]');
      if (!(inp && inp.checked)) (inp || radioNo).click();
      aiDone = true;
    }
    if (!aiDone) {
      // 兜底：后台把「否」做成自定义 div/span 时，按文案精确点
      const noEl = findByText(['否'], { exact: true, maxW: 90, maxH: 60 });
      if (noEl) {
        const r = noEl.el.querySelector && noEl.el.querySelector('input[type="radio"]');
        (r || noEl.el).click();
        aiDone = true;
      }
    }
    res.steps.push(aiDone ? 'AI=否' : 'AI=否(未找到)');
    await sleep(120);

    // 2) 定时发布开关（Arco Switch：类名带 arco-switch-checked 表示已开）
    const sw = root.querySelector('.arco-switch, [role="switch"], input[type="checkbox"]');
    if (sw) {
      const on = /arco-switch-checked/.test(sw.className || '')
        || sw.getAttribute('aria-checked') === 'true'
        || (sw.tagName === 'INPUT' && sw.checked);
      if (!on) sw.click();
      res.steps.push(on ? '定时发布(已开)' : '定时发布=开');
    } else {
      res.steps.push('定时发布(未找到)');
    }
    await sleep(280);

    // 3) 日期 / 时间：优先按 placeholder，再按格式兜底
    const ins2 = [...document.querySelectorAll('input')].filter((e) => vis(e));
    const dateEl =
      ins2.find((e) => /日期/.test(e.getAttribute('placeholder') || '')) ||
      ins2.find((e) => e.getAttribute('type') === 'date') ||
      ins2.find((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.value || ''));
    const timeEl =
      ins2.find((e) => /时间/.test(e.getAttribute('placeholder') || '')) ||
      ins2.find((e) => e.getAttribute('type') === 'time') ||
      ins2.find((e) => /^\d{2}:\d{2}/.test(e.value || ''));

    if (dateEl) {
      let done = await pickDateByPanel(dateEl, dateStr);
      if (!done) {
        // 不是 Arco 面板（页面改版）时才退回直接赋值，且后面仍要过校验
        setValue(dateEl, dateStr);
        done = dateEl.value === dateStr;
        res.steps.push('日期=' + dateEl.value + (done ? '(赋值)' : '(赋值失败)'));
      } else {
        res.steps.push('日期=' + dateEl.value);
      }
    } else res.steps.push('日期(未找到)');

    if (timeEl) {
      let done = await pickTimeByPanel(timeEl, timeStr);
      if (!done) {
        setValue(timeEl, timeStr);
        done = (timeEl.value || '').indexOf(timeStr) === 0;
        res.steps.push('时间=' + timeEl.value + (done ? '(赋值)' : '(赋值失败)'));
      } else {
        res.steps.push('时间=' + timeEl.value);
      }
    } else res.steps.push('时间(未找到)');

    // 4) 收起浮层后等一次重渲染：显示值可能是「假」的，只有状态真的变了才留得住
    //    （校验读的是 React props.value，所以这点等待只够收起浮层即可）
    await closePickers();
    await sleep(250);

    let dateOk = !!dateEl && dateEl.value === dateStr;
    let timeOk = !!timeEl && (timeEl.value || '').indexOf(timeStr) === 0;

    // 4.1) 直接读 React 组件的 props.value（真正的受控状态）。
    // input.value 只反映「显示」，picker 里点没点确定它都可能对；
    // 而组件 state 才是「确认发布」真正提交的东西。
    const dReal = dateEl ? reactValue(dateEl) : null;
    const tReal = timeEl ? reactValue(timeEl) : null;
    if (dReal !== null) dateOk = dReal === dateStr;
    if (tReal !== null) timeOk = (tReal || '').indexOf(timeStr) === 0;

    // 4.2) 读不到 state（页面改版）时才退回「重开面板看高亮」。
    // 注意：打开面板会让 Arco 把输入框显示值回写成 state，
    // 所以这条只能在前面都没结论时用，不能当唯一判据。
    if (dateOk && dReal === null && dateEl) {
      await openPicker(dateEl, datePanel);
      const hit = await dayHighlighted(dateStr);
      if (hit === false) dateOk = false;
      await closePickers();
      await sleep(200);
    }
    if (timeOk && tReal === null && timeEl) {
      await openPicker(timeEl, timePanel);
      const hit = await timeHighlighted(timeStr);
      if (hit === false) timeOk = false;
      await closePickers();
      await sleep(200);
    }

    res.dateVal = dReal !== null ? dReal : (dateEl ? dateEl.value : '');
    res.timeVal = tReal !== null ? tReal : (timeEl ? timeEl.value : '');
    res.ok = dateOk && timeOk
      && res.dateVal === dateStr
      && res.timeVal.indexOf(timeStr) === 0;
    if (!res.ok) res.buttons = buttons(30);
    return res;
  };

  FQ.confirmPublish = function () {
    return clickText(['确认发布'], { maxW: 260, maxH: 80, skipDisabled: true });
  };

  // 发布成功后的判据：回到章节管理页 / 出现成功提示
  FQ.published = function () {
    const body = T(document.body);
    return {
      back: body.indexOf('新建章节') >= 0 && body.indexOf('发布设置') < 0,
      success: /发布成功|提交成功|已提交/.test(body),
      url: location.href,
    };
  };

  // 异常兜底：把当前章存成草稿，避免白写
  // 发布设置/检测弹窗会挡住「存草稿」，先把它们取消掉
  FQ.saveDraft = async function () {
    for (let i = 0; i < 3; i++) {
      const c = findByText(['取消'], { exact: true, maxW: 240, maxH: 80 });
      if (!c) break;
      c.el.click();
      await sleep(400);
    }
    let btn = findByText(['存草稿'], { maxW: 240, maxH: 80 });
    if (!btn) {
      await sleep(600);
      btn = findByText(['存草稿'], { maxW: 240, maxH: 80 });
    }
    if (!btn) return { ok: false, why: 'no-save-button', buttons: buttons(30) };
    btn.el.click();
    await sleep(900);
    // 可能再弹一个「确定保存草稿？」之类
    const sure = findByText(['确定'], { exact: true, maxW: 200, maxH: 70 });
    if (sure) {
      sure.el.click();
      await sleep(500);
    }
    return { ok: true };
  };

  FQ.navigate = function (url) {
    location.href = url;
    return true;
  };

  /* 「下一步」之后这条链的决策器：
   *   错别字弹窗 → 取消 → 智能纠错页 → 替换全部 → 下一步 → (可能再弹) → 全面检测 → 发布设置
   * 每次调用只做一个动作，由 C++ 侧按返回的 act 决定下一步并控制节奏。
   */

  // 正文指纹：用来判断「替换全部」是否真的改到了正文。
  // 纠错面板遮住编辑器时 editorEl() 可能读不到，所以直接从 DOM 找 contenteditable。
  function bodyFingerprint() {
    const el = editorEl()
      || [...document.querySelectorAll('[contenteditable="true"],.ProseMirror,textarea')]
           .find((e) => !e.closest('[contenteditable="false"]'));
    if (!el) return '';
    const s = el.innerText || el.textContent || el.value || '';
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return s.length + ':' + h;
  }

  // 每章的纠错状态：用编辑页元素 sig 区分章节，换章自动清零。
  // 实测踩坑：某些错别字是专名，智能纠错替换后后台仍判未修改；
  // 不设上限就会「取消→替换→下一步→再弹」无限循环几十次。
  let correctionSig = '';
  let correctionPasses = 0;
  let noChangePasses = 0;

  FQ.autoStep = async function () {
    const ed = FQ.editReady();
    if (ed.ready && ed.sig !== correctionSig) {
      correctionSig = ed.sig;
      correctionPasses = 0;
      noChangePasses = 0;
    }
    const typo = FQ.typoDialog();
    if (typo.shown) {
      const r = FQ.cancelTypo();
      return { act: r.ok ? 'cancelTypo' : 'wait', hasCancel: typo.hasCancel };
    }

    const det = FQ.detectDialog();
    if (det.shown) {
      const r = FQ.fullDetect();
      return { act: r.ok ? 'fullDetect' : 'wait', buttons: r.ok ? null : r.buttons };
    }

    const cor = FQ.correctState();
    if (cor.shown) {
      if (cor.risks > 0)
        return { act: 'risk', risks: cor.risks, corrections: cor.corrections };
      if (cor.replaceable) {
        if (++correctionPasses > 10)
          return { act: 'correctLoop', reason: 'too-many-passes',
                   corrections: cor.corrections };
        const before = bodyFingerprint();
        FQ.replaceAll();
        // 替换可能走后台请求：最多等 3 秒确认正文真的变了，不马上点下一步
        let changed = false;
        for (let i = 0; i < 12; i++) {
          await sleep(250);
          if (bodyFingerprint() !== before) { changed = true; break; }
        }
        if (changed) noChangePasses = 0;
        else if (++noChangePasses >= 10)
          return { act: 'correctLoop', reason: 'replace-no-change',
                   corrections: cor.corrections };
        const r = FQ.next();
        return { act: 'replaceNext', next: !!r.ok, changed,
                 corrections: cor.corrections };
      }
      if (++correctionPasses > 3)
        return { act: 'correctLoop', reason: 'too-many-passes',
                 corrections: cor.corrections };
      const r = FQ.next();
      return { act: 'next', next: !!r.ok, corrections: cor.corrections };
    }

    if (FQ.publishState().shown) return { act: 'publish' };

    return { act: 'wait', stage: FQ.stage() };
  };

  window.__fq = FQ;
  return 'ok';
})();
