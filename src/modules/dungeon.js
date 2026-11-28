/* =====================================================================
HWUI 2.0 — modules/dungeon.js
Подземелье: автопрохождение этажей.

Два режима:
  • Пройти 10 этажей — блок до следующего этажа, оканчивающегося на 1
  • До активации — довести до точки сохранения (включая её бой) и остановиться

Жёсткие правила:
  • АКТИВАЦИЯ ТОЛЬКО ВРУЧНУЮ. В модуле нет ни одного вызова активации;
  • get_readyToSave = «это этаж сохранения», а не «активация разрешена»:
    разрешение появляется только после боя этажа (state_battle !== 1);
    готовое к активации состояние = СТОП, бой не запускаем;
  • этаж читается из публичного поля floor (игра пишет player.tq.floor),
    только при initialized, значении > 0 и диапазоне respawn..maxFloorReached;
  • исход боя: этаж вырос = пройден; этаж не вырос и readyToSave = точка
    сохранения (бой этажа сохранения пройден) = СТОП; иначе = ошибка;
  • окно ошибки игры = немедленный стоп, никогда не считается прогрессом;
  • наличие противников НЕ признак доступного боя: поверженные остаются
    в модели, поэтому доступность боя берётся из state_battle;
  • ни одного обфусцированного имени и ни одного regexp.
===================================================================== */
(function (global) {
'use strict';

var CLS = {
    data: 'game.mechanics.dungeon.model.PlayerDungeonData',
    screen: 'game.mechanics.dungeon.popup.DungeonScreen',
    screenMed: 'game.mechanics.dungeon.mediator.DungeonScreenMediator',
    floorMed: 'game.mechanics.dungeon.mediator.DungeonBattleFloorPopupMediator',
    routine: 'game.mechanics.dungeon.mediator.DungeonStartBattleRoutine',
    oracleMed: 'game.mechanics.dungeon.mediator.DungeonSkipBattlePopupMediator',
    victoryMed: 'game.mechanics.dungeon.mediator.DungeonBattleVictoryPopupMediator',
    rewardMed: 'game.mechanics.dungeon.mediator.DungeonRewardPopupMediator',
    errorWin: 'game.view.popup.message.ErrorPopup',
    dungeonCL: 'game.mechanics.dungeon.model.command.DungeonCommandList',
    endCmd: 'game.mechanics.dungeon.model.command.CommandDungeonEndBattle',
    stash: 'game.mediator.gui.popup.PopupStashEventParams'
};

var STASH_MARKER = '"dungeonBattleFloor"';
var DECADE_SIZE = 10;        /* размер блока этажей */
var DECADE_TAIL = 1;         /* блок заканчивается этажом …1 */
var ACTIVATION_OFFSET = 19;  /* оценка этажа сохранения (PT451/453/455);
                                гейт — get_readyToSave + state_battle */
var BATTLE_STATE_PENDING = 1; /* DungeonFloorBattleState: 1 = бой не пройден */
var MIN_TEAM = 3;            /* меньше 50% от 5 — команда не годится */
var BATTLE_LIMIT = 360000;

class DungeonModule extends HwuiModuleBase {
    static id = 'dungeon';
    static title = 'Подземелье';

    constructor(core) {
        super(core);
        this.lastRun = null;
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Подземелье: автопрохождение этажей. Рейд при наличии карт ' +
                'предсказаний, иначе бой сохранённой командой. На точке сохранения ' +
                'остановка: активацию выполняет только пользователь.',
            actions: [
                { label: 'Пройти 10 этажей', action: 'run10' },
                { label: 'До активации', action: 'runToActivation' }
            ]
        };
    }

    status() {
        var out = { режим: 'ожидание' };
        try {
            var data = this._data();
            if (data) {
                var floor = this._floorNumber();
                if (floor != null) out.этаж = floor;
                var respawn = this._respawn();
                if (respawn != null) {
                    out.сохранение = respawn;
                    out['активация на этаже'] = respawn + ACTIVATION_OFFSET;
                }
                out['карты предсказаний'] = this._hasCards() ? 'есть' : 'нет';
                out['бой этажа'] = this._battlePending() ? 'не пройден' : 'пройден';
                out['точка сохранения'] = this._readyToSave()
                    ? 'да (активация вручную)' : 'нет';
            }
        } catch (e) { /* ignore */ }
        if (this.lastRun) out['последний запуск'] = this.common.formatTime(this.lastRun);
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.submenu('Подземелье', [
                this.button('Пройти 10 этажей', 'run10', P.PRIMARY + 1),
                this.button('До активации', 'runToActivation', P.PRIMARY + 1)
            ], P.PRIMARY, { icon: '🏰' })
        ];
    }

    /* ============================ ДЕЙСТВИЯ ============================ */

    async run10() {
        if (!this.requireGame()) return false;
        /* экран открываем ДО расчёта цели: без инициализации модели
           поле floor пустое и цель посчитается неверно */
        if (!await this._ensureScreen()) return false;
        if (this._saveFloorDoneStop()) return false;
        var current = this._floorNumber();
        if (current == null) {
            this.error('⛔ текущий этаж не определён — модель не готова');
            return false;
        }
        var steps = this._decadeSteps(current);
        this.action('🏰 блок до этажа ' + (current + steps) + ': пройти ' + steps +
            ' (последний пройденный ' + (current + steps - 1) + ')');
        return this._run(steps, 'блок');
    }

    /** Шагов до следующего этажа, оканчивающегося на DECADE_TAIL. */
    _decadeSteps(current) {
        var rest = (DECADE_SIZE + DECADE_TAIL - (current % DECADE_SIZE)) % DECADE_SIZE;
        return rest === 0 ? DECADE_SIZE : rest;
    }

    async runToActivation() {
        if (!this.requireGame()) return false;
        if (!await this._ensureScreen()) return false;
        if (this._saveFloorDoneStop()) return false;
        var respawn = this._respawn();
        var current = this._floorNumber();
        if (respawn == null || current == null) {
            this.error('⛔ этаж или точка сохранения не определены');
            return false;
        }
        var target = respawn + ACTIVATION_OFFSET;
        /* +1: бой самого этажа сохранения тоже входит в план,
           без него активация не станет доступной (Complete battle first) */
        var count = Math.max(1, target - current + 1);
        this.action('🔒 цель: этаж ' + target + ' (сейчас ' + current + ', шагов ' + count +
            ': включая бой на этаже сохранения) | активация вручную');
        return this._run(count, 'до активации');
    }

    /* ========================= ГЕЙТЫ СОХРАНЕНИЯ ======================== */

    /** Бой текущего этажа ещё не пройден.
     *  DungeonFloorBattleState: 1 = не пройден (483, 520), 2 = пройден
     *  (510 после боя). Любое значение кроме 1 считаем «пройден» —
     *  это безопасная сторона ошибки (лишний стоп вместо лишнего боя). */
    _battlePending() {
        var floor = this._currentFloor();
        if (!floor) return false;
        var state = this.common.pv(this.common.callGet(floor, 'get_state_battle'));
        if (!state || typeof state !== 'object') return false;
        var map = this.common.semMap(state);
        if (!map || !map.get_state) return false;
        return state[map.get_state]() === BATTLE_STATE_PENDING;
    }

    /** Этаж сохранения с УЖЕ пройденным боем: воевать нечего,
     *  осталась только активация — СТОП, активация вручную. */
    _saveFloorDoneStop() {
        if (!this._readyToSave() || this._battlePending()) return false;
        this.warn('🔒 этаж ' + this._floorNumber() +
            ': бой этажа сохранения пройден, осталась активация. ' +
            'СТОП — активация только вручную');
        return true;
    }

    /* ============================== ЦИКЛ ============================== */

    async _run(count, label) {
        return this.guard('подземелье: ' + label + ', ' + count + ' этажей', async () => {
            if (!this.requireGame()) return false;
            if (!await this._ensureScreen()) return false;

            var start = this._floorNumber();
            if (start == null) {
                this.error('⛔ текущий этаж не определён');
                return false;
            }
            this.action('🏰 ПОДЗЕМЕЛЬЕ: этаж ' + start + ', шагов ' + count +
                ' | карты предсказаний: ' + (this._hasCards() ? 'есть' : 'нет'));

            var done = 0;
            for (var i = 0; i < count; i++) {
                if (this.stopped) break;

                var kind = this._topKind();
                if (kind === 'error') {
                    this.error('⛔ окно ошибки игры — остановка');
                    break;
                }
                if (kind === 'victory') {
                    await this._closeVictory();
                    kind = this._topKind();
                }
                if (kind !== 'screen') {
                    this.error('⛔ верх стека не экран подземелья (' + kind + ': ' +
                        this._topClass() + ') — остановка');
                    break;
                }

                /* Сохранение готово к активации (бой этажа пройден) — СТОП. */
                if (this._saveFloorDoneStop()) break;

                var pick = this._pickBattle(this._currentFloor());
                if (!pick) {
                    this.error('⛔ этаж ' + this._floorNumber() +
                        ': ни для одного противника нет годной команды (нужно ≥ ' +
                        MIN_TEAM + ' из 5) — стоп');
                    break;
                }
                var enemy = pick.enemy;
                var team = pick.team;

                this.log('[' + (done + 1) + '/' + count + '] этаж ' + this._floorNumber() +
                    ' | противник ' + pick.index + ': ' + this.common.callGet(enemy, 'get_power') +
                    ' | команда ' + pick.key + ' ' + this.common.callGet(team, 'get_length') + '/5');

                var outcome = await this._battleStep(enemy, team);
                if (outcome === 'savepoint') {
                    done++;
                    this.warn('🔒 этаж ' + this._floorNumber() +
                        ': бой этажа сохранения пройден, этаж не растёт до активации. ' +
                        'СТОП — активация только вручную');
                    break;
                }
                if (outcome !== 'advanced') break;
                done++;
                await this.wait(700);

                if (this._errorPopup()) {
                    this.error('⛔ окно ошибки игры — остановка');
                    break;
                }
            }

            this.success('🏁 пройдено ' + done + ' из ' + count +
                ' | этаж ' + this._floorNumber());
            this.lastRun = Date.now();
            return done > 0;
        });
    }

    /* ============================ МОДЕЛЬ ============================== */

    _player() { return this.common.player(); }

    _data() {
        var player = this._player();
        return player ? this.common.findObjectByClass(CLS.data, player, 3) : null;
    }

    _respawn() {
        var data = this._data();
        if (!data) return null;
        var value = this.common.pv(this.common.callGet(data, 'get_respawnFloor'));
        return typeof value === 'number' ? value : null;
    }

    _maxReached() {
        var data = this._data();
        if (!data) return null;
        var value = this.common.pv(this.common.callGet(data, 'get_maxFloorReached'));
        return typeof value === 'number' ? value : null;
    }

    _inRange(value, low, high) {
        if (typeof value !== 'number') return false;
        if (typeof low === 'number' && value < low) return false;
        if (typeof high === 'number' && value > high) return false;
        return true;
    }

    /** Текущий этаж: публичное поле floor (игра пишет player.tq.floor).
     *  Принимается только при инициализированной модели, значении > 0 и
     *  попадании в диапазон respawn..maxFloorReached. Иначе null — вызывающий
     *  обязан остановиться, а не подставлять догадку. */
    _floorNumber() {
        var data = this._data();
        if (!data) return null;
        if (this.common.callGet(data, 'get_initialized') !== true) return null;
        var value = this.common.pv(data.floor);
        if (typeof value !== 'number' || value <= 0) return null;
        if (!this._inRange(value, this._respawn(), this._maxReached())) return null;
        return value;
    }

    _currentFloor() {
        var data = this._data();
        return data ? this.common.callGet(data, 'get_currentFloor') : null;
    }

    _hasCards() {
        var data = this._data();
        return !!data && this.common.callGet(data, 'get_canSkipBattle') === true;
    }

    _readyToSave() {
        var data = this._data();
        return !!data && this.common.callGet(data, 'get_readyToSave') === true;
    }

    /* ========================== ПРОТИВНИК / КОМАНДА ==================== */

    _enemy(floor, index) {
        if (!floor) return null;
        return this.common.callGet(floor, index === 1 ? 'get_enemy_1' : 'get_enemy_2');
    }

    _teamKey(enemy) {
        var element = enemy ? this.common.callGet(enemy, 'get_attackerType') : null;
        var ident = element ? this.common.callGet(element, 'get_ident') : null;
        return ident ? 'dungeon_' + ident : 'dungeon_hero';
    }

    _team(enemy) {
        var player = this._player();
        if (!player) return null;
        var team = this.common.battleTeamByMechanic(player, this._teamKey(enemy));
        if (!team) return null;
        var length = Number(this.common.callGet(team, 'get_length'));
        return length >= MIN_TEAM ? team : null;
    }

    /** Выбор противника на этаже. На этажах с выбором их два, и команда
     *  может быть непригодна для одного из них (например, все титаны
     *  нужной стихии мертвы). Берём годного с наибольшим перевесом силы;
     *  при равенстве — с меньшим индексом. */
    _pickBattle(floorObj) {
        if (!floorObj) return null;
        var best = null;
        var skipped = [];
        for (var index = 1; index <= 2; index++) {
            var enemy = this._enemy(floorObj, index);
            if (!enemy) continue;
            var key = this._teamKey(enemy);
            var team = this._team(enemy);
            if (!team) { skipped.push(key); continue; }
            var enemyPower = Number(this.common.callGet(enemy, 'get_power')) || 0;
            var teamPower = Number(this.common.callGet(team, 'get_power')) || 0;
            var ratio = enemyPower > 0 ? teamPower / enemyPower : teamPower;
            this.log('   противник ' + index + ': сила ' + enemyPower +
                ' | команда ' + key + ' ' + this.common.callGet(team, 'get_length') +
                '/5, сила ' + teamPower + ' | перевес ' + ratio.toFixed(2));
            if (!best || ratio > best.ratio) {
                best = { enemy: enemy, team: team, index: index, key: key, ratio: ratio };
            }
        }
        if (skipped.length) {
            this.warn('   пропущены противники без годной команды: ' + skipped.join(', '));
        }
        if (best) this.log('   выбран противник ' + best.index + ' (команда ' + best.key + ')');
        return best;
    }

    /* ====================== ОКНА: КЛАССИФИКАЦИЯ ======================= */

    _mediatorOf(win) {
        return win ? this.common.callGet(win, 'get_popupMediator') : null;
    }

    _topMediator() {
        return this._mediatorOf(this.common.windows.top());
    }

    _topClass() {
        var win = this.common.windows.top();
        return (this.common.classOf(win) || '?') + ' / ' +
            (this.common.classOf(this._mediatorOf(win)) || 'null');
    }

    /** Что сейчас наверху: error / oracle / victory / reward / picker / screen / other. */
    _topKind() {
        var win = this.common.windows.top();
        if (!win) return 'other';
        if (this.common.classOf(win) === CLS.errorWin) return 'error';
        var med = this._mediatorOf(win);
        var cls = this.common.classOf(med) || '';
        if (cls === CLS.oracleMed) return 'oracle';
        if (cls === CLS.victoryMed) return 'victory';
        if (cls === CLS.rewardMed) return 'reward';
        if (this.common.callGet(med, 'get_signal_teamGatherComplete')) return 'picker';
        if (cls === CLS.screenMed) return 'screen';
        return 'other';
    }

    _findByClass(className) {
        var out = null;
        var self = this;
        this.common.windows.stack().forEach(function (win) {
            if (out) return;
            var med = self._mediatorOf(win);
            if (med && self.common.classOf(med) === className) out = med;
        });
        return out;
    }

    _errorPopup() {
        var out = null;
        var self = this;
        this.common.windows.stack().forEach(function (win) {
            if (out) return;
            if (self.common.classOf(win) === CLS.errorWin) out = win;
        });
        return out;
    }

    _screenMediator() { return this._findByClass(CLS.screenMed); }

    _topOracle() {
        var med = this._topMediator();
        return med && this.common.classOf(med) === CLS.oracleMed ? med : null;
    }

    /** Сборщик команды опознаётся по семантике сигнала, а не по имени класса:
     *  у геройских и титанских этажей медиаторы разные. */
    _topPicker() {
        var med = this._topMediator();
        if (!med) return null;
        return this.common.callGet(med, 'get_signal_teamGatherComplete') ? med : null;
    }

    async _ensureScreen() {
        if (this._errorPopup()) {
            this.error('⛔ окно ошибки игры — сначала перезагрузи игру');
            return false;
        }
        if (this._screenMediator()) {
            this.log('экран подземелья уже открыт');
            return true;
        }
        var Med = this.common.clsRef(CLS.screenMed);
        var player = this._player();
        if (!Med || !player) {
            this.error('⛔ медиатор экрана или игрок не найдены');
            return false;
        }
        try {
            var med = new Med(player);
            med.open(null);
        } catch (e) {
            this.error('⛔ экран не открылся: ' + e.message);
            return false;
        }
        var self = this;
        var ready = await this.common.waitFor(function () { return self._screenMediator(); },
            { timeout: 12000, interval: 300 });
        if (!ready) {
            this.error('⛔ экран подземелья не появился');
            return false;
        }
        this.success('✅ экран подземелья открыт');
        await this.wait(800);
        return true;
    }

    async _closeVictory() {
        var victory = this._findByClass(CLS.victoryMed);
        if (!victory || typeof victory.close !== 'function') return false;
        try {
            victory.close();
            this.log('окно победы закрыто');
            await this.wait(700);
            return true;
        } catch (e) {
            this.error('⛔ окно победы не закрылось: ' + e.message);
            return false;
        }
    }

    /* ==================== ПОИСК МЕТОДОВ БЕЗ ЛИТЕРАЛОВ ================== */

    /** Все методы хоста, вызывающие .methodName( — кандидатов может быть
     *  несколько: обычное завершение боя и рейд используют один отправитель. */
    _methodsCalling(host, methodName) {
        var out = [];
        if (!host || !methodName) return out;
        var needle = '.' + methodName + '(';
        var seen = Object.create(null);
        var proto = Object.getPrototypeOf(host);
        while (proto && proto !== Object.prototype) {
            var names = Object.keys(proto);
            for (var i = 0; i < names.length; i++) {
                var name = names[i];
                if (seen[name]) continue;
                seen[name] = 1;
                if (typeof proto[name] !== 'function') continue;
                if (proto[name].toString().indexOf(needle) !== -1) out.push(name);
            }
            proto = Object.getPrototypeOf(proto);
        }
        return out;
    }

    /** Метод-эмиттер вида this.<field>.S( для сигнала-поля. */
    _emitterFor(mediator, field, arity) {
        var needle = 'this.' + field + '.S(';
        var seen = Object.create(null);
        var proto = Object.getPrototypeOf(mediator);
        while (proto && proto !== Object.prototype) {
            var names = Object.keys(proto);
            for (var i = 0; i < names.length; i++) {
                var name = names[i];
                if (seen[name]) continue;
                seen[name] = 1;
                if (typeof proto[name] !== 'function') continue;
                if (arity != null && proto[name].length !== arity) continue;
                if (proto[name].toString().indexOf(needle) !== -1) return name;
            }
            proto = Object.getPrototypeOf(proto);
        }
        return null;
    }

    /** Собственные функции-замыкания в графе объекта (слушатели сигнала). */
    _closures(root) {
        var out = [];
        var seen = new WeakSet();
        var queue = [root];
        var guard = 0;
        while (queue.length && guard++ < 400) {
            var obj = queue.shift();
            if (!obj || typeof obj !== 'object' || seen.has(obj)) continue;
            seen.add(obj);
            var keys = Object.keys(obj);
            for (var i = 0; i < keys.length; i++) {
                var value;
                try { value = obj[keys[i]]; } catch (e) { continue; }
                if (typeof value === 'function') out.push(value);
                else if (value && typeof value === 'object') queue.push(value);
            }
        }
        return out;
    }

    /** Кандидаты завершения боя: отправитель команды + все методы модели,
     *  которые его вызывают. */
    _endBattleNeedles() {
        var list = this.common.findInstance(CLS.dungeonCL);
        var Ctor = this.common.clsRef(CLS.endCmd);
        var data = this._data();
        if (!list || !Ctor || !data) return [];
        var sender = this.common.findMethodUsingCtor(list, Ctor);
        if (!sender) return [];
        return [sender].concat(this._methodsCalling(data, sender));
    }

    /** Кнопка «Принять судьбу»: сигнал, чей слушатель вызывает завершение боя. */
    _raidEmitter(oracle) {
        var needles = this._endBattleNeedles();
        if (!needles.length) return null;
        var keys = Object.keys(oracle);
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key.indexOf('__') === 0) continue;
            var signal;
            try { signal = oracle[key]; } catch (e) { continue; }
            if (!signal || typeof signal !== 'object' || typeof signal.S !== 'function') continue;
            var listeners = this._closures(signal);
            for (var j = 0; j < listeners.length; j++) {
                var src = listeners[j].toString();
                for (var k = 0; k < needles.length; k++) {
                    if (src.indexOf('.' + needles[k] + '(') === -1) continue;
                    var emitter = this._emitterFor(oracle, key, 0);
                    if (emitter) return emitter;
                }
            }
        }
        return null;
    }

    /** Кнопка «В бой!» сборщика команды: эмиттер сигнала готовности. */
    _pickerConfirm(picker) {
        var signal = this.common.callGet(picker, 'get_signal_teamGatherComplete');
        if (!signal) return null;
        var field = null;
        var keys = Object.keys(picker);
        for (var i = 0; i < keys.length && !field; i++) {
            var value;
            try { value = picker[keys[i]]; } catch (e) { continue; }
            if (value === signal) field = keys[i];
        }
        return field ? this._emitterFor(picker, field, 0) : null;
    }

    /** Параметры аналитики для рутины: класс известен, имя поля берётся
     *  из исходника медиатора окна этажа по строковому маркеру. */
    _makeStash() {
        var FloorMed = this.common.clsRef(CLS.floorMed);
        var Stash = this.common.clsRef(CLS.stash);
        if (!FloorMed || !Stash) return null;
        var field = null;
        var seen = Object.create(null);
        var proto = FloorMed.prototype;
        while (proto && proto !== Object.prototype && !field) {
            var names = Object.keys(proto);
            for (var i = 0; i < names.length && !field; i++) {
                var name = names[i];
                if (seen[name]) continue;
                seen[name] = 1;
                if (typeof proto[name] !== 'function') continue;
                var src = proto[name].toString();
                var at = src.indexOf(STASH_MARKER);
                if (at === -1) continue;
                var eq = src.lastIndexOf('=', at);
                var dot = src.lastIndexOf('.', eq);
                if (dot !== -1 && eq > dot) field = src.slice(dot + 1, eq).trim();
            }
            proto = Object.getPrototypeOf(proto);
        }
        if (!field) return null;
        try {
            var stash = new Stash();
            stash[field] = 'dungeonBattleFloor';
            return stash;
        } catch (e) {
            return null;
        }
    }

    /* ============================== ШАГ БОЯ ============================ */

    /** Возвращает 'advanced' | 'savepoint' | false. */
    async _battleStep(enemy, team) {
        if (this._errorPopup()) {
            this.error('⛔ окно ошибки игры — бой не запускаю');
            return false;
        }
        /* последний рубеж: на готовом к активации этаже бой не запускаем */
        if (this._saveFloorDoneStop()) return false;

        var kind = this._topKind();
        if (kind !== 'screen') {
            this.error('⛔ верх стека не экран подземелья (' + kind + ': ' +
                this._topClass() + ') — бой не запускаю');
            return false;
        }
        var Routine = this.common.clsRef(CLS.routine);
        var stash = this._makeStash();
        var player = this._player();
        if (!Routine || !stash || !player) {
            this.error('⛔ рутина, параметры или игрок недоступны');
            return false;
        }
        var floorBefore = this._floorNumber();
        if (floorBefore == null) {
            this.error('⛔ текущий этаж не определён — бой не запускаю');
            return false;
        }
        var withOracle = this._hasCards();

        try {
            new Routine(player, team, enemy, withOracle, stash);
        } catch (e) {
            this.error('⛔ рутина не запустилась: ' + e.message);
            return false;
        }

        var self = this;
        var opened = await this.common.waitFor(function () {
            if (self._errorPopup()) return 'error';
            return self._topOracle() || self._topPicker();
        }, { timeout: 20000, interval: 300 });
        if (!opened) {
            this.error('⛔ после запуска не открылось ни оракула, ни выбора команды');
            return false;
        }
        if (opened === 'error') {
            this.error('⛔ окно ошибки игры вместо оракула/выбора команды — стоп');
            return false;
        }
        var oracle = this._topOracle();
        if (oracle) return this._raidStep(oracle, floorBefore);
        return this._fightStep(this._topPicker(), floorBefore);
    }

    /** Ветка с картами: предсказание -> рейд -> исход боя. */
    async _raidStep(oracle, floorBefore) {
        if (this.common.callGet(oracle, 'get_victory') !== true) {
            this.error('⛔ оракул предсказал поражение — стоп');
            try { oracle.close(); } catch (e) { /* ignore */ }
            return false;
        }
        var emitter = this._raidEmitter(oracle);
        if (!emitter) {
            this.error('⛔ кнопка «Принять судьбу» не найдена');
            return false;
        }
        this.action('🔮 принимаю судьбу');
        try {
            oracle[emitter]();
        } catch (e) {
            this.error('⛔ рейд не принят: ' + e.message);
            return false;
        }
        var outcome = await this._afterBattle(floorBefore);
        if (outcome === 'advanced') {
            /* рейд не закрывает окно сам — закрываем штатно */
            var left = this._topOracle();
            if (left && typeof left.close === 'function') {
                try { left.close(); } catch (e) { /* ignore */ }
            }
            await this.wait(600);
            return 'advanced';
        }
        if (outcome === 'savepoint') return 'savepoint';
        this.error('⛔ этаж не вырос после рейда и точка сохранения не открылась — стоп');
        return false;
    }

    /** Ветка без карт: подтверждение команды -> бой -> исход боя. */
    async _fightStep(picker, floorBefore) {
        var confirm = this._pickerConfirm(picker);
        if (!confirm) {
            this.error('⛔ кнопка «В бой!» не найдена');
            return false;
        }
        var started = await this.common.runBattle(function () {
            picker[confirm]();
        }, BATTLE_LIMIT);
        if (!started) {
            this.error('⛔ бой не завершился — стоп');
            return false;
        }
        if (this._errorPopup()) {
            this.error('⛔ окно ошибки игры после боя — стоп');
            return false;
        }
        await this.wait(800);
        await this._closeVictory();
        var outcome = await this._afterBattle(floorBefore);
        if (outcome === 'advanced') return 'advanced';
        if (outcome === 'savepoint') return 'savepoint';
        this.error('⛔ этаж не вырос после боя и точка сохранения не открылась — стоп');
        return false;
    }

    /** Исход боя: 'advanced' — этаж вырос; 'savepoint' — этаж не вырос и
     *  открыта точка сохранения (бой этажа сохранения пройден, этаж не
     *  растёт до активации); false — зависание. */
    async _afterBattle(floorBefore) {
        var self = this;
        var settled = await this.common.waitFor(function () {
            var now = self._floorNumber();
            if (typeof now !== 'number') return null;
            if (now > floorBefore) return 'advanced';
            if (now === floorBefore && self._readyToSave()) return 'savepoint';
            return null;
        }, { timeout: 20000, interval: 400 });
        if (settled === 'advanced') {
            this.success('этаж ' + floorBefore + ' → ' + this._floorNumber());
        }
        return settled || false;
    }
}

HWUI.define(DungeonModule);
})(typeof window !== 'undefined' ? window : globalThis);