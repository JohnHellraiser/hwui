/* =====================================================================
 * HWUI 2.0 — modules/heroes.js  (этап 6)
 * Герои: анализ снаряжения, крафт и надевание, авто-прокачка.
 *
 * Главный элемент UI — список героев от самого сильного к слабому
 * (по силе). Выбор героя запускает его прокачку.
 *
 * Прокачка:
 *   1) крафт недостающих предметов (фрагменты -> предмет, затем рецепт)
 *      и надевание всего, что уже есть на складе;
 *   2) когда крафтить и надевать больше нечего — ищется миссия, где падает
 *      недостающий компонент (элитка с попытками в приоритете, затем по
 *      эффективности «выход / энергия»);
 *   3) миссия проходится здесь же: запуск боя, автобой, ожидание награды.
 *
 * Команда боя — только сохранённая в игре (последняя для миссий). Своя
 * команда не собирается: нет сохранённой — прокачка останавливается.
 *
 * «Анализ героев» (report): сведения только в консоль браузера —
 * таблица героев 4★+ и таблица питомцев с рамкой не ниже синей,
 * под каждой таблицей массив; сортировка по любому столбцу через
 * HWUI_REPORT.sort(...). В лог ядра — только «Сведения выведены в консоль».
 *
 * Правила переноса:
 *   • ни одного обфусцированного имени — только полные имена Haxe-классов
 *     через clsRef и поиск методов по конструкции;
 *   • ни одного console.log — только лог ядра с префиксом модуля
 *     (единственное исключение — report(), где таблицы нужны в консоли);
 *   • остановка через ядро: this.stopped и this.wait().
 * ===================================================================== */
(function (global) {
'use strict';

var CLS = {
    heroData: 'game.model.user.hero.PlayerHeroData',
    heroEntry: 'game.model.user.hero.PlayerHeroEntry',
    inventory: 'game.model.user.inventory.PlayerInventory',
    missionData: 'game.model.user.mission.PlayerMissionData',
    enter: 'game.mediator.gui.popup.mission.MissionEnterPopupMediator',
    dropVo: 'game.data.storage.pve.mission.MissionItemDropValueObject',
    pseudo: 'game.data.storage.resource.PseudoResourceDescription',
    invCL: 'game.command.rpc.inventory.InventoryCommandList',
    heroCL: 'game.command.rpc.hero.HeroCommandList',
    craftFrag: 'game.command.rpc.inventory.CommandInventoryCraftFragments',
    craftRecipe: 'game.command.rpc.inventory.CommandInventoryCraftRecipe',
    insertItem: 'game.command.rpc.hero.CommandHeroInsertItem'
};

var CRAFT_WAIT = 1000;   /* пауза после команды крафта / надевания */
var MISSION_WAIT = 1500; /* пауза между миссиями                 */
var MISSION_LIMIT = 360000; /* предел ожидания боя, мс           */

/* Столбцы статов отчёта: русское сокращение -> читаемое имя в BattleStats. */
var REPORT_STATS = [
    ['ХП', 'hp'], ['Сил', 'strength'], ['Инт', 'intelligence'], ['Лов', 'agility'],
    ['Брн', 'armor'], ['МгС', 'magicPower'], ['ФзА', 'physicalAttack'],
    ['МгЗ', 'magicResist'], ['Укл', 'dodge'], ['ПрБ', 'armorPenetration'],
    ['Крт', 'physicalCritChance'], ['Вмп', 'lifesteal'], ['ПрМ', 'magicPenetration']
];
/* Порядок рамок для фильтра питомцев («не ниже синей» = rank >= 2). */
var REPORT_FRAME_RANK = { white: 0, green: 1, blue: 2, purple: 3, orange: 4, red: 5 };

class HeroesModule extends HwuiModuleBase {
    static id = 'heroes';
    static title = 'Герои';
    /* В общий фарм не входит: прокачка тратит энергию и требует выбора героя. */

    constructor(core) {
        super(core);
        this.lastHero = null;
        this.lastRun = null;
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Герои: список от сильнейшего к слабейшему. Выбор героя запускает ' +
                'прокачку — крафт и надевание снаряжения, затем фарм недостающих ' +
                'компонентов в миссиях. «Анализ героев» выводит таблицы в консоль.',
            actions: [
                { label: 'Прокачать героя', action: 'upgradeHero' },
                { label: 'Анализ героев', action: 'report' }
            ]
        };
    }

    status() {
        var out = { режим: 'ожидание' };
        try {
            var heroes = this._heroes();
            out.героев = heroes.length;
            if (this.lastHero != null) {
                var hero = this._heroEntry(this.lastHero);
                out.герой = hero ? hero.name : this.lastHero;
            }
            var pl = this.common.player();
            var stamina = this.common.callGet(pl, 'get_stamina');
            if (stamina != null) out.энергия = stamina;
        } catch (e) {
            out.героев = '—';
        }
        if (this.lastRun) out['последний запуск'] = this.common.formatTime(this.lastRun);
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        var items = this._heroItems();
        var ui = [];
        if (items.length) {
            ui.push(this.submenu('Прокачка героя', items, P.PRIMARY, { icon: '⚔' }));
        } else {
            ui.push(this.submenu('Прокачка героя', [
                this.button('Список появится после загрузки игрока', 'report', P.SECONDARY, {
                    readonly: true, disabled: true
                })
            ], P.PRIMARY, { icon: '⚔' }));
        }
        ui.push(this.button('Анализ героев', 'report', P.PRIMARY + 1, {
            readonly: true, accent: true
        }));
        return ui;
    }

    /* ============================ СПИСОК ============================== */

    _player() {
        return this.common.player();
    }

    _heroData() {
        var player = this._player();
        if (!player) return null;
        return this.common.findObjectByClass(CLS.heroData, player, 4);
    }

    /** Записи героев: [{ entry, id, name, power }], сильнейшие первыми. */
    _heroes() {
        var data = this._heroData();
        if (!data) return [];
        var out = [];
        var seen = {};
        var self = this;
        var keys;
        try { keys = Object.keys(data); } catch (e) { return []; }

        keys.forEach(function (key) {
            if (key.indexOf('__') === 0) return;
            var value;
            try { value = data[key]; } catch (e) { return; }
            if (!value || typeof value !== 'object') return;
            var arr = self.common.unwrapArray(value);
            if (!arr.length) return;
            var cls = self.common.classOf(arr[0]) || '';
            if (cls.indexOf('PlayerHeroEntry') === -1) return;
            arr.forEach(function (entry) {
                var id = self.common.callGet(entry, 'get_id');
                if (id == null || seen[id]) return;
                seen[id] = 1;
                out.push({
                    entry: entry,
                    id: Number(id),
                    name: self.common.callGet(entry, 'get_name') || ('герой ' + id),
                    power: self._powerOf(entry)
                });
            });
        });

        out.sort(function (a, b) {
            var pa = typeof a.power === 'number' ? a.power : -1;
            var pb = typeof b.power === 'number' ? b.power : -1;
            return (pb - pa) || (a.id - b.id);
        });
        return out;
    }

    /** Показатель героя читает общий помощник: он находит поле-обёртку
        с силой один раз за сессию и дальше только читает значение. */
    _powerOf(entry) {
        return this.common.heroPower(entry);
    }

    _heroEntry(heroId) {
        var list = this._heroes();
        for (var i = 0; i < list.length; i++) if (list[i].id === Number(heroId)) return list[i];
        return null;
    }

    /** Элементы выпадающего списка: только имена, от сильного к слабому. */
    _heroItems() {
        var list = this._heroes();
        var P = this.core.PRIORITY;
        var self = this;
        return list.map(function (hero, i) {
            return self.button(hero.name, 'upgradeHero', P.SECONDARY + i, {
                args: [hero.id]
            });
        });
    }

    /* ========================= СНАРЯЖЕНИЕ ============================ */

    /** Записи миссий по id (нужны для попыток элитки). */
    _missionData() {
        var player = this._player();
        if (!player) return null;
        return this.common.findObjectByClass(CLS.missionData, player, 4);
    }

    _missionEntries() {
        var pmd = this._missionData();
        var out = {};
        if (!pmd) return out;
        var self = this;
        var keys;
        try { keys = Object.keys(pmd); } catch (e) { return out; }
        keys.forEach(function (key) {
            if (key.indexOf('__') === 0) return;
            var value;
            try { value = pmd[key]; } catch (e) { return; }
            if (!value || typeof value !== 'object') return;
            var arr = self.common.unwrapArray(value);
            if (!arr.length) return;
            var cls = self.common.classOf(arr[0]) || '';
            if (cls.indexOf('PlayerMissionEntry') === -1 && cls.indexOf('PlayerEliteMissionEntry') === -1) return;
            arr.forEach(function (entry) {
                var id = self.common.callGet(entry, 'get_id');
                if (id != null) out[id] = entry;
            });
        });
        return out;
    }

    _triesOf(ctx, missionId) {
        var entry = ctx.entryById[missionId];
        if (!entry) return null;
        var value = this.common.callGet(entry, 'get_eliteTries');
        if (!value) return null;
        return {
            cur: this.common.callGet(value, 'get_value'),
            max: this.common.callGet(value, 'get_maxValue')
        };
    }

    /** Контекст снаряжения героя: инвентарь, состояния слотов, список предметов. */
    _gearContext(heroId) {
        var player = this._player();
        if (!player) return null;
        var inventory = this.common.findObjectByClass(CLS.inventory, player, 4);
        var pmd = this._missionData();
        var hero = this._heroEntry(heroId);
        if (!inventory || !pmd || !hero) return null;

        var eq = this.common.callGet(hero.entry, 'get_equipment');
        if (!eq) return null;

        var states = null;
        Object.keys(eq).forEach(function (key) {
            if (states || key.indexOf('__') === 0) return;
            var value;
            try { value = eq[key]; } catch (e) { return; }
            if (!Array.isArray(value) || value.length !== 6) return;
            if (value.every(function (x) { return typeof x === 'number'; })) states = value;
        });

        var color = this.common.callGet(eq, 'get_color');
        var itemList = color ? this.common.callGet(color, 'get_itemList') : null;
        if (!itemList || !itemList.length) return null;

        var counters = this.common.inventoryCounters(inventory, itemList[0]);
        if (!counters || !counters.whole || !counters.frag || !states) return null;

        return {
            inventory: inventory,
            hero: hero.entry,
            heroId: hero.id,
            heroName: hero.name,
            states: states,
            itemList: itemList,
            entryById: this._missionEntries(),
            whole: function (desc) { try { return inventory[counters.whole](desc); } catch (e) { return 0; } },
            frag: function (desc) { try { return inventory[counters.frag](desc); } catch (e) { return 0; } }
        };
    }

    /** Метод модели миссий, который строит список дропа по предмету. */
    _dropListMethod(ctx) {
        var Ctor = this.common.clsRef(CLS.dropVo);
        if (!Ctor) return null;
        var needle = 'new ' + Ctor.name;
        var found = null;
        var seen = {};
        var proto = Object.getPrototypeOf(this._missionData());
        while (proto && proto !== Object.prototype && !found) {
            Object.keys(proto).forEach(function (name) {
                if (found || seen[name]) return;
                seen[name] = 1;
                if (typeof proto[name] !== 'function') return;
                try {
                    if (proto[name].toString().indexOf(needle) !== -1) found = name;
                } catch (e) { /* ignore */ }
            });
            proto = Object.getPrototypeOf(proto);
        }
        return found;
    }

    /** Единый анализ: контекст, нехватки, ранжированные миссии. */
    _analysis(heroId) {
        var ctx = this._gearContext(heroId);
        if (!ctx) return { error: 'Инвентарь, миссии или герой не найдены' };

        var missing = {};
        var self = this;
        function calcMissing(gear, qty) {
            if (!gear) return;
            var id = self.common.callGet(gear, 'get_id');
            var whole = ctx.whole(gear);
            var frag = ctx.frag(gear);
            if (whole >= qty) return;
            var need = qty - whole;
            var fragCount = self.common.callGet(gear, 'get_fragmentCount') || 0;
            if (fragCount > 0) {
                var needFrag = need * fragCount;
                var miss = Math.max(0, needFrag - frag);
                if (miss > 0) {
                    if (!missing[id]) missing[id] = { gear: gear, need: 0, have: frag, miss: 0, whole: whole };
                    missing[id].need += needFrag;
                    missing[id].miss = Math.max(0, missing[id].need - missing[id].have);
                }
            } else {
                var recipe = self.common.callGet(gear, 'get_craftRecipe');
                if (recipe) {
                    (self.common.callGet(recipe, 'get_list') || []).forEach(function (unit) {
                        calcMissing(self.common.callGet(unit, 'get_item'),
                            need * self.common.callGet(unit, 'get_amount'));
                    });
                }
            }
        }
        ctx.states.forEach(function (state, i) {
            if (state === -1) calcMissing(ctx.itemList[i], 1);
        });

        var list = Object.keys(missing).map(function (key) {
            var item = missing[key];
            item.id = Number(key);
            item.name = self.common.callGet(item.gear, 'get_name');
            return item;
        });
        if (!list.length) return { ctx: ctx, ready: true, missing: [], ranked: {} };

        var dropMethod = this._dropListMethod(ctx);
        if (!dropMethod) return { ctx: ctx, error: 'Метод списка дропа не найден' };

        function energyOf(desc) {
            var items = self.common.listOf(self.common.callGet(desc, 'get_totalCost'));
            return items.length ? self.common.callGet(items[0], 'get_amount') : null;
        }
        function yieldOf(desc, fragId) {
            var total = 0;
            (self.common.callGet(desc, 'get_waves') || []).forEach(function (wave) {
                self.common.listOf(self.common.callGet(wave, 'get_potentialDrop')).forEach(function (entry) {
                    if (self.common.callGet(entry, 'get_id') === fragId) {
                        total += self.common.callGet(entry, 'get_amount');
                    }
                });
            });
            return total;
        }

        var ranked = {};
        list.forEach(function (item) {
            var rows = [];
            try { rows = self._missionData()[dropMethod](item.gear) || []; } catch (e) { rows = []; }
            ranked[item.id] = rows.map(function (row) {
                var desc = self.common.callGet(row, 'get_mission');
                var missionId = self.common.callGet(desc, 'get_id');
                var elite = !!self.common.callGet(desc, 'get_isHeroic');
                var tries = elite ? self._triesOf(ctx, missionId) : null;
                var enabled = self.common.callGet(row, 'get_enabled');
                var usable = !!enabled && (!elite || (tries && tries.cur > 0));
                var out = yieldOf(desc, item.id);
                var energy = energyOf(desc);
                return {
                    id: missionId,
                    name: self.common.callGet(row, 'get_name'),
                    world: self.common.callGet(row, 'get_worldName'),
                    enabled: enabled,
                    elite: elite,
                    tries: tries,
                    usable: usable,
                    yield: out,
                    energy: energy,
                    eff: energy ? out / energy : 0
                };
            }).sort(function (a, b) {
                return (b.usable - a.usable) || (b.elite - a.elite) || (b.eff - a.eff);
            });
        });

        return { ctx: ctx, ready: false, missing: list, ranked: ranked };
    }

    /** Что делать дальше: какая фаза и какая миссия. */
    _farmStatus(heroId) {
        var analysis = this._analysis(heroId);
        if (analysis.error) return { error: analysis.error };
        if (analysis.ready) return { ready: true };

        var elite = [];
        analysis.missing.forEach(function (item) {
            (analysis.ranked[item.id] || []).forEach(function (row) {
                if (row.elite && row.usable) {
                    elite.push({
                        phase: 'elite', missionId: row.id, itemName: item.name,
                        currentFrag: item.have, totalFrag: item.need,
                        energyNeeded: row.energy, eff: row.eff
                    });
                }
            });
        });
        if (elite.length) {
            elite.sort(function (a, b) { return b.eff - a.eff; });
            return elite[0];
        }
        for (var i = 0; i < analysis.missing.length; i++) {
            var item = analysis.missing[i];
            var rows = analysis.ranked[item.id] || [];
            for (var j = 0; j < rows.length; j++) {
                if (rows[j].usable) {
                    return {
                        phase: 'normal', missionId: rows[j].id, itemName: item.name,
                        currentFrag: item.have, totalFrag: item.need, energyNeeded: rows[j].energy
                    };
                }
            }
        }
        return { reason: 'нет доступных миссий (кончились попытки элиты или миссия закрыта)' };
    }

    /** Потребность в предметах с учётом рецептов. */
    _gearDemand(ctx) {
        var demand = {};
        var descs = {};
        var self = this;
        function walk(gear, qty) {
            var id = self.common.callGet(gear, 'get_id');
            descs[id] = gear;
            var need = Math.max(0, qty - ctx.whole(gear));
            demand[id] = (demand[id] || 0) + need;
            if (need > 0) {
                var recipe = self.common.callGet(gear, 'get_craftRecipe');
                if (recipe) {
                    (self.common.callGet(recipe, 'get_list') || []).forEach(function (unit) {
                        walk(self.common.callGet(unit, 'get_item'),
                            need * self.common.callGet(unit, 'get_amount'));
                    });
                }
            }
        }
        ctx.states.forEach(function (state, i) {
            if (state === -1) walk(ctx.itemList[i], 1);
        });
        return { demand: demand, descs: descs };
    }

    _balances() {
        var player = this._player();
        var out = {};
        if (!player) return out;
        var map = this.common.semMap(player);
        ['COIN', 'STARMONEY', 'STAMINA'].forEach(function (name) {
            var sem = name === 'COIN' ? 'get_gold' : 'get_' + name.toLowerCase();
            var real = map[sem];
            if (!real) return;
            try { out[name] = player[real](); } catch (e) { /* ignore */ }
        });
        return out;
    }

    /** Один шаг: скрафтить фрагменты, скрафтить по рецепту или надеть. */
    async _craftAndEquip(heroId) {
        var ctx = this._gearContext(heroId);
        if (!ctx) return false;
        var demand = this._gearDemand(ctx);
        var invCL = this.common.findInstance(CLS.invCL);
        var heroCL = this.common.findInstance(CLS.heroCL);
        var Frag = this.common.clsRef(CLS.craftFrag);
        var Recipe = this.common.clsRef(CLS.craftRecipe);
        var Insert = this.common.clsRef(CLS.insertItem);
        if (!invCL || !heroCL || !Frag || !Recipe || !Insert) return false;

        var fragSend = this.common.findMethodUsingCtor(invCL, Frag);
        var recipeSend = this.common.findMethodUsingCtor(invCL, Recipe);
        var insertSend = this.common.findMethodUsingCtor(heroCL, Insert);
        if (!fragSend || !recipeSend || !insertSend) return false;

        var self = this;
        function costOk(command, useFrag) {
            var items = self.common.listOf(self.common.callGet(command, 'get_cost'));
            for (var i = 0; i < items.length; i++) {
                var desc = self.common.callGet(items[i], 'get_item');
                var amount = self.common.callGet(items[i], 'get_amount');
                var balance;
                if (self.common.classOf(desc) === CLS.pseudo) {
                    var constName = self.common.callGet(desc, 'get_constName');
                    balance = self._balances()[constName];
                } else {
                    balance = useFrag ? ctx.frag(desc) : ctx.whole(desc);
                }
                if (typeof balance !== 'number' || balance < amount) return false;
            }
            return true;
        }

        var id, gear;
        for (id in demand.descs) {
            gear = demand.descs[id];
            var fragCount = this.common.callGet(gear, 'get_fragmentCount') || 0;
            if (fragCount > 0 && ctx.frag(gear) >= fragCount && ctx.whole(gear) < (demand.demand[id] || 0)) {
                var fragCmd;
                try { fragCmd = new Frag(gear, 1); } catch (e) { continue; }
                if (costOk(fragCmd, true)) {
                    invCL[fragSend](gear, 1);
                    this.success('🔧 крафт фрагментов: ' + this.common.callGet(gear, 'get_name'));
                    await this.wait(CRAFT_WAIT);
                    return true;
                }
            }
        }

        for (id in demand.descs) {
            gear = demand.descs[id];
            var recipe = this.common.callGet(gear, 'get_craftRecipe');
            if (recipe && ctx.whole(gear) < (demand.demand[id] || 0)) {
                var recipeCmd;
                try { recipeCmd = new Recipe(gear, 1); } catch (e) { continue; }
                if (costOk(recipeCmd, false)) {
                    invCL[recipeSend](gear, 1);
                    this.success('🔧 крафт по рецепту: ' + this.common.callGet(gear, 'get_name'));
                    await this.wait(CRAFT_WAIT);
                    return true;
                }
            }
        }

        for (var slot = 0; slot < 6; slot++) {
            if (ctx.states[slot] === -1 && ctx.whole(ctx.itemList[slot]) >= 1) {
                heroCL[insertSend](ctx.hero, slot);
                this.success('🛡 надето: ' + this.common.callGet(ctx.itemList[slot], 'get_name') + ' (слот ' + slot + ')');
                await this.wait(CRAFT_WAIT);
                return true;
            }
        }
        return false;
    }

    /* ============================ МИССИИ ============================== */

    /** Пройти миссию и дождаться награды. */
    async _runMission(missionId) {
        if (this.common.windows.isBattle()) {
            this.warn('⛔ бой уже идёт — миссия не запущена');
            return false;
        }
        var player = this._player();
        var entries = this._missionEntries();
        var entry = entries[missionId];
        if (!entry) {
            this.warn('⛔ миссия ' + missionId + ' не найдена');
            return false;
        }
        var desc = this.common.callGet(entry, 'get_desc');
        if (!desc) {
            this.warn('⛔ описание миссии ' + missionId + ' не найдено');
            return false;
        }
        var elite = (this.common.classOf(entry) || '').indexOf('Elite') !== -1;
        var tries = elite ? this.common.callGet(entry, 'get_eliteTries') : null;
        var triesCur = tries ? Number(this.common.callGet(tries, 'get_value')) : null;
        var triesMax = tries ? Number(this.common.callGet(tries, 'get_maxValue')) : null;
        var cost = 0;
        var costObj = this.common.callGet(desc, 'get_totalCost') ||
            this.common.callGet(desc, 'get_cost') || this.common.callGet(desc, 'get_tryCost');
        var costItems = this.common.listOf(costObj);
        if (costItems.length) cost = Number(this.common.callGet(costItems[0], 'get_amount')) || 0;
        var stamina = Number(this.common.callGet(player, 'get_stamina'));

        this.log('⚔ миссия id=' + missionId + ' | ' + this.common.callGet(desc, 'get_name') +
            ' | энергия ' + (isFinite(stamina) ? stamina : '?') + '/' + cost +
            ' | попытки ' + (elite ? (triesCur + '/' + triesMax) : 'без лимита'));
        if (elite && triesCur <= 0) {
            this.warn('⛔ нет попыток элитной миссии');
            return false;
        }
        if (isFinite(stamina) && stamina < cost) {
            this.warn('⛔ не хватает энергии: нужно ' + cost + ', есть ' + stamina);
            return false;
        }

        var team = this.common.battleTeamByMechanic(player, 'mission');
        if (!team) {
            this.error('⛔ нет сохранённой команды миссии — бой не запущен');
            return false;
        }

        var EnterPopup = this.common.clsRef(CLS.enter);
        if (!EnterPopup) {
            this.error('⛔ окно входа в миссию не найдено');
            return false;
        }
        var popup;
        try { popup = new EnterPopup(player, desc); } catch (e) {
            this.error('⛔ окно миссии не открылось: ' + this._msg(e));
            return false;
        }

        this.log('⚔ команда: ' + this.common.callGet(team, 'get_length') + ' героев, показатель ' +
            this.common.callGet(team, 'get_power'));

        /* Проба 11: стабильный start(team) вызывает запуск миссии напрямую.
           Не вызываем обработчик кнопки входа: он может открыть сборщик
           дефолтной команды. Не ищем другие методы по телам функций. */
        if (typeof popup.start !== 'function' || popup.start.length !== 1) {
            this.error('⛔ прямой start(team) недоступен — бой не запущен');
            try { popup.dispose(); } catch (e) { /* ignore */ }
            return false;
        }
        var started = await this.common.runBattle(function () {
            popup.start(team);
        }, MISSION_LIMIT);

        try { popup.dispose(); } catch (e) { /* ignore */ }
        await this.wait(1200);
        if (started) {
            var top = this.common.classOf(this.common.windows.top()) || '';
            if (/fightresult|FightResult|MissionResult/.test(top)) {
                this.common.closeTopPopup();
                await this.wait(800);
            }
            this.success('🏁 миссия «' + this.common.callGet(desc, 'get_name') + '» пройдена');
        }
        return started;
    }

    /* =========================== ПРОКАЧКА ============================= */

    /** Главное действие: прокачать героя (id из выпадающего списка). */
    async upgradeHero(heroId) {
        if (!this.requireGame()) return false;
        var hero = this._heroEntry(heroId);
        if (!hero) {
            this.warn('⛔ герой ' + heroId + ' не найден');
            return false;
        }
        this.lastHero = hero.id;
        var self = this;
        return this.guard('прокачка героя', async () => {
            this.action('🚀 АВТО-ПРОКАЧКА: ' + hero.name + ' (ID: ' + hero.id + ')');
            while (!this.stopped) {
                while (!this.stopped && await this._craftAndEquip(hero.id)) { /* надеваем всё, что есть */ }
                if (this.stopped) break;

                var ctx = this._gearContext(hero.id);
                if (ctx && ctx.states.every(function (state) { return state !== -1; })) {
                    this.success('✅ все слоты ' + hero.name + ' заполнены — прокачка завершена');
                    break;
                }

                var status = this._farmStatus(hero.id);
                if (status.error) {
                    this.error('⛔ ' + status.error);
                    break;
                }
                if (status.ready) {
                    this.success('✅ компоненты для ' + hero.name + ' собраны — прокачка завершена');
                    break;
                }
                if (status.reason) {
                    this.error('⛔ остановка: ' + status.reason);
                    break;
                }

                var energy = Number(this.common.callGet(this._player(), 'get_stamina')) || 0;
                if (energy < status.energyNeeded) {
                    this.error('⛔ остановка: не хватает энергии (нужно ' + status.energyNeeded + ', есть ' + energy + ')');
                    break;
                }

                this.action('⚔ фарм [' + (status.phase === 'elite' ? 'ЭЛИТА' : 'обычная') + ']: ' +
                    status.itemName + ' (' + status.currentFrag + '/' + status.totalFrag + ') -> миссия ' + status.missionId);
                var ok = await this._runMission(status.missionId);
                if (!ok) {
                    this.warn('⚠ бой не завершился успешно — цикл остановлен');
                    break;
                }
                if (this.stopped) break;
                await this.wait(MISSION_WAIT);
            }
            self.lastRun = Date.now();
            if (this.stopped) this.warn('⏹ прокачка остановлена пользователем');
            return true;
        });
    }

    /** Один шаг крафта/надевания для героя (без миссий). */
    async craftAndEquip(heroId) {
        if (!this.requireGame()) return false;
        var id = heroId != null ? Number(heroId) : (this.lastHero != null ? this.lastHero : null);
        if (id == null) {
            var list = this._heroes();
            if (!list.length) {
                this.warn('⛔ герои не найдены');
                return false;
            }
            id = list[0].id;
        }
        this.lastHero = id;
        return this.guard('крафт и надевание', async () => {
            var done = 0;
            while (!this.stopped && await this._craftAndEquip(id)) {
                done++;
                if (done >= 30) break;
            }
            if (done) this.success('🛠 шагов крафта/надевания: ' + done);
            else this.info('крафтить и надевать нечего');
            this.lastRun = Date.now();
            return done > 0;
        });
    }

    /** Подробный отчёт по одному герою: нехватки и миссии. */
    analyzeHero(heroId) {
        if (!this.requireGame()) return false;
        var id = heroId != null ? Number(heroId) : (this.lastHero != null ? this.lastHero : null);
        if (id == null) {
            var list = this._heroes();
            if (!list.length) {
                this.warn('⛔ герои не найдены');
                return false;
            }
            id = list[0].id;
        }
        var analysis = this._analysis(id);
        if (analysis.error) {
            this.error('⛔ ' + analysis.error);
            return false;
        }
        var ctx = analysis.ctx;
        var stamina = this.common.callGet(this._player(), 'get_stamina');
        this.action('⚔️ ФАРМ-ОТЧЁТ: ' + ctx.heroName + ' (ID: ' + ctx.heroId + ') | энергия: ' + stamina);
        if (analysis.ready) {
            this.success('✅ нехватки нет');
            return { heroId: ctx.heroId, ready: true, missing: [] };
        }
        var self = this;
        analysis.missing.forEach(function (item) {
            self.log('\n🔸 ' + item.name + ' (ID: ' + item.id + ') | целых: ' + item.whole +
                ' | нужно фрагментов: ' + item.need + ' | есть: ' + item.have +
                ' | НЕ ХВАТАЕТ: ' + item.miss, 'warn');
            var rows = analysis.ranked[item.id] || [];
            if (!rows.length) {
                self.log('   ⛔ миссии не найдены');
                return;
            }
            var best = false;
            rows.forEach(function (row) {
                var star = '';
                if (!best && row.usable) { star = '⭐ '; best = true; }
                var tries = row.elite
                    ? ('💀 ЭЛИТА попытки ' + (row.tries ? row.tries.cur + '/' + row.tries.max : '?') +
                       (row.tries && row.tries.cur < 1 ? ' ⛔исчерпаны' : ''))
                    : 'обычная';
                self.log('      ' + star + (row.enabled ? '✅' : '🔒') + ' ' + tries + ' | ' +
                    row.world + ' | ' + row.name + ' (ID: ' + row.id + ') | выход ' + row.yield +
                    '/проход | энергия ' + row.energy + ' | ' + row.eff.toFixed(3), 'debug');
            });
        });
        return { heroId: ctx.heroId, ready: false, missing: analysis.missing.length };
    }

    /* ======================= ОТЧЁТ В КОНСОЛЬ ======================= */
    /* Единственное место, где пишем в console напрямую: таблицы нужны
       именно в консоли браузера. В лог ядра уходит только итоговая строка. */

    _rpByClass(host, frag) {
        var out = null;
        if (!host || typeof host !== 'object') return out;
        var self = this;
        Object.keys(host).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = host[k]; } catch (e) { return; }
            if (v && typeof v === 'object' && (self.common.classOf(v) || '').indexOf(frag) !== -1) out = v;
        });
        return out;
    }

    _rpArray(host, minLen) {
        var out = null;
        if (!host || typeof host !== 'object') return out;
        Object.keys(host).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = host[k]; } catch (e) { return; }
            if (Array.isArray(v) && v.length >= (minLen || 1)) out = v;
        });
        return out;
    }

    _rpIdent(obj) {
        if (!obj || typeof obj !== 'object') return null;
        var direct = this.common.callGet(obj, 'get_ident');
        if (typeof direct === 'string' && direct) return direct;
        var out = null, self = this;
        Object.keys(obj).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = obj[k]; } catch (e) { return; }
            if (!v || typeof v !== 'object') return;
            var s = self.common.callGet(v, 'get_ident');
            if (typeof s === 'string' && s) out = s;
        });
        return out;
    }

    _rpFrame(obj) {
        var id = this._rpIdent(obj);
        if (id == null) return '—';
        id = String(id);
        var i = 0;
        while (i < id.length && (id.charAt(i) < '0' || id.charAt(i) > '9')) i++;
        var base = id.slice(0, i), n = parseInt(id.slice(i), 10);
        if (!isFinite(n) || n <= 0) return base;
        var plus = '';
        for (var k = 0; k < n; k++) plus += '+';
        return base + plus;
    }

    _rpFrameRank(frame) {
        var base = String(frame || '').split('+')[0];
        return REPORT_FRAME_RANK.hasOwnProperty(base) ? REPORT_FRAME_RANK[base] : -1;
    }

    _rpStars(entry) {
        var obj = this._rpByClass(this.common.callGet(entry, 'get_star'), 'EvolutionStar');
        var id = obj ? this.common.callGet(obj, 'get_id') : null;
        return typeof id === 'number' ? id : null;
    }

    _rpLevel(entry) {
        var lv = this.common.callGet(entry, 'get_level');
        return lv && typeof lv.level === 'number' ? lv.level : null;
    }

    _rpRole(entry) {
        var desc = this.common.callGet(entry, 'get_hero') || this.common.callGet(entry, 'get_pet');
        var role = desc ? this.common.callGet(desc, 'get_role') : null;
        if (!role) return '—';
        var list = this.common.unwrapArray(this.common.callGet(role, 'get_localizedExtendedRoleList'));
        if (!Array.isArray(list) || !list.length) {
            return this.common.callGet(role, 'get_localizedPrimaryRole') || '—';
        }
        var names = list.map(String);
        return names.length > 1 ? names[0] + ' (' + names.slice(1).join(', ') + ')' : names[0];
    }

    /** Выкачанные узлы вознесения: только ранги не выше текущего. */
    _rpAscensions(entry) {
        var asc = this._rpByClass(entry, 'PlayerHeroAscensions');
        if (!asc) return 0;
        var self = this, cur = null, map = null;
        Object.keys(asc).forEach(function (k) {
            if (k.indexOf('__') === 0) return;
            var v; try { v = asc[k]; } catch (e) { return; }
            if (!v || typeof v !== 'object') return;
            var cls = self.common.classOf(v) || '';
            if (cur === null && cls.indexOf('IntProperty') !== -1) cur = self.common.pv(v);
            if (!map && typeof v.keys === 'function' && typeof v.get === 'function') map = v;
        });
        if (!map || typeof cur !== 'number') return 0;
        var total = 0;
        this.common.mapKeys(map).forEach(function (id) {
            if (typeof id !== 'number' || id > cur) return;
            var rank = self.common.mapGet(map, id);
            if (!rank || (self.common.classOf(rank) || '').indexOf('AscensionRank') === -1) return;
            var nodes = self._rpArray(rank, 1);
            if (!nodes) return;
            nodes.forEach(function (n) {
                if (!n || typeof n !== 'object') return;
                Object.keys(n).forEach(function (k2) {
                    if (k2.indexOf('__') === 0) return;
                    var p; try { p = n[k2]; } catch (e) { return; }
                    if (p && typeof p === 'object' &&
                        (self.common.classOf(p) || '').indexOf('BooleanProperty') !== -1 &&
                        self.common.pv(p) === true) total++;
                });
            });
        });
        return total;
    }

    _rpHeroRow(h, inv) {
        var self = this, common = this.common, e = h.entry;
        var eq = common.callGet(e, 'get_equipment');
        var states = null;
        Object.keys(eq || {}).forEach(function (k) {
            if (states || k.indexOf('__') === 0) return;
            var v; try { v = eq[k]; } catch (x) { return; }
            if (Array.isArray(v) && v.length === 6 &&
                v.every(function (x) { return typeof x === 'number'; })) states = v;
        });

        var sarr = this._rpArray(common.callGet(e, 'get_skillData'), 1);
        var skills = (sarr || []).map(function (s) { return common.callGet(s, 'get_level'); }).join('/');

        var runes = this._rpByClass(e, 'PlayerHeroRunes');
        var rstats = null, types = null;
        Object.keys(runes || {}).forEach(function (k) {
            if (k.indexOf('__') === 0) return;
            var v; try { v = runes[k]; } catch (x) { return; }
            if (Array.isArray(v) && v.length &&
                (common.classOf(v[0]) || '').indexOf('RuneTypeDescription') !== -1) types = v;
            else if (v && typeof v === 'object' && common.classOf(v) === 'battle.BattleStats') rstats = v;
        });
        var glyphs = (types && rstats) ? types.map(function (t) {
            var arr = self._rpArray(t, 40);
            var val = rstats[common.callGet(t, 'get_stat')];
            var lvl = (arr && typeof val === 'number') ? arr.indexOf(val) : -1;
            return lvl >= 0 ? lvl : 0;
        }).join('/') : '';

        var arts = this._rpByClass(e, 'PlayerHeroArtifacts');
        var alist = arts ? common.callGet(arts, 'get_list') : null;
        var artifacts = (alist || []).map(function (a) { return common.callGet(a, 'get_level'); }).join('/');

        var bs = common.callGet(e, 'get_battleStats');
        var row = {
            'Имя': h.name,
            'Мощь': h.power,
            'Ур': this._rpLevel(e),
            'Зв': this._rpStars(e),
            'Камни душ': this._rpHeroSoul(e, inv),
            'Роль': this._rpRole(e),
            'Рамка': this._rpFrame(common.callGet(eq, 'get_color')),
            'Вещи': states ? states.filter(function (s) { return s !== -1; }).length : 0,
            'Умения': skills,
            'Символы': glyphs,
            'Дар': common.callGet(e, 'get_titanGiftLevel'),
            'Артефакты': artifacts,
            'Вознесение': this._rpAscensions(e)
        };
        REPORT_STATS.forEach(function (p) {
            var v = bs ? bs[p[1]] : null;
            row[p[0]] = typeof v === 'number' ? Math.round(v) : null;
        });
        return row;
    }

    /** Порог камней душ до следующей звезды (пара накопительное/за-звезду). */
    _rpNextStarNeed(entry, stars) {
        var common = this.common, self = this;
        var starData = common.callGet(entry, 'get_star');
        var starObj = this._rpByClass(starData, 'EvolutionStar');
        if (!starData || !starObj || typeof stars !== 'number') return null;
        var nextData = null;
        Object.keys(starData).forEach(function (k) {
            if (nextData || k.indexOf('__') === 0) return;
            var v; try { v = starData[k]; } catch (x) { return; }
            if (!v || common.classOf(v) !== common.classOf(starData)) return;
            if (common.callGet(self._rpByClass(v, 'EvolutionStar'), 'get_id') === stars + 1) nextData = v;
        });
        if (!nextData) return null;
        var nStar = this._rpByClass(nextData, 'EvolutionStar'), cur = {}, nxt = {};
        Object.keys(starObj).forEach(function (k) {
            if (k.indexOf('__') !== 0 && typeof starObj[k] === 'number') cur[k] = starObj[k];
        });
        Object.keys(nStar || {}).forEach(function (k) {
            if (k.indexOf('__') !== 0 && typeof nStar[k] === 'number') nxt[k] = nStar[k];
        });
        var need = null;
        Object.keys(nxt).forEach(function (a) {
            Object.keys(nxt).forEach(function (b) {
                if (a === b || need !== null) return;
                if (typeof cur[a] === 'number' && nxt[a] - cur[a] === nxt[b]) need = nxt[b];
            });
        });
        return need;
    }

    /** Камни душ героя: есть/порог; на 6★ — прочерк. */
    _rpHeroSoul(entry, inv) {
        var stars = this._rpStars(entry);
        if (stars === 6) return '—';
        var desc = this.common.callGet(entry, 'get_hero');
        var soul = null;
        if (inv && desc) {
            var c = this.common.inventoryCounters(inv, desc);
            if (c && c.frag) { try { soul = inv[c.frag](desc); } catch (x) { soul = null; } }
        }
        var need = this._rpNextStarNeed(entry, stars);
        return (soul == null ? '?' : soul) + '/' + (need == null ? '?' : need);
    }

    _rpPetRow(pet, inv) {
        var self = this, common = this.common;
        var desc = common.callGet(pet, 'get_pet');
        var starData = common.callGet(pet, 'get_star');
        var starObj = this._rpByClass(starData, 'EvolutionStar');
        var stars = common.callGet(starObj, 'get_id');
        var color = common.callGet(pet, 'get_color');
        var enc = this._rpByClass(pet, 'PlayerPetEnchantment');

        var cf = null, items = null;
        Object.keys(enc || {}).forEach(function (k) {
            if (k.indexOf('__') === 0) return;
            var v; try { v = enc[k]; } catch (x) { return; }
            if (Array.isArray(v) && v.length === 6 && typeof v[0] === 'number') cf = v;
        });
        Object.keys(color || {}).forEach(function (k) {
            if (k.indexOf('__') === 0) return;
            var v; try { v = color[k]; } catch (x) { return; }
            if (Array.isArray(v) && v.length === 6 && v[0] && typeof v[0] === 'object') items = v;
        });
        var equipped = 0, maxed = 0;
        if (cf && items) cf.forEach(function (v, i) {
            var mx = common.callGet(items[i], 'get_maxLevel');
            if (typeof v === 'number' && v >= 0) equipped++;
            if (typeof v === 'number' && typeof mx === 'number' && v >= mx) maxed++;
        });

        var soul = null;
        if (inv && desc) {
            var c = common.inventoryCounters(inv, desc);
            if (c && c.frag) { try { soul = inv[c.frag](desc); } catch (x) { soul = null; } }
        }

        var nextData = null;
        Object.keys(starData || {}).forEach(function (k) {
            if (nextData || k.indexOf('__') === 0) return;
            var v; try { v = starData[k]; } catch (x) { return; }
            if (!v || common.classOf(v) !== common.classOf(starData)) return;
            if (common.callGet(self._rpByClass(v, 'EvolutionStar'), 'get_id') === stars + 1) nextData = v;
        });
        var need = null;
        if (nextData && starObj) {
            var nStar = this._rpByClass(nextData, 'EvolutionStar'), cur = {}, nxt = {};
            Object.keys(starObj).forEach(function (k) {
                if (k.indexOf('__') !== 0 && typeof starObj[k] === 'number') cur[k] = starObj[k];
            });
            Object.keys(nStar || {}).forEach(function (k) {
                if (k.indexOf('__') !== 0 && typeof nStar[k] === 'number') nxt[k] = nStar[k];
            });
            Object.keys(nxt).forEach(function (a) {
                Object.keys(nxt).forEach(function (b) {
                    if (a === b || need !== null) return;
                    if (typeof cur[a] === 'number' && nxt[a] - cur[a] === nxt[b]) need = nxt[b];
                });
            });
        }

        return {
            'Имя': common.callGet(pet, 'get_name'),
            'Мощь': common.pv(this._rpByClass(pet, 'IntPropertyWriteable')),
            'Ур': this._rpLevel(pet),
            'Рамка': this._rpFrame(color),
            'Зв': stars,
            'Камни душ': (soul == null ? '?' : soul) + '/' + (need == null ? 'макс' : need),
            'Снаряжение': equipped + '/' + maxed
        };
    }

    _rpPrint(rows, col, desc) {
        var out = rows.slice();
        out.sort(function (a, b) {
            var x = a[col], y = b[col];
            if (typeof x === 'number' && typeof y === 'number') return desc ? y - x : x - y;
            x = String(x); y = String(y);
            return desc ? (x < y ? 1 : x > y ? -1 : 0) : (x > y ? 1 : x < y ? -1 : 0);
        });
        console.table(out);
        console.log(out);
        return out;
    }

    /** Сведения по героям 4★+ и питомцам от синей рамки — в консоль браузера. */
    report() {
        if (!this.requireGame()) return false;
        var self = this, common = this.common;

        var inv = common.findObjectByClass(CLS.inventory, common.player(), 4);
        var heroes = this._heroes()
            .map(function (h) { return self._rpHeroRow(h, inv); })
            .filter(function (r) { return typeof r['Зв'] === 'number' && r['Зв'] >= 4; });


        var pd = common.findInstance('game.model.user.hero.PlayerPetData', 8);
        var pets = [];
        Object.keys(pd || {}).forEach(function (k) {
            if (k.indexOf('__') === 0) return;
            var v; try { v = pd[k]; } catch (x) { return; }
            if (!v || typeof v !== 'object' || typeof v.keys !== 'function') return;
            common.mapKeys(v).forEach(function (id) {
                var e = common.mapGet(v, id);
                if (common.classOf(e) === 'game.model.user.hero.PlayerPetEntry') pets.push(e);
            });
        });
        var petRows = pets
            .map(function (p) { return self._rpPetRow(p, inv); })
            .filter(function (r) { return self._rpFrameRank(r['Рамка']) >= 2; });

        this._rpPrint(heroes, 'Мощь', true);
        this._rpPrint(petRows, 'Мощь', true);

        global.HWUI_REPORT = {
            heroes: heroes,
            pets: petRows,
            sort: function (table, col, desc) {
                return self._rpPrint(table === 'pets' ? petRows : heroes, col || 'Мощь', desc !== false);
            }
        };

        this.success('Сведения выведены в консоль');
        return { heroes: heroes.length, pets: petRows.length };
    }

    _msg(e) {
        return (e && e.message) ? e.message : String(e);
    }
}

HWUI.define(HeroesModule);

})(typeof window !== 'undefined' ? window : globalThis);