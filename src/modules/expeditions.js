/* =====================================================================
 * HWUI 2.0 — modules/expeditions.js  (этап 3)
 * Экспедиции: «Отправить всех» — главное действие модуля.
 *
 * Что делает цикл:
 *   1) запрашивает у игры свежий список слотов;
 *   2) собирает награды с завершённых экспедиций;
 *   3) подбирает героев авто-подбором игры и отправляет все доступные
 *      слоты (статус 1). Лимита «4 одновременные» больше нет;
 *   4) слоты, где свободных героев меньше нужного состава, пропускает
 *      без отправки — игра такие команды не принимает.
 *
 * Правила переноса:
 *   • ни одного обфусцированного имени в коде — классы берутся по полному
 *     имени через clsRef(), методы подбора/отправки ищутся по конструкции
 *     и тексту, геттеры читаются семантически;
 *   • ни одного console.log — только this.log()/info()/... с префиксом модуля;
 *   • остановка через ядро: все паузы — this.wait(), все циклы проверяют
 *     this.stopped и прекращают работу;
 *   • отправка по умолчанию включена; аварийный выключатель —
 *     HWUI_EXP_SEND = false (тогда цикл только собирает награды).
 * ===================================================================== */
(function (global) {
'use strict';

/* Полные имена классов игры. Обфускации здесь нет: это публичные имена
   Haxe-классов, которые не меняются при переименовании рантайма. */
var CLS = {
    data: 'game.mechanics.expedition.model.PlayerExpeditionData',
    list: 'game.mechanics.expedition.model.ExpeditionCommandList',
    sync: 'game.mechanics.expedition.model.CommandExpeditionGet',
    farm: 'game.mechanics.expedition.model.CommandExpeditionFarm',
    send: 'game.mechanics.expedition.model.CommandExpeditionSendHeroes',
    sendVo: 'game.mechanics.expedition.model.ExpeditionSendHeroesVO',
    value: 'game.mechanics.expedition.mediator.ExpeditionValueObject',
    med: 'game.mechanics.expedition.mediator.ExpeditionTeamGatherPopupMediator',
    medVo: 'game.mechanics.expedition.popup.ExpeditionTeamGatherHeroValueObject',
    auto: 'game.mechanics.expedition.mediator.ExpeditionTeamGatherAuto',
    autoVo: 'game.mechanics.expedition.mediator.AutoTeamGatherHeroVO'
};

var MIN_HEROES = 5;     /* меньше пяти свободных героев не отправляем   */
var SYNC_WAIT = 1200;   /* пауза после запроса списка слотов            */
var SEND_WAIT = 2000;   /* пауза после команды отправки                 */
var FARM_WAIT = 1600;   /* пауза после команды сбора награды            */

class ExpeditionsModule extends HwuiModuleBase {
    static id = 'expeditions';
    static title = 'Экспедиции';
    /* После наград: сначала собираем то, что уже готово. */
    static farmOrder = 20;

    constructor(core) {
        super(core);
        /* По умолчанию отправляем; выключить можно только явно. */
        this.flags = { send: global.HWUI_EXP_SEND !== false };
        this._autoName = undefined;
        this._sendName = undefined;
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Экспедиции: собрать награды и отправить героев во все доступные слоты. ' +
                'Героев подбирает авто-подбор игры, слоты с нехваткой состава пропускаются.',
            actions: [
                { label: 'Отправить всех', action: 'sendAll' },
                { label: 'Собрать награды', action: 'collectRewards' },
                { label: 'Слоты', action: 'report' }
            ]
        };
    }

    status() {
        var out = {};
        try {
            var list = this._list();
            out.слотов = list.length;
            out.к_сбору = this._count(list, function (r) { return r.readyToFarm && !r.isFarmed; });
            out.можно_отправить = this._count(list, function (r) { return r.startable; });
            out.в_процессе = this._count(list, function (r) { return r.inProgress; });
            out.собрано = this._count(list, function (r) { return r.isFarmed && !r.readyToFarm; });
            out.закрыто = this._count(list, function (r) { return r.status === 0; });
        } catch (e) {
            out.слотов = '—';
        }
        out.отправка = this.flags.send ? 'вкл' : 'выкл';
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Отправить всех', 'sendAll', P.PRIMARY, {
                icon: '🧭', hint: 'собрать награды и отправить героев во все доступные слоты'
            }),
            this.submenu('Экспедиции', [
                this.button('Собрать награды', 'collectRewards', P.SECONDARY, { icon: '🎁' }),
                this.button('Слоты', 'report', P.SECONDARY + 1, { icon: '📋', readonly: true })
            ], P.PRIMARY + 1)
        ];
    }

    /* =============================== ДАННЫЕ =========================== */

    /** Модель экспедиций игрока. */
    _data() {
        return this.common.findObjectByClass(CLS.data, this.common.player(), 4);
    }

    /** Живые записи слотов (без обёрток). */
    _entries() {
        var data = this._data();
        if (!data) return [];
        return this.common.unwrapArray(this.common.callGet(data, 'get_list'));
    }

    _num(value) {
        var v = this.common.pv(value);
        return typeof v === 'number' ? v : null;
    }

    _flag(entry, sem) {
        return this.common.callGet(entry, sem) === true;
    }

    /**
     * Снимок слота. Статусы (проверено пробой №7):
     *   0 — слот закрыт / ещё недоступен;
     *   1 — можно отправлять героев;
     *   2 — экспедиция завершена, награда ждёт сбора;
     *   3 — награда уже собрана.
     */
    _info(entry) {
        var row = {
            entry: entry,
            id: this._num(this.common.callGet(entry, 'get_id')),
            slotId: this._num(this.common.callGet(entry, 'get_slotId')),
            status: this._num(this.common.callGet(entry, 'get_status')),
            power: this._num(this.common.callGet(entry, 'get_power')),
            day: this._num(this.common.callGet(entry, 'get_day')),
            attemptsLeft: this._num(this.common.callGet(entry, 'get_attemptsLeft')),
            isNull: this._flag(entry, 'get_isNull'),
            isNew: this._flag(entry, 'get_isNew'),
            isFarmed: this._flag(entry, 'get_isFarmed'),
            inProgress: this._flag(entry, 'get_isInProgress'),
            readyToFarm: this._flag(entry, 'get_isReadyToFarm'),
            locked: this._flag(entry, 'get_heroesAreLocked')
        };
        row.startable = row.status === 1 && !row.inProgress && !row.isFarmed &&
            !row.readyToFarm && !row.locked && (row.attemptsLeft === null || row.attemptsLeft > 0);
        row.state = this._stateText(row);
        return row;
    }

    _stateText(row) {
        if (row.readyToFarm && !row.isFarmed) return 'награда ждёт сбора';
        if (row.inProgress) return 'в процессе';
        if (row.isFarmed) return 'собрано';
        if (row.status === 0) return 'закрыто';
        if (row.startable) return 'можно отправить (попыток: ' + (row.attemptsLeft === null ? '?' : row.attemptsLeft) + ')';
        if (row.locked) return 'герои заблокированы';
        return '—';
    }

    _list() {
        var entries = this._entries();
        var out = [];
        for (var i = 0; i < entries.length; i++) {
            var row = this._info(entries[i]);
            if (row.isNull || row.id === null) continue;
            out.push(row);
        }
        return out;
    }

    _ready() {
        return this._list().filter(function (r) { return r.readyToFarm && !r.isFarmed; });
    }

    _startable() {
        return this._list().filter(function (r) { return r.startable; });
    }

    _find(id) {
        var list = this._list();
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
        return null;
    }

    _count(list, fn) {
        var n = 0;
        for (var i = 0; i < list.length; i++) if (fn(list[i])) n++;
        return n;
    }

    /* ============================ КОМАНДЫ ============================= */

    /** Свежий список слотов от сервера. */
    async _sync() {
        var Cmd = this.common.clsRef(CLS.sync);
        if (!Cmd) {
            this.warn('экспедиции: команда синхронизации не найдена');
            return false;
        }
        var command = null;
        try { command = new Cmd(); } catch (e) {
            this.warn('экспедиции: команда синхронизации не создалась — ' + this._msg(e));
            return false;
        }
        var result = this.common.send(command);
        if (result === null) {
            this.warn('экспедиции: синхронизацию отправить не удалось');
            return false;
        }
        await this.wait(SYNC_WAIT);
        return true;
    }

    /** Значение экспедиции для команды сбора; проверяется по своему же entry. */
    _valueObject(entry) {
        var VO = this.common.clsRef(CLS.value);
        if (!VO) return null;
        try {
            var vo = new VO(this.common.player(), null, entry);
            if (vo && this.common.callSem(vo, 'get_entry') === entry) return vo;
        } catch (e) { /* ниже вернём null */ }
        return null;
    }

    /** Аккуратно освободить игровой объект, если у него есть dispose(). */
    _dispose(obj) {
        if (!obj) return;
        try { if (typeof obj.dispose === 'function') obj.dispose(); } catch (e) { /* игнорируем */ }
    }

    _msg(e) {
        return (e && e.message) ? e.message : String(e);
    }

    /** Собрать награды со всех завершённых экспедиций. */
    async _farmReady() {
        var ready = this._ready();
        if (!ready.length) {
            this.debug('экспедиции: наград к сбору нет');
            return 0;
        }
        var FarmCmd = this.common.clsRef(CLS.farm);
        if (!FarmCmd) {
            this.warn('экспедиции: команда сбора награды не найдена');
            return 0;
        }
        this.action('=== 🧭 ЭКСПЕДИЦИИ: сбор наград (' + ready.length + ') ===');
        var collected = 0;
        for (var i = 0; i < ready.length; i++) {
            if (this.stopped) {
                this.warn('⏹ экспедиции: сбор остановлен на ' + (i + 1) + '/' + ready.length);
                break;
            }
            var row = ready[i];
            this.info('[' + (i + 1) + '/' + ready.length + '] слот ' + row.slotId + ' (id ' + row.id + ')');
            var vo = this._valueObject(row.entry);
            if (!vo) {
                this.warn('слот ' + row.slotId + ': игровой объект экспедиции не собрался — пропуск');
                continue;
            }
            var sent = null;
            try { sent = this.common.send(new FarmCmd([vo])); } catch (e) {
                this.warn('слот ' + row.slotId + ': команда сбора не ушла — ' + this._msg(e));
            }
            await this.wait(FARM_WAIT);
            if (sent === null) {
                this.warn('слот ' + row.slotId + ': команду сбора отправить не удалось');
                this._dispose(vo);
                continue;
            }
            var now = this._find(row.id);
            var done = !now || now.isFarmed === true || now.readyToFarm === false;
            if (done) {
                collected++;
                this.success('награда слота ' + row.slotId + ' собрана');
            } else {
                this.warn('слот ' + row.slotId + ': сервер не подтвердил сбор');
            }
            this._dispose(vo);
            if (i < ready.length - 1) await this.wait(300);
        }
        return collected;
    }

    /* ============================ АВТО-ПОДБОР ======================== */

    /** Список героев из медиатора подбора (строго как в working old_-expeditions.js). */
    _heroList(med) {
        if (!med) return null;
        var keys = Object.keys(med);
        for (var i = 0; i < keys.length; i++) {
            var v = med[keys[i]];
            /* Строгая проверка Array.isArray, как в рабочей версии, без unwrapArray */
            if (Array.isArray(v) && v.length && this.common.classOf(v[0]) === CLS.medVo) {
                return v;
            }
        }
        return null;
    }

    /** Статический метод авто-подбора: три аргумента и создание AutoTeamGatherHeroVO. */
    _autoMethod(Auto) {
        if (this._autoName !== undefined) return this._autoName;
        var AutoVo = this.common.clsRef(CLS.autoVo);
        var needle = AutoVo ? 'new ' + AutoVo.name : null;
        var names;
        try { names = Object.getOwnPropertyNames(Auto); } catch (e) { names = []; }
        for (var i = 0; i < names.length; i++) {
            var fn = null;
            try { fn = Auto[names[i]]; } catch (e) { continue; }
            if (typeof fn !== 'function' || fn.length !== 3) continue;
            var body = '';
            try { body = String(fn); } catch (e) { continue; }
            if (needle && body.indexOf(needle) !== -1) {
                this._autoName = names[i];
                return this._autoName;
            }
        }
        this._autoName = null;
        return null;
    }

    /**
     * Подбор состава для слота средствами самой игры.
     * Восстановлена логика 1:1 из old_-expeditions.js.
     */
    _autoGather(entry) {
        var Med = this.common.clsRef(CLS.med);
        var Auto = this.common.clsRef(CLS.auto);
        if (!Med || !Auto) return { error: 'классы авто-подбора не найдены' };
        
        var med = null;
        try { med = new Med(this.common.player(), entry); } catch (e) {
            return { error: 'медиатор подбора не создался: ' + this._msg(e) };
        }
        
        var result = { req: null, minT: 0, free: 0, ok: false, ids: [] };
        
        try {
            var list = this._heroList(med);
            result.req = this.common.pv(this.common.callSem(med, 'get_powerRequirement'));
            result.minT = this.common.pv(this.common.callSem(med, 'get_minTeamSize')) || 0;
            
            if (list) {
                /* Фильтр свободных героев 1:1 как в рабочей версии */
                var free = list.filter(function (vo) {
                    return this.common.callSem(vo, 'get_isBusy') !== true &&
                            this.common.callSem(vo, 'get_isAvailable') === true;
                }, this);
                
                result.free = free.length;
                
                /* Поиск функции авто-подбора */
                var AutoVo = this.common.clsRef(CLS.autoVo);
                var autoFn = null;
                var names = Object.getOwnPropertyNames(Auto);
                for (var i = 0; i < names.length; i++) {
                    if (autoFn) break;
                    var fn = Auto[names[i]];
                    if (typeof fn !== 'function' || fn.length !== 3) continue;
                    if (AutoVo && fn.toString().indexOf('new ' + AutoVo.name) !== -1) {
                        autoFn = fn;
                    }
                }
                
                var auto = null;
                if (autoFn) {
                    try {
                        auto = autoFn(free, result.req, function (vo) {
                            var p = this.common.callSem(vo, 'get_power');
                            return typeof p === 'number' ? p : 0;
                        }.bind(this));
                    } catch (e) {
                        this.warn('ошибка вызова авто-подбора: ' + this._msg(e));
                    }
                }
                
                if (auto) {
                    result.ok = this.common.callSem(auto, 'get_hasResult') === true;
                    if (result.ok) {
                        var raw = this.common.callSem(auto, 'get_heroesIds') || [];
                        result.ids = Array.isArray(raw) ? raw.map(function (v) {
                            var id = this.common.pv(v);
                            return typeof id === 'number' ? id : v;
                        }, this) : [];
                    }
                }
            }
            return result;
        } finally {
            this._dispose(med);
        }
    }

    /* ============================ ОТПРАВКА ============================ */

    async _sendSlots() {
        var out = { sent: 0, skipped: 0 };
        var CL = this.common.cl(CLS.list);
        if (!CL) {
            this.warn('экспедиции: список команд не найден — отправка невозможна');
            return out;
        }
        var SendCmd = this.common.clsRef(CLS.send);
        var SendVo = this.common.clsRef(CLS.sendVo);
        if (!SendCmd || !SendVo) {
            this.warn('экспедиции: классы команды отправки не найдены');
            return out;
        }
        if (this._sendName === undefined) {
            this._sendName = this.common.findMethodUsingCtor(CL, SendCmd);
        }
        var method = this._sendName;
        if (!method) {
            this.warn('экспедиции: метод отправки в списке команд не найден');
            return out;
        }

        var tried = {};
        while (!this.stopped) {
            var candidates = this._startable().filter(function (r) { return !tried[r.id]; });
            if (!candidates.length) break;
            candidates.sort(function (a, b) { return (b.power || 0) - (a.power || 0); });
            var row = candidates[0];
            tried[row.id] = true;

            var gather = this._autoGather(row.entry);
            if (gather.error) {
                this.warn('слот ' + row.slotId + ': ' + gather.error + ' — отправка остановлена');
                break;
            }
            var need = Math.max(MIN_HEROES, gather.minT || 0);
            if (!gather.ok || gather.ids.length < need) {
                out.skipped++;
                this.warn('слот ' + row.slotId + ' (id ' + row.id + '): пропуск — свободных героев ' +
                    gather.free + ', подобрано ' + gather.ids.length + ' из ' + need +
                    ' (отправлять неполный состав нельзя)');
                continue;
            }

            var command = null;
            try { command = new SendVo(row.id, gather.ids); } catch (e) {
                this.warn('слот ' + row.slotId + ': команда отправки не создалась — ' + this._msg(e));
                break;
            }
            var ok = true;
            try { CL[method]([command]); } catch (e) {
                ok = false;
                this.warn('слот ' + row.slotId + ': команда не ушла — ' + this._msg(e));
            }
            if (!ok) break;

            out.sent++;
            this.success('слот ' + row.slotId + ' (id ' + row.id + ') отправлен: герои ' +
                gather.ids.join(', ') + ' (сила ' + (row.power === null ? '?' : row.power) + ')');

            await this.wait(SEND_WAIT);
            if (this.stopped) break;
            await this._sync();
            await this.wait(SYNC_WAIT);
        }
        return out;
    }

    /* ============================ ДЕЙСТВИЯ ============================ */

    /** Главное действие: полный цикл «собрать и отправить всех». */
    async sendAll() {
        return this.guard('экспедиции', async () => {
            this.action('=== 🧭 ЭКСПЕДИЦИИ: цикл ===');
            var synced = await this._sync();
            var list = this._list();
            if (!list.length && !synced) {
                this.warn('экспедиции: список слотов недоступен — цикл прерван');
                return false;
            }
            this._dump(list);

            var collected = await this._farmReady();
            if (this.stopped) return false;

            var res = { sent: 0, skipped: 0 };
            if (this.flags.send) {
                /* После сбора модель обновилась — перед отправкой берём свежий список. */
                if (collected > 0) {
                    await this._sync();
                    if (this.stopped) return false;
                }
                res = await this._sendSlots();
            } else {
                this.warn('экспедиции: отправка выключена флагом HWUI_EXP_SEND=false — только сбор');
            }

            this.success('экспедиции: собрано наград ' + collected + ', отправлено ' +
                res.sent + ', пропущено слотов ' + res.skipped);
            this._dump(this._list());
            return true;
        });
    }

    /** Шаг общего фарма: по умолчанию то же самое, что «Отправить всех». */
    async farmAll() {
        return this.sendAll();
    }

    /** Только сбор наград, без отправки. */
    async collectRewards() {
        return this.guard('сбор наград экспедиций', async () => {
            var synced = await this._sync();
            if (!synced && !this._data()) {
                this.warn('экспедиции: модель не найдена — сбор невозможен');
                return false;
            }
            var collected = await this._farmReady();
            this.success('экспедиции: собрано наград ' + collected);
            return true;
        });
    }

    /** Отчёт по слотам. */
    report() {
        this.action('=== 🧭 ЭКСПЕДИЦИИ: ОТЧЁТ (' + new Date().toLocaleTimeString('ru-RU') + ') ===');
        var list = this._list();
        if (!list.length) {
            this.warn('экспедиции: слотов нет (модель не найдена или список пуст)');
            return;
        }
        this._dump(list);
        this.info('итого: к сбору ' + this._count(list, function (r) { return r.readyToFarm && !r.isFarmed; }) +
            ', можно отправить ' + this._count(list, function (r) { return r.startable; }) +
            ', в процессе ' + this._count(list, function (r) { return r.inProgress; }) +
            ', собрано ' + this._count(list, function (r) { return r.isFarmed && !r.readyToFarm; }) +
            ', закрыто ' + this._count(list, function (r) { return r.status === 0; }));
    }

    _dump(list) {
        for (var i = 0; i < list.length; i++) {
            var r = list[i];
            this.log('  слот ' + r.slotId + ' | id=' + r.id + ' | сила=' + (r.power === null ? '?' : r.power) +
                ' | попыток=' + (r.attemptsLeft === null ? '?' : r.attemptsLeft) +
                ' | ' + r.state, 'debug');
        }
    }
}

HWUI.define(ExpeditionsModule);

})(typeof window !== 'undefined' ? window : globalThis);
