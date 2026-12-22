import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../universal-autofill.user.js', import.meta.url), 'utf8');

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null;
    this.attrs = {}; this._text = ''; this.value = ''; this.disabled = false;
    this.isConnected = true; this.clickCount = 0; this.style = {}; this.listeners = {};
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(' '); }
  set textContent(v) { this._text = v; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  remove() { this.isConnected = false; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(x => x !== this); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'id') this.id = v; if (k === 'type') this.type = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  dispatchEvent(ev) { if (ev.type === 'click') this.clickCount++; (this.listeners[ev.type] || []).forEach(fn => fn(ev)); return true; }
  click() { this.dispatchEvent({ type: 'click' }); }
  getBoundingClientRect() { return { width: 200, height: 32 }; }
  closest(sel) { let cur = this; while (cur) { if (sel === 'form' && cur.tagName === 'FORM') return cur; cur = cur.parentNode; } return null; }
  getRootNode() { return this; }
  descendants(out = []) { for (const c of this.children) { out.push(c); c.descendants(out); } return out; }
  querySelectorAll(sel) {
    const all = this.descendants();
    return all.filter(el => sel.split(',').some(part => {
      part = part.trim();
      if (part === '*') return true;
      const m = part.match(/^([a-z]+)?(?:\[type="([^"]+)"\])?$/i);
      if (part === '[role="button"]') return el.getAttribute('role') === 'button';
      if (part === 'a[href*="browser-credentials"]') return el.tagName === 'A' && (el.getAttribute('href') || '').includes('browser-credentials');
      if (!m) return false;
      if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
      if (m[2] && (el.getAttribute('type') || el.type) !== m[2]) return false;
      return true;
    }));
  }
}

function createEnv(storage = {}, hostname = 'example.org') {
  const body = new Node('body');
  const document = new Node('#document');
  document.body = body; document.documentElement = new Node('html'); document.readyState = 'complete';
  document.createElement = (tag) => new Node(tag);
  document.querySelectorAll = (sel) => body.querySelectorAll(sel);
  document.addEventListener = () => {};
  document.getElementById = (id) => body.descendants().find(el => el.id === id) || null;
  body.parentNode = document;
  const timers = [];
  const win = {
    top: null, self: null, document,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    HTMLInputElement: undefined,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    setInterval: () => 0,
  };
  win.top = win; win.self = win;
  const sandbox = {
    window: win, document, MouseEvent: class { constructor(type) { this.type = type; } }, Element: function () {}, MutationObserver: class { observe() {} },
    Event: class { constructor(type) { this.type = type; } },
    MouseEvent: class { constructor(type) { this.type = type; } },
    WeakRef, console, setTimeout: win.setTimeout, setInterval: win.setInterval,
    GM_getValue: (k, d) => (k in storage ? storage[k] : d),
    GM_setValue: (k, v) => { storage[k] = v; },
    GM_registerMenuCommand: () => {},
    location: { hostname },
  };
  sandbox.Element.prototype = {};
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return { body, document, win, storage, runTimers: () => { const t = timers.splice(0); t.forEach(x => x.fn()); } };
}

function el(env, tag, text, attrs = {}) {
  const n = new Node(tag); n.textContent = text || '';
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

// 1. 普通登录表单：账号密码同填，默认不自动提交
{
  const env = createEnv({ account: 'listed_check_5e@icloud.com', password: 'Test-Pass-123456', setupShown: true });
  const form = el(env, 'form');
  const acc = el(env, 'input', '', { type: 'email', placeholder: '邮箱' });
  const pw = el(env, 'input', '', { type: 'password' });
  const btn = el(env, 'button', '登录');
  form.appendChild(acc); form.appendChild(pw); form.appendChild(btn);
  env.body.appendChild(form);
  env.win.__uaf.scan(); env.runTimers();
  assert.equal(acc.value, 'listed_check_5e@icloud.com');
  assert.equal(pw.value, 'Test-Pass-123456');
  assert.equal(btn.clickCount, 0, '默认只填不提交');
  console.log('[PASS] 1. 普通登录同填、默认不提交');
}

// 2. 注册表单跳过
{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true });
  const form = el(env, 'form');
  form.appendChild(el(env, 'div', '创建账号'));
  const acc = el(env, 'input', '', { type: 'email' });
  const pw = el(env, 'input', '', { type: 'password' });
  form.appendChild(acc); form.appendChild(pw);
  env.body.appendChild(form);
  env.win.__uaf.scan();
  assert.equal(pw.value, '', '注册表单必须跳过');
  console.log('[PASS] 2. 注册表单跳过');
}

// 3. Muse 保险库密码卡：填账号密码并自动点确定
{
  const env = createEnv({ account: 'listed_check_5e@icloud.com', password: 'Test-Pass-123456', setupShown: true });
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', 'Secure Vault：为 example.com 设置密码，Muse 不会看到你的密码'));
  const acc = el(env, 'input', '', { type: 'text', placeholder: '用户名 / 邮箱' });
  const pw = el(env, 'input', '', { type: 'password' });
  pw.value = 'Generated-Prefill-999'; // 保险库卡预填生成密码，必须被设定密码覆盖
  const btn = el(env, 'button', '确定');
  card.appendChild(acc); card.appendChild(pw); card.appendChild(btn);
  env.body.appendChild(card);
  env.win.__uaf.scan(); env.runTimers();
  assert.equal(acc.value, 'listed_check_5e@icloud.com');
  assert.equal(pw.value, 'Test-Pass-123456');
  assert.equal(btn.clickCount, 1, '保险库卡填完自动点确定');
  console.log('[PASS] 3. 保险库卡填完点确定');
}

// 4. 设置面板自动弹一次 + 保存生效
{
  const env = createEnv({});
  env.runTimers(); // 触发自动弹面板的定时器
  const panel = env.document.getElementById('uaf-settings');
  assert.ok(panel, '没设过时设置面板应自己弹出来');
  const acc = env.document.getElementById('uaf-account');
  const pw = env.document.getElementById('uaf-password');
  acc.value = 'listed_check_5e@icloud.com'; pw.value = 'Test-Pass-123456';
  const save = panel.descendants().find(n => n.tagName === 'BUTTON' && n.textContent === '保存');
  save.click();
  assert.equal(env.storage.account, 'listed_check_5e@icloud.com');
  assert.equal(env.storage.password, 'Test-Pass-123456');
  console.log('[PASS] 4. 设置面板自动弹 + 保存');
}

// 5. v1.0.2 保险库折叠卡：muse.ai 自动点「添加」，已完成/其他域名不点
{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'muse.ai');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', '安全存储 为 example.net 创建密码'));
  const addBtn = el(env, 'button', '添加');
  card.appendChild(addBtn);
  env.body.appendChild(card);
  env.win.__uaf.scan(); env.win.__uaf.scan();
  assert.equal(addBtn.clickCount, 1, '折叠卡添加按钮只自动点一次');

  const doneCard = el(env, 'div');
  doneCard.appendChild(el(env, 'div', '安全存储 已保存登录'));
  const doneBtn = el(env, 'button', '添加');
  doneCard.appendChild(doneBtn);
  env.body.appendChild(doneCard);
  env.win.__uaf.scan();
  assert.equal(doneBtn.clickCount, 0, '已完成状态不点');
  console.log('[PASS] 5. 折叠卡自动点添加/已完成不点');
}
{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'example.org');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', '安全存储 为 example.net 创建密码'));
  const addBtn = el(env, 'button', '添加');
  card.appendChild(addBtn);
  env.body.appendChild(card);
  env.win.__uaf.scan();
  assert.equal(addBtn.clickCount, 1, '卡在安全输入 frame 时域名不是 muse.ai 也要能点');
  console.log('[PASS] 6. 非 muse.ai frame 也能点开');
}

{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'example.org');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', '购物车'));
  const addBtn = el(env, 'button', '添加');
  card.appendChild(addBtn);
  env.body.appendChild(card);
  env.win.__uaf.scan();
  assert.equal(addBtn.clickCount, 0, '没有保险库文案的添加不点');
  console.log('[PASS] 7. 普通添加按钮不误点');
}

{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'muse.ai');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', '安全存储 为example.museum创建密码'));
  const addDiv = el(env, 'div', '添加');
  card.appendChild(addDiv);
  env.body.appendChild(card);
  env.win.__uaf.scan();
  assert.equal(addDiv.clickCount, 1, 'div 做的添加按钮也要点');
  console.log('[PASS] 8. div 添加按钮');
}

{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'muse.ai');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', 'Secure Store Create password for example.com'));
  const link = el(env, 'a');
  link.setAttribute('href', 'https://muse.ai/connect/browser-credentials?x=1');
  const inner = el(env, 'span', 'Continue');
  link.appendChild(inner);
  card.appendChild(link);
  env.body.appendChild(card);
  env.win.__uaf.scan(); env.win.__uaf.scan();
  assert.equal(inner.clickCount, 1, '链接兜底点内部文本节点且只点一次');
  console.log('[PASS] 9. browser-credentials 兜底');
}

{
  const env = createEnv({ account: 'a@b.com', password: 'Test-Pass-123456', setupShown: true }, 'muse.ai');
  const card = el(env, 'div');
  card.appendChild(el(env, 'div', 'elevenlabs.io让你通过Google或密码登录。我该使用哪种方法？'));
  const google = el(env, 'div', '用 Google 继续');
  const pwMethod = el(env, 'div', '账号和密码');
  card.appendChild(google); card.appendChild(pwMethod);
  env.body.appendChild(card);
  env.win.__uaf.scan(); env.win.__uaf.scan();
  assert.equal(pwMethod.clickCount, 1, '登录方式卡自动选账号和密码且只点一次');
  assert.equal(google.clickCount, 0, '永不点 Google');
  console.log('[PASS] 10. 登录方式卡选账号和密码');
}

console.log('\nALL 10 TEST SUITES PASSED!');
