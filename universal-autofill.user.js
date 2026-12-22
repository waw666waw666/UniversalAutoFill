// ==UserScript==
// @name         通用账号密码自动填
// @namespace    https://github.com/waw666waw666/UniversalAutoFill
// @version      1.0.9
// @description  任何网站弹出账号密码框时，自动填入设定的一套通用账号密码；Muse 保险库密码卡填完自动点确定
// @author       waw666waw666
// @match        *://*/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @license      MIT
// @updateURL    https://raw.githubusercontent.com/waw666waw666/UniversalAutoFill/main/universal-autofill.user.js
// @downloadURL  https://raw.githubusercontent.com/waw666waw666/UniversalAutoFill/main/universal-autofill.user.js
// ==/UserScript==

(function () {
    'use strict';

    const TAG = '[通用自动填]';
    const isTop = window.top === window.self;

    // ---- 存储：油猴自己的存储，所有网站共用同一套，不上传不同步 ----
    const store = {
        get account() { return GM_getValue('account', ''); },
        get password() { return GM_getValue('password', ''); },
        get autoSubmit() { return GM_getValue('autoSubmit', false); },
        get skipRegister() { return GM_getValue('skipRegister', true); },
        get vaultException() { return GM_getValue('vaultException', true); },
        get setupShown() { return GM_getValue('setupShown', false); },
        save(patch) { for (const [k, v] of Object.entries(patch)) GM_setValue(k, v); },
    };

    // ---- 捕获 Shadow DOM（含 closed），document-start 就挂 ----
    const shadowRoots = new Set();
    try {
        const origAttach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (init) {
            const root = origAttach.call(this, init);
            try { shadowRoots.add(new WeakRef(root)); } catch (e) { shadowRoots.add(root); }
            return root;
        };
    } catch (e) { /* 个别页面不让改，退回普通扫描 */ }

    function collectRoots() {
        const roots = [document];
        for (const ref of [...shadowRoots]) {
            const root = ref && typeof ref.deref === 'function' ? ref.deref() : ref;
            if (root && root.host && root.host.isConnected) roots.push(root);
            else shadowRoots.delete(ref);
        }
        return roots;
    }

    const VAULT_CLUES = [
        'secure vault', 'secure store', 'secure credentials', '保险库', '安全存储',
        '保存登录', 'save login', '设置密码', '新密码', 'create password',
        'set password', '不会看到你的密码', 'never see your password',
        '添加登录', 'add login', '保存到保险库', '安全保存', 'securely save',
        'set a password', 'create a password', 'save password', '保存密码', '设置新密码', 'new password', 'secure entry', '安全输入',
    ];
    const REGISTER_CLUES = [
        '注册', '创建账号', '创建帐户', '改密码', '修改密码', '重置密码',
        'sign up', 'signup', 'create account', 'register', 'change password', 'reset password',
    ];
    const SUBMIT_EXACT = new Set([
        '登录', '登陆', '确认', '确定', '保存', '提交', '继续', '完成', '保存并继续', '确认保存', '保存登录',
        'sign in', 'log in', 'login', 'confirm', 'save', 'submit', 'continue', 'done', 'save and continue', 'save login',
    ]);

    const filledOnce = new WeakSet();

    function isVisible(el) {
        if (!el || !el.isConnected || el.disabled) return false;
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (rect && (rect.width < 30 || rect.height < 12)) return false;
        try {
            const style = window.getComputedStyle(el);
            if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
        } catch (e) {}
        return true;
    }

    function inOwnUi(el) {
        let cur = el;
        while (cur) {
            if (cur.id === 'uaf-settings' || (cur.getAttribute && cur.getAttribute('data-uaf-ui') === '1')) return true;
            cur = cur.parentNode || (cur.getRootNode && cur.getRootNode().host) || null;
            if (cur && cur.nodeType === 11) cur = cur.host;
        }
        return false;
    }

    function containerOf(input) {
        const form = input.closest ? input.closest('form') : null;
        if (form) return form;
        let cur = input.parentNode;
        for (let depth = 0; depth < 7 && cur; depth++) {
            const tag = (cur.tagName || '').toUpperCase();
            if (tag === 'BODY' || tag === 'HTML') break;
            const text = (cur.textContent || '').replace(/\s+/g, ' ').trim();
            if (text.length > 0 && text.length <= 1600 && cur.querySelectorAll) {
                const hasBtn = [...cur.querySelectorAll('button, input[type="submit"]')].length > 0;
                if (hasBtn) return cur;
            }
            cur = cur.parentNode || (cur.getRootNode && cur.getRootNode().host) || null;
            if (cur && cur.nodeType === 11) cur = cur.host;
        }
        return input.parentNode || document.body;
    }

    function fillInput(input, value) {
        let v = value;
        const max = Number(input.maxLength);
        if (Number.isFinite(max) && max > 0 && v.length > max) v = v.slice(0, max);
        try {
            const proto = window.HTMLInputElement && window.HTMLInputElement.prototype;
            const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc && typeof desc.set === 'function') desc.set.call(input, v);
            else input.value = v;
        } catch (e) {
            input.value = v;
        }
        for (const type of ['input', 'change', 'keyup']) {
            try { input.dispatchEvent(new Event(type, { bubbles: true })); } catch (e) {}
        }
        return input.value === v;
    }

    function findAccountInput(container, passwordInput) {
        const inputs = [...container.querySelectorAll('input')];
        const candidates = inputs.filter((el) => {
            const type = ((el.getAttribute && el.getAttribute('type')) || el.type || 'text').toLowerCase();
            return ['text', 'email', 'tel', ''].includes(type) && el !== passwordInput && !el.disabled && !inOwnUi(el);
        });
        const scored = candidates.map((el) => {
            const hint = [el.getAttribute && el.getAttribute('autocomplete'), el.getAttribute && el.getAttribute('placeholder'),
                el.getAttribute && el.getAttribute('aria-label'), el.getAttribute && el.getAttribute('name'),
                el.getAttribute && el.getAttribute('id')].filter(Boolean).join(' ').toLowerCase();
            let score = 0;
            if (hint.includes('username') || hint.includes('user') || hint.includes('用户名') || hint.includes('账号')) score += 3;
            if (hint.includes('email') || hint.includes('邮箱')) score += 3;
            if (((el.getAttribute && el.getAttribute('type')) || el.type) === 'email') score += 2;
            return { el, score };
        }).sort((a, b) => b.score - a.score);
        return scored.length ? scored[0].el : null;
    }

    function findSubmit(container) {
        const btns = [...container.querySelectorAll('button, input[type="submit"], [role="button"]')];
        for (const b of btns.slice(0, 20)) {
            if (b.disabled || inOwnUi(b)) continue;
            const label = ((b.textContent || b.value || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
            const type = ((b.getAttribute && b.getAttribute('type')) || '').toLowerCase();
            if (SUBMIT_EXACT.has(label) || type === 'submit') return b;
            if (label.length <= 12 && (label.includes('保存') || label.includes('确定') || label.includes('save'))) return b;
        }
        return null;
    }


    // 保险库折叠卡：控制台实测（2026-12-21）——最内层 SPAN 文字「添加」，
    // 原生 el.click() 立刻展开；自定义鼠标事件链不触发，旧卡片元素也不能点。
    // v1.0.8 兜底：a[href*="browser-credentials"] 链接特征，抗语言/文案改版。
    const clickedAddEls = new WeakSet();
    const clickedAddCards = new WeakSet();
    function isDisabledEl(el) {
        return !!(el.disabled || (el.getAttribute && el.getAttribute('aria-disabled') === 'true'));
    }
    function vaultCardOf(el) {
        let cur = el.parentNode;
        for (let depth = 0; depth < 10 && cur; depth++) {
            const tag = (cur.tagName || '').toUpperCase();
            if (tag === 'BODY' || tag === 'HTML') break;
            const text = (cur.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (text.length > 0 && text.length <= 2000) {
                const hasStore = text.includes('安全存储') || text.includes('secure store') || text.includes('secure vault') || text.includes('保险库');
                const done = text.includes('已保存') || text.includes('已登录') || text.includes('saved') || text.includes('signed in');
                if (hasStore && done) return null;
                if (hasStore) return cur;
            }
            cur = cur.parentNode || (cur.getRootNode && cur.getRootNode().host) || null;
            if (cur && cur.nodeType === 11) cur = cur.host;
        }
        return null;
    }
    function clickAddOnce(el, card, how) {
        clickedAddEls.add(el);
        if (card) clickedAddCards.add(card);
        el.click();
        console.log(TAG, '已自动点开保险库折叠卡（' + how + '）');
        GM_setValue('lastDiag', '已点开保险库折叠卡（' + how + '）' + location.hostname);
    }
    function expandCollapsedVaultCards() {
        if (!store.vaultException || !store.password) return;
        for (const root of collectRoots()) {
            if (!root.querySelectorAll) continue;
            // 规则一：文案命中（v1.0.7 实测写法）
            const leaves = [...root.querySelectorAll('a, button, [role="button"], div, span')]
                .filter((el) => el.children && el.children.length === 0)
                .filter((el) => {
                    const t = (el.textContent || '').trim();
                    return t === '添加' || t.toLowerCase() === 'add';
                })
                .filter((el) => !clickedAddEls.has(el) && !isDisabledEl(el) && !inOwnUi(el) && isVisible(el))
                .reverse();
            for (const el of leaves) {
                const card = vaultCardOf(el);
                if (!card || clickedAddCards.has(card)) continue;
                clickAddOnce(el, card, '文案命中');
                return;
            }
            // 规则二：browser-credentials 链接特征兜底
            const links = [...root.querySelectorAll('a[href*="browser-credentials"]')]
                .filter((el) => !clickedAddEls.has(el) && !isDisabledEl(el) && !inOwnUi(el) && isVisible(el))
                .reverse();
            for (const link of links) {
                const card = vaultCardOf(link) || link;
                if (clickedAddCards.has(card)) continue;
                const inner = [...link.querySelectorAll('*')]
                    .filter((el) => el.children && el.children.length === 0 && (el.textContent || '').trim() && isVisible(el))
                    .pop();
                clickAddOnce(inner || link, card, 'browser-credentials 兜底命中');
                clickedAddEls.add(link);
                return;
            }
        }
    }

    // 登录方式选择卡（2026-12-22 实测截图）：「用 Google 继续 / 账号和密码」
    // 两个选项，自动点「账号和密码」，永不点 Google。只在 muse.ai 聊天页认，
    // 且祖先卡片文案须同时带 google 和方法提问，避免误点普通页面同名文字。
    const clickedMethodEls = new WeakSet();
    const METHOD_LABELS = new Set(['账号和密码', '用户名和密码', '邮箱和密码', 'username and password', 'email and password']);
    function choosePasswordMethod() {
        if (!store.vaultException || !store.password) return;
        if (!/(^|\.)muse\.ai$/.test(location.hostname)) return;
        for (const root of collectRoots()) {
            if (!root.querySelectorAll) continue;
            const leaves = [...root.querySelectorAll('a, button, [role="button"], div, span')]
                .filter((el) => el.children && el.children.length === 0)
                .filter((el) => METHOD_LABELS.has((el.textContent || '').trim().toLowerCase()))
                .filter((el) => !clickedMethodEls.has(el) && !isDisabledEl(el) && !inOwnUi(el) && isVisible(el))
                .reverse();
            for (const el of leaves) {
                let cur = el.parentNode, ok = false;
                for (let depth = 0; depth < 10 && cur; depth++) {
                    const tag = (cur.tagName || '').toUpperCase();
                    if (tag === 'BODY' || tag === 'HTML') break;
                    const text = (cur.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                    if (text.length > 0 && text.length <= 2000 && text.includes('google')
                        && (text.includes('哪种方法') || text.includes('登录方法') || text.includes('让你通过')
                            || text.includes('sign-in method') || text.includes('how would you like'))) { ok = true; break; }
                    cur = cur.parentNode || (cur.getRootNode && cur.getRootNode().host) || null;
                    if (cur && cur.nodeType === 11) cur = cur.host;
                }
                if (!ok) continue;
                clickedMethodEls.add(el);
                el.click();
                console.log(TAG, '已自动选账号和密码登录');
                GM_setValue('lastDiag', '已自动选账号和密码登录 ' + location.hostname);
                return;
            }
        }
    }

    function scan() {
        choosePasswordMethod();
        expandCollapsedVaultCards();
        const password = store.password;
        if (!password) return;
        for (const root of collectRoots()) {
            if (!root.querySelectorAll) continue;
            for (const input of root.querySelectorAll('input[type="password"]')) {
                if (filledOnce.has(input) || inOwnUi(input) || !isVisible(input)) continue;
                const container = containerOf(input);
                if (!container || !container.querySelectorAll) continue;
                const text = (container.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                const pwCount = container.querySelectorAll('input[type="password"]').length;
                const isVaultCard = VAULT_CLUES.some((c) => text.includes(c)) || /(^|\.)muse\.ai$/.test(location.hostname);
                const isRegister = pwCount >= 2 || REGISTER_CLUES.some((c) => text.includes(c));

                if (isRegister && store.skipRegister && !(isVaultCard && store.vaultException)) {
                    GM_setValue('lastDiag', '跳过注册表单 ' + location.hostname);
                    continue;
                }
                if (input.value && !isVaultCard) continue; // 普通登录已有值不覆盖；保险库卡预填的生成密码要换成设定密码

                filledOnce.add(input);
                // 账号框同填（只填空的）
                const account = store.account;
                if (account) {
                    const acc = findAccountInput(container, input);
                    if (acc && (!acc.value || isVaultCard)) fillInput(acc, account);
                }
                // 同表单第二个密码框（确认密码）一起填，保险库卡常见
                for (const sib of container.querySelectorAll('input[type="password"]')) {
                    if ((!sib.value || isVaultCard) && !sib.disabled && !inOwnUi(sib)) fillInput(sib, password);
                }
                console.log(TAG, isVaultCard ? '已填保险库密码卡' : '已填账号密码');
                GM_setValue('lastDiag', (isVaultCard ? '已填保险库卡 ' : '已填登录 ') + location.hostname);

                // 保险库卡：填完直接点确定/保存；普通登录看自动提交开关
                if (isVaultCard || store.autoSubmit) {
                    const submit = findSubmit(container);
                    if (submit) {
                        let tries = 0;
                        const tryClick = () => {
                            if (submit.isConnected && !submit.disabled) submit.click();
                            else if (++tries < 8) setTimeout(tryClick, 500);
                            else GM_setValue('lastDiag', '填了但确定按钮不可点 ' + location.hostname);
                        };
                        setTimeout(tryClick, 380);
                    }
                }
            }
        }
    }

    // ---- 设置界面（照截图样子） ----
    let panel = null;
    function closeSettings() {
        if (panel && panel.isConnected) panel.remove();
        panel = null;
    }
    function openSettings() {
        if (!document.body) return;
        closeSettings();
        panel = document.createElement('div');
        panel.id = 'uaf-settings';
        panel.setAttribute('data-uaf-ui', '1');
        panel.style.cssText = [
            'position:fixed', 'z-index:2147483647', 'left:50%', 'top:50%',
            'transform:translate(-50%,-50%)', 'width:min(560px,94vw)', 'max-height:94vh',
            'overflow:auto', 'padding:28px 30px', 'border-radius:14px',
            'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
            'color:#f3f4f6', 'background:#0b0b0f', 'border:1px solid rgba(255,255,255,0.14)',
            'box-shadow:0 18px 50px rgba(0,0,0,0.6)',
        ].join(';');
        const mk = (tag, text, css) => {
            const el = document.createElement(tag);
            if (text) el.textContent = text;
            if (css) el.style.cssText = css;
            panel.appendChild(el);
            return el;
        };
        mk('div', '通用账号密码自动填', 'font-size:21px;font-weight:700;margin-bottom:6px;');
        mk('div', '任何网站弹出账号密码框时，自动填入下面这一套', 'font-size:13px;color:#9ca3af;margin-bottom:22px;');
        mk('div', '通用账号 / 邮箱 / 用户名', 'font-size:13px;font-weight:600;margin-bottom:7px;');
        const accInput = mk('input', '', 'width:100%;box-sizing:border-box;padding:11px 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.04);color:#fff;font-size:14px;outline:none;margin-bottom:18px;');
        accInput.id = 'uaf-account';
        accInput.type = 'text';
        accInput.value = store.account;
        mk('div', '通用密码', 'font-size:13px;font-weight:600;margin-bottom:7px;');
        const pwWrap = mk('div', '', 'display:flex;gap:8px;margin-bottom:18px;');
        const pwInput = document.createElement('input');
        pwInput.id = 'uaf-password';
        pwInput.type = 'password';
        pwInput.value = store.password;
        pwInput.autocomplete = 'new-password';
        pwInput.style.cssText = 'flex:1;box-sizing:border-box;padding:11px 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.04);color:#fff;font-size:14px;outline:none;';
        pwWrap.appendChild(pwInput);
        const showBtn = document.createElement('button');
        showBtn.type = 'button';
        showBtn.textContent = '显示';
        showBtn.style.cssText = 'padding:8px 16px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);background:transparent;color:#f3f4f6;font-size:13px;cursor:pointer;';
        showBtn.addEventListener('click', () => {
            const show = pwInput.type === 'password';
            pwInput.type = show ? 'text' : 'password';
            showBtn.textContent = show ? '隐藏' : '显示';
        });
        pwWrap.appendChild(showBtn);

        const mkCheck = (id, label, hint, checked) => {
            const wrap = mk('label', '', 'display:flex;gap:9px;align-items:flex-start;margin-bottom:15px;cursor:pointer;');
            const box = document.createElement('input');
            box.id = id;
            box.type = 'checkbox';
            box.checked = !!checked;
            box.style.cssText = 'margin-top:2px;width:16px;height:16px;accent-color:#2563eb;';
            wrap.appendChild(box);
            const texts = document.createElement('span');
            const main = document.createElement('div');
            main.textContent = label;
            main.style.cssText = 'font-size:14px;';
            texts.appendChild(main);
            const sub = document.createElement('div');
            sub.textContent = hint;
            sub.style.cssText = 'font-size:12px;color:#9ca3af;margin-top:2px;';
            texts.appendChild(sub);
            wrap.appendChild(texts);
            return box;
        };
        const autoSubmitBox = mkCheck('uaf-autosubmit', '填完后自动点「登录 / 确认」按钮', '默认关闭：只填不提交，避免误触登录失败锁定', store.autoSubmit);
        const skipRegisterBox = mkCheck('uaf-skipregister', '跳过注册 / 改密表单', '检测到「注册」「创建账号」或两个密码框时不填', store.skipRegister);
        const vaultBox = mkCheck('uaf-vault', '保险库密码卡也填', 'Muse 保险库密码卡填账号密码并自动点确定，不被上一条跳过', store.vaultException);

        const btnRow = mk('div', '', 'display:flex;gap:10px;margin:20px 0;');
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.textContent = '保存';
        saveBtn.style.cssText = 'padding:10px 24px;border-radius:8px;border:none;background:#2563eb;color:#fff;font-size:14px;font-weight:600;cursor:pointer;';
        saveBtn.addEventListener('click', () => {
            store.save({
                account: accInput.value.trim(),
                password: pwInput.value,
                autoSubmit: !!autoSubmitBox.checked,
                skipRegister: !!skipRegisterBox.checked,
                vaultException: !!vaultBox.checked,
                setupShown: true,
            });
            closeSettings();
            scan();
        });
        btnRow.appendChild(saveBtn);
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.textContent = '清除';
        clearBtn.style.cssText = 'padding:10px 24px;border-radius:8px;border:1px solid rgba(255,255,255,0.25);background:transparent;color:#f3f4f6;font-size:14px;cursor:pointer;';
        clearBtn.addEventListener('click', () => {
            store.save({ account: '', password: '' });
            closeSettings();
        });
        btnRow.appendChild(clearBtn);
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = '关闭';
        closeBtn.style.cssText = clearBtn.style.cssText;
        closeBtn.addEventListener('click', closeSettings);
        btnRow.appendChild(closeBtn);

        mk('div', '生效范围：所有网站（含 iframe 内表单、Shadow DOM 弹窗）。看到密码框就会尝试填入，每张表单只填一次，你自己改过的不覆盖。',
            'font-size:12.5px;line-height:1.55;color:#bfdbfe;background:rgba(37,99,235,0.13);border:1px solid rgba(96,165,250,0.35);border-radius:10px;padding:12px 14px;margin-bottom:10px;');
        mk('div', '安全说明：账号密码保存在本机油猴存储，不上传、不同步、不进代码。风险面仅「能操作这台电脑的人」。这是通用凭据，建议不要用你的主邮箱主密码。',
            'font-size:12.5px;line-height:1.55;color:#fde68a;background:rgba(217,119,6,0.12);border:1px solid rgba(251,191,36,0.35);border-radius:10px;padding:12px 14px;');
        document.body.appendChild(panel);
    }

    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('打开自动填设置', openSettings);
        GM_registerMenuCommand('查看自动填诊断', () => alert('通用账号密码自动填 v1.0.9 诊断\n密码已设：' + (!!store.password) + '\n保险库例外：' + store.vaultException + '\n最近：' + (GM_getValue('lastDiag', '还没有记录') || '还没有记录')));
    }
    window.__uaf = { openSettings, scan };

    function boot() {
        scan();
        const observer = new MutationObserver(() => scan());
        if (document.documentElement) {
            observer.observe(document.documentElement, { childList: true, subtree: true });
        }
        setInterval(scan, 1200);
        // 没设过：第一次打开页面设置面板自己弹一次
        if (isTop && !store.password && !store.setupShown) {
            store.save({ setupShown: true });
            setTimeout(openSettings, 1000);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
