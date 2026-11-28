/* =====================================================================
HWUI 2.0 — modules/beyond.js  (этап 7)
Запределье: рейды-разблокировка и сундуки клановых боссов.
Правила сбора (по требованию владельца):
- главная кнопка и farmAll() собирают ТОЛЬКО бесплатные сундуки;
- платные сундуки собираются ТОЛЬКО из подменю («Все платные сундуки
  до N изумрудов»), лимит по умолчанию 100 (HWUI_BEYOND_LIMIT);
- рейды не являются отдельной командой меню: сервер отклоняет открытие
  сундука при mayRaid=true («raid boss first»), поэтому рейд выполняется
  внутри цикла как шаг разблокировки перед каждым сундуком;
- команды стихий закомментированы: соответствие босс→стихия игрой не
  подтверждено (когда появится карта — раскомментировать кнопки).
Правила переноса:
• ни одного обфусцированного имени — классы через clsRef(), методы через
  findMethodUsingCtor()/findMethodCalling(), геттеры семантически;
• ни одного console.log — только this.log()/info()/...;
• остановка через ядро: this.wait(), this.stopped во всех циклах;
• повторная отправка того же сундука/рейда в сессии блокируется замком.
===================================================================== */
(function (global) {
'use strict';
var CLS = {
    data: 'game.mechanics.boss.model.PlayerBossData',
    entry: 'game.mechanics.boss.model.PlayerBossEntry',
    getAll: 'game.mechanics.boss.model.CommandBossGetAll',
    openChest: 'game.mechanics.boss.model.CommandBossOpenChest',
    raid: 'game.mechanics.boss.model.CommandBossRaid'
};
var DEFAULT_LIMIT = 100;   /* лимит цены платного сундука в изумрудах   */
var SYNC_WAIT = 1200;      /* пауза после bossGetAll                    */
var RAID_WAIT = 1500;      /* пауза после рейда (в команде есть getAll) */
var OPEN_WAIT = 1500;      /* пауза после открытия сундука              */
var MAX_PASSES = 6;        /* предел проходов за цикл                   */

class BeyondModule extends HwuiModuleBase {
    static id = 'beyond';
    static title = 'Запределье';
    /* После экспедиций, до магазинов. */
    static farmOrder = 11;

    constructor(core) {
        super(core);
        this.limit = typeof global.HWUI_BEYOND_LIMIT === 'number'
            ? global.HWUI_BEYOND_LIMIT
            : DEFAULT_LIMIT;
        /* Соответствие «стихия → typeId боссов». Игрой не подтверждено:
           кнопки стихий закомментированы до появления карты. */
        this.elementMap = global.HWUI_BEYOND_ELEMENTS || null;
        this._sent = {};
        this._openName = undefined;
        this._raidName = undefined;
        this._entryOpenName = undefined;
    }

    /* ============================ КОНТРАКТ ============================ */
    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Запределье: главная кнопка и farmAll собирают только бесплатные ' +
                'сундуки; платные — только из подменю, до ' + this.limit + ' изумрудов. ' +
                'Рейд выполняется внутри цикла как разблокировка (сервер отклоняет ' +
                'открытие при mayRaid=true).',
            actions: [
                { label: 'Собрать бесплатные сундуки', action: 'collectFree' },
                { label: 'Все платные сундуки до ' + this.limit + ' изумрудов', action: 'collectPaid' },
                { label: 'Отчёт', action: 'report' }
            ]
        };
    }

    status() {
        var out = {};
        try {
            var state = this._state();
            out.боссов = state.length;
            out.рейдов = this._count(state, function (r) { return r.mayRaid; });
            out.бесплатных = this._count(state, function (r) { return r.free; });
            out.платных_до_лимита = this._count(state, function (r) {
                return !r.free && r.emeralds <= this.limit;
            }.bind(this));
        } catch (e) {
            out.боссов = '—';
        }
        out.лимит = this.limit;
        out.фарм = 'только бесплатные';
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Собрать бесплатные сундуки', 'collectFree', P.PRIMARY, {
                icon: '🗡', hint: 'рейды-разблокировка + только бесплатные сундуки'
            }),
            this.submenu('Запределье', [
                this.button('Все до ' + this.limit + ' изумрудов', 'collectPaid', P.SECONDARY, {
                    icon: '💎', hint: 'разблокировка рейдами, бесплатные + платные до лимита'
                }),
                /* Команды стихий закомментированы: карта босс→стихия не подтверждена.
                this.button('Сундуки Силы', 'collectStrength', P.SECONDARY + 1, {
                    icon: '💪', hint: 'до ' + this.limit + ' изумрудов'
                }),
                this.button('Сундуки Ловкости', 'collectAgility', P.SECONDARY + 2, {
                    icon: '🏹', hint: 'до ' + this.limit + ' изумрудов'
                }),
                this.button('Сундуки Интеллекта', 'collectIntellect', P.SECONDARY + 3, {
                    icon: '🔮', hint: 'до ' + this.limit + ' изумрудов'
                }),
                */
                this.button('Отчёт', 'report', P.SECONDARY + 4, { icon: '📋', readonly: true })
            ], P.PRIMARY + 1)
        ];
    }

    /* =============================== ДАННЫЕ =========================== */
    _data() {
        return this.common.findObjectByClass(CLS.data, this.common.player(), 4);
    }

    _entries() {
        var data = this._data();
        if (!data) return [];
        var keys;
        try { keys = Object.keys(data); } catch (e) { return []; }
        for (var i = 0; i < keys.length; i++) {
            var value;
            try { value = data[keys[i]]; } catch (e) { continue; }
            if (Array.isArray(value) && value.length &&
                this.common.classOf(value[0]) === CLS.entry) return value;
        }
        return [];
    }

    _num(value) {
        var v = this.common.pv(value);
        return typeof v === 'number' ? v : null;
    }

    /** Изумруды (STARMONEY) в цене сундука; прочие валюты не суммируем. */
    _emeraldsOf(cost) {
        var total = 0;
        if (!cost || typeof cost !== 'object') return 0;
        var items = this.common.listOf(cost);
        for (var i = 0; i < items.length; i++) {
            var desc = this.common.callGet(items[i], 'get_item');
            if (this.common.callGet(desc, 'get_constName') === 'STARMONEY') {
                total += Number(this.common.callGet(items[i], 'get_amount')) || 0;
            }
        }
        return total;
    }

    _info(entry) {
        var type = this.common.callGet(entry, 'get_type');
        var cost = this.common.pv(this.common.callGet(entry, 'get_chestCost'));
        var level = this.common.callGet(entry, 'get_level');
        return {
            entry: entry,
            type: type,
            typeId: type ? this._num(this.common.callGet(type, 'get_id')) : null,
            name: type ? this.common.callGet(type, 'get_name') : null,
            chestId: this._num(this.common.callGet(entry, 'get_chestId')),
            opened: this._num(this.common.callGet(entry, 'get_chestsOpenedCount')),
            dailyLimit: this._num(this.common.callGet(entry, 'get_dailyLimitChestsCount')),
            mayRaid: this.common.pv(this.common.callGet(entry, 'get_mayRaid')) === true,
            emeralds: this._emeraldsOf(cost),
            free: this._emeraldsOf(cost) === 0,
            level: level ? this._num(this.common.callGet(level, 'get_level')) : null,
            bossLevel: level ? this._num(this.common.callGet(level, 'get_bossLevel')) : null
        };
    }

    _state() {
        var entries = this._entries();
        var out = [];
        for (var i = 0; i < entries.length; i++) {
            var row = this._info(entries[i]);
            if (row.typeId != null) out.push(row);
        }
        return out;
    }

    _count(list, fn) {
        var n = 0;
        for (var i = 0; i < list.length; i++) if (fn(list[i])) n++;
        return n;
    }

    /* ============================ КОМАНДЫ ============================= */
    async _sync() {
        var Cmd = this.common.clsRef(CLS.getAll);
        if (!Cmd) {
            this.warn('запределье: команда синхронизации не найдена');
            return false;
        }
        var command = null;
        try { command = new Cmd(); } catch (e) {
            this.warn('запределье: синхронизация не собралась — ' + this._msg(e));
            return false;
        }
        var result = this.common.send(command);
        if (result === null) {
            this.warn('запределье: синхронизацию отправить не удалось');
            return false;
        }
        await this.wait(SYNC_WAIT);
        return true;
    }

    _openNameOf() {
        if (this._openName !== undefined) return this._openName;
        var Cmd = this.common.clsRef(CLS.openChest);
        this._openName = Cmd ? this.common.findMethodUsingCtor(this.common.bossCL, Cmd) : null;
        return this._openName;
    }

    _raidNameOf() {
        if (this._raidName !== undefined) return this._raidName;
        var Cmd = this.common.clsRef(CLS.raid);
        this._raidName = Cmd ? this.common.findMethodUsingCtor(this.common.bossCL, Cmd) : null;
        return this._raidName;
    }

    /** Штатный метод записи босса, открывающий сундук (сам строит цену). */
    _entryOpenNameOf(entry) {
        if (this._entryOpenName !== undefined) return this._entryOpenName;
        var open = this._openNameOf();
        this._entryOpenName = open ? this.common.findMethodCalling(entry, open) : null;
        return this._entryOpenName;
    }

    /** Рейд как шаг разблокировки: замок на пару босс+текущий сундук. */
    async _raid(row) {
        var key = 'raid:' + row.typeId + ':' + row.chestId;
        if (this._sent[key]) {
            this.warn('босс ' + row.typeId + ': рейд под сундук ' + row.chestId + ' уже выполнен — пропуск');
            return false;
        }
        var cl = this.common.bossCL;
        var method = this._raidNameOf();
        if (!cl || !method) {
            this.error('запределье: метод рейда не найден');
            return false;
        }
        this._sent[key] = true;
        try {
            cl[method](row.entry);
        } catch (e) {
            this.error('босс ' + row.typeId + ': рейд не ушёл — ' + this._msg(e));
            return false;
        }
        await this.wait(RAID_WAIT);
        var now = this._info(row.entry);
        var ok = now.mayRaid === false;
        if (ok) this.success('⚔ босс ' + row.typeId + ' (' + row.name + '): рейд выполнен, сундук разблокирован');
        else this.warn('⚔ босс ' + row.typeId + ': mayRaid не сбросился — сервер не подтвердил рейд');
        return ok;
    }

    async _open(row, allowPaid, limit) {
        var key = 'chest:' + row.typeId + ':' + row.chestId;
        if (this._sent[key]) {
            this.warn('босс ' + row.typeId + ': сундук ' + row.chestId + ' уже отправлен — пропуск');
            return false;
        }
        if (!row.free && !allowPaid) {
            this.debug('босс ' + row.typeId + ': сундук ' + row.chestId + ' платный (' +
                row.emeralds + ') — режим только бесплатных, пропуск');
            return false;
        }
        if (!row.free && allowPaid && row.emeralds > limit) {
            this.debug('босс ' + row.typeId + ': цена ' + row.emeralds + ' > лимита ' + limit + ' — пропуск');
            return false;
        }
        var method = this._entryOpenNameOf(row.entry);
        if (!method) {
            this.error('запределье: метод открытия сундука у записи босса не найден');
            return false;
        }
        this._sent[key] = true;
        try {
            row.entry[method](1);
        } catch (e) {
            this.error('босс ' + row.typeId + ': открытие не ушло — ' + this._msg(e));
            return false;
        }
        await this.wait(OPEN_WAIT);
        var now = this._info(row.entry);
        var ok = now.chestId !== row.chestId || now.opened !== row.opened;
        if (ok) {
            this.success('🗡 босс ' + row.typeId + ' (' + row.name + '): сундук ' + row.chestId +
                ' открыт (' + (row.free ? 'бесплатно' : row.emeralds + ' изумрудов') + ')');
        } else {
            this.warn('🗡 босс ' + row.typeId + ': сундук ' + row.chestId + ' не подтверждён сервером');
        }
        return ok;
    }

    /* ============================ ЦИКЛ ================================ */
    /**
     * includePaid=false — только бесплатные (главная кнопка, farmAll);
     * includePaid=true  — бесплатные + платные до limit (подменю).
     * Перед каждым сундуком босс рейдится, если mayRaid=true: сервер
     * отклоняет открытие до рейда («raid boss first»).
     */
    async _cycle(ids, limit, label, includePaid) {
        return this.guard('запределье: ' + label, async () => {
            this.action('=== 🗡 ЗАПРЕДЕЛЬЕ: ' + label + ' (лимит ' + limit + ' изумрудов) ===');
            var synced = await this._sync();
            if (!synced && !this._data()) {
                this.warn('запределье: модель не найдена — цикл невозможен');
                return false;
            }
            var openedTotal = 0;
            for (var pass = 1; pass <= MAX_PASSES; pass++) {
                if (this.stopped) {
                    this.warn('⏹ запределье: остановлено на проходе ' + pass);
                    return false;
                }
                var state = this._state().filter(function (r) { return ids.indexOf(r.typeId) !== -1; });
                var openedPass = 0;
                for (var i = 0; i < state.length; i++) {
                    if (this.stopped) return false;
                    var row = state[i];
                    if (this._sent['chest:' + row.typeId + ':' + row.chestId]) continue;
                    if (row.mayRaid) {
                        var raided = await this._raid(row);
                        if (!raided) continue;
                        row = this._info(row.entry);
                    }
                    var wantFree = row.free;
                    var wantPaid = includePaid && !row.free && row.emeralds <= limit;
                    if (!wantFree && !wantPaid) continue;
                    if (await this._open(row, includePaid, limit)) openedPass++;
                }
                openedTotal += openedPass;
                if (openedPass === 0) {
                    this.debug('проход ' + pass + ': открытий нет — выход');
                    break;
                }
                this.info('проход ' + pass + ': открыто ' + openedPass + ' → повторная синхронизация');
                await this._sync();
            }
            this.success('запределье (' + label + '): открыто сундуков ' + openedTotal);
            return true;
        });
    }

    _idsAll() {
        return this._state().map(function (r) { return r.typeId; });
    }

    _idsByElement(attr) {
        if (!this.elementMap) {
            this.warn('стихии не настроены: задай window.HWUI_BEYOND_ELEMENTS = ' +
                '{ strength: [id...], agility: [id...], intellect: [id...] } и перезапусти');
            return null;
        }
        var ids = this.elementMap[attr];
        if (!Array.isArray(ids) || !ids.length) {
            this.warn('в HWUI_BEYOND_ELEMENTS нет списка для «' + attr + '»');
            return null;
        }
        return ids;
    }

    /* ============================ ДЕЙСТВИЯ ============================ */
    /** Главная кнопка и farmAll: ТОЛЬКО бесплатные сундуки. */
    async collectFree() {
        return this._cycle(this._idsAll(), this.limit, 'бесплатные сундуки', false);
    }

    /** Подменю: бесплатные + платные до limit изумрудов. */
    async collectPaid(limit) {
        var lim = typeof limit === 'number' ? limit : this.limit;
        return this._cycle(this._idsAll(), lim, 'платные сундуки до ' + lim, true);
    }

    /* Команды стихий: кнопки закомментированы до подтверждения карты. */
    async collectStrength(limit) {
        var ids = this._idsByElement('strength');
        if (!ids) return true;
        return this._cycle(ids, typeof limit === 'number' ? limit : this.limit, 'сундуки Силы', true);
    }

    async collectAgility(limit) {
        var ids = this._idsByElement('agility');
        if (!ids) return true;
        return this._cycle(ids, typeof limit === 'number' ? limit : this.limit, 'сундуки Ловкости', true);
    }

    async collectIntellect(limit) {
        var ids = this._idsByElement('intellect');
        if (!ids) return true;
        return this._cycle(ids, typeof limit === 'number' ? limit : this.limit, 'сундуки Интеллекта', true);
    }

    /** Служебный: рейды без открытия сундуков (в меню не выводится). */
    async raidAll() {
        return this.guard('запределье: рейды', async () => {
            await this._sync();
            var raidable = this._state().filter(function (r) { return r.mayRaid; });
            if (!raidable.length) {
                this.debug('запределье: рейдов нет');
                return true;
            }
            this.action('=== ⚔ ЗАПРЕДЕЛЬЕ: РЕЙДЫ (' + raidable.length + ') ===');
            var done = 0;
            for (var i = 0; i < raidable.length; i++) {
                if (this.stopped) break;
                if (await this._raid(raidable[i])) done++;
            }
            this.success('рейдов выполнено: ' + done + ' из ' + raidable.length);
            return true;
        });
    }

    /** Шаг общего фарма — только бесплатные сундуки. */
    async farmAll() {
        return this.collectFree();
    }

    /* ============================== ОТЧЁТ ============================= */
    report() {
        this.action('=== 📊 ЗАПРЕДЕЛЬЕ: ОТЧЁТ (' + new Date().toLocaleTimeString('ru-RU') + ') ===');
        var state = this._state();
        if (!state.length) {
            this.warn('запределье: боссов нет (модель не найдена или список пуст)');
            return [];
        }
        this._dump(state);
        this.info('итого: боссов ' + state.length +
            ', рейдов ' + this._count(state, function (r) { return r.mayRaid; }) +
            ', бесплатных сундуков ' + this._count(state, function (r) { return r.free; }) +
            ', платных до ' + this.limit + ' изумрудов ' +
            this._count(state, function (r) { return !r.free && r.emeralds <= this.limit; }.bind(this)));
        return state;
    }

    _dump(state) {
        for (var i = 0; i < state.length; i++) {
            var r = state[i];
            this.log('  [' + r.typeId + '] ' + (r.name || '?') + ' | ур.' + (r.level == null ? '?' : r.level) +
                ' (босс ' + (r.bossLevel == null ? '?' : r.bossLevel) + ') | сундук ' + r.chestId +
                ' | открыто ' + (r.opened == null ? '?' : r.opened) + '/' + (r.dailyLimit == null ? '?' : r.dailyLimit) +
                ' | цена ' + (r.free ? 'бесплатно' : r.emeralds + ' изумрудов') +
                ' | mayRaid=' + r.mayRaid, 'debug');
        }
    }

    _msg(e) {
        return (e && e.message) ? e.message : String(e);
    }
}
HWUI.define(BeyondModule);
})(typeof window !== 'undefined' ? window : globalThis);