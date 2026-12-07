'use strict';
/* =====================================================================
   Mô phỏng Cây tìm kiếm nhị phân (BST) – Chuyên đề Tin học 12
   - Mỗi thao tác (chèn / tìm / duyệt) được chia thành danh sách "bước".
   - Mỗi bước: tô màu các nút, tô dòng mã Python đang chạy, ghi chú giải thích.
   - Cây chỉ thật sự thay đổi ở bước "apply" (tạo nút mới / cập nhật giá).
   ===================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const SVGNS = 'http://www.w3.org/2000/svg';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HOT = new Set(['cmp', 'path', 'found', 'new']);

function svgEl(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

/* Tô màu cú pháp Python đơn giản */
function highlightPy(line) {
  return esc(line).replace(
    /(#.*$)|(&quot;.*?&quot;)|\b(class|def|if|elif|else|while|return|is|not|None|print)\b|\b(\d+)\b/g,
    (m, c, s, k, n) => c ? `<span class="tok-c">${c}</span>`
      : s ? `<span class="tok-s">${s}</span>`
      : k ? `<span class="tok-k">${k}</span>`
      : `<span class="tok-n">${n}</span>`);
}

let NODE_ID = 0;
class TNode {
  constructor(key, val) {
    this.id = ++NODE_ID;
    this.key = key;
    this.val = val;
    this.left = null;
    this.right = null;
  }
}

/* Mã nguồn hiển thị cho phép duyệt */
function travCode(fn, order, visitLine) {
  const part = {
    N: [visitLine, 'visit'],
    L: [`    ${fn}(root.left)`, 'left'],
    R: [`    ${fn}(root.right)`, 'right'],
  };
  return [[`def ${fn}(root):`, 'def'], ['    if root is None:', 'none'], ['        return', 'none'],
    ...order.split('').map(c => part[c])];
}

/* Khung giao diện dùng chung cho mỗi tab mô phỏng */
function workspaceHTML(p, outLabel) {
  return `
  <div class="card stage">
    <div class="msg" id="${p}-msg"></div>
    <div class="canvas">
      <svg id="${p}-svg" preserveAspectRatio="xMidYMin meet"></svg>
      <div class="empty" id="${p}-empty">Cây đang rỗng. Hãy dựng cây hoặc chèn phần tử đầu tiên.</div>
    </div>
    <div class="player">
      <button class="btn primary" id="${p}-play">▶ Chạy</button>
      <button class="btn" id="${p}-step">Bước tiếp ›</button>
      <button class="btn ghost" id="${p}-finish">Hoàn tất ngay ⏭</button>
      <label class="speed">Tốc độ <input type="range" id="${p}-speed" min="1" max="10" value="5"></label>
      <label class="manual"><input type="checkbox" id="${p}-manual"> Chạy thủ công từng bước</label>
      <div class="legend">
        <span><i class="lg-cmp"></i>Đang xét</span>
        <span><i class="lg-path"></i>Đường đi</span>
        <span><i class="lg-ok"></i>Tìm thấy / nút mới</span>
        <span><i class="lg-done"></i>Đã duyệt</span>
      </div>
    </div>
    <div class="output"><span class="out-label">${outLabel}:</span><div class="chips" id="${p}-out"></div></div>
  </div>
  <aside class="side">
    <div class="card code">
      <div class="card-h"><span>Mã Python đang chạy</span><span class="sub" id="${p}-code-title"></span></div>
      <pre id="${p}-code"></pre>
    </div>
    <div class="card">
      <div class="card-h"><span>Thông tin cây</span></div>
      <div id="${p}-stats"></div>
    </div>
    <div class="card">
      <div class="card-h"><span>Nhật ký các bước</span><span class="sub" id="${p}-count"></span></div>
      <ol class="log" id="${p}-log"></ol>
    </div>
  </aside>`;
}

/* =====================================================================
   Simulator: một cây BST + bộ phát các bước + phần vẽ
   ===================================================================== */
class Simulator {
  constructor(cfg) {
    this.cfg = cfg;
    const p = cfg.prefix;
    const ws = document.querySelector(`.workspace[data-prefix="${p}"]`);
    ws.innerHTML = workspaceHTML(p, ws.dataset.out);
    this.ui = {};
    for (const k of ['msg', 'svg', 'empty', 'play', 'step', 'finish', 'speed', 'manual', 'out', 'code-title', 'code', 'stats', 'log', 'count'])
      this.ui[k] = $(`#${p}-${k}`);

    this.root = null;
    this.gEdges = svgEl('g', {}, this.ui.svg);
    this.gNodes = svgEl('g', {}, this.ui.svg);
    this.nodeEls = new Map();
    this.edgeEls = new Map();
    this.pos = new Map();
    this.raf = 0;

    this.queue = [];      // các thao tác chờ chạy (hàm sinh bước)
    this.steps = [];      // các bước của thao tác hiện tại
    this.si = 0;
    this.playing = false;
    this.timer = null;
    this.state = { hl: {}, badges: {} };
    this.out = null;
    this.codeKey = null;
    this.stepNo = 0;

    this.ui.play.onclick = () => this.playing ? this.pause() : this.play();
    this.ui.step.onclick = () => this.step();
    this.ui.finish.onclick = () => this.finish();
    this.render(false);
  }

  /* ---------------- Điều khiển chạy ---------------- */
  delay() { return 1750 - this.ui.speed.value * 160; }
  pending() { return this.si < this.steps.length || this.queue.length > 0; }

  enqueue(gen) {
    this.queue.push(gen);
    if (this.ui.manual.checked) { if (!this.playing && this.si >= this.steps.length) this.tick(); this.updateButtons(); }
    else if (!this.playing) this.play();
  }
  nextStep() {
    while (this.si >= this.steps.length) {
      if (!this.queue.length) return null;
      this.steps = this.queue.shift()();
      this.si = 0;
    }
    return this.steps[this.si++];
  }
  tick() {
    const s = this.nextStep();
    if (!s) { this.pause(); return false; }
    this.exec(s, true);
    return true;
  }
  play() {
    if (!this.pending()) return;
    this.playing = true;
    this.updateButtons();
    this.loop();
  }
  loop() {
    clearTimeout(this.timer);
    if (!this.playing) return;
    if (this.tick() && this.pending()) this.timer = setTimeout(() => this.loop(), this.delay());
    else this.pause();
  }
  pause() {
    this.playing = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.updateButtons();
  }
  step() { this.pause(); this.tick(); this.updateButtons(); }
  finish() {
    this.pause();
    let last = null, n = 0;
    for (let s; (s = this.nextStep());) {
      if (s.apply) s.apply();
      if (s.out !== undefined) this.out = s.out;
      last = s; n++;
    }
    if (!last) return;
    this.stepNo += n;
    this.state = last;
    this.addLog(`<i>(bỏ qua ${n} bước)</i> ${last.msg}`);
    this.render(false);
  }
  reset() {
    this.pause();
    this.queue = []; this.steps = []; this.si = 0;
    this.root = null; this.out = null; this.stepNo = 0;
    this.state = { hl: {}, badges: {}, msg: '' };
    this.ui.log.innerHTML = '';
    this.render(false);
  }
  exec(step, animate) {
    if (step.apply) step.apply();
    if (step.out !== undefined) this.out = step.out;
    this.state = step;
    this.stepNo++;
    this.addLog(step.msg);
    this.render(animate);
  }
  warn(html) {
    this.ui.msg.className = 'msg warn';
    this.ui.msg.innerHTML = html;
  }
  addLog(html) {
    const li = document.createElement('li');
    li.innerHTML = html;
    this.ui.log.appendChild(li);
    while (this.ui.log.children.length > 300) this.ui.log.firstChild.remove();
    this.ui.log.scrollTop = this.ui.log.scrollHeight;
  }
  updateButtons() {
    const pend = this.pending();
    this.ui.play.textContent = this.playing ? '⏸ Tạm dừng' : '▶ Chạy';
    this.ui.play.disabled = !this.playing && !pend;
    this.ui.step.disabled = !pend;
    this.ui.finish.disabled = !pend;
    this.ui.count.textContent = this.stepNo ? `${this.stepNo} bước` : '';
  }

  /* ---------------- Sinh các bước: CHÈN ---------------- */
  genInsert(key, val) {
    return () => {
      const { cmp, fmt } = this.cfg, K = fmt(key), S = [], code = 'insert';
      const path = [];
      const hlOf = (cur, st = 'cmp') => {
        const h = {};
        path.forEach(p => h[p.id] = 'path');
        if (cur) h[cur.id] = st;
        return h;
      };
      S.push({ code, line: 'def', msg: `Chèn ${K}: bắt đầu từ gốc của cây.`, hl: {}, out: this.cfg.keepOut ? undefined : null });
      if (!this.root) {
        const nn = new TNode(key, val);
        S.push({ code, line: 'checkNone', msg: `Cây đang rỗng (<code>root is None</code>).`, hl: {} });
        S.push({ code, line: 'create', msg: `Tạo nút ${K} làm <b>gốc</b> của cây.`, hl: { [nn.id]: 'new' }, apply: () => { this.root = nn; } });
        return S;
      }
      let cur = this.root;
      for (;;) {
        const c = cmp(key, cur.key), C = fmt(cur.key);
        if (c !== 0) {
          const left = c < 0, side = left ? 'left' : 'right';
          S.push({
            code, line: left ? ['lt', 'goLeft'] : ['gt', 'goRight'], hl: hlOf(cur),
            msg: `So sánh: ${K} ${left ? '&lt;' : '&gt;'} ${C} → đi sang <b>cây con ${left ? 'trái' : 'phải'}</b>.`,
          });
          if (!cur[side]) {
            const nn = new TNode(key, val), par = cur;
            S.push({ code, line: 'checkNone', hl: hlOf(cur, 'path'), msg: `Con ${left ? 'trái' : 'phải'} của ${C} là <code>None</code> → đây là vị trí chèn.` });
            const h = hlOf(cur, 'path'); h[nn.id] = 'new';
            S.push({ code, line: 'create', hl: h, msg: `Tạo nút ${K} làm <b>con ${left ? 'trái' : 'phải'}</b> của ${C}. Chèn xong!`, apply: () => { par[side] = nn; } });
            return S;
          }
          path.push(cur);
          cur = cur[side];
        } else {
          if (this.cfg.dupMode === 'update') {
            const node = cur;
            S.push({ code, line: ['else', 'update'], hl: hlOf(cur, 'found'), msg: `${K} đã có trong thực đơn → <b>cập nhật giá</b> từ ${this.cfg.price(node.val)} thành ${this.cfg.price(val)}.`, apply: () => { node.val = val; } });
          } else {
            S.push({ code, line: 'ret', hl: hlOf(cur, 'found'), msg: `${K} = ${C}: khóa <b>đã tồn tại</b> nên không chèn (BST không chứa khóa trùng).` });
          }
          return S;
        }
      }
    };
  }

  /* ---------------- Sinh các bước: TÌM KIẾM ---------------- */
  genSearch(key) {
    return () => {
      const { cmp, fmt } = this.cfg, K = fmt(key), S = [], code = 'search', path = [];
      const hlOf = (cur, st = 'cmp') => { const h = {}; path.forEach(p => h[p.id] = 'path'); if (cur) h[cur.id] = st; return h; };
      S.push({ code, line: 'def', msg: `Tìm ${K}: bắt đầu từ gốc.`, hl: {}, out: this.cfg.keepOut ? undefined : null });
      let cur = this.root;
      while (cur) {
        const c = cmp(key, cur.key), C = fmt(cur.key);
        if (c === 0) {
          S.push({ code, line: ['loop', 'eq'], hl: hlOf(cur), msg: `So sánh: ${K} = ${C}.` });
          S.push({ code, line: 'found', hl: hlOf(cur, 'found'), msg: this.cfg.foundMsg(cur, path.length + 1) });
          return S;
        }
        const left = c < 0;
        S.push({
          code, line: left ? ['loop', 'lt', 'goLeft'] : ['loop', 'else', 'goRight'], hl: hlOf(cur),
          msg: `So sánh: ${K} ${left ? '&lt;' : '&gt;'} ${C} → tìm tiếp ở <b>cây con ${left ? 'trái' : 'phải'}</b>.`,
        });
        path.push(cur);
        cur = left ? cur.left : cur.right;
      }
      S.push({ code, line: 'notfound', hl: hlOf(null), msg: `Gặp <code>None</code> → <b>không tìm thấy</b> ${K} (đã so sánh ${path.length} lần).` });
      return S;
    };
  }

  /* ---------------- Sinh các bước: DUYỆT CÂY ---------------- */
  genTraverse(kind) {
    return () => {
      const t = this.cfg.trav[kind], code = 'trav-' + kind, S = [], fmt = this.cfg.fmt;
      const order = [], stack = [], badges = {}, out = [];
      const snap = cur => {
        const h = {};
        stack.forEach(n => h[n.id] = 'path');
        order.forEach(n => h[n.id] = 'done');
        if (cur) h[cur.id] = 'cmp';
        return h;
      };
      const push = (cur, line, msg) => S.push({ code, line, msg, hl: snap(cur), badges: { ...badges }, out: [...out] });

      push(null, 'def', `Bắt đầu <b>duyệt ${t.name}</b> từ gốc: ${t.rule}.`);
      if (!this.root) { push(null, 'none', 'Cây rỗng: không có gì để duyệt.'); return S; }

      const rec = n => {
        stack.push(n);
        const C = fmt(n.key);
        for (const part of t.order) {
          if (part === 'N') {
            order.push(n);
            badges[n.id] = order.length;
            out.push(this.cfg.outLabel(n));
            push(n, 'visit', `<b>Thăm</b> nút ${C} → ghi ra kết quả (thứ ${order.length}).`);
          } else {
            const child = part === 'L' ? n.left : n.right, side = part === 'L' ? 'trái' : 'phải';
            if (child) {
              push(n, part === 'L' ? 'left' : 'right', `Tại ${C}: gọi đệ quy sang <b>cây con ${side}</b> (${fmt(child.key)}).`);
              rec(child);
            }
          }
        }
        stack.pop();
      };
      rec(this.root);
      push(null, null, `Hoàn tất duyệt ${t.name}: ${t.done ? t.done(out) : out.map(esc).join(', ')}.`);
      return S;
    };
  }

  /* ---------------- Vẽ ---------------- */
  render(animate) {
    const st = this.state;
    // Mã Python
    const codeKey = st.code || this.codeKey || 'insert';
    if (codeKey !== this.codeKey) {
      const c = this.cfg.code[codeKey];
      this.ui['code-title'].textContent = c.title;
      this.ui.code.innerHTML = c.lines.map(([txt, role]) => `<span class="ln" data-role="${role}">${highlightPy(txt) || ' '}</span>`).join('');
      this.codeKey = codeKey;
    }
    const roles = new Set([].concat(st.line || []));
    this.ui.code.querySelectorAll('.ln').forEach(l => l.classList.toggle('active', roles.has(l.dataset.role)));

    // Thông báo
    this.ui.msg.className = 'msg';
    this.ui.msg.innerHTML = st.msg || this.cfg.welcome;

    // Kết quả
    const o = this.ui.out;
    if (this.out && this.out.length) {
      if (o.querySelector('.none')) o.innerHTML = '';
      const have = o.children.length;
      if (have > this.out.length) { o.innerHTML = ''; }
      for (let i = o.children.length; i < this.out.length; i++) {
        const c = document.createElement('span');
        c.className = 'chip';
        c.textContent = this.out[i];
        o.appendChild(c);
      }
    } else {
      o.innerHTML = `<span class="none">${this.cfg.outEmpty}</span>`;
    }

    this.drawTree(animate ? Math.min(450, this.delay() * 0.7) : 0);
    this.renderStats();
    this.updateButtons();
  }

  layout() {
    const L = new Map();
    let i = 0;
    const walk = (n, d, p) => {
      if (!n) return;
      walk(n.left, d + 1, n);
      L.set(n.id, { i: i++, d, n, p });
      walk(n.right, d + 1, n);
    };
    walk(this.root, 0, null);
    return L;
  }

  drawTree(dur) {
    const g = this.cfg.geo, L = this.layout(), hl = this.state.hl || {}, badges = this.state.badges || {};
    let maxD = 0;
    L.forEach(v => { if (v.d > maxD) maxD = v.d; });
    const W = Math.max(g.padX * 2 + Math.max(L.size - 1, 0) * g.dx, 360);
    const H = Math.max(g.padY * 2 + maxD * g.dy, 240);
    const offX = Math.max(0, (360 - (g.padX * 2 + Math.max(L.size - 1, 0) * g.dx)) / 2);
    const svg = this.ui.svg;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.minWidth = Math.round(W * g.minScale) + 'px';
    svg.style.minHeight = Math.round(H * g.minScale) + 'px';
    this.ui.empty.style.display = L.size ? 'none' : 'flex';

    const target = new Map();
    L.forEach((v, id) => target.set(id, { x: offX + g.padX + v.i * g.dx, y: g.padY + v.d * g.dy }));

    for (const [id, el] of this.nodeEls) if (!L.has(id)) { el.remove(); this.nodeEls.delete(id); this.pos.delete(id); }
    for (const [id, el] of this.edgeEls) { const v = L.get(id); if (!v || !v.p) { el.remove(); this.edgeEls.delete(id); } }

    L.forEach((v, id) => {
      let el = this.nodeEls.get(id);
      if (!el) {
        el = this.makeNode(v.n);
        this.gNodes.appendChild(el);
        this.nodeEls.set(id, el);
        const from = (v.p && this.pos.get(v.p.id)) || target.get(id);
        this.pos.set(id, { ...from });
      }
      this.updateNode(el, v.n, hl[id], badges[id]);
      if (v.p) {
        let e = this.edgeEls.get(id);
        if (!e) { e = svgEl('line', { class: 'edge' }, this.gEdges); this.edgeEls.set(id, e); }
        e.dataset.p = v.p.id;
        e.classList.toggle('hot', HOT.has(hl[id]) && HOT.has(hl[v.p.id]));
      }
    });
    this.tween(target, dur);
  }

  makeNode(n) {
    const g = svgEl('g', { class: 'node' });
    const inner = svgEl('g', { class: 'inner enter' }, g);
    const geo = this.cfg.geo;
    let bx, by;
    if (this.cfg.shape === 'card') {
      const w = geo.w, h = geo.h;
      svgEl('rect', { class: 'ring', x: -w / 2 - 5, y: -h / 2 - 5, width: w + 10, height: h + 10, rx: 14 }, inner);
      svgEl('rect', { class: 'body', x: -w / 2, y: -h / 2, width: w, height: h, rx: 10 }, inner);
      svgEl('text', { class: 't1', y: -8 }, inner);
      svgEl('text', { class: 't2', y: 11 }, inner);
      bx = w / 2 - 2; by = -h / 2 + 2;
    } else {
      const r = geo.r;
      svgEl('circle', { class: 'ring', r: r + 6 }, inner);
      svgEl('circle', { class: 'body', r }, inner);
      svgEl('text', { class: 'k' }, inner);
      bx = r * 0.8; by = -r * 0.8;
    }
    const b = svgEl('g', { class: 'badge', transform: `translate(${bx},${by})` }, inner);
    svgEl('circle', { r: 10 }, b);
    svgEl('text', {}, b);
    inner.addEventListener('animationend', () => inner.classList.remove('enter'), { once: true });
    g.addEventListener('click', () => this.cfg.onNodeClick && this.cfg.onNodeClick(n));
    const title = svgEl('title', {}, g);
    title.textContent = 'Bấm để chọn nút này';
    return g;
  }

  updateNode(el, n, st, badge) {
    el.setAttribute('class', `node${st ? ' st-' + st : ''}${badge ? ' has-badge' : ''}`);
    const lab = this.cfg.label(n);
    if (this.cfg.shape === 'card') {
      el.querySelector('.t1').textContent = lab[0];
      el.querySelector('.t2').textContent = lab[1];
    } else {
      el.querySelector('.k').textContent = lab[0];
    }
    if (badge) el.querySelector('.badge text').textContent = badge;
  }

  tween(target, dur) {
    cancelAnimationFrame(this.raf);
    if (!dur) {
      target.forEach((t, id) => this.pos.set(id, { ...t }));
      this.draw();
      return;
    }
    const from = new Map();
    target.forEach((t, id) => from.set(id, { ...(this.pos.get(id) || t) }));
    const t0 = performance.now();
    const frame = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      target.forEach((t, id) => {
        const f = from.get(id);
        this.pos.set(id, { x: f.x + (t.x - f.x) * e, y: f.y + (t.y - f.y) * e });
      });
      this.draw();
      if (k < 1) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  draw() {
    for (const [id, el] of this.nodeEls) {
      const p = this.pos.get(id);
      if (p) el.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
    }
    for (const [id, e] of this.edgeEls) {
      const a = this.pos.get(+e.dataset.p), b = this.pos.get(id);
      if (!a || !b) continue;
      e.setAttribute('x1', a.x); e.setAttribute('y1', a.y);
      e.setAttribute('x2', b.x); e.setAttribute('y2', b.y);
    }
  }

  /* ---------------- Thông tin cây ---------------- */
  renderStats() {
    const r = this.root;
    let size = 0, leaves = 0, levels = 0, maxIdx = -1;
    const cells = [];
    const walk = (n, d, idx) => {
      if (!n) return;
      size++;
      levels = Math.max(levels, d + 1);
      if (!n.left && !n.right) leaves++;
      maxIdx = Math.max(maxIdx, idx);
      if (idx < 64) cells[idx] = n;
      walk(n.left, d + 1, 2 * idx + 1);
      walk(n.right, d + 1, 2 * idx + 2);
    };
    walk(r, 0, 0);

    // Cây hoàn chỉnh: duyệt theo mức, sau khi gặp ô rỗng thì không được còn nút nào nữa
    let complete = true, seenNull = false;
    const q = [r];
    while (q.length) {
      const n = q.shift();
      if (!n) { seenNull = true; continue; }
      if (seenNull) { complete = false; break; }
      q.push(n.left, n.right);
    }
    const perfect = size === 2 ** levels - 1;

    const pill = (ok, text) => `<span class="pill${size && ok ? ' yes' : ''}">${size ? (ok ? '✓ ' : '✗ ') : ''}${text}</span>`;
    let html = `
      <div class="stats">
        <div class="stat"><b>${size}</b><span>Số nút</span></div>
        <div class="stat"><b>${levels}</b><span>Số mức (chiều cao)</span></div>
        <div class="stat"><b>${leaves}</b><span>Số lá</span></div>
      </div>
      <div class="pills">${pill(complete, 'Cây hoàn chỉnh')}${pill(perfect, 'Cây hoàn hảo')}${size ? `<span class="pill">Tìm kiếm tối đa ${levels} lần so sánh</span>` : ''}</div>`;

    if (this.cfg.showArray && size) {
      html += `<div class="arr-wrap"><div class="arr-title">Biểu diễn bằng mảng (con trái = 2i+1, con phải = 2i+2)</div>`;
      if (maxIdx < 64) {
        html += '<div class="arr">';
        for (let i = 0; i <= maxIdx; i++) {
          const n = cells[i];
          html += `<div class="cell${n ? '' : ' nil'}"><i>${i}</i><b>${n ? esc(n.key) : '–'}</b></div>`;
        }
        html += `</div><div class="arr-note" style="margin-top:6px">Cần ${maxIdx + 1} ô cho ${size} nút${maxIdx + 1 > size ? ` (${maxIdx + 1 - size} ô trống)` : ''}.</div>`;
      } else {
        html += `<div class="arr-note">Cây quá lệch: mảng cần tới <b>${(maxIdx + 1).toLocaleString('vi-VN')}</b> ô cho chỉ ${size} nút, rất lãng phí. Đây là lý do cây lệch nên dùng cấu trúc nút (key, left, right).</div>`;
      }
      html += '</div>';
    }
    this.ui.stats.innerHTML = html;
  }
}

/* =====================================================================
   TAB 1: BST với dãy số
   ===================================================================== */
const NUM_TRAV = {
  pre:  { name: 'trước (Preorder)',  order: 'NLR', fn: 'preorder',  rule: 'Nút → Trái → Phải' },
  in:   { name: 'giữa (Inorder)',    order: 'LNR', fn: 'inorder',   rule: 'Trái → Nút → Phải', done: o => `${o.join(', ')} (dãy tăng dần ✓)` },
  post: { name: 'sau (Postorder)',   order: 'LRN', fn: 'postorder', rule: 'Trái → Phải → Nút' },
};
const NODE_CLASS = [
  ['class Node:', ''],
  ['    def __init__(self, key):', ''],
  ['        self.key = key', ''],
  ['        self.left = None', ''],
  ['        self.right = None', ''],
  ['', ''],
];
const numSim = new Simulator({
  prefix: 'n',
  shape: 'circle',
  geo: { dx: 54, dy: 74, padX: 40, padY: 40, r: 20, minScale: 0.75 },
  cmp: (a, b) => a - b,
  fmt: k => `<b>${k}</b>`,
  label: n => [String(n.key)],
  outLabel: n => String(n.key),
  dupMode: 'skip',
  showArray: true,
  trav: NUM_TRAV,
  outEmpty: 'Chưa duyệt. Bấm một nút "Duyệt …" để xem thứ tự thăm các nút.',
  welcome: 'Nhập dãy số rồi bấm <b>Dựng cây</b>, hoặc nhập <b>x</b> để chèn / tìm kiếm. Bấm vào một nút trên cây để chọn nhanh giá trị.',
  foundMsg: (n, k) => `<b>Tìm thấy</b> khóa <b>${n.key}</b> sau ${k} lần so sánh.`,
  onNodeClick: n => { $('#n-key').value = n.key; },
  code: {
    insert: {
      title: 'tree_insert', lines: [...NODE_CLASS,
        ['def tree_insert(root, key):', 'def'],
        ['    if root is None:', 'checkNone'],
        ['        return Node(key)', 'create'],
        ['    if key < root.key:', 'lt'],
        ['        root.left = tree_insert(root.left, key)', 'goLeft'],
        ['    elif key > root.key:', 'gt'],
        ['        root.right = tree_insert(root.right, key)', 'goRight'],
        ['    return root   # khóa trùng thì giữ nguyên', 'ret'],
      ],
    },
    search: {
      title: 'tree_search', lines: [
        ['def tree_search(root, key):', 'def'],
        ['    while root is not None:', 'loop'],
        ['        if key == root.key:', 'eq'],
        ['            return root', 'found'],
        ['        elif key < root.key:', 'lt'],
        ['            root = root.left', 'goLeft'],
        ['        else:', 'else'],
        ['            root = root.right', 'goRight'],
        ['    return None', 'notfound'],
      ],
    },
    'trav-pre':  { title: 'preorder (NLR)',  lines: travCode('preorder', 'NLR', '    print(root.key, end=" ")') },
    'trav-in':   { title: 'inorder (LNR)',   lines: travCode('inorder', 'LNR', '    print(root.key, end=" ")') },
    'trav-post': { title: 'postorder (LRN)', lines: travCode('postorder', 'LRN', '    print(root.key, end=" ")') },
  },
});

function readKey() {
  const raw = $('#n-key').value.trim();
  const v = Number(raw);
  if (raw === '' || !Number.isInteger(v) || Math.abs(v) > 999) {
    numSim.warn('Giá trị x phải là <b>số nguyên</b> trong khoảng −999 đến 999.');
    return null;
  }
  return v;
}
function countNodes(n) { return n ? 1 + countNodes(n.left) + countNodes(n.right) : 0; }
const MAX_NODES = 40;

function buildFromSeq(instant) {
  const tokens = $('#n-seq').value.split(/[\s,;]+/).filter(Boolean);
  const bad = tokens.filter(t => !/^-?\d{1,3}$/.test(t));
  if (!tokens.length) { numSim.warn('Hãy nhập ít nhất một số.'); return; }
  if (bad.length) { numSim.warn(`Giá trị không hợp lệ: <b>${esc(bad.slice(0, 5).join(', '))}</b>. Chỉ dùng số nguyên từ −999 đến 999.`); return; }
  if (tokens.length > MAX_NODES) { numSim.warn(`Tối đa ${MAX_NODES} số để cây hiển thị rõ ràng.`); return; }
  numSim.reset();
  tokens.map(Number).forEach(v => numSim.enqueue(numSim.genInsert(v)));
  if (instant) {
    numSim.finish();
    numSim.state = { hl: {}, badges: {}, code: 'insert' };
    numSim.render(false);
  }
}

$('#n-build').onclick = () => buildFromSeq(false);
$('#n-seq').addEventListener('keydown', e => { if (e.key === 'Enter') buildFromSeq(false); });
$('#n-random').onclick = () => {
  const s = new Set();
  while (s.size < 10) s.add(1 + Math.floor(Math.random() * 99));
  $('#n-seq').value = [...s].join(' ');
  buildFromSeq(false);
};
$('#n-clear').onclick = () => numSim.reset();
$('#n-insert').onclick = () => {
  const v = readKey();
  if (v === null) return;
  if (countNodes(numSim.root) >= MAX_NODES) { numSim.warn(`Cây đã có ${MAX_NODES} nút, hãy xóa bớt hoặc dựng cây mới.`); return; }
  numSim.enqueue(numSim.genInsert(v));
};
$('#n-search').onclick = () => { const v = readKey(); if (v !== null) numSim.enqueue(numSim.genSearch(v)); };
$('#n-key').addEventListener('keydown', e => { if (e.key === 'Enter') $('#n-insert').click(); });
document.querySelectorAll('[data-trav]').forEach(b => b.onclick = () => numSim.enqueue(numSim.genTraverse(b.dataset.trav)));

/* =====================================================================
   TAB 2: Ứng dụng quản lý thực đơn nhà hàng
   ===================================================================== */
const price = v => v.toLocaleString('vi-VN') + 'đ';
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const menuSim = new Simulator({
  prefix: 'm',
  shape: 'card',
  // Hai nút kề nhau theo thứ tự giữa luôn khác mức (tổ tiên/hậu duệ), nên dx chỉ cần > w/2
  geo: { dx: 74, dy: 92, padX: 70, padY: 46, w: 118, h: 50, minScale: 0.75 },
  cmp: (a, b) => a.localeCompare(b, 'vi', { sensitivity: 'base' }),
  fmt: k => `<b>“${esc(k)}”</b>`,
  label: n => [trunc(n.key, 15), price(n.val)],
  outLabel: n => `${n.key} · ${price(n.val)}`,
  price,
  dupMode: 'update',
  keepOut: false,
  showArray: false,
  trav: { in: { name: 'giữa (Inorder)', order: 'LNR', fn: 'in_thuc_don', rule: 'Trái → Nút → Phải, nên các món được in theo thứ tự A → Z', done: o => `đã in ${o.length} món theo thứ tự A → Z` } },
  outEmpty: 'Bấm "In thực đơn A → Z" để in danh sách món đã sắp xếp.',
  welcome: 'Thực đơn được lưu trong cây BST với khóa là <b>tên món</b>. Thêm món mới, tra cứu giá hoặc in thực đơn để xem cây hoạt động.',
  foundMsg: (n, k) => `<b>Tìm thấy</b> “${esc(n.key)}”: giá <b>${price(n.val)}</b> (sau ${k} lần so sánh).`,
  onNodeClick: n => { $('#m-name').value = n.key; $('#m-price').value = n.val / 1000; },
  code: {
    insert: {
      title: 'them_mon', lines: [
        ['class Node:', ''],
        ['    def __init__(self, ten, gia):', ''],
        ['        self.ten = ten      # khóa: tên món', ''],
        ['        self.gia = gia', ''],
        ['        self.left = None', ''],
        ['        self.right = None', ''],
        ['', ''],
        ['def them_mon(root, ten, gia):', 'def'],
        ['    if root is None:', 'checkNone'],
        ['        return Node(ten, gia)', 'create'],
        ['    if ten < root.ten:', 'lt'],
        ['        root.left = them_mon(root.left, ten, gia)', 'goLeft'],
        ['    elif ten > root.ten:', 'gt'],
        ['        root.right = them_mon(root.right, ten, gia)', 'goRight'],
        ['    else:', 'else'],
        ['        root.gia = gia      # món đã có: cập nhật giá', 'update'],
        ['    return root', 'ret'],
      ],
    },
    search: {
      title: 'tra_cuu_gia', lines: [
        ['def tra_cuu_gia(root, ten):', 'def'],
        ['    while root is not None:', 'loop'],
        ['        if ten == root.ten:', 'eq'],
        ['            return root.gia', 'found'],
        ['        elif ten < root.ten:', 'lt'],
        ['            root = root.left', 'goLeft'],
        ['        else:', 'else'],
        ['            root = root.right', 'goRight'],
        ['    return None         # không có món này', 'notfound'],
      ],
    },
    'trav-in': { title: 'in_thuc_don (LNR)', lines: travCode('in_thuc_don', 'LNR', '    print(root.ten, root.gia)') },
  },
});

const SAMPLE_MENU = [
  ['Hủ tiếu', 45], ['Cơm tấm', 45], ['Phở bò', 55], ['Bánh mì', 25], ['Gỏi cuốn', 35],
  ['Nem rán', 40], ['Trà đá', 5], ['Bún chả', 50], ['Cà phê sữa', 25], ['Mì Quảng', 50], ['Sinh tố bơ', 35],
];
function readDish(needPrice) {
  const name = $('#m-name').value.trim().replace(/\s+/g, ' ');
  if (!name) { menuSim.warn('Hãy nhập <b>tên món</b>.'); return null; }
  if (name.length > 40) { menuSim.warn('Tên món quá dài (tối đa 40 ký tự).'); return null; }
  if (!needPrice) return { name };
  const p = Number($('#m-price').value);
  if (!(p > 0) || p > 10000) { menuSim.warn('Giá phải là số dương (đơn vị: nghìn đồng), ví dụ 45 = 45.000đ.'); return null; }
  return { name, val: Math.round(p * 1000) };
}
function loadSample() {
  menuSim.reset();
  SAMPLE_MENU.forEach(([n, p]) => menuSim.enqueue(menuSim.genInsert(n, p * 1000)));
  menuSim.finish();
  menuSim.state = { hl: {}, badges: {}, code: 'insert' };
  menuSim.render(false);
}
$('#m-add').onclick = () => {
  const d = readDish(true);
  if (!d) return;
  if (countNodes(menuSim.root) >= 30) { menuSim.warn('Thực đơn đã có 30 món, hãy xóa bớt để cây hiển thị rõ.'); return; }
  menuSim.enqueue(menuSim.genInsert(d.name, d.val));
};
$('#m-find').onclick = () => { const d = readDish(false); if (d) menuSim.enqueue(menuSim.genSearch(d.name)); };
$('#m-list').onclick = () => menuSim.enqueue(menuSim.genTraverse('in'));
$('#m-sample').onclick = loadSample;
$('#m-clear').onclick = () => menuSim.reset();
$('#m-name').addEventListener('keydown', e => { if (e.key === 'Enter') $('#m-find').click(); });
$('#m-price').addEventListener('keydown', e => { if (e.key === 'Enter') $('#m-add').click(); });

/* =====================================================================
   Chuyển tab + khởi tạo
   ===================================================================== */
document.querySelectorAll('.tab-btn').forEach(btn => btn.onclick = () => {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + btn.dataset.tab));
});

buildFromSeq(true);
loadSample();
