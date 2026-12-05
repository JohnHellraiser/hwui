/* =====================================================================
 * HWUI 2.0 — common.js
 * Общие утилиты: доступ к игровому рантайму Haxe, поиск классов/окон,
 * бой, таймеры, DOM- и storage-хелперы.
 *
 * Все модули получают этот объект как this.common (через ядро).
 * console.log ЗАПРЕЩЁН — только this.core.log() / this.log().
 * ===================================================================== */
(function (global) {
'use strict';

var UND = String.fromCharCode(95, 95); /* '__' — без литерала, чтобы не ломать grep по обфускации */
var IDENT = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_$';
var STORAGE_PREFIX = 'hwui:';

class HwuiCommon {
    constructor(core) {
        if (!core) throw new Error('HwuiCommon: ядро не передано');
        this.core = core;

        this._clsCache = new Map();
        this._instCache = new Map();
        this._gmClass = null;
        this._resolved = null;

        this.windows = this._createWindows();
    }

    /* ============================ ЛОГ ============================== */

    log(message, type) {
        return this.core.log(message, type || 'debug', 'common');
    }

    warn(message) { return this.log(message, 'warn'); }
    error(message) { return this.log(message, 'error'); }

    /* ======================= БАЗОВЫЕ ХЕЛПЕРЫ ======================= */

    /** Имя класса Haxe по объекту (или null). */
    classOf(obj) {
        try {
            var meta = obj && obj[UND + 'class' + UND];
            return (meta && meta.j) || null;
        } catch (e) {
            return null;
        }
    }

    /** Класс Haxe по полному имени. Кэширует только попадания. */
    clsRef(name) {
        if (this._clsCache.has(name)) return this._clsCache.get(name);
        var H = global.$haxe;
        if (!H) return null;
        try {
            var keys = Object.keys(H);
            for (var i = 0; i < keys.length; i++) {
                var cls = H[keys[i]];
                if (cls && cls.j === name) {
                    this._clsCache.set(name, cls);
                    return cls;
                }
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    /** Сбросить кэш классов (после обновления игры). */
    clearClassCache() {
        this._clsCache.clear();
        this._instCache.clear();
        this._gmClass = null;
        this._resolved = null;
    }

    /** Значение свойства по семантическому имени (get_xxx), без хардкода обфускации. */
    callGet(obj, sem) {
        if (!obj || typeof obj !== 'object') return null;
        var proto = Object.getPrototypeOf(obj);
        while (proto) {
            var props = proto[UND + 'properties' + UND];
            if (props) {
                for (var key in props) {
                    if (props[key] === sem && typeof obj[key] === 'function') {
                        try { return obj[key](); } catch (e) { return null; }
                    }
                }
            }
            proto = Object.getPrototypeOf(proto);
        }
        return null;
    }

    /** Карта { семантическое_имя: реальное_имя_метода } для геттеров. */
    semMap(obj) {
        var out = {};
        if (!obj || typeof obj !== 'object') return out;
        var proto = Object.getPrototypeOf(obj);
        while (proto) {
            var props = proto[UND + 'properties' + UND];
            if (props) {
                for (var key in props) {
                    var sem = String(props[key]);
                    if (sem.indexOf('get_') === 0 && typeof obj[key] === 'function' && obj[key].length === 0) {
                        out[sem] = key;
                    }
                }
            }
            proto = Object.getPrototypeOf(proto);
        }
        return out;
    }

    callSem(obj, sem) {
        var map = this.semMap(obj);
        return map[sem] ? obj[map[sem]]() : null;
    }

    /** Развернуть Haxe-обёртку значения (ValueObject и т.п.). */
    pv(value) {
        if (value == null || typeof value !== 'object') return value;
        if (typeof value.get_value === 'function' && value.get_value.length === 0) {
            try { return value.get_value(); } catch (e) { /* ignore */ }
        }
        var map = this.semMap(value);
        if (map.get_value) {
            try { return value[map.get_value](); } catch (e) { /* ignore */ }
        }
        return value;
    }

    /** Сила (показатель) одного героя по записи героя.
     *
     *  Прямого геттера силы у записи нет: игра считает её лениво и хранит в
     *  поле-обёртке. Поэтому один раз за сессию ищется метод-читатель с
     *  устойчивым шаблоном «-1==this.<поле>.<метод>()» (сравнение с -1 значит
     *  «ещё не посчитано»), и проверяется, что рядом лежит поле-обёртка
     *  IntProperty с тем же значением. Дальше значение читается напрямую через
     *  pv() без повторных вызовов методов.
     *
     *  null — шаблон не найден (например, после обновления игры): вызывающий
     *  пропускает героя, а не отправляет невалидные данные. */
    heroPower(entry) {
        if (!entry || typeof entry !== 'object') return null;

        if (this._heroPowerKey === undefined) {
            var found = null;
            var self = this;
            var proto = Object.getPrototypeOf(entry);
            var seen = Object.create(null);
            var guard = 0;
            while (proto && proto !== Object.prototype && !found && guard < 12) {
                guard++;
                var names = Object.keys(proto);
                for (var i = 0; i < names.length && !found; i++) {
                    var m = names[i];
                    if (seen[m]) continue;
                    seen[m] = 1;
                    var fn = proto[m];
                    if (typeof fn !== 'function' || fn.length !== 0) continue;
                    if (m === UND + 'class' + UND) continue;
                    var src = '';
                    try { src = fn.toString(); } catch (e) { continue; }
                    var mm = src.match(/-1\s*==\s*this\.([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)\(\s*\)/);
                    if (!mm) continue;
                    var candidate;
                    try { candidate = fn.call(entry); } catch (e) { continue; }
                    if (typeof candidate !== 'number') continue;
                    var prop = entry[mm[1]];
                    if (prop && String(self.classOf(prop) || '').indexOf('IntProperty') !== -1 &&
                        self.pv(prop) === candidate) {
                        found = { field: mm[1] };
                    }
                }
                proto = Object.getPrototypeOf(proto);
            }
            this._heroPowerKey = found;
        }

        if (!this._heroPowerKey) return null;
        var store = entry[this._heroPowerKey.field];
        var value = store ? this.pv(store) : null;
        return typeof value === 'number' ? value : null;
    }

    /** Haxe-итерируемое / массив / поле-массив -> обычный массив.
     *  Произвольные zero-arg методы НЕ вызываются: среди них встречаются
     *  ленивые инициализаторы с побочной записью (PT350: сброс сохранённой
     *  команды миссии). Фолбэк ограничен объявленными геттерами get_*. */
    unwrapArray(value) {
        if (Array.isArray(value)) return value;
        if (!value || typeof value !== 'object') return [];
        try {
            if (typeof value.iterator === 'function') {
                var out = [];
                var it = value.iterator();
                while (it && it.fb && it.fb()) out.push(it.next());
                return out;
            }
        } catch (e) { /* ignore */ }
        try {
            for (var key in value) {
                if (key.indexOf(UND + UND) === 0) continue;
                if (Array.isArray(value[key])) return value[key];
            }
        } catch (e) { /* ignore */ }
        var sems = this.semMap(value);
        var names = Object.keys(sems);
        for (var i = 0; i < names.length; i++) {
            try {
                var result = value[sems[names[i]]]();
                if (Array.isArray(result)) return result;
            } catch (e) { /* ignore */ }
        }
        return [];
    }

    mapKeys(map) {
        var out = [];
        if (!map || typeof map.keys !== 'function') return out;
        try {
            var it = map.keys();
            while (it && it.fb && it.fb()) out.push(it.next());
        } catch (e) { /* ignore */ }
        return out;
    }

    mapGet(map, key) {
        if (!map || typeof map.get !== 'function') return undefined;
        try { return map.get(key); } catch (e) { return undefined; }
    }

    /** Список наград/предметов из типового ValueObject. */
    listOf(record) {
        if (!record) return [];
        var list = this.callGet(record, 'get_itemCollection');
        if (!list || !list.length) list = this.callGet(record, 'get_outputDisplay');
        if (!list || !list.length) list = this.callGet(record, 'get_list');
        return list || [];
    }

    /** Числовые поля объекта (для диагностики). */
    numericFields(obj) {
        var out = [];
        if (!obj || typeof obj !== 'object') return out;
        for (var key in obj) {
            if (key.indexOf(UND + UND) === 0) continue;
            if (typeof obj[key] === 'number') out.push({ key: key, value: obj[key] });
        }
        return out;
    }

    /* ====================== ИГРОВОЙ РАНТАЙМ ======================== */

    gameModelClass() {
        if (this._gmClass) return this._gmClass;
        this._gmClass = this.clsRef('game.model.GameModel');
        return this._gmClass;
    }

    player() {
        try {
            var GM = this.gameModelClass();
            if (!GM || typeof GM.F !== 'function') return null;
            var model = GM.F();
            return (model && model.player) || null;
        } catch (e) {
            return null;
        }
    }

    isGameReady() {
        return this.core.isGameReady();
    }

    /** Поиск объекта по имени класса в глубину от указанного корня. */
    findObjectByClass(className, root, depth) {
        if (!root || typeof root !== 'object' || depth <= 0) return null;
        if (this.classOf(root) === className) return root;
        var keys;
        try { keys = Object.keys(root); } catch (e) { return null; }
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key.indexOf(UND + UND) === 0) continue;
            var value;
            try { value = root[key]; } catch (e) { continue; }
            if (value && typeof value === 'object') {
                var found = this.findObjectByClass(className, value, depth - 1);
                if (found) return found;
            }
        }
        return null;
    }

    /** Поиск живого экземпляра класса от player() с защитой от циклов. */
    findInstance(className, maxDepth) {
        var self = this;
        var found = null;
        var cap = typeof maxDepth === 'number' ? maxDepth : 6;
        var seen = new WeakSet();
        (function walk(obj, depth) {
            if (!obj || typeof obj !== 'object' || depth > cap || seen.has(obj) || found) return;
            seen.add(obj);
            if (self.classOf(obj) === className) { found = obj; return; }
            var keys;
            try { keys = Object.keys(obj); } catch (e) { return; }
            for (var i = 0; i < keys.length; i++) {
                var value;
                try { value = obj[keys[i]]; } catch (e) { continue; }
                if (value && typeof value === 'object') walk(value, depth + 1);
            }
        })(this.player(), 0);
        return found;
    }

    /** Кэшированный findInstance. */
    cl(className, refresh) {
        if (refresh) this._instCache.delete(className);
        if (!this._instCache.has(className)) {
            var found = this.findInstance(className);
            if (!found) return null;
            this._instCache.set(className, found);
        }
        return this._instCache.get(className);
    }

    /** Имя метода хоста, который создаёт `new Ctor(...)` (без привязки к обфускации). */
    findMethodUsingCtor(host, Ctor) {
        if (!host || !Ctor) return null;
        var name = Ctor.name;
        if (!name) return null;
        var needle = 'new ' + name;
        var found = null;
        var visited = Object.create(null);
        var proto = Object.getPrototypeOf(host);
        while (proto && proto !== Object.prototype) {
            var methods = Object.keys(proto);
            for (var i = 0; i < methods.length; i++) {
                var m = methods[i];
                if (visited[m]) continue;
                visited[m] = true;
                if (typeof proto[m] !== 'function' || m === UND + 'class' + UND) continue;
                var src = proto[m].toString();
                var at = src.indexOf(needle);
                if (at === -1) continue;
                var next = src.charAt(at + needle.length);
                /* new X( | new X; | new X | new X\n | конец строки */
                if (next === '(' || next === ';' || next === ' ' || next === '\t' || next === '\n' || next === '') {
                    found = m;
                }
            }
            proto = Object.getPrototypeOf(proto);
        }
        return found;
    }

    /** Имя метода хоста, который вызывает `.methodName(`. */
    findMethodCalling(host, methodName) {
        if (!host || !methodName) return null;
        var found = null;
        var visited = Object.create(null);
        var proto = Object.getPrototypeOf(host);
        while (proto && proto !== Object.prototype) {
            var methods = Object.keys(proto);
            for (var i = 0; i < methods.length; i++) {
                var m = methods[i];
                if (visited[m]) continue;
                visited[m] = true;
                if (typeof proto[m] !== 'function' || m === UND + 'class' + UND) continue;
                if (proto[m].toString().indexOf('.' + methodName + '(') !== -1) found = m;
            }
            proto = Object.getPrototypeOf(proto);
        }
        return found;
    }

    /**
     * Методы инвентаря для подсчёта целых предметов и фрагментов.
     * Возвращает { whole, frag } — имена методов, которые принимают описание предмета.
     */
    inventoryCounters(inv, probe) {
        var self = this;
        var out = { whole: null, frag: null };
        var fields = {};
        if (!inv) return out;

        Object.keys(inv).forEach(function (key) {
            if (key.indexOf(UND + UND) === 0) return;
            var cls = self.classOf(inv[key]);
            if (cls === 'game.model.user.inventory.Inventory') fields.whole = key;
            if (cls === 'game.model.user.inventory.FragmentInventory') fields.frag = key;
        });

        Object.keys(fields).forEach(function (kind) {
            var fieldName = fields[kind];
            var store = inv[fieldName];
            if (!store) return;

            var counter = null;
            var fallback = null;
            var proto = Object.getPrototypeOf(store);
            var visited = Object.create(null);

            while (proto && proto !== Object.prototype) {
                Object.keys(proto).forEach(function (m) {
                    if (visited[m]) return;
                    visited[m] = true;
                    if (typeof proto[m] !== 'function' || proto[m].length !== 1) return;
                    var result;
                    try { result = proto[m].call(store, probe); } catch (e) { return; }
                    if (typeof result !== 'number') return;
                    if (fallback === null) fallback = m;
                    if (result > 0 && counter === null) counter = m;
                });
                proto = Object.getPrototypeOf(proto);
            }
            counter = counter || fallback;
            if (!counter) return;

            var invProto = Object.getPrototypeOf(inv);
            var visited2 = Object.create(null);
            while (invProto && invProto !== Object.prototype && !out[kind]) {
                Object.keys(invProto).forEach(function (m) {
                    if (out[kind] || visited2[m]) return;
                    visited2[m] = true;
                    if (typeof invProto[m] !== 'function' || invProto[m].length !== 1) return;
                    var src = invProto[m].toString();
                    if (src.indexOf('this.' + fieldName + '.') !== -1 && src.indexOf('.' + counter + '(') !== -1) {
                        out[kind] = m;
                    }
                });
                invProto = Object.getPrototypeOf(invProto);
            }
        });

        return out;
    }

    /* ===================== КОМАНДЫ / RPC =========================== */

    /**
     * Лениво разрешает командные списки и метод-исполнитель RPC.
     * Возвращает { CM, manager, questCL, bossCL, prestigeCL, tbName }.
     */
    resolveCommands() {
        var cached = this._resolved;
        if (cached && cached.manager && cached.questCL && cached.bossCL &&
            cached.prestigeCL && cached.tbName) return cached;
        var now = Date.now();
        if (this._resolveAt && now - this._resolveAt < 1500) {
            return cached || { CM: null, manager: null, questCL: null, bossCL: null, prestigeCL: null, tbName: null };
        }
        this._resolveAt = now;
        var self = this;
        var result = { CM: null, manager: null, questCL: null, bossCL: null, prestigeCL: null, tbName: null };
        var CM = this.clsRef('game.command.CommandManager');
        result.CM = CM;

        (function walk(obj, depth, seen) {
            if (!obj || typeof obj !== 'object' || depth > 6 || seen.has(obj)) return;
            seen.add(obj);
            var cls = self.classOf(obj);
            if (cls === 'game.command.CommandManager') result.manager = obj;
            if (cls === 'game.command.rpc.quest.QuestCommandList') result.questCL = obj;
            if (cls === 'game.mechanics.boss.model.BossCommandList') result.bossCL = obj;
            if (cls === 'game.mechanics.prestige.commands.PrestigeCommandList') result.prestigeCL = obj;
            if (result.manager && result.questCL && result.bossCL && result.prestigeCL) return;
            var keys = Object.keys(obj);
            for (var i = 0; i < keys.length; i++) {
                var value;
                try { value = obj[keys[i]]; } catch (e) { continue; }
                if (value && typeof value === 'object') walk(value, depth + 1, seen);
                if (result.manager && result.questCL && result.bossCL && result.prestigeCL) return;
            }
        })(this.player(), 0, new WeakSet());

        if (CM && CM.__interfaces__) {
            CM.__interfaces__.forEach(function (iface) {
                if (iface && iface.j === 'game.util.rpc.IRpcExecutor' && iface.prototype) {
                    var methods = Object.getOwnPropertyNames(iface.prototype).filter(function (p) {
                        return p !== UND + 'class' + UND && p !== 'constructor';
                    });
                    if (methods.length) result.tbName = methods[0];
                }
            });
        }

        if (result.manager && result.questCL && result.bossCL && result.prestigeCL && result.tbName) {
            this._resolved = result;
        }
        return result;
    }

    /** Отправить RPC-команду через менеджер команд. */
    send(command) {
        var resolved = this.resolveCommands();
        if (!resolved.manager || !resolved.tbName) return null;
        try {
            return resolved.manager[resolved.tbName](command);
        } catch (e) {
            this.error('send(): ' + e.message);
            return null;
        }
    }

    get manager() { return this.resolveCommands().manager; }
    get questCL() { return this.resolveCommands().questCL; }
    get bossCL() { return this.resolveCommands().bossCL; }
    get prestigeCL() { return this.resolveCommands().prestigeCL; }
    get tbName() { return this.resolveCommands().tbName; }

    /** Ключ enum-значения RpcCommandName по значению. */
    rpcKey(value) {
        var names = this.clsRef('game.command.rpc._enum.RpcCommandName');
        if (!names) return null;
        var keys = Object.keys(names);
        for (var i = 0; i < keys.length; i++) {
            if (names[keys[i]] === value) return keys[i];
        }
        return null;
    }

    /** Имя метода хоста, который использует указанное RPC-значение. */
    methodUsingRpc(host, value) {
        var key = this.rpcKey(value);
        if (!host || !key) return null;
        var found = null;
        var proto = Object.getPrototypeOf(host);
        while (proto && proto !== Object.prototype) {
            Object.keys(proto).forEach(function (m) {
                if (typeof proto[m] === 'function' && proto[m].toString().indexOf('.' + key) !== -1) found = m;
            });
            proto = Object.getPrototypeOf(proto);
        }
        return found;
    }

    /* ========================= ОКНА / UI =========================== */

    _createWindows() {
        var self = this;

        var windows = {
            manager: function () {
                var C = self.clsRef('game.mediator.gui.popup.GamePopupManager');
                if (!C) return null;
                var out = null;
                Object.keys(C).forEach(function (key) {
                    var value;
                    try { value = C[key]; } catch (e) { return; }
                    if (value && typeof value === 'object' && self.classOf(value) === C.j) out = value;
                });
                return out;
            },

            stack: function () {
                return self.callGet(windows.manager(), 'get_popUpList') || [];
            },

            popupCount: function () {
                var count = self.callGet(windows.manager(), 'get_popupCount');
                return typeof count === 'number' ? count : 0;
            },

            clipName: function (win) {
                var out = null;
                if (!win) return null;
                Object.keys(win).forEach(function (key) {
                    var value = win[key];
                    if (!out && value && typeof value === 'object' &&
                        typeof value.id === 'number' && typeof value.name === 'string' && Array.isArray(value.children)) {
                        out = value.name;
                    }
                });
                return out;
            },

            popupLabel: function (win) {
                var cls = self.classOf(win);
                var out = null;
                if (!win) return null;
                Object.keys(win).forEach(function (key) {
                    var value = win[key];
                    if (!out && value && typeof value === 'object') {
                        Object.keys(value).forEach(function (key2) {
                            var text = value[key2];
                            if (typeof text === 'string' && text === 'Popup ' + cls) out = text;
                        });
                    }
                });
                return out;
            },

            list: function () {
                var stack = windows.stack();
                return stack.map(function (win, index) {
                    return {
                        index: index,
                        cls: self.classOf(win),
                        clip: windows.clipName(win),
                        label: windows.popupLabel(win),
                        mediator: self.classOf(self.callGet(win, 'get_popupMediator')),
                        top: index === stack.length - 1,
                        visible: self.callGet(win, 'get_visible'),
                        touchable: self.callGet(win, 'get_touchable')
                    };
                });
            },

            top: function () {
                var stack = windows.stack();
                return stack.length ? stack[stack.length - 1] : null;
            },

            popups: function () {
                var stack = windows.stack();
                var count = windows.popupCount();
                return count > 0 ? stack.slice(stack.length - count) : [];
            },

            isBattle: function () {
                return self.classOf(windows.top()) === 'game.mediator.gui.popup.battle.BattleViewScreen';
            },

            queue: function () {
                var manager = windows.manager();
                if (!manager) return null;
                var out = null;
                Object.keys(manager).forEach(function (key) {
                    var value;
                    try { value = manager[key]; } catch (e) { return; }
                    if (!out && value && typeof value === 'object' &&
                        self.classOf(value) === 'game.mediator.gui.popup.queue.PopupQueueManager') out = value;
                });
                return out;
            },

            /** Только чтение: возвращает снимок стека окон в лог. */
            snapshot: function () {
                var list = windows.list();
                list.forEach(function (row) {
                    self.log('[' + row.index + '] ' + row.cls + ' | clip=' + row.clip +
                        ' | mediator=' + row.mediator + ' | TOP=' + row.top +
                        ' | visible=' + row.visible + ' | touchable=' + row.touchable);
                });
                self.log('popups=' + windows.popupCount() + ' | battle=' + windows.isBattle() +
                    ' | queue=' + (windows.queue() ? 'найдена' : 'null'));
                return list;
            }
        };

        return windows;
    }

    /* ============================ БОЙ ============================== */

    _identAt(source, index) {
        var start = index;
        while (index < source.length && IDENT.indexOf(source.charAt(index)) !== -1) index++;
        return index > start ? source.substring(start, index) : null;
    }

    /** Цепочки вызовов вида this.a.b() внутри исходника функции. */
    _callsInSource(source) {
        var out = [];
        var index = 0;
        while ((index = source.indexOf('this.', index)) !== -1) {
            index += 5;
            var first = this._identAt(source, index);
            if (!first) continue;
            var dot = index + first.length;
            if (source.charAt(dot) !== '.') continue;
            var second = this._identAt(source, dot + 1);
            if (!second) continue;
            var args = dot + 1 + second.length;
            if (source.charAt(args) === '(' && source.charAt(args + 1) === ')') {
                out.push('this.' + first + '.' + second + '()');
            }
        }
        return out;
    }

    /** Метод, переключающий авто-бой (ищем по вызовам внутри get_autoTogglable). */
    autoToggleHandler(controller) {
        var map = this.semMap(controller);
        var getter = map['get_autoTogglable'];
        if (!getter || typeof controller[getter] !== 'function') return null;

        var anchors = this._callsInSource(controller[getter].toString());
        if (!anchors.length) return null;

        var hit = null;
        var proto = Object.getPrototypeOf(controller);
        var visited = Object.create(null);

        while (proto && proto !== Object.prototype && !hit) {
            Object.keys(proto).forEach(function (name) {
                if (hit || visited[name]) return;
                visited[name] = true;
                if (typeof proto[name] !== 'function' || proto[name].length !== 0) return;
                if (name.indexOf('get_') === 0 || name === UND + 'class' + UND) return;
                var src = proto[name].toString();
                if (src.length > 200 || src.indexOf('&&') === -1) return;
                for (var i = 0; i < anchors.length; i++) {
                    if (src.indexOf(anchors[i]) !== -1) { hit = name; return; }
                }
            });
            proto = Object.getPrototypeOf(proto);
        }
        return hit;
    }

    /** Включить «Авто» в текущем бою. true — если бой идёт с авто. */
    autoBattleOn(controller) {
        var ctl = controller || (typeof this.battleController === 'function' ? this.battleController() : null);
        if (!ctl) return false;
        if (this.callGet(ctl, 'get_auto') === true) return true;
        if (this.callGet(ctl, 'get_autoTogglable') !== true) return false;

        var method = this.autoToggleHandler(ctl);
        if (!method) {
            this.warn('⚠ обработчик «Авто» не найден — бой идёт в ручном режиме');
            return false;
        }
        try { ctl[method](); } catch (e) {
            this.warn('⚠ ошибка включения автобоя: ' + e.message);
            return false;
        }
        var ok = this.callGet(ctl, 'get_auto') === true;
        this.log(ok ? '⚔ автобой включён (обработчик кнопки «Авто»)' : '⚠ обработчик вызван, но get_auto не подтвердился',
            ok ? 'success' : 'warn');
        return ok;
    }

    battleController() {
        var self = this;
        var search = function (root) {
            var out = null;
            var seen = new WeakSet();
            (function walk(obj, depth) {
                if (!obj || typeof obj !== 'object' || depth > 8 || seen.has(obj) || out) return;
                seen.add(obj);
                var cls = self.classOf(obj) || '';
                if (cls.indexOf('game.battle.controller.BattleController') === 0) { out = obj; return; }
                if (cls.indexOf('game.battle.controller.thread') === 0) {
                    var inner = null;
                    try { inner = obj.controller; } catch (e) { /* ignore */ }
                    if (inner && typeof inner === 'object') {
                        walk(inner, depth + 1);
                        if (out) return;
                    }
                }
                Object.keys(obj).forEach(function (key) {
                    var value;
                    try { value = obj[key]; } catch (e) { return; }
                    if (value && typeof value === 'object') walk(value, depth + 1);
                });
            })(root, 0);
            return out;
        };

        var ctl = search(this.windows.top());
        if (!ctl && this.windows.isBattle()) ctl = search(this.player());
        return ctl;
    }

    closeTopPopup() {
        var win = this.windows.top();
        if (!win) return false;
        var mediator = this.callGet(win, 'get_popupMediator');
        try {
            if (mediator && typeof mediator.close === 'function') { mediator.close(); return true; }
        } catch (e) { /* ignore */ }
        try {
            if (typeof win.close === 'function') { win.close(); return true; }
        } catch (e) { /* ignore */ }
        return false;
    }

    /** Окно ошибки игры в стеке (или null). */
    errorPopup() {
        var out = null;
        var self = this;
        this.windows.stack().forEach(function (win) {
            if (out) return;
            if (self.classOf(win) === 'game.view.popup.message.ErrorPopup') out = win;
        });
        return out;
    }

    /**
     * Запустить бой и дождаться его завершения.
     * action — функция старта боя; timeout — лимит, мс.
     */
    async runBattle(action, timeout) {
        var t0 = Date.now();
        var limit = Number(timeout) || 360000;
        var preTop = null;
        var started = false;
        var autoTried = false;

        try { preTop = this.classOf(this.windows.top()); } catch (e) { /* ignore */ }
        try {
            action();
        } catch (e) {
            this.error('⛔ ошибка запуска боя: ' + e.message);
            return false;
        }
        if (this.windows.isBattle()) started = true;

        while (true) {
            await this.core.wait(1000);
            if (this.core.stopped) {
                this.warn('⏹ бой прерван по стоп-флагу');
                return false;
            }
            var errWin = this.errorPopup();
            if (errWin) {
                this.error('⛔ окно ошибки игры — бой не считается пройденным');
                return false;
            }
            var inBattle = this.windows.isBattle();
            if (inBattle) {
                started = true;
                if (!autoTried) {
                    autoTried = true;
                    var ctl = this.battleController();
                    if (ctl) this.autoBattleOn(ctl);
                }
            } else if (started) {
                this.log('🏁 бой завершён за ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с', 'success');
                return true;
            } else if (Date.now() - t0 > 3000 && this.classOf(this.windows.top()) !== preTop) {
                this.log('🏁 окно боя сменилось на ' + this.classOf(this.windows.top()), 'success');
                return true;
            }
            if (Date.now() - t0 > limit) {
                this.error('⛔ таймаут ' + Math.round(limit / 1000) + ' с, верх=' + this.classOf(this.windows.top()));
                return false;
            }
        }
    }

    /** Сохранённая боевая команда по механике (mission / и т.п.). */
    battleTeamByMechanic(playerObj, mechanicKey) {
        var pl = playerObj || this.player();
        var teamData = this.findObjectByClass('PlayerTeamData', pl, 4) ||
            this.findObjectByClass('game.model.user.hero.PlayerTeamData', pl, 4);
        if (!teamData) return null;

        var out = null;
        Object.keys(teamData).forEach(function (key) {
            if (out || key.indexOf(UND + UND) === 0) return;
            var value;
            try { value = teamData[key]; } catch (e) { return; }
            if (!value || typeof value !== 'object' || typeof value.get !== 'function' || typeof value.keys !== 'function') return;
            var team = null;
            try { team = value.get(mechanicKey); } catch (e) { return; }
            if (team && this.classOf(team) === 'game.data.storage.battle.BattleTeam' &&
                this.callGet(team, 'get_isEmpty') === false) out = team;
        }, this);
        return out;
    }

    /* ======================== ПОСЛЕДОВАТЕЛЬНОСТИ =================== */

    /**
     * Последовательный проход по списку с паузой и реакцией на Стоп.
     * @returns {Promise<number>} сколько шагов выполнено
     */
    async seq(items, handler, options) {
        var list = Array.isArray(items) ? items : [];
        var delay = options && Number.isFinite(options.delay) ? options.delay : 1000;
        var done = 0;

        for (var i = 0; i < list.length; i++) {
            if (this.core.stopped) {
                this.warn('⏹ остановлено на шаге ' + done + '/' + list.length);
                break;
            }
            try {
                await handler(list[i], i, list.length);
                done++;
            } catch (e) {
                this.error('⛔ шаг ' + (i + 1) + '/' + list.length + ': ' + e.message);
            }
            if (i < list.length - 1) await this.core.wait(delay);
        }
        return done;
    }

    /** Пауза с реакцией на Стоп (true — дождались). */
    wait(ms) {
        return this.core.wait(ms);
    }

    sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, Math.max(0, Number(ms) || 0)); });
    }

    /* ============================ DOM ============================== */

    el(tag, attrs, children) {
        var node = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach(function (key) {
                if (key === 'text') node.textContent = attrs[key];
                else if (key === 'html') node.innerHTML = attrs[key];
                else if (key === 'dataset') Object.keys(attrs.dataset).forEach(function (d) { node.dataset[d] = attrs.dataset[d]; });
                else node.setAttribute(key, attrs[key]);
            });
        }
        (children || []).forEach(function (child) {
            if (child == null) return;
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        });
        return node;
    }

    /** Видим ли элемент на странице. */
    isVisible(node) {
        if (!node || !node.getBoundingClientRect) return false;
        var rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        var style = window.getComputedStyle(node);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
    }

    /** Поиск элемента по точному тексту (для игровых кнопок). */
    findByText(text, options) {
        var opts = options || {};
        var root = opts.root || document.body;
        var selector = opts.selector || 'button, a, div, span';
        var nodes;
        try { nodes = root.querySelectorAll(selector); } catch (e) { return null; }
        var needle = String(text).trim();
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            if ((node.textContent || '').trim() !== needle) continue;
            if (opts.visible !== false && !this.isVisible(node)) continue;
            return node;
        }
        return null;
    }

    /** Дождаться появления элемента/условия. */
    async waitFor(predicate, options) {
        var opts = options || {};
        var timeout = Number(opts.timeout) || 10000;
        var interval = Number(opts.interval) || 200;
        var t0 = Date.now();
        while (Date.now() - t0 < timeout) {
            if (this.core.stopped) return null;
            var value;
            try { value = predicate(); } catch (e) { value = null; }
            if (value) return value;
            await this.sleep(interval);
        }
        return null;
    }

    /** Внедрить CSS в корень (shadowRoot или document.head) один раз. */
    injectStyle(css, root, id) {
        var host = root || document.head;
        var key = id || 'hwui-style';
        if (host.querySelector && host.querySelector('style[data-hwui="' + key + '"]')) return;
        var style = document.createElement('style');
        style.setAttribute('data-hwui', key);
        style.textContent = css;
        host.appendChild(style);
    }

    /**
     * Путь до элемента в DOM (tag#id.class > ...) — для проb и настройки селекторов.
     */
    pathOf(node, depth) {
        var parts = [];
        var current = node;
        var limit = depth || 5;
        while (current && current.nodeType === 1 && parts.length < limit) {
            var part = current.tagName.toLowerCase();
            if (current.id) part += '#' + current.id;
            var className = current.className;
            if (className && typeof className === 'string') {
                var classes = className.trim().split(/\s+/).filter(Boolean).slice(0, 3);
                if (classes.length) part += '.' + classes.join('.');
            }
            parts.unshift(part);
            current = current.parentElement;
        }
        return parts.join(' > ');
    }

    /* ========================= СТРАНИЦА ============================ */

    /** Готовность документа. */
    domReady() {
        return document.readyState === 'interactive' || document.readyState === 'complete';
    }

    /* ========================= ФОРМАТ / STORAGE ==================== */

    formatTime(ts) {
        var d = new Date(ts == null ? Date.now() : ts);
        var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
        return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() +
            ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }

    formatDuration(ms) {
        var total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        if (h) return h + ' ч ' + m + ' мин ' + s + ' с';
        if (m) return m + ' мин ' + s + ' с';
        return s + ' с';
    }

    formatNumber(value) {
        var n = Number(value);
        if (!Number.isFinite(n)) return '—';
        return n.toLocaleString('ru-RU');
    }

    storage = {
        get: function (key, fallback) {
            try {
                var raw = localStorage.getItem(STORAGE_PREFIX + key);
                return raw == null ? fallback : JSON.parse(raw);
            } catch (e) {
                return fallback;
            }
        },
        set: function (key, value) {
            try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); return true; }
            catch (e) { return false; }
        },
        remove: function (key) {
            try { localStorage.removeItem(STORAGE_PREFIX + key); return true; }
            catch (e) { return false; }
        }
    };
}

global.HwuiCommon = HwuiCommon;

})(typeof window !== 'undefined' ? window : globalThis);
