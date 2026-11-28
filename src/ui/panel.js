/* =====================================================================
 * HWUI 2.0 — ui/panel.js
 * Кнопка в шапке игры + встроенная панель (Shadow DOM, без iframe).
 *
 * Среда: MAIN world, загружается после core/common/module-base.
 *
 * Правила:
 *   • кнопка вставляется ПЕРВЫМ <li> в ul.user-control-list (перед «RU»);
 *   • разметка кнопки копирует классы штатной кнопки «Меню»;
 *   • панель живёт в Shadow DOM — стили игры её не ломают, наши не текут в игру;
 *   • никаких console.log: только core.log();
 *   • при пропаже шапки (перерисовка) кнопка возвращается на место, а если
 *     шапки нет 10 с — появляется плавающая кнопка-фолбэк.
 * ===================================================================== */
(function (global) {
'use strict';

if (typeof document === 'undefined') return; /* node-тесты: модуль не нужен */

var HOST_ID = 'hwui-root';
var HEADER_CLASS = 'hwui-header-item';
var FALLBACK_CLASS = 'hwui-fallback';

var CSS = [
    ':host{all:initial}',
    '*,*::before,*::after{box-sizing:border-box}',
    '.hw{width:380px;max-width:calc(100vw - 16px);display:flex;flex-direction:column;',
    'background:#14151d;color:#e9e9f2;border:1px solid #2a2c3d;border-radius:12px;',
    'box-shadow:0 18px 48px rgba(0,0,0,.6);overflow:hidden;',
    'font:13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}',
    '.hw-head{display:flex;align-items:center;gap:8px;padding:10px 12px;',
    'background:linear-gradient(180deg,#1b1d28,#171822);border-bottom:1px solid #262838}',
    '.hw-dot{width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 8px #4ade80}',
    '.hw-dot.busy{background:#fbbf24;box-shadow:0 0 8px #fbbf24}',
    '.hw-dot.stop{background:#e94560;box-shadow:0 0 8px #e94560}',
    '.hw-title{font-weight:700;letter-spacing:.4px}',
    '.hw-logo{width:16px;height:16px;display:inline-block;vertical-align:-3px;color:#4ade80}',
    '.hw-ver{color:#7c8199;font-size:11px}',
    '.hw-spacer{flex:1}',
    '.hw-auto{display:flex;align-items:center;gap:6px;color:#9aa0b8;font-size:11px;cursor:pointer;user-select:none}',
    '.hw-switch{width:30px;height:16px;border-radius:9px;background:#33374a;position:relative;transition:background .15s}',
    '.hw-switch::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#8d93ab;transition:transform .15s,background .15s}',
    '.hw-auto.on .hw-switch{background:#1f5137}',
    '.hw-auto.on .hw-switch::after{transform:translateX(14px);background:#4ade80}',
    '.hw-x{border:0;background:transparent;color:#8d93ab;font-size:18px;line-height:1;cursor:pointer;padding:2px 4px;border-radius:6px}',
    '.hw-x:hover{color:#fff;background:#262838}',
    '.hw-status{padding:8px 12px;color:#9aa0b8;font-size:11.5px;border-bottom:1px solid #222433;display:flex;gap:8px;flex-wrap:wrap}',
    '.hw-status b{color:#e9e9f2;font-weight:600}',
    '.hw-main{display:flex;gap:8px;padding:10px 12px}',
    '.hw-btn{border:1px solid #2f3247;background:#1e2030;color:#e9e9f2;border-radius:8px;',
    'padding:8px 10px;font:inherit;cursor:pointer;transition:border-color .15s,background .15s}',
    '.hw-btn:hover:not(:disabled){border-color:#4a4f6d;background:#252840}',
    '.hw-btn:disabled{opacity:.45;cursor:default}',
    '.hw-btn.primary{flex:1;border-color:#2f7d52;background:#1c3a2a;color:#c8ffd9;font-weight:600}',
    '.hw-btn.primary:hover:not(:disabled){background:#224633}',
    '.hw-btn.danger{border-color:#7d2f3f;background:#3a1c24;color:#ffd0d8}',
    '.hw-btn.ghost{width:38px;flex:0 0 auto;padding:8px 0;text-align:center}',
    '.hw-mods{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 10px;max-height:30vh;overflow:auto}',
    '.hw-mods:empty{display:none}',
    '.hw-mod{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    /* Мультикнопка модуля: только иконка 34×32 + узкая секция с треугольником.
       Подпись модуля живёт во всплывающей подсказке, а не на кнопке. */
    '.hw-mb{position:relative;display:inline-flex;width:auto;flex:0 0 auto}',
    '.hw-mb-main{flex:0 0 34px;width:34px;height:32px;padding:0;font-size:14px;line-height:1;',
    'display:inline-flex;align-items:center;justify-content:center;border-radius:8px}',
    '.hw-mb-main:only-child{border-radius:8px}',
    '.hw-mb-caret{flex:0 0 20px;width:20px;height:32px;padding:0;margin-left:-1px;border-radius:0 8px 8px 0;',
    'font-size:9px;line-height:1;color:#9aa0b8;display:inline-flex;align-items:center;justify-content:center}',
    '.hw-mb.open{z-index:30}',
    '.hw-mb.open .hw-mb-caret{background:#252840;color:#fff;border-color:#4a4f6d}',
    /* Меню рисуется поверх панели и журнала: позиция задаётся в пикселях при открытии,
       потому что список модулей прокручивается и обрезал бы обычный absolute-попап. */
    '.hw-mb-menu{position:fixed;min-width:190px;max-width:260px;',
    'max-height:46vh;overflow:auto;background:#181a26;border:1px solid #2f3247;border-radius:10px;',
    'padding:5px;z-index:2147483000;box-shadow:0 14px 34px rgba(0,0,0,.55);scrollbar-width:thin}',
    '.hw-mb-menu[hidden]{display:none}',
    '.hw-mb-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:#dfe3f2;',
    'padding:7px 9px;border-radius:7px;font:12.5px/1.3 inherit;cursor:pointer;white-space:nowrap;',
    'overflow:hidden;text-overflow:ellipsis}',
    '.hw-mb-item:hover:not(:disabled){background:#232636}',
    '.hw-mb-item:disabled{opacity:.4;cursor:default}',
    '.hw-mb-item.hw-mb-accent{color:#ffd166;font-weight:600}',
    '.hw-mb-item.hw-mb-accent:hover{color:#ffe6a8}',
    '.hw-caption{padding:0 12px 4px;color:#7c8199;font-size:10.5px;text-transform:uppercase;letter-spacing:.6px}',
    '.hw-empty-mods{padding:0 12px 10px;color:#6d738c;font-size:11.5px}',
    /* Журнал: видно ровно 5 строк, прокрутка до 50 записей. */
    '.hw-log{height:112px;overflow:auto;overscroll-behavior:contain;border-top:1px solid #222433;background:#101119;padding:6px 10px;',
    'font:11.5px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;scrollbar-width:thin}',
    '.hw-row{display:flex;gap:7px;white-space:nowrap}',
    '.hw-time{color:#5d637c;flex:0 0 auto}',
    '.hw-text{white-space:normal;word-break:break-word;color:#d7daea}',
    '.hw-row.success .hw-text{color:#9df0bb}',
    '.hw-row.warn .hw-text{color:#ffd7a1}',
    '.hw-row.error .hw-text{color:#ffb3bd}',
    '.hw-row.action .hw-text{color:#cdb8ff}',
    '.hw-row.debug .hw-text,.hw-row.muted .hw-text{color:#8d93ab}',
    '.hw-empty{color:#5d637c}',
    '.hw-foot{display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid #222433}',
    '.hw-foot .hw-btn{padding:6px 9px;font-size:12px}',
    '.hw-foot .hw-count{color:#7c8199;font-size:11px;margin-left:auto}',
    '.hw-modal{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;',
    'background:rgba(6,7,12,.62);z-index:5;',
    /* Модалка не внутри .hw: без явного шрифта наследует serif от :host{all:initial} —
       отсюда «китайская подделка Times New Roman» в заголовке. */
    'font:13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#e9e9f2}',
    '.hw-modal-box{width:min(560px,92vw);max-height:80vh;display:flex;flex-direction:column;',
    'background:#171925;border:1px solid #2a2c3d;border-radius:12px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.6)}',
    '.hw-modal-head{display:flex;align-items:center;gap:8px;padding:12px 14px;',
    'background:linear-gradient(180deg,#202331,#191b26);border-bottom:1px solid #2b2e42}',
    '.hw-modal-title{font-size:13.5px;font-weight:700;letter-spacing:.3px;color:#eef1fb}',
    '.hw-modal-sub{font-size:11px;color:#7d849e}',
    '.hw-modal-body{margin:0;padding:14px 16px 18px;overflow:auto;white-space:pre-wrap;color:#cfd4e8;',
    'font:12.5px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;',
    'background:#171925}',
    '.hw-modal-body b{color:#eef1fb}',
    /* Полный лог */
    '.hw-fullbox{width:min(720px,94vw);height:min(72vh,640px)}',
    '.hw-fullbody{flex:1;overflow:auto;overscroll-behavior:contain;padding:8px 12px;background:#101119;',
    'font:11.5px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;scrollbar-width:thin}',
    '.hw-fullbody .hw-row{padding:1px 4px;border-radius:4px}',
    '.hw-fullbody .hw-row:hover{background:#171a27}',
    '.hw-fulltools{display:flex;gap:6px;align-items:center;padding:8px 12px;border-top:1px solid #222433;background:#15161f}',
    '.hw-fulltools .hw-btn{padding:6px 9px;font-size:12px}',
    '.hw-input{flex:1;min-width:0;background:#101119;border:1px solid #2f3247;color:#e9e9f2;border-radius:8px;',
    'padding:6px 9px;font:12px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;outline:none}',
    '.hw-input:focus{border-color:#4a4f6d}',
    '.hw-select{background:#101119;border:1px solid #2f3247;color:#e9e9f2;border-radius:8px;padding:6px 6px;',
    'font:12px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;outline:none}',
    '.hw-fullnote{padding:0 12px 8px;color:#7c8199;font-size:11px}',
    '.hw-hidden{display:none!important}'
].join('');

function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

class HwuiPanel {
    constructor(core) {
        this.core = core;
        this.open = false;
        this.headerItem = null;
        this.list = null;
        this.host = null;
        this.root = null;
        this.modal = null;
        this.logRows = [];
        this.fallback = null;
        this.mountTimer = null;
        this.lostSince = 0;
        this.refs = {};
    }

    /* ---------------------------- монтирование ---------------------------- */

    mount() {
        var self = this;
        this.buildHost();
        this.bindHeaderEvents();
        this.ensureHeaderButton();
        this.mountTimer = setInterval(function () { self.ensureHeaderButton(); }, 3000);
        this.bindCore();
        this.renderAll();
        this.core.log('панель готова: кнопка в шапке и окно 380 px', 'debug');
    }

    buildHost() {
        if (this.host && this.host.isConnected) return;
        var host = document.getElementById(HOST_ID);
        if (!host) {
            host = document.createElement('div');
            host.id = HOST_ID;
            host.style.cssText = 'position:fixed;top:56px;right:12px;z-index:2147483000;display:none;';
            document.body.appendChild(host);
        }
        this.host = host;
        var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
        this.root = root;

        /* Стили через constructed stylesheet: не зависят от CSP страницы. */
        try {
            var sheet = new CSSStyleSheet();
            sheet.replaceSync(CSS);
            root.adoptedStyleSheets = [sheet];
        } catch (e) {
            var style = document.createElement('style');
            style.textContent = CSS;
            root.appendChild(style);
        }

        this.buildPanel();
    }

    ensureHeaderButton() {
        var list = this.findHeaderList();
        if (!list) {
            this.ensureFallback();
            return;
        }
        this.list = list;
        this.lostSince = 0;
        if (this.fallback) {
            this.fallback.remove();
            this.fallback = null;
        }

        /* Игра может перерисовать/клонировать шапку — сначала убираем дубли. */
        var all = document.querySelectorAll('.' + HEADER_CLASS);
        var keep = null;
        for (var i = 0; i < all.length; i++) {
            var node = all[i];
            if (!keep && node.isConnected && (node.parentNode === list || list.contains(node))) {
                keep = node;
            } else {
                node.remove();
            }
        }
        if (keep) {
            this.headerItem = keep;
            if (list.firstElementChild !== keep) list.insertBefore(keep, list.firstElementChild);
            return;
        }

        var item = document.createElement('li');
        item.className = 'user-control-list-item ' + HEADER_CLASS;

        var ref = list.querySelector('button.user-control-menu-button');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = (ref ? ref.className : 'user-control-menu-button badge') + ' hwui-header-button';
        btn.title = 'HWUI — панель автоматизации';

        btn.appendChild(this.makeLogo());

        var label = document.createElement('span');
        label.className = 'user-control-menu-button-label';
        label.textContent = 'HWUI';
        btn.appendChild(label);

        /* Обработчик НЕ вешается на кнопку: игра клонирует узлы шапки,
           и клон остаётся без слушателя. Клик ловим делегированием
           на window (см. bindHeaderEvents). */
        item.appendChild(btn);
        list.insertBefore(item, list.firstElementChild); /* ПЕРЕД первым li */
        this.headerItem = item;
        if (!this._headerLogged) {
            this._headerLogged = true;
            this.core.log('кнопка HWUI вставлена в шапку перед первым элементом', 'debug');
        }
    }

    findHeaderList() {
        var lists = document.querySelectorAll('ul.user-control-list');
        if (!lists.length) return null;
        for (var i = 0; i < lists.length; i++) {
            if (lists[i].getClientRects().length && lists[i].offsetWidth > 0) return lists[i];
        }
        return lists[0];
    }

    /**
     * Делегирование клика по кнопке HWUI.
     *
     * Почему не addEventListener на саму кнопку: игра перерисовывает шапку
     * и клонирует узлы (cloneNode не копирует слушатели). Раньше из двух
     * кнопок работала только «оригинальная», а после дедупликации оставался
     * клон — и клик перестал работать совсем.
     *
     * Ловим pointerdown в capture-фазе на window: это самое раннее место,
     * событие приходит до обработчиков игры, и узел ещё существует.
     * click дополнительно глушим, чтобы игра не реагировала на нажатие.
     */
    bindHeaderEvents() {
        if (this._eventsBound) return;
        this._eventsBound = true;
        var self = this;
        this._pressAt = 0;

        /* Нажатие: pointerdown и mousedown — что придёт первым, то и решает.
           Второе в течение 600 мс игнорируется, поэтому двойного
           переключения нет ни в Chromium, ни в средах без PointerEvent. */
        this._onPress = function (e) {
            if (e.button != null && e.button !== 0) return;
            if (e.isPrimary === false) return;
            var item = self.headerItemFrom(e.target);
            if (!item) return;
            if (Date.now() - (self._pressAt || 0) < 600) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            self._pressAt = Date.now();
            self.toggle('pointerdown');
        };

        this._onClick = function (e) {
            var item = self.headerItemFrom(e.target);
            if (!item) return;
            /* Клик всегда глушим — решение уже принято на нажатии. */
            e.preventDefault();
            e.stopPropagation();
            /* Клик без нажатия указателем = Enter/Space с клавиатуры. */
            if (Date.now() - (self._pressAt || 0) > 700) {
                self._pressAt = Date.now();
                self.toggle('keyboard');
            }
        };

        global.addEventListener('pointerdown', this._onPress, true);
        global.addEventListener('mousedown', this._onPress, true);
        global.addEventListener('click', this._onClick, true);
    }

    /** Поднимаемся от цели события до нашей кнопки в шапке. */
    headerItemFrom(target) {
        var node = target;
        while (node && node.nodeType === 1) {
            if (node.classList && (node.classList.contains(HEADER_CLASS) ||
                node.classList.contains('hwui-header-button'))) return node;
            node = node.parentElement;
        }
        return null;
    }

    /** Значок HWUI: молния в шестиугольнике, наследует цвет текста. */
    makeLogo(size) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', size || 14);
        svg.setAttribute('height', size || 14);
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'vertical-align:-2px;margin-right:5px;flex:0 0 auto';
        var hex = document.createElementNS(ns, 'path');
        hex.setAttribute('d', 'M12 2.6 20 7v10l-8 4.4L4 17V7z');
        hex.setAttribute('fill', 'none');
        hex.setAttribute('stroke', 'currentColor');
        hex.setAttribute('stroke-width', '1.6');
        hex.setAttribute('stroke-linejoin', 'round');
        var bolt = document.createElementNS(ns, 'path');
        bolt.setAttribute('d', 'M13.2 7.2 9.4 12.6h2.9l-1.5 4.2 3.8-5.4h-2.9z');
        bolt.setAttribute('fill', 'currentColor');
        svg.appendChild(hex);
        svg.appendChild(bolt);
        return svg;
    }

    ensureFallback() {
        if (this.fallback && this.fallback.isConnected) return;
        if (!this.lostSince) this.lostSince = Date.now();
        if (Date.now() - this.lostSince < 10000) return;
        var self = this;
        var btn = el('button', 'hwui-fallback', 'HWUI');
        btn.type = 'button';
        btn.title = 'HWUI — панель автоматизации';
        btn.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483000;' +
            'padding:10px 14px;border-radius:10px;border:1px solid #2f7d52;background:#1c3a2a;' +
            'color:#c8ffd9;font:600 12px/1 -apple-system,Segoe UI,Roboto,sans-serif;cursor:pointer;' +
            'box-shadow:0 10px 30px rgba(0,0,0,.5)';
        btn.addEventListener('click', function (e) { e.stopPropagation(); self.toggle(); });
        document.body.appendChild(btn);
        this.fallback = btn;
        if (!this._fallbackLogged) {
            this._fallbackLogged = true;
            this.core.log('шапка игры не найдена 10 с — включена плавающая кнопка', 'warn');
        }
    }

    /* ------------------------------ разметка ------------------------------ */

    buildPanel() {
        var root = this.root;
        root.textContent = '';
        var self = this;

        var panel = el('div', 'hw');

        /* шапка */
        var head = el('div', 'hw-head');
        this.refs.dot = el('span', 'hw-dot');
        head.appendChild(this.refs.dot);
        var title = el('span', 'hw-title');
        var logo = this.makeLogo(16);
        logo.style.color = '#4ade80';
        logo.style.marginRight = '4px';
        title.appendChild(logo);
        title.appendChild(document.createTextNode('HWUI'));
        head.appendChild(title);
        head.appendChild(el('span', 'hw-ver', 'v' + this.core.version.split('-')[0]));
        head.appendChild(el('span', 'hw-spacer'));

        var auto = el('div', 'hw-auto');
        auto.title = 'Автозапуск фарма при входе в игру';
        auto.appendChild(el('span', null, 'Авто'));
        auto.appendChild(el('span', 'hw-switch'));
        auto.addEventListener('click', function () { self.core.setAutoFarm(!self.core.autoFarm); });
        this.refs.auto = auto;
        head.appendChild(auto);

        var close = el('button', 'hw-x', '×');
        close.type = 'button';
        close.title = 'Закрыть (Esc)';
        close.addEventListener('click', function () { self.hide(); });
        head.appendChild(close);
        panel.appendChild(head);

        /* статус */
        var status = el('div', 'hw-status');
        this.refs.status = status;
        panel.appendChild(status);

        /* главные действия */
        var main = el('div', 'hw-main');
        var farm = el('button', 'hw-btn primary', '▶ Фарм всего');
        farm.type = 'button';
        farm.title = 'Полный цикл по модулям с farmOrder';
        farm.addEventListener('click', function () { self.core.farmAll(); });
        this.refs.farm = farm;

        var stop = el('button', 'hw-btn danger ghost', '⏹');
        stop.type = 'button';
        stop.title = 'Остановить';
        stop.addEventListener('click', function () { self.core.stop(); });

        var help = el('button', 'hw-btn ghost', '?');
        help.type = 'button';
        help.title = 'Справка';
        help.addEventListener('click', function () { self.showHelp(); });

        main.appendChild(farm);
        main.appendChild(stop);
        main.appendChild(help);
        panel.appendChild(main);

        /* кнопки модулей */
        this.refs.caption = el('div', 'hw-caption', 'Модули');
        panel.appendChild(this.refs.caption);
        this.refs.mods = el('div', 'hw-mods');
        panel.appendChild(this.refs.mods);

        /* лог: 5 строк */
        this.refs.log = el('div', 'hw-log');
        this.refs.log.setAttribute('aria-label', 'Журнал');
        panel.appendChild(this.refs.log);

        /* подвал */
        var foot = el('div', 'hw-foot');
        var clear = el('button', 'hw-btn', 'Очистить');
        clear.type = 'button';
        clear.title = 'Очистить журнал';
        clear.addEventListener('click', function () { self.core.clearLogs(); });
        foot.appendChild(clear);

        var logBtn = el('button', 'hw-btn', 'Полный лог');
        logBtn.type = 'button';
        logBtn.title = 'Открыть журнал целиком: поиск, фильтр, копирование';
        logBtn.addEventListener('click', function () { self.showFullLog(); });
        foot.appendChild(logBtn);
        this.refs.logBtn = logBtn;

        this.refs.count = el('span', 'hw-count');
        foot.appendChild(this.refs.count);
        panel.appendChild(foot);

        root.appendChild(panel);

        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            if (self.root && self.root.querySelector('.hw-mb.open')) { self.closeModuleMenus(); return; }
            if (self.fullLog) { self.hideFullLog(); return; }
            if (self.modal) { self.hideHelp(); return; }
            if (self.open) self.hide();
        });

        /* Клик мимо выпадающего меню модуля закрывает его. */
        global.addEventListener('pointerdown', function (e) {
            if (!self.root) return;
            var path = (e.composedPath && e.composedPath()) || [];
            for (var i = 0; i < path.length; i++) {
                var node = path[i];
                if (node && node.classList && (node.classList.contains('hw-mb') ||
                    node.classList.contains('hw-mb-menu'))) return;
            }
            self.closeModuleMenus();
        }, true);

        /* Автоскролл журнала только пока пользователь внизу. */
        this.refs.log.addEventListener('scroll', function () {
            var box = self.refs.log;
            self._logPinned = box.scrollHeight - box.scrollTop - box.clientHeight < 8;
        });

        /* Меню привязано к координатам кнопки — при прокрутке и ресайзе его прячем.
           Прокрутка внутри самого меню его не закрывает. */
        document.addEventListener('scroll', function (e) {
            var t = e.target;
            if (t && t.classList && t.classList.contains('hw-mb-menu')) return;
            self.closeModuleMenus();
        }, true);
        global.addEventListener('resize', function () { self.closeModuleMenus(); });
    }

    bindCore() {
        var self = this;
        this.core.on('log', function (entry) { self.appendLog(entry); });
        this.core.on('log-clear', function () { self.clearLogView(); });
        this.core.on('state', function () { self.renderStatus(); });
        this.core.on('settings', function () { self.renderAuto(); });
        this.core.on('ui', function () { self.renderModules(); });
        this.core.on('module', function () { self.renderModules(); });
        this.core.on('ready', function () { self.renderAll(); });
    }

    /* ------------------------------ состояние ----------------------------- */

    renderAll() {
        this.renderStatus();
        this.renderAuto();
        this.renderModules();
        this.logRows = [];
        this.refs.log.textContent = '';
        var self = this;
        this.core.logs.slice(-50).forEach(function (entry) { self.appendLog(entry, true); });
        this._logPinned = true;
        this.refs.log.scrollTop = this.refs.log.scrollHeight;
        this.renderCount();
    }

    renderAuto() {
        if (!this.refs.auto) return;
        var on = this.core.autoFarm === true;
        this.refs.auto.classList.toggle('on', on);
    }

    renderStatus() {
        var s = this.core.state;
        var busy = s.busy === true;
        var stopped = this.core.stopped === true;
        this.refs.dot.className = 'hw-dot' + (busy ? ' busy' : (stopped ? ' stop' : ''));

        var parts = [];
        if (!s.ready) parts.push('ожидание игры');
        else if (busy) parts.push('работает: <b>' + this.escape(s.current || '…') + '</b>');
        else if (stopped) parts.push('<b>остановлено</b>');
        else parts.push('готово');
        parts.push('модулей: <b>' + this.core.listModules().length + '</b>');
        var queue = this.core.farm.list();
        parts.push('в фарме: <b>' + queue.length + '</b>');
        this.refs.status.innerHTML = parts.join(' · ');

        if (this.refs.farm) this.refs.farm.disabled = busy;
        this.renderCount();
    }

    renderCount() {
        if (!this.refs.count) return;
        var n = this.core.logs.length;
        this.refs.count.textContent = n + ' записей';
    }

    renderModules() {
        if (!this.refs.mods) return;
        var self = this;
        var items = this.core.getUI().filter(function (item) {
            return !(item.module === 'system' && item.priority >= 900);
        });
        this.refs.mods.textContent = '';
        this.refs.caption.classList.toggle('hw-hidden', items.length === 0);
        this.refs.mods.classList.toggle('hw-hidden', items.length === 0);
        if (this.refs.empty) { this.refs.empty.remove(); this.refs.empty = null; }

        if (!items.length) {
            this.refs.empty = el('div', 'hw-empty-mods', 'Модули ещё не подключены.');
            this.refs.mods.parentNode.insertBefore(this.refs.empty, this.refs.mods);
            return;
        }

        /* Один модуль = одна мультикнопка. Если первый элемент — подменю,
           основная кнопка только раскрывает его (ничего не запускает);
           остальные элементы попадают в то же меню, вложенные подменю
           раскрываются внутри списка. */
        var groups = [];
        var byId = {};
        items.forEach(function (item) {
            var group = byId[item.module];
            if (!group) {
                group = byId[item.module] = {
                    id: item.module,
                    title: item.moduleTitle || item.module,
                    items: []
                };
                groups.push(group);
            }
            group.items.push(item);
        });

        groups.forEach(function (group) {
            group.items.sort(function (a, b) {
                return (a.priority - b.priority) || (a.index - b.index);
            });
            var first = group.items[0];
            if (first && first.type === 'submenu') {
                self.refs.mods.appendChild(self.makeModuleButton(group, first, group.items.slice(1)));
                return;
            }
            var main = null;
            var rest = [];
            group.items.forEach(function (item) {
                if (!main && !item.readonly) main = item;
                else rest.push(item);
            });
            if (!main) main = rest.shift();
            if (main) self.refs.mods.appendChild(self.makeModuleButton(group, main, rest));
        });
    }

    /** Мультикнопка: [ иконка 34×32 ][▾] + выпадающий список команд.
        Основная кнопка может быть подменю — тогда она только раскрывает список
        и никогда не запускает первый пункт. Вложенные подменю раскрываются
        внутри меню. На самой кнопке текста нет — подпись в title/aria-label. */
    makeModuleButton(group, main, rest) {
        var self = this;
        var wrap = el('div', 'hw-mb');
        var isMenu = main.type === 'submenu';
        var label = main.label || main.action || group.title;
        var full = label === group.title ? group.title : group.title + ': ' + label;

        var btn = el('button', 'hw-btn hw-mb-main', main.icon || '•');
        btn.type = 'button';
        btn.title = full;
        btn.setAttribute('aria-label', full);
        if (main.disabled) btn.disabled = true;

        var menu = null;
        var caret = null;

        function toggle(e) {
            if (e) e.stopPropagation();
            var willOpen = menu.hidden;
            self.closeModuleMenus();
            if (willOpen) {
                menu.hidden = false;
                wrap.classList.add('open');
                self.placeModuleMenu(menu, wrap);
            }
        }

        if (!isMenu) {
            btn.addEventListener('click', function () {
                self.closeModuleMenus();
                if (main.disabled) return;
                if (main.confirm && !global.confirm(main.confirm)) return;
                self.core.runAction(main.module, main.action, main.args, { readonly: main.readonly });
            });
        }

        var menuItems = isMenu ? (main.children || []).slice().concat(rest) : rest.slice();
        if (isMenu && main.hint) btn.title = full;
        if (!menuItems.length) { wrap.appendChild(btn); return wrap; }

        menu = el('div', 'hw-mb-menu');
        menu.hidden = true;
        this.appendMenuItems(menu, menuItems);
        if (isMenu) btn.addEventListener('click', toggle);

        wrap.appendChild(btn);

        if (!isMenu) {
            caret = el('button', 'hw-btn hw-mb-caret', '▾');
            caret.type = 'button';
            caret.title = 'Другие команды: ' + group.title;
            caret.setAttribute('aria-label', 'Другие команды: ' + group.title);
            caret.addEventListener('click', toggle);
            wrap.appendChild(caret);
        }
        wrap.appendChild(menu);
        return wrap;
    }

    /** Пункты меню; подменю раскрывается на месте, без перезапуска меню. */
    appendMenuItems(host, items) {
        var self = this;
        var sorted = items.slice().sort(function (a, b) {
            return ((a.priority || 0) - (b.priority || 0)) || ((a.index || 0) - (b.index || 0));
        });
        sorted.forEach(function (item) {
            if (item.type === 'submenu') {
                self.appendMenuItems(host, item.children || []);
                return;
            }
            var row = el('button', 'hw-mb-item', item.label);
            row.type = 'button';
            if (item.accent) row.classList.add('hw-mb-accent');
            row.title = item.hint ? item.label + ' — ' + item.hint : item.label;
            if (item.disabled) {
                row.disabled = true;
                row.title = item.hint || 'временно недоступно';
            }
            row.addEventListener('click', function () {
                self.closeModuleMenus();
                if (item.disabled) return;
                if (item.confirm && !global.confirm(item.confirm)) return;
                self.core.runAction(item.module, item.action, item.args, { readonly: item.readonly });
            });
            host.appendChild(row);
        });
    }

    /** Ставит меню в пиксельные координаты у кнопки: не обрезается списком
        модулей, лежит поверх журнала, при нехватке места открывается вверх. */
    placeModuleMenu(menu, wrap) {
        var gap = 4;
        var pad = 8;
        var vw = global.innerWidth || document.documentElement.clientWidth || 380;
        var vh = global.innerHeight || document.documentElement.clientHeight || 640;
        var rect = wrap.getBoundingClientRect();
        var width = Math.max(190, Math.min(240, rect.width + 150));
        var height = menu.offsetHeight || 0;

        menu.style.position = 'fixed';
        menu.style.right = 'auto';
        menu.style.width = width + 'px';

        var left = rect.right - width;
        left = Math.max(pad, Math.min(left, vw - width - pad));
        menu.style.left = Math.round(left) + 'px';

        var below = vh - rect.bottom - gap - pad;
        var above = rect.top - gap - pad;
        var top;
        if (height && below < Math.min(height, 150) && above > below) top = rect.top - height - gap;
        else top = rect.bottom + gap;
        top = Math.max(pad, Math.min(top, vh - Math.max(height, 60) - pad));
        menu.style.top = Math.round(top) + 'px';
    }

    closeModuleMenus() {
        if (!this.root) return;
        var menus = this.root.querySelectorAll('.hw-mb-menu');
        for (var i = 0; i < menus.length; i++) {
            menus[i].hidden = true;
            menus[i].style.top = '';
            menus[i].style.left = '';
            menus[i].style.width = '';
        }
        var open = this.root.querySelectorAll('.hw-mb.open');
        for (var j = 0; j < open.length; j++) open[j].classList.remove('open');
    }

    /* -------------------------------- лог -------------------------------- */

    appendLog(entry, silent) {
        if (!this.refs.log) return;
        var empty = this.refs.log.querySelector('.hw-empty');
        if (empty) empty.remove();

        var row = el('div', 'hw-row ' + entry.type);
        row.appendChild(el('span', 'hw-time', entry.time));
        row.appendChild(el('span', 'hw-text', entry.message));
        this.refs.log.appendChild(row);
        this.logRows.push(row);

        while (this.logRows.length > 50) {
            var first = this.logRows.shift();
            if (first && first.parentNode) first.parentNode.removeChild(first);
        }
        if (!silent && this._logPinned !== false) this.refs.log.scrollTop = this.refs.log.scrollHeight;
        this.renderCount();
        if (this.fullLog) this.appendFullLog(entry);
    }

    clearLogView() {
        this.logRows = [];
        if (!this.refs.log) return;
        this.refs.log.textContent = '';
        this.refs.log.appendChild(el('div', 'hw-empty', 'Журнал очищен'));
        this.renderCount();
        if (this.fullLog) this.fillFullLog();
    }

    /* ----------------------------- полный лог ----------------------------- */

    makeLogRow(entry) {
        var row = el('div', 'hw-row ' + entry.type);
        row.appendChild(el('span', 'hw-time', entry.time));
        row.appendChild(el('span', 'hw-text', entry.message));
        return row;
    }

    fullLogMatch(entry) {
        var mode = this._fullFilter || 'all';
        if (mode === 'important' && (entry.type === 'debug' || entry.type === 'muted')) return false;
        if (mode === 'errors' && entry.type !== 'error' && entry.type !== 'warn') return false;
        if (mode === 'debug' && entry.type !== 'debug' && entry.type !== 'muted') return false;
        var q = (this._fullQuery || '').toLowerCase();
        if (q && String(entry.message).toLowerCase().indexOf(q) === -1) return false;
        return true;
    }

    fillFullLog() {
        if (!this.fullLog) return;
        var self = this;
        var body = this.fullBody;
        body.textContent = '';
        var all = this.core.logs;
        var shown = 0;
        all.forEach(function (entry) {
            if (!self.fullLogMatch(entry)) return;
            body.appendChild(self.makeLogRow(entry));
            shown++;
        });
        if (!shown) body.appendChild(el('div', 'hw-empty', 'Ничего не найдено.'));
        this.fullCount.textContent = 'показано ' + shown + ' из ' + all.length;
        this._fullPinned = true;
        body.scrollTop = body.scrollHeight;
    }

    appendFullLog(entry) {
        if (!this.fullLog || !this.fullLogMatch(entry)) {
            if (this.fullLog) this.fullCount.textContent = 'показано ' +
                this.fullBody.querySelectorAll('.hw-row').length + ' из ' + this.core.logs.length;
            return;
        }
        var note = this.fullBody.querySelector('.hw-empty');
        if (note) note.remove();
        this.fullBody.appendChild(this.makeLogRow(entry));
        if (this._fullPinned !== false) this.fullBody.scrollTop = this.fullBody.scrollHeight;
        this.fullCount.textContent = 'показано ' +
            this.fullBody.querySelectorAll('.hw-row').length + ' из ' + this.core.logs.length;
    }

    copyFullLog() {
        var self = this;
        var lines = [];
        this.core.logs.forEach(function (entry) {
            if (!self.fullLogMatch(entry)) return;
            lines.push(entry.time + '  ' + (entry.type || 'info').toUpperCase() + '  ' + entry.message);
        });
        var text = lines.join('\n');
        var done = function (ok) {
            self.core.log(ok ? 'журнал скопирован: ' + lines.length + ' строк'
                : 'журнал: копирование не удалось, выделите текст вручную', ok ? 'success' : 'warn');
        };
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(function () { done(true); },
                    function () { done(false); });
                return;
            }
        } catch (e) { /* ниже резервный путь */ }
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;top:0';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            done(ok);
        } catch (e2) { done(false); }
    }

    showFullLog() {
        var self = this;
        if (this.fullLog) return;
        var overlay = el('div', 'hw-modal hw-fulllog');
        var box = el('div', 'hw-modal-box hw-fullbox');

        var head = el('div', 'hw-modal-head');
        head.appendChild(el('span', 'hw-modal-title', 'Журнал целиком'));
        this.fullCount = el('span', 'hw-modal-sub', '');
        head.appendChild(this.fullCount);
        head.appendChild(el('span', 'hw-spacer'));
        var x = el('button', 'hw-x', '×');
        x.type = 'button';
        x.title = 'Закрыть (Esc)';
        x.addEventListener('click', function () { self.hideFullLog(); });
        head.appendChild(x);

        var tools = el('div', 'hw-fulltools');
        this.fullSearch = el('input', 'hw-input');
        this.fullSearch.type = 'search';
        this.fullSearch.placeholder = 'Поиск по тексту';
        this.fullSearch.addEventListener('input', function () {
            self._fullQuery = self.fullSearch.value;
            self.fillFullLog();
        });
        tools.appendChild(this.fullSearch);

        this.fullSelect = el('select', 'hw-select');
        [['all', 'все'], ['important', 'важные'], ['errors', 'ошибки'], ['debug', 'отладка']]
            .forEach(function (pair) {
                var opt = el('option', null, pair[1]);
                opt.value = pair[0];
                self.fullSelect.appendChild(opt);
            });
        this.fullSelect.addEventListener('change', function () {
            self._fullFilter = self.fullSelect.value;
            self.fillFullLog();
        });
        tools.appendChild(this.fullSelect);

        var copy = el('button', 'hw-btn', 'Копировать');
        copy.type = 'button';
        copy.addEventListener('click', function () { self.copyFullLog(); });
        tools.appendChild(copy);

        var clear = el('button', 'hw-btn', 'Очистить');
        clear.type = 'button';
        clear.addEventListener('click', function () { self.core.clearLogs(); self.fillFullLog(); });
        tools.appendChild(clear);

        this.fullBody = el('div', 'hw-fullbody');
        this.fullBody.addEventListener('scroll', function () {
            var b = self.fullBody;
            self._fullPinned = b.scrollHeight - b.scrollTop - b.clientHeight < 8;
        });

        box.appendChild(head);
        box.appendChild(tools);
        box.appendChild(this.fullBody);
        overlay.appendChild(box);
        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) self.hideFullLog();
        });

        this.root.appendChild(overlay);
        this.fullLog = overlay;
        this._fullFilter = 'all';
        this._fullQuery = '';
        this.fillFullLog();
        this.fullSearch.focus();
    }

    hideFullLog() {
        if (!this.fullLog) return;
        if (this.fullLog.parentNode) this.fullLog.parentNode.removeChild(this.fullLog);
        this.fullLog = null;
        this.fullBody = null;
        this.fullSearch = null;
        this.fullSelect = null;
    }

    /* ------------------------------- справка ------------------------------ */

    showHelp() {
        var self = this;
        if (this.modal) return;
        var overlay = el('div', 'hw-modal');
        var box = el('div', 'hw-modal-box');
        var head = el('div', 'hw-modal-head');
        var title = el('span', 'hw-modal-title');
        var logo = this.makeLogo(18);
        logo.style.color = '#4ade80';
        title.appendChild(logo);
        title.appendChild(document.createTextNode('Справка HWUI'));
        head.appendChild(title);
        head.appendChild(el('span', 'hw-modal-sub', 'v' + this.core.version.split('-')[0]));
        head.appendChild(el('span', 'hw-spacer'));
        var x = el('button', 'hw-x', '×');
        x.type = 'button';
        x.addEventListener('click', function () { self.hideHelp(); });
        head.appendChild(x);

        var body = el('pre', 'hw-modal-body', this.core.helpText());
        box.appendChild(head);
        box.appendChild(body);
        overlay.appendChild(box);
        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) self.hideHelp();
        });
        this.root.appendChild(overlay);
        this.modal = overlay;
    }

    hideHelp() {
        if (!this.modal) return;
        this.modal.remove();
        this.modal = null;
    }

    /* ------------------------------- показ -------------------------------- */

    show() {
        this.buildHost();
        if (!this.host.isConnected) document.body.appendChild(this.host);
        this.host.style.display = 'block';
        this.open = true;
        this.renderAll();
        this.core.log('панель открыта', 'muted');
    }

    hide() {
        this.closeModuleMenus();
        this.hideFullLog();
        this.hideHelp();
        if (this.host) this.host.style.display = 'none';
        this.open = false;
    }

    toggle(source) {
        try {
            /* Самовосстановление: состояние «открыто», а окна на странице нет
               (игра перерисовала body или узел отвязался) — показываем заново. */
            if (this.open && (!this.host || !this.host.isConnected ||
                this.host.style.display === 'none')) this.open = false;
            if (this.open) this.hide();
            else this.show();
        } catch (e) {
            this.core.log('панель: не удалось открыть — ' + (e && e.message ? e.message : e), 'error');
        }
        if (source) this.debugToggle(source);
    }

    /** Первые нажатия пишем в журнал: видно, что клик вообще дошёл. */
    debugToggle(source) {
        this._toggleCount = (this._toggleCount || 0) + 1;
        if (this._toggleCount > 3) return;
        this.core.log('клик по кнопке HWUI (' + source + ') → ' +
            (this.open ? 'открыто' : 'закрыто'), 'debug');
    }

    escape(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
}

/* ---------------------------------------------------------------------- */

var core = global.HWUI;
if (core) {
    core.panel = new HwuiPanel(core);
    core.panel.mount();
}

})(typeof window !== 'undefined' ? window : globalThis);
