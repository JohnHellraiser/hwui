/* =====================================================================
 * HWUI 2.0 — core.js
 * Ядро: реестр модулей, логгер, UI-менеджер, менеджер фарма, мост в расширение.
 *
 * Среда: MAIN world страницы игры (нужен прямой доступ к window.$haxe).
 * Загружается ПЕРВЫМ, до common.js / module-base.js / modules/*.js.
 *
 * Правила ядра:
 *   • ядро не знает имён модулей: очередь фарма собирают сами модули (static farmOrder);
 *   • только ядро пишет в console (Loki-логгер);
 *   • все действия модулей идут через runAction()/farmAll() с изоляцией ошибок.
 * ===================================================================== */
(function (global) {
'use strict';

var VERSION = '2.0.7-stage6';

/* ------------------------------------------------------------------ */
/*  Константы                                                          */
/* ------------------------------------------------------------------ */

/* Шкала приоритетов UI: чем МЕНЬШЕ число — тем ВЫШЕ элемент. */
var PRIORITY = {
    PRIMARY: 10,     /* главные действия модуля            */
    SECONDARY: 40,   /* часто используемые                 */
    DEFAULT: 50,     /* обычные кнопки                     */
    SERVICE: 100,    /* служебные / настройки              */
    SYSTEM: 900      /* диагностика, стоп, опасные действия */
};

var LOG_TYPES = {
    info:    { tag: 'INFO', color: '#8be9fd', text: '#e6e6f0' },
    success: { tag: ' OK ', color: '#50fa7b', text: '#d7ffe4' },
    warn:    { tag: 'WARN', color: '#ffb86c', text: '#ffe9cf' },
    error:   { tag: 'ERR ', color: '#ff5555', text: '#ffd7d7' },
    debug:   { tag: 'DBG ', color: '#6272a4', text: '#9aa2c0' },
    action:  { tag: 'ACT ', color: '#bd93f9', text: '#efe6ff' },
    muted:   { tag: '···', color: '#6b7089', text: '#9aa2c0' }
};

var DEFAULTS = {
    /* Ручное переопределение очереди фарма. По умолчанию ПУСТО:
       очередь собирается из модулей по их static farmOrder. */
    farmAllModules: [],
    logLimit: 2000,
    logLevel: 'INFO',
    console: true,
    bootDelay: 250,
    bootTimeout: 180000,
    bootInterval: 1000,
    autoFarm: false,
    autoFarmDelay: 3000,
    autoFarmKey: 'hwui.autoFarm'
};

/* ------------------------------------------------------------------ */
/*  Мелкие утилиты                                                     */
/* ------------------------------------------------------------------ */

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function clock(ts) {
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

function sanitize(message) {
    if (message == null) return '';
    var s = typeof message === 'string' ? message : String(message);
    if (s.indexOf('%c') !== -1) s = s.replace(/%c/g, '');
    return s;
}

function stringifyValue(v) {
    if (v == null) return '—';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.map(stringifyValue).join(' · ');
    try {
        return Object.keys(v).map(function (k) {
            var x = v[k];
            return k + '=' + (x && typeof x === 'object' ? stringifyValue(x) : String(x));
        }).join(' · ');
    } catch (e) {
        return String(v);
    }
}

function stringifyHelp(h) {
    if (h == null) return '—';
    if (typeof h === 'string') return h;
    if (typeof h !== 'object') return String(h);
    var lines = [];
    if (h.text) lines.push(String(h.text));
    if (h.description) lines.push(String(h.description));
    if (Array.isArray(h.actions)) {
        h.actions.forEach(function (a) {
            if (typeof a === 'string') { lines.push('• ' + a); return; }
            var label = a.label || a.action || '? ';
            lines.push('• ' + label + (a.action ? '  →  ' + a.action + '()' : ''));
        });
    }
    Object.keys(h).forEach(function (k) {
        if (k === 'text' || k === 'description' || k === 'actions' || k === 'id' || k === 'title') return;
        var v = h[k];
        lines.push(k + ': ' + (v && typeof v === 'object' ? stringifyValue(v) : String(v)));
    });
    return lines.length ? lines.join('\n') : '—';
}

/* ------------------------------------------------------------------ */
/*  Логгер                                                             */
/* ------------------------------------------------------------------ */

class Logger {
    constructor(core) {
        this.core = core;
        this.entries = [];
        this.limit = core.options.logLimit;
        this.seq = 0;
    }

    add(message, type, meta) {
        type = LOG_TYPES[type] ? type : 'info';
        var levels = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
        var ranks = { debug: 0, muted: 0, info: 1, action: 1, success: 1, warn: 2, error: 3 };
        var threshold = levels[String(this.core.options.logLevel).toUpperCase()];
        if (ranks[type] < (threshold === undefined ? 1 : threshold)) return null;
        var moduleId = 'core';
        var data = null;
        if (typeof meta === 'string') {
            moduleId = meta;
        } else if (meta && typeof meta === 'object') {
            moduleId = meta.module || 'core';
            data = meta.data || null;
        }
        var ts = Date.now();
        var entry = {
            id: ++this.seq,
            ts: ts,
            time: clock(ts),
            type: type,
            module: moduleId,
            message: sanitize(message),
            data: data
        };
        this.entries.push(entry);
        if (this.entries.length > this.limit) {
            this.entries.splice(0, this.entries.length - this.limit);
        }
        this.toConsole(entry);
        this.core.fire('log', entry);
        this.core.bridge.pushLog(entry);
        return entry;
    }

    toConsole(entry) {
        if (!this.core.options.console || typeof console === 'undefined') return;
        var t = LOG_TYPES[entry.type];
        var head = entry.time + ' ' + t.tag + ' [' + entry.module + ']';
        var fn = entry.type === 'error' ? console.error : (entry.type === 'warn' ? console.warn : console.log);
        try {
            fn.call(console, '%c' + head + '%c ' + entry.message,
                'color:' + t.color + ';font-weight:bold',
                'color:' + t.text);
            if (entry.data != null) console.log(entry.data);
        } catch (e) { /* консоль может быть недоступна */ }
    }

    clear() {
        this.entries.length = 0;
    }

    tail(n) {
        var count = Number.isFinite(n) ? n : 50;
        return this.entries.slice(Math.max(0, this.entries.length - count));
    }
}

/* ------------------------------------------------------------------ */
/*  UI-менеджер: сбор, валидация и сортировка описаний                 */
/* ------------------------------------------------------------------ */

class UIManager {
    constructor(core) {
        this.core = core;
    }

    /* Возвращает плоский отсортированный список элементов верхнего уровня.
       У submenu в items лежат уже отсортированные дочерние элементы. */
    collect() {
        var core = this.core;
        var seen = Object.create(null);
        var items = [];
        core.listModules().forEach(function (mod, moduleIndex) {
            var own;
            try {
                own = mod.getUI();
            } catch (e) {
                core.log('getUI(): ' + e.message, 'error', mod.id);
                return;
            }
            if (!Array.isArray(own)) {
                core.log('getUI(): ожидался массив, получено ' + typeof own, 'warn', mod.id);
                return;
            }
            items = items.concat(UIManager.normalize(own, mod, moduleIndex, seen));
        });
        return UIManager.sort(items);
    }

    static normalize(list, mod, moduleIndex, seen) {
        var core = mod.core;
        var out = [];
        list.forEach(function (raw, index) {
            if (!raw || typeof raw !== 'object') return;
            var label = String(raw.label == null ? '' : raw.label).trim();
            if (!label) {
                core.log('getUI(): элемент без label пропущен', 'warn', mod.id);
                return;
            }
            var type = raw.type === 'submenu' ? 'submenu' : 'button';
            var action = raw.action == null ? null : String(raw.action);
            if (type === 'button' && !action) {
                core.log('getUI(): кнопка «' + label + '» без action пропущена', 'warn', mod.id);
                return;
            }
            var key = mod.id + '|' + (action || label) + '|' + label;
            if (seen[key]) return;
            seen[key] = true;

            var priority = Number(raw.priority);
            if (!Number.isFinite(priority)) priority = PRIORITY.DEFAULT;

            var item = {
                key: key,
                module: mod.id,
                moduleTitle: mod.title,
                moduleIndex: moduleIndex,
                index: index,
                label: label,
                action: action,
                type: type,
                priority: priority,
                icon: raw.icon || '',
                hint: raw.hint || '',
                confirm: raw.confirm || '',
                readonly: raw.readonly === true,
                disabled: raw.disabled === true,
                allowWhileBusy: raw.allowWhileBusy === true,
                accent: raw.accent === true,
                args: Array.isArray(raw.args) ? raw.args : [],
                children: []
            };
            if (type === 'submenu' && Array.isArray(raw.items)) {
                item.children = UIManager.normalize(raw.items, mod, moduleIndex, seen);
            }
            out.push(item);
        });
        return out;
    }

    static sort(items) {
        items.sort(function (a, b) {
            return (a.priority - b.priority) ||
                (a.moduleIndex - b.moduleIndex) ||
                (a.index - b.index);
        });
        items.forEach(function (item) {
            if (item.children && item.children.length) UIManager.sort(item.children);
        });
        return items;
    }

    /* Группировка по модулям — пригодится для экрана настроек. */
    byModule() {
        var map = Object.create(null);
        this.collect().forEach(function (item) {
            (map[item.module] = map[item.module] || []).push(item);
        });
        return map;
    }

    /* Найти элемент по модулю и действию (для программного клика). */
    find(moduleId, action) {
        var found = null;
        (function walk(items) {
            items.forEach(function (item) {
                if (found) return;
                if (item.module === moduleId && item.action === action) { found = item; return; }
                if (item.children && item.children.length) walk(item.children);
            });
        })(this.collect());
        return found;
    }
}

/* ------------------------------------------------------------------ */
/*  Менеджер фарма                                                     */
/* ------------------------------------------------------------------ */

class FarmManager {
    constructor(core) {
        this.core = core;
    }

    /* Очередь шагов собирается из САМИХ модулей: static farmOrder —
       число, чем меньше, тем раньше шаг; null/undefined — модуль не участвует.
       options.farmAllModules — необязательное ручное переопределение. */
    resolve() {
        var core = this.core;
        var override = core.options.farmAllModules;
        if (Array.isArray(override) && override.length) return override.slice();

        var seats = [];
        core.listModules().forEach(function (mod, index) {
            if (mod.farmOrder == null) return;
            var order = Number(mod.farmOrder);
            if (!Number.isFinite(order)) return;
            if (typeof mod.farmAll !== 'function') return;
            seats.push({ id: mod.id, order: order, index: index });
        });
        seats.sort(function (a, b) { return (a.order - b.order) || (a.index - b.index); });
        return seats.map(function (seat) { return seat.id; });
    }

    list() {
        return this.resolve();
    }

    async run() {
        var core = this.core;
        var t0 = Date.now();
        var order = this.resolve();
        var done = [];
        var failed = [];
        var skipped = [];
        var aborted = false;

        if (!order.length) {
            core.log('🤷 FARM ALL: нет модулей, участвующих в фарме — нечего выполнять', 'warn');
            return { ms: 0, seconds: 0, done: done, failed: failed, skipped: skipped, aborted: aborted };
        }

        core.log('🚀 FARM ALL — старт, шагов в очереди: ' + order.length, 'action');

        var manual = Array.isArray(core.options.farmAllModules) && core.options.farmAllModules.length > 0;

        for (var i = 0; i < order.length; i++) {
            var id = order[i];
            if (core.stopped) {
                core.log('⏹ остановлено пользователем перед шагом «' + id + '»', 'warn');
                aborted = true;
                break;
            }
            var mod = core.module(id);
            if (!mod) {
                core.log('модуль «' + id + '» не загружен — шаг пропущен', manual ? 'warn' : 'debug');
                skipped.push(id);
                continue;
            }
            if (typeof mod.farmAll !== 'function') {
                core.log('у модуля «' + id + '» нет farmAll() — шаг пропущен', 'warn', id);
                skipped.push(id);
                continue;
            }
            core.log('━━━ ' + (mod.title || id) + ' ━━━', 'action', id);
            try {
                var result = await mod.farmAll();
                if (result === false) {
                    core.log('модуль «' + id + '» завершился без результата', 'warn', id);
                    failed.push({ id: id, error: 'без результата' });
                } else {
                    done.push(id);
                }
            } catch (e) {
                var msg = e && e.message ? e.message : String(e);
                core.log('⛔ ' + id + '.farmAll(): ' + msg, 'error', id);
                failed.push({ id: id, error: msg });
            }
            if (core.stopped && i < order.length - 1) {
                aborted = true;
                core.log('⏹ остановлено пользователем после шага «' + id + '»', 'warn');
                break;
            }
        }

        var ms = Date.now() - t0;
        var secs = (ms / 1000).toFixed(1);
        core.log('🏁 FARM ALL завершён за ' + secs + ' с | выполнено: ' + done.length +
            ', ошибок: ' + failed.length + ', пропущено: ' + skipped.length, failed.length ? 'warn' : 'success');

        return {
            ms: ms,
            seconds: Number(secs),
            done: done,
            failed: failed,
            skipped: skipped,
            aborted: aborted
        };
    }
}

/* ------------------------------------------------------------------ */
/*  Мост page <-> extension (popup / log.html)                         */
/* ------------------------------------------------------------------ */

class Bridge {
    constructor(core) {
        this.core = core;
        this.started = false;
        this.queue = [];
        this.flushTimer = null;
    }

    start() {
        if (this.started) return;
        this.started = true;
        var self = this;
        global.addEventListener('message', function (e) { self.onMessage(e); });
        this.post({ type: 'ready', payload: this.core.describe() });
    }

    post(message) {
        try {
            var payload = Object.assign({ __hwui: true, dir: 'page', ts: Date.now() }, message);
            global.postMessage(payload, '*');
        } catch (e) { /* страница может запретить postMessage — молча */ }
    }

    pushLog(entry) {
        if (!this.started) return;
        this.queue.push(entry);
        if (this.queue.length > 300) this.queue.splice(0, this.queue.length - 300);
        if (this.flushTimer) return;
        var self = this;
        this.flushTimer = setTimeout(function () {
            self.flushTimer = null;
            var batch = self.queue.splice(0);
            if (batch.length) self.post({ type: 'log', entries: batch });
        }, 80);
    }

    pushClear() {
        this.post({ type: 'log-clear' });
    }

    onMessage(event) {
        if (event.source !== global) return;
        var data = event.data;
        if (!data || data.__hwui !== true || data.dir !== 'ext') return;
        this.handle(data);
    }

    async handle(request) {
        var core = this.core;
        var self = this;
        function reply(ok, data) {
            self.post({ type: 'response', reqId: request.reqId, ok: ok, data: data });
        }
        var payload = request.payload || {};
        try {
            switch (request.command) {
                case 'ping':
                    return reply(true, core.describe());
                case 'farmAll':
                    return reply(true, await core.farmAll());
                case 'stop':
                    core.stop();
                    return reply(true, true);
                case 'status':
                    return reply(true, core.status());
                case 'help':
                    return reply(true, core.help());
                case 'ui':
                    return reply(true, core.getUI());
                case 'logs':
                    return reply(true, core.logger.tail(payload.limit));
                case 'clearLogs':
                    core.clearLogs();
                    return reply(true, true);
                case 'settings':
                    return reply(true, core.settings());
                case 'setAutoFarm':
                    return reply(true, core.setAutoFarm(payload.on === true));
                case 'runAction':
                    return reply(true, await core.runAction(payload.module, payload.action, payload.args, {
                        readonly: payload.readonly === true
                    }));
                default:
                    return reply(false, 'неизвестная команда: ' + request.command);
            }
        } catch (e) {
            reply(false, e && e.message ? e.message : String(e));
        }
    }
}

/* ------------------------------------------------------------------ */
/*  Ядро                                                               */
/* ------------------------------------------------------------------ */

class HwuiCore {
    constructor(options) {
        this.version = VERSION;
        this.PRIORITY = PRIORITY;
        this.options = Object.assign({}, DEFAULTS, options || {});
        this.options.autoFarm = this.readSetting(this.options.autoFarmKey, DEFAULTS.autoFarm) === true;
        this.state = {
            phase: 'loading',
            ready: false,
            busy: false,
            current: null,
            stopRequested: false
        };

        this._modules = new Map();
        this._classes = new Map();
        this._order = [];
        this._listeners = Object.create(null);
        this._bootTimer = null;
        this._booting = false;
        this._stopping = false;
        this._autoFarmTimer = null;

        this.common = null;
        this.probe = {};

        this.logger = new Logger(this);
        this.ui = new UIManager(this);
        this.bridge = new Bridge(this);
        this.farm = new FarmManager(this);

        this.log('HWUI ' + this.version + ' — ядро загружено', 'success');
        this.scheduleBoot();
    }

    /* ---------------------------- события --------------------------- */

    on(event, fn) {
        if (typeof fn !== 'function') return function () {};
        var list = this._listeners[event] = this._listeners[event] || [];
        list.push(fn);
        var self = this;
        return function () {
            var i = list.indexOf(fn);
            if (i !== -1) list.splice(i, 1);
            return self;
        };
    }

    fire(event, payload) {
        var list = this._listeners[event];
        if (!list || !list.length) return;
        for (var i = 0; i < list.length; i++) {
            try { list[i](payload, this); } catch (e) { /* подписчик не должен ломать ядро */ }
        }
    }

    /* ---------------------------- лог ------------------------------- */

    log(message, type, meta) {
        return this.logger.add(message, type, meta);
    }

    /** DEBUG — всё; INFO — обычные события; WARN/ERROR — только проблемы. */
    setLogLevel(level) {
        var value = String(level || '').toUpperCase();
        if (['DEBUG', 'INFO', 'WARN', 'ERROR'].indexOf(value) === -1) return false;
        this.options.logLevel = value;
        return value;
    }

    get logs() {
        return this.logger.entries;
    }

    clearLogs() {
        this.logger.clear();
        this.fire('log-clear');
        this.bridge.pushClear();
        this.log('лог очищен', 'info');
    }

    /* --------------------------- реестр ----------------------------- */

    static deriveId(Class) {
        if (Class.id) return String(Class.id);
        if (Class.moduleId) return String(Class.moduleId);
        var name = String(Class.name || '').replace(/Module$/, '');
        if (!name) return 'module';
        return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    }

    define(Class) {
        if (typeof Class !== 'function') throw new TypeError('HWUI.define(): ожидался класс модуля');
        var id = HwuiCore.deriveId(Class);
        if (this._modules.has(id)) {
            this.log('модуль «' + id + '» уже активен — повторная регистрация пропущена', 'warn', id);
            return this._modules.get(id);
        }
        if (this._classes.has(id)) {
            this.log('модуль «' + id + '» уже в очереди', 'debug', id);
            return null;
        }
        this._classes.set(id, Class);
        this.log('＋ модуль «' + id + '» зарегистрирован' + (this.state.ready ? '' : ' (ждёт готовности игры)'), 'debug');
        if (this.state.ready) return this.instantiate(Class);
        return null;
    }

    instantiate(Class) {
        var id = HwuiCore.deriveId(Class);
        var mod;
        try {
            mod = new Class(this);
        } catch (e) {
            this.log('⛔ модуль «' + id + '» не создан: ' + (e && e.message ? e.message : e), 'error');
            return null;
        }
        if (!mod.id) mod.id = id;
        if (!mod.title) mod.title = mod.id;

        this._modules.set(mod.id, mod);
        this._order.push(mod.id);

        if (typeof mod.init === 'function') {
            try {
                var r = mod.init();
                if (r && typeof r.then === 'function') {
                    r.catch(function (e) {
                        mod.core.log('init(): ' + (e && e.message ? e.message : e), 'error', mod.id);
                    });
                }
            } catch (e) {
                this.log('init(): ' + (e && e.message ? e.message : e), 'error', mod.id);
            }
        }

        this.log('✅ модуль «' + mod.id + '» активен: ' + mod.title, 'success', mod.id);
        this.fire('module', mod);
        this.fire('ui');
        return mod;
    }

    module(id) {
        return this._modules.get(id) || null;
    }

    listModules() {
        var self = this;
        return this._order.map(function (id) { return self._modules.get(id); }).filter(Boolean);
    }

    /* ------------------------ готовность игры ----------------------- */

    gameModelClass() {
        if (this._gmClass) return this._gmClass;
        var H = global.$haxe;
        if (!H) return null;
        try {
            var keys = Object.keys(H);
            for (var i = 0; i < keys.length; i++) {
                var c = H[keys[i]];
                if (c && c.j === 'game.model.GameModel') {
                    this._gmClass = c;
                    return c;
                }
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    isGameReady() {
        try {
            if (!global.$haxe) return false;
            var GM = this.gameModelClass();
            if (!GM || typeof GM.F !== 'function') return false;
            var model = GM.F();
            return !!(model && model.player);
        } catch (e) {
            return false;
        }
    }

    scheduleBoot() {
        var self = this;
        var startedAt = Date.now();
        function tick() {
            if (self.state.ready) return;
            if (self.isGameReady()) { self.boot(); return; }
            if (Date.now() - startedAt > self.options.bootTimeout) {
                self.state.phase = 'timeout';
                self.log('⛔ игровой рантайм не найден за ' + Math.round(self.options.bootTimeout / 1000) +
                    ' с — модули останутся в очереди', 'error');
                return;
            }
            self._bootTimer = setTimeout(tick, self.options.bootInterval);
        }
        setTimeout(tick, this.options.bootDelay);
    }

    boot() {
        if (this.state.ready || this._booting) return;
        this._booting = true;
        this.state.phase = 'booting';
        this.installCommon();

        var classes = Array.from(this._classes.values());
        this.log('⚙ инициализация: классов в очереди — ' + classes.length, 'info');
        for (var i = 0; i < classes.length; i++) this.instantiate(classes[i]);

        this.state.ready = true;
        this.state.phase = 'ready';
        this._booting = false;
        this.log('✅ ядро готово: активных модулей — ' + this._modules.size, 'success');
        this.bridge.start();
        this.fire('ready', this.describe());
        this.scheduleAutoFarm();
    }

    installCommon() {
        if (this.common || !global.HwuiCommon) return;
        try {
            this.common = new global.HwuiCommon(this);
            this.log('common.js подключён', 'debug');
            this.fire('common', this.common);
        } catch (e) {
            this.log('common.js не инициализирован: ' + (e && e.message ? e.message : e), 'error');
        }
    }

    /* --------------------------- UI ---------------------------------- */

    getUI() {
        return this.ui.collect();
    }

    /* ------------------------ выполнение ------------------------------ */

    describe() {
        return {
            version: this.version,
            phase: this.state.phase,
            ready: this.state.ready,
            busy: this.state.busy,
            current: this.state.current,
            stopped: this.stopped,
            autoFarm: this.autoFarm,
            farmAllModules: this.farm.list(),
            modules: this.listModules().map(function (m) { return { id: m.id, title: m.title }; })
        };
    }

    /* --------------------------- настройки --------------------------- */

    readSetting(key, fallback) {
        try {
            var raw = global.localStorage ? global.localStorage.getItem(key) : null;
            if (raw == null) return fallback;
            return JSON.parse(raw);
        } catch (e) {
            return fallback;
        }
    }

    writeSetting(key, value) {
        try {
            if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            return false;
        }
    }

    settings() {
        return {
            autoFarm: this.autoFarm,
            autoFarmDelay: this.options.autoFarmDelay
        };
    }

    get autoFarm() {
        return this.options.autoFarm === true;
    }

    setAutoFarm(on) {
        var enabled = on === true;
        this.options.autoFarm = enabled;
        var saved = this.writeSetting(this.options.autoFarmKey, enabled);
        if (!enabled && this._autoFarmTimer) {
            clearTimeout(this._autoFarmTimer);
            this._autoFarmTimer = null;
        }
        this.log('автофарм ' + (enabled ? 'включён' : 'выключен') +
            (saved ? '' : ' (настройку не удалось сохранить)'), enabled ? 'success' : 'info');
        this.fire('settings', this.settings());
        this.fire('state', this.describe());
        return enabled;
    }

    scheduleAutoFarm() {
        if (!this.autoFarm) return;
        var self = this;
        if (this._autoFarmTimer) clearTimeout(this._autoFarmTimer);
        this._autoFarmTimer = setTimeout(function () {
            self._autoFarmTimer = null;
            if (!self.state.ready || self.state.busy || self.stopped) return;
            self.log('⏱ автостарт фарма (задержка ' + Math.round(self.options.autoFarmDelay / 1000) + ' с)', 'action');
            self.farmAll();
        }, Math.max(0, Number(this.options.autoFarmDelay) || 0));
    }

    stop() {
        if (this._stopping) return false;
        this._stopping = true;
        this.state.stopRequested = true;
        this.log('⏹ запрошена остановка всех модулей', 'warn');
        this.listModules().forEach(function (mod) {
            if (typeof mod.stop !== 'function') return;
            try { mod.stop(); } catch (e) { mod.core.log('stop(): ' + e.message, 'error', mod.id); }
        });
        this.fire('state', this.describe());
        this._stopping = false;
        return true;
    }

    get stopped() {
        return this.state.stopRequested;
    }

    resetStop() {
        this.state.stopRequested = false;
        this.fire('state', this.describe());
    }

    /* Ожидание с реакцией на stop(). Возвращает true, если дождались. */
    wait(ms) {
        var self = this;
        var end = Date.now() + Math.max(0, Number(ms) || 0);
        return new Promise(function (resolve) {
            function tick() {
                if (self.stopped) return resolve(false);
                var left = end - Date.now();
                if (left <= 0) return resolve(true);
                setTimeout(tick, Math.min(100, left));
            }
            setTimeout(tick, Math.min(100, Math.max(0, Number(ms) || 0)));
        });
    }

    async runTask(label, fn) {
        if (this.state.busy) {
            this.log('занято: «' + this.state.current + '» — дождитесь завершения или нажмите Стоп', 'warn');
            return false;
        }
        this.resetStop();
        this.state.busy = true;
        this.state.current = label;
        this.fire('state', this.describe());
        var t0 = Date.now();
        try {
            return await fn();
        } catch (e) {
            this.log('⛔ ' + label + ': ' + (e && e.message ? e.message : e), 'error');
            return false;
        } finally {
            this.state.busy = false;
            this.state.current = null;
            this.fire('state', this.describe());
            this.log('⏱ ' + label + ' — ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с', 'debug');
        }
    }

    async runAction(moduleId, action, args, opts) {
        var mod = this.module(moduleId);
        if (!mod) {
            this.log('модуль «' + moduleId + '» не найден', 'error');
            return false;
        }
        if (!action || typeof mod[action] !== 'function' || String(action).charAt(0) === '_') {
            this.log('у модуля «' + moduleId + '» нет действия «' + action + '»', 'error', mod.id);
            return false;
        }
        var fn = mod[action];
        var callArgs = Array.isArray(args) ? args : [];
        var self = this;
        var run = async function () { return await fn.apply(mod, callArgs); };
        if (opts && (opts.readonly || opts.allowWhileBusy)) {
            try {
                return await run();
            } catch (e) {
                this.log('⛔ ' + moduleId + '.' + action + ': ' + (e && e.message ? e.message : e), 'error', mod.id);
                return false;
            }
        }
        this.log('▶ ' + (mod.title || moduleId) + ' → ' + action, 'action', mod.id);
        return this.runTask(moduleId + '.' + action, run);
    }

    farmAll() {
        var self = this;
        return this.runTask('farmAll', function () {
            self.resetStop();
            return self.farm.run();
        });
    }

    /* ------------------------ справка / статус ------------------------ */

    help() {
        var coreHelp = {
            title: 'HWUI ' + this.version,
            items: [
                { signature: 'HWUI.farmAll()', text: 'полный цикл по модулям с farmOrder' },
                { signature: 'HWUI.stop()', text: 'остановить активные модули' },
                { signature: 'HWUI.status()', text: 'состояние ядра и всех модулей' },
                { signature: 'HWUI.getUI()', text: 'отсортированный список элементов интерфейса' },
                { signature: 'HWUI.settings()', text: 'настройки: автофарм и задержка' },
                { signature: 'HWUI.setAutoFarm(on)', text: 'включить/выключить автофарм (сохраняется)' },
                { signature: 'HWUI.module("id")', text: 'доступ к конкретному модулю' },
                { signature: 'HWUI.common', text: 'утилиты игры (доступны модулям как this.common)' }
            ]
        };
        var modules = this.listModules().map(function (mod) {
            var h;
            try {
                h = mod.help();
            } catch (e) {
                h = 'ошибка help(): ' + (e && e.message ? e.message : e);
            }
            return { id: mod.id, title: mod.title, help: h };
        });
        return { core: coreHelp, modules: modules };
    }

    helpText() {
        var h = this.help();
        var lines = ['=== 📖 HWUI HELP ' + this.version + ' ==='];
        h.core.items.forEach(function (i) { lines.push('  ' + i.signature + ' — ' + i.text); });
        h.modules.forEach(function (m) {
            lines.push('');
            lines.push('[' + m.id + '] ' + m.title);
            stringifyHelp(m.help).split('\n').forEach(function (line) { lines.push('  ' + line); });
        });
        return lines.join('\n');
    }

    printHelp() {
        this.helpText().split('\n').forEach(function (line) {
            this.log(line, 'info');
        }, this);
        return this.help();
    }

    status() {
        var coreState = {
            version: this.version,
            phase: this.state.phase,
            ready: this.state.ready,
            busy: this.state.busy,
            current: this.state.current,
            stopped: this.stopped,
            autoFarm: this.autoFarm,
            modules: this._modules.size,
            uiItems: this.getUI().length
        };
        var modules = this.listModules().map(function (mod) {
            var s;
            try {
                s = mod.status();
            } catch (e) {
                s = '⛔ ошибка status(): ' + (e && e.message ? e.message : e);
            }
            return { id: mod.id, title: mod.title, status: s, text: stringifyValue(s) };
        });
        return { core: coreState, modules: modules };
    }

    printStatus() {
        var s = this.status();
        this.log('=== 📊 СТАТУС ===', 'action');
        this.log('ядро ' + s.core.version + ' | фаза ' + s.core.phase +
            (s.core.ready ? ' | готово' : ' | не готово') +
            (s.core.busy ? ' | занято: ' + s.core.current : ' | свободно') +
            (s.core.stopped ? ' | ⏹ стоп' : ''), 'info');
        s.modules.forEach(function (m) {
            this.log('[' + m.id + '] ' + m.text, 'info', m.id);
        }, this);
        return s;
    }
}

/* ------------------------------------------------------------------ */
/*  Старт                                                              */
/* ------------------------------------------------------------------ */

var core = new HwuiCore();

global.HWUI = core;
global.HwuiCore = HwuiCore;

/* Совместимость со старыми модулями: HWUI_STOP === core.stopped */
try {
    if (!Object.getOwnPropertyDescriptor(global, 'HWUI_STOP')) {
        Object.defineProperty(global, 'HWUI_STOP', {
            configurable: true,
            get: function () { return core.stopped; },
            set: function (value) {
                if (value) core.state.stopRequested = true;
                else core.resetStop();
            }
        });
    }
} catch (e) { /* ignore */ }

})(typeof window !== 'undefined' ? window : globalThis);
