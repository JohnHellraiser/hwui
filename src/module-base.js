/* =====================================================================
 * HWUI 2.0 — module-base.js
 * Базовый класс для всех модулей. Даёт: доступ к ядру и common, логгер
 * с префиксом модуля, stop-aware ожидание, конструкторы UI-элементов,
 * обёртку guard() для действий и значения help()/status() по умолчанию.
 *
 * Контракт модуля:
 *   constructor(core) — через super(core)
 *   help()            — описание модуля (строка или объект)
 *   status()          — текущее состояние (строка или объект)
 *   getUI()           — массив { label, action, type, priority }
 *   farmAll()         — опционально; static farmOrder = число включает модуль
 *                       в общий фарм (меньше число — раньше шаг)
 * ===================================================================== */
(function (global) {
'use strict';

class ModuleBase {
    /* Участие в общем фарме: число = порядок шага, null = не участвует.
       Ядро не хранит имён модулей — очередь собирается из этих значений. */
    static farmOrder = null;

    /**
     * @param {object} core — экземпляр ядра HWUI
     */
    constructor(core) {
        if (!core) throw new Error('ModuleBase: ядро не передано (нужен super(core))');
        this.core = core;
        this.common = core.common || null;

        var Ctor = this.constructor;
        this.id = Ctor.id || Ctor.moduleId || deriveId(Ctor.name);
        this.title = Ctor.title || this.id;
        this.createdAt = Date.now();
    }

    /* ---------------------------- лог ------------------------------- */

    /** Единственный способ писать в лог: this.core.log(...) с префиксом модуля. */
    log(message, type) {
        return this.core.log(message, type || 'info', this.id);
    }

    info(message) { return this.log(message, 'info'); }
    success(message) { return this.log(message, 'success'); }
    warn(message) { return this.log(message, 'warn'); }
    error(message) { return this.log(message, 'error'); }
    debug(message) { return this.log(message, 'debug'); }
    action(message) { return this.log(message, 'action'); }

    /* --------------------------- состояние -------------------------- */

    /** Порядок в общем фарме (из static farmOrder); null — не участвует. */
    get farmOrder() {
        var v = this.constructor.farmOrder;
        if (v == null || v === '') return null;
        var n = Number(v);
        return Number.isFinite(n) ? n : null;
    }

    get stopped() {
        return this.core.stopped;
    }

    /** Stop-aware пауза: false — если пришла команда Стоп. */
    wait(ms) {
        return this.core.wait(ms);
    }

    /** Проверка готовности игрового рантайма перед действием. */
    requireGame() {
        if (!this.core.isGameReady()) {
            this.error('игровой рантайм не готов — действие отменено');
            return false;
        }
        return true;
    }

    /**
     * Обёртка действия: тайминг, перехват ошибок, лог результата.
     * Использование: return this.guard('collect', () => { ... });
     */
    async guard(label, fn) {
        var t0 = Date.now();
        try {
            var result = await fn();
            this.debug('⏱ ' + label + ': ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с');
            return result;
        } catch (e) {
            this.error('⛔ ' + label + ': ' + (e && e.message ? e.message : e));
            return false;
        }
    }

    /* ----------------------------- UI ------------------------------- */

    /**
     * Конструктор элемента UI.
     * @param {string} label    текст кнопки
     * @param {string} action   имя метода модуля
     * @param {string} type     'button' | 'submenu'
     * @param {number} priority чем меньше — тем выше
     */
    ui(label, action, type, priority, extra) {
        var P = this.core.PRIORITY;
        var item = {
            label: label,
            action: action,
            type: type === 'submenu' ? 'submenu' : 'button',
            priority: Number.isFinite(priority) ? priority : P.DEFAULT
        };
        if (extra && typeof extra === 'object') Object.assign(item, extra);
        return item;
    }

    button(label, action, priority, extra) {
        return this.ui(label, action, 'button', priority, extra);
    }

    submenu(label, items, priority, extra) {
        var data = Object.assign({ items: Array.isArray(items) ? items : [] }, extra || {});
        return this.ui(label, null, 'submenu', priority, data);
    }

    /* ---------------------- контракт по умолчанию ------------------- */

    /** Справка по умолчанию собирается из getUI(). */
    help() {
        var actions = [];
        try {
            actions = this.getUI()
                .filter(function (item) { return item && item.type !== 'submenu' && item.action; })
                .map(function (item) { return { label: item.label, action: item.action }; });
        } catch (e) { /* getUI может быть ещё не готов */ }
        return { id: this.id, title: this.title, actions: actions };
    }

    status() {
        return this.core.state.busy && this.core.state.current &&
            this.core.state.current.indexOf(this.id) === 0
            ? 'выполняется: ' + this.core.state.current
            : 'ожидание';
    }

    getUI() {
        return [];
    }

    /** Необязательный хук инициализации (вызывается ядром после конструктора). */
    init() { }

    /** Необязательный хук остановки (вызывается ядром по Стоп). */
    stop() { }
}

function deriveId(className) {
    var name = String(className || '').replace(/Module$/, '');
    if (!name) return 'module';
    return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

global.HwuiModuleBase = ModuleBase;

})(typeof window !== 'undefined' ? window : globalThis);
