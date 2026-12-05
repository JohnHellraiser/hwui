/* =====================================================================
 * HWUI 2.0 — modules/rewards.js  (этап 2)
 * Награды: квесты, престиж, сезоны, лента боевого пропуска, почта,
 * подарки клану, ежедневная награда, распродажа обликов, дар Валькирии.
 *
 * Правила переноса:
 *   • ни одного обфусцированного имени в коде — только clsRef()/callGet()
 *     по человеческим именам и семантическим геттерам;
 *   • ни одного console.log — только this.log()/info()/... с префиксом модуля;
 *   • остановка через ядро: все паузы — this.wait(), все циклы проверяют
 *     this.stopped и прекращают работу;
 *   • повторная отправка одного и того же объекта в рамках сессии
 *     блокируется замком (сервер не принимает дубли).
 * ===================================================================== */
(function (global) {
'use strict';

var UND = String.fromCharCode(95, 95);

var COM_WAIT = 500; 

class RewardsModule extends HwuiModuleBase {
    static id = 'rewards';
    static title = 'Награды';
    /* Первый шаг общего фарма: награды не зависят от боёв. */
    static farmOrder = 10;

    constructor(core) {
        super(core);
        /* Замки сессии: что уже отправляли, чтобы не спамить сервер. */
        this._sent = { quests: {}, prestige: {}, offers: {} };
        this._entryKeys = { seasonSlotIds: null, bpProgress: null, bpLevels: null, bpFreeFarmed: null, bpPaidFarmed: null };
        this._bpBest = { key: null, value: -1 };
        this._entryKeysDone = false;
        this._storage = null;
        this._chainsKey = null;
        this._endTimeKey = null;
        this._prestigeSendName = undefined;
        this._prestigeKeysCache = undefined;
        /* Флаги-выключатели (совместимость со старым userscript). */
        this.flags = {
            prestigeSend: global.HWUI_PRESTIGE_SEND !== false,
            dailyBonusSend: global.HWUI_DAILY_SEND !== false
        };
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Сбор наград: квесты, престиж, сезоны, боевой пропуск, почта, ' +
                'подарки клану, ежедневная награда, распродажа обликов, дар Валькирии.',
            actions: [
                { label: 'Собрать всё', action: 'collectAll' },
                { label: 'Квесты', action: 'collectQuests' },
                { label: 'Престиж', action: 'collectPrestige' },
                { label: 'Сезоны', action: 'collectSeasons' },
                { label: 'Боевой пропуск', action: 'collectBattlePass' },
                { label: 'Почта', action: 'collectMail' },
                { label: 'Подарки клану', action: 'sendClanGifts' },
                { label: 'Ежедневная награда', action: 'collectDailyBonus' },
                { label: 'Распродажа обликов', action: 'collectDailyGift' },
                { label: 'Дар Валькирии', action: 'collectValkyrie' },
                { label: 'Артемиум', action: 'collectArtemium' },
                { label: 'Отчёт', action: 'report' }
            ]
        };
    }

    status() {
        var out = {};
        try { out.квесты = this._questClaimable().length; } catch (e) { out.квесты = '—'; }
        try { out.престиж = this._prestigeUnfarmed().length; } catch (e) { out.престиж = '—'; }
        try { out.сезоны = this._seasonsClaimable().length; } catch (e) { out.сезоны = '—'; }
        try { out.бп = this._bpFarmable().length; } catch (e) { out.бп = '—'; }
        try { out.почта = this._mailClaimable().length; } catch (e) { out.почта = '—'; }
        try { var c = this._clanState(); out.клан = c ? c.friendsCount : '—'; } catch (e) { out.клан = '—'; }
        try { out.ежедневка = this._dailyBonusCollectable() ? 'да' : 'нет'; } catch (e) { out.ежедневка = '—'; }
        try { out.валькирия = this._valkyrieCanFarm() ? 'да' : 'нет'; } catch (e) { out.валькирия = '—'; }
        try { var a = this._artemiumState(); out.артемиум = a ? (a.available ? 'да' : 'нет') : '—'; } catch (e) { out.артемиум = '—'; }
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Собрать награды', 'collectAll', P.PRIMARY, {
                icon: '🎁', hint: 'весь цикл наград по порядку'
            }),
            this.submenu('Награды', [
                this.button('Квесты', 'collectQuests', P.SECONDARY, { icon: '📜' }),
                this.button('Престиж', 'collectPrestige', P.SECONDARY + 1, {
                    icon: '⭐', hint: 'уровни, до которых дорос личный вклад'
                }),
                this.button('Сезоны', 'collectSeasons', P.SECONDARY + 2, { icon: '🗓' }),
                this.button('Боевой пропуск', 'collectBattlePass', P.SECONDARY + 3, { icon: '🎖' }),
                this.button('Почта', 'collectMail', P.SECONDARY + 4, { icon: '✉️' }),
                this.button('Подарки клану', 'sendClanGifts', P.SECONDARY + 5, { icon: '🤝' }),
                this.button('Ежедневная награда', 'collectDailyBonus', P.SECONDARY + 6, { icon: '📅' }),
                this.button('Распродажа обликов', 'collectDailyGift', P.SECONDARY + 7, { icon: '🛍' }),
                this.button('Дар Валькирии', 'collectValkyrie', P.SECONDARY + 8, { icon: '🪽' }),
                this.button('Артемиум', 'collectArtemium', P.SECONDARY + 9, { icon: '🌙' }),
                this.button('Отчёт по наградам', 'report', P.SECONDARY + 10, { icon: '📊', readonly: true })
            ], P.PRIMARY + 1)
        ];
    }

    /* ============================ ОБЩИЙ ЦИКЛ ======================== */

    /** Полный цикл наград; вызывается из ядра как шаг farmAll. */
    async farmAll() {
        return this.collectAll();
    }

    async collectAll() {
        var steps = [
            ['квесты', () => this.collectQuests()],
            /* Престиж включён после пробы №6: лимит берётся из условия самой
               игры (требование уровня <= личный вклад), а не из номера уровня. */
            ['престиж', () => this.collectPrestige()],
            ['сезоны', () => this.collectSeasons()],
            ['боевой пропуск', () => this.collectBattlePass()],
            ['ежедневная награда', () => this.collectDailyBonus()],
            ['артемиум', () => this.collectArtemium()],
            ['распродажа обликов', () => this.collectDailyGift()],
            ['дар Валькирии', () => this.collectValkyrie()],
            ['почта', () => this.collectMail()],
            ['подарки клану', () => this.sendClanGifts()],
            ['квесты (контроль)', () => this.collectQuests()]
        ];
        var done = 0;
        var failed = 0;
        this.action('=== 🎁 НАГРАДЫ: старт цикла ===');

        for (var i = 0; i < steps.length; i++) {
            if (this.stopped) {
                this.warn('⏹ остановлено перед шагом «' + steps[i][0] + '»');
                break;
            }
            this.debug('━━ ' + steps[i][0] + ' ━━');
            try {
                var ok = await steps[i][1]();
                if (ok === false) failed++;
                else done++;
            } catch (e) {
                failed++;
                this.error('⛔ ' + steps[i][0] + ': ' + (e && e.message ? e.message : e));
            }
        }

        if (this.stopped) {
            this.warn('⏹ цикл наград прерван: выполнено ' + done + ' из ' + steps.length);
            return false;
        }
        this.success('🏁 награды: выполнено ' + done + ' из ' + steps.length +
            (failed ? ', с замечаниями: ' + failed : ''));
        return true;
    }

    /* ============================== КВЕСТЫ =========================== */

    _questData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.model.user.quest.PlayerQuestData', player, 4);
    }

    _hasQuestGetters(entry) {
        if (!entry || typeof entry !== 'object') return false;
        var hasState = false, hasDesc = false;
        var proto = Object.getPrototypeOf(entry);
        while (proto) {
            var props = proto[UND + 'properties' + UND];
            if (props) {
                for (var key in props) {
                    if (props[key] === 'get_state') hasState = true;
                    if (props[key] === 'get_desc') hasDesc = true;
                }
            }
            proto = Object.getPrototypeOf(proto);
        }
        return hasState && hasDesc;
    }

    /** Словарь квестов: id -> объект квеста. */
    _questDict() {
        var data = this._questData();
        if (!data) return null;
        var keys = Object.getOwnPropertyNames(data);
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key.indexOf(UND + UND) === 0) continue;
            var value;
            try { value = data[key]; } catch (e) { continue; }
            if (!value || typeof value !== 'object') continue;
            var ids = this.common.mapKeys(value);
            if (!ids.length) continue;
            if (!this._hasQuestGetters(this.common.mapGet(value, ids[0]))) continue;
            var dict = {};
            for (var j = 0; j < ids.length; j++) dict[ids[j]] = this.common.mapGet(value, ids[j]);
            return dict;
        }
        return null;
    }

    _questById(id) {
        var dict = this._questDict();
        return dict ? dict[id] : null;
    }

    _questStateObj(quest) {
        return quest ? this.common.callGet(quest, 'get_state') : null;
    }

    _questState(quest) {
        var stateObj = this._questStateObj(quest);
        if (!stateObj) return null;
        var value = this.common.callGet(stateObj, 'get_state');
        if (value && typeof value === 'object') {
            var map = this.common.semMap(value);
            if (map && map.get_state && typeof value[map.get_state] === 'function') return value[map.get_state]();
        }
        return typeof value === 'number' ? value : null;
    }

    _questProgress(quest) {
        var stateObj = this._questStateObj(quest);
        return stateObj ? this.common.callGet(stateObj, 'get_progress') : null;
    }

    _questChainId(quest) {
        var desc = this.common.callGet(quest, 'get_desc');
        return desc ? this.common.pv(this.common.callGet(desc, 'get_chain')) : null;
    }

    _questChainOrder(quest) {
        var desc = this.common.callGet(quest, 'get_desc');
        return desc ? this.common.pv(this.common.callGet(desc, 'get_chainOrder')) : null;
    }

    /** Квест ждёт более ранний квест той же цепочки. */
    _questChainBlocked(quest) {
        var chain = this._questChainId(quest);
        if (chain == null) return false;
        var order = this._questChainOrder(quest);
        if (typeof order !== 'number') return false;
        var dict = this._questDict();
        if (!dict) return false;
        for (var id in dict) {
            var other = dict[id];
            if (other === quest || this._questChainId(other) !== chain) continue;
            if (!(this._questState(other) === 2 && this.common.callGet(other, 'get_canFarm') === true)) continue;
            var otherOrder = this._questChainOrder(other);
            if (typeof otherOrder === 'number' && otherOrder < order) return true;
        }
        return false;
    }

    _questId(quest) {
        if (!quest) return null;
        var value = this.common.pv(this.common.callGet(quest, 'get_id'));
        if (typeof value === 'number') return value;
        var desc = this.common.callGet(quest, 'get_desc');
        var fromDesc = this.common.pv(this.common.callGet(desc, 'get_id'));
        return typeof fromDesc === 'number' ? fromDesc : null;
    }

    _questText(quest) {
        if (!quest) return '?';
        var desc = this.common.callGet(quest, 'get_desc');
        var text = this.common.callGet(desc, 'get_localeTaskDescription');
        if (typeof text === 'string' && text.length > 0) return text.slice(0, 70);
        return this.common.callGet(desc, 'get_name') || '?';
    }

    _questAll() {
        var dict = this._questDict();
        if (!dict) return [];
        var out = [];
        for (var id in dict) {
            if (this._hasQuestGetters(dict[id])) out.push(dict[id]);
        }
        return out;
    }

    _questCanFarm(quest) {
        return quest ? this.common.callGet(quest, 'get_canFarm') === true : false;
    }

    _questClaimable() {
        return this._questAll().filter(function (quest) {
            if (this._questState(quest) !== 2 || !this._questCanFarm(quest)) return false;
            var descClass = this.common.classOf(this.common.callGet(quest, 'get_desc')) || '';
            return descClass.indexOf('BattlePass') === -1;
        }, this);
    }

    _questFarmMethod() {
        var Ctor = this.common.clsRef('game.command.rpc.quest.CommandQuestFarm');
        return this.common.findMethodUsingCtor(this.common.questCL, Ctor);
    }

    async _farmQuest(quest) {
        var id = this._questId(quest);
        if (this._sent.quests[id]) {
            this.warn('⛔ квест ' + id + ' уже отправлен в этой сессии — пропуск');
            return false;
        }
        var state = this._questState(quest);
        if (state !== 2) {
            this.warn('⛔ квест ' + id + ': состояние ' + state + ', отправка не требуется');
            return false;
        }
        var host = this.common.questCL;
        var method = this._questFarmMethod();
        if (!host || !method || typeof host[method] !== 'function') {
            this.error('квест ' + id + ': в списке команд нет метода сбора');
            return false;
        }
        this._sent.quests[id] = true;
        var beforeProgress = this._questProgress(quest);
        var beforeId = this.common.pv(this.common.callGet(quest, 'get_id'));
        try {
            host[method](quest, true);
        } catch (e) {
            this.error('квест ' + id + ': ' + e.message);
            return false;
        }
        await this.wait(COM_WAIT);
        var fresh = this._questById(id);
        if (!fresh) return true;
        var ok = this._questState(fresh) === 3 ||
            this.common.pv(this.common.callGet(fresh, 'get_id')) !== beforeId ||
            this._questProgress(fresh) !== beforeProgress;
        if (!ok) this.warn('⚠ квест ' + id + ' не изменился после отправки (сервер не принял)');
        return ok;
    }

    async collectQuests() {
        return this.guard('квесты', async () => {
            var list = this._questClaimable();
            if (!list.length) {
                this.debug('квесты: нечего собирать');
                return true;
            }
            this.action('=== 📜 КВЕСТЫ: ' + list.length + ' к сбору ===');
            var collected = 0;
            for (var i = 0; i < list.length; i++) {
                if (this.stopped) { this.warn('⏹ квесты: остановлено на ' + (i + 1) + '/' + list.length); break; }
                this.info('[' + (i + 1) + '/' + list.length + '] ' + this._questText(list[i]));
                if (await this._farmQuest(list[i])) collected++;
                if (i < list.length - 1) await this.wait(COM_WAIT);
            }
            this.success('квесты: собрано ' + collected + ' из ' + list.length);
            return true;
        });
    }

    /* ============================= ПРЕСТИЖ =========================== */

    _clanData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.model.user.clan.PlayerClanData', player, 4);
    }

    _prestigeData() {
        var clanData = this._clanData();
        if (!clanData) return null;
        return this.common.findObjectByClass('game.mechanics.prestige.model.PlayerPrestigeData', clanData, 4);
    }

    /** Имя метода списка команд по RPC-значению (кэшируется только успех). */
    _prestigeRpcMethod(rpc) {
        if (!this._prestigeRpcCache) this._prestigeRpcCache = {};
        if (this._prestigeRpcCache[rpc]) return this._prestigeRpcCache[rpc];
        var host = this.common.prestigeCL;
        var name = host ? this.common.methodUsingRpc(host, rpc) : null;
        if (name) this._prestigeRpcCache[rpc] = name;
        return name;
    }

    /** Сбор одного уровня: ищем по RPC, а не по арности — рядом есть
     *  другие двухаргументные методы (GetRecipientsExtended). */
    _prestigeMethod() {
        return this._prestigeRpcMethod('clan_prestigeFarmReward');
    }

    /** Читает идентификатор (имя поля/метода) начиная с позиции pos. */
    _prestigeReadIdent(src, pos) {
        if (pos >= src.length) return null;
        var ch = src.charAt(pos);
        if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
              ch === '_' || ch === '$')) return null;
        var end = pos + 1;
        while (end < src.length) {
            var c = src.charAt(end);
            if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                  (c >= '0' && c <= '9') || c === '_' || c === '$')) break;
            end++;
        }
        return { name: src.slice(pos, end), end: end };
    }

    /** Парсит исходник get_hasUnfarmedLevels без regex'а.
     *  Возвращает { farmed, capClan, personal, desc, levelById, requirement } или null. */
    _prestigeParseGate(source) {
        var self = this;
        var out = { farmed: null, capClan: null, personal: null,
                    desc: null, levelById: null, requirement: null };

        function isIdent(c) {
            return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                   (c >= '0' && c <= '9') || c === '_' || c === '$';
        }

        /* farmed: первое "c=this.NAME;" в инициализации цикла. */
        var farmedAt = source.indexOf('c=this.');
        if (farmedAt !== -1) {
            var ident = self._prestigeReadIdent(source, farmedAt + 7);
            if (ident) out.farmed = ident.name;
        }

        /* capClan: идентификатор НЕПОСРЕДСТВЕННО перед "()+1;" (this.WKh()+1;). */
        var capAt = source.indexOf('()+1;');
        if (capAt !== -1) {
            var start = capAt;
            while (start > 0 && isIdent(source.charAt(start - 1))) start--;
            if (start >= 5 && start < capAt && source.slice(start - 5, start) === 'this.') {
                out.capClan = source.slice(start, capAt);
            }
        }

        /* personal: правая часть сравнения "<=this.NAME.O()" (IntProperty). */
        var le = source.indexOf('<=this.');
        if (le !== -1) {
            var pi = self._prestigeReadIdent(source, le + 7);
            if (pi && source.slice(pi.end, pi.end + 4) === '.O()') out.personal = pi.name;
        }

        /* desc + levelById + requirement: "this.XXX().YYY(e).ZZZ". */
        var idx = 0;
        while ((idx = source.indexOf('this.', idx)) !== -1) {
            idx += 5;
            var i1 = self._prestigeReadIdent(source, idx);
            if (!i1) { idx++; continue; }
            idx = i1.end;
            if (source.charAt(idx) !== '(') continue;
            var cp1 = source.indexOf(')', idx);
            if (cp1 === -1 || source.charAt(cp1 + 1) !== '.') continue;
            var i2 = self._prestigeReadIdent(source, cp1 + 2);
            if (!i2 || source.charAt(i2.end) !== '(') continue;
            var cp2 = source.indexOf(')', i2.end);
            if (cp2 === -1 || source.charAt(cp2 + 1) !== '.') continue;
            var i3 = self._prestigeReadIdent(source, cp2 + 2);
            if (!i3) continue;
            out.desc = i1.name;
            out.levelById = i2.name;
            out.requirement = i3.name;
            break;
        }

        var ok = out.farmed && out.capClan && out.personal &&
                 out.desc && out.levelById && out.requirement;
        return ok ? out : null;
    }


    /** Уже собранные уровни престижа.
     *  Берём числовой массив, упомянутый в исходнике get_hasUnfarmedLevels,
     *  первым по позиции (основная лента), а не посторонний ($tb). */
    _prestigeFarmed() {
        var data = this._prestigeData();
        if (!data) return [];
        var key = this.common.semMap(data)['get_hasUnfarmedLevels'];
        if (!key) return [];
        var source = '';
        try { source = data[key].toString(); } catch (e) { return []; }
        var keys = Object.keys(data).filter(function (name) {
            if (name.indexOf(UND + UND) === 0) return false;
            if (!Array.isArray(data[name])) return false;
            if (!data[name].every(function (x) { return typeof x === 'number'; })) return false;
            /* только массивы, реально упомянутые в исходнике геттера:
               посторонние давали indexOf = -1 и лезли первыми при сортировке */
            return source.indexOf('.' + name) !== -1;
        });
        keys.sort(function (a, b) { return source.indexOf('.' + a) - source.indexOf('.' + b); });
        return keys.length ? data[keys[0]] : [];
    }

    /** Пороги престижа выводятся из данных, без разбора исходников.
     *  Строка уровня содержит: читаемое поле level, константу, счётчик id
     *  и два монотонных порога — клановый (крупный) и личный (мелкий).
     *  Кэшируется только успех; неудача повторяется не чаще раза в 2 с. */
    _prestigeKeys() {
        if (this._prestigeKeysCache) return this._prestigeKeysCache;
        var now = Date.now();
        if (this._prestigeKeysAt && now - this._prestigeKeysAt < 2000) return null;
        this._prestigeKeysAt = now;

        var data = this._prestigeData();
        if (!data) return null;
        var common = this.common;

        /* описание уровней */
        var desc = null;
        Object.keys(data).forEach(function (k) {
            if (desc || k.indexOf(UND + UND) === 0) return;
            var v; try { v = data[k]; } catch (e) { return; }
            if (v && typeof v === 'object' &&
                (common.classOf(v) || '').indexOf('PrestigeDescription') !== -1) desc = v;
        });
        if (!desc) {
            var sm = common.semMap(data);
            Object.keys(sm).forEach(function (s) {
                if (desc) return;
                var v; try { v = data[sm[s]](); } catch (e) { return; }
                if (v && typeof v === 'object' &&
                    (common.classOf(v) || '').indexOf('PrestigeDescription') !== -1) desc = v;
            });
        }
        if (!desc) return null;

        /* метод строки по номеру уровня: возвращает объект с полем level */
        var byLevel = null, proto = Object.getPrototypeOf(desc);
        while (proto && proto !== Object.prototype && !byLevel) {
            Object.keys(proto).forEach(function (name) {
                if (byLevel || typeof proto[name] !== 'function' || proto[name].length !== 1) return;
                var src = ''; try { src = proto[name].toString(); } catch (e) { return; }
                if (src.length > 400 || src.indexOf('request(') !== -1) return;
                if (common.tbName && src.indexOf('.' + common.tbName + '(') !== -1) return;
                var ok = true;
                [2, 10, 38].forEach(function (lv) {
                    if (!ok) return;
                    var row; try { row = desc[name](lv); } catch (e) { ok = false; return; }
                    if (!row || typeof row !== 'object' || row.level !== lv) ok = false;
                });
                if (ok) byLevel = name;
            });
            proto = Object.getPrototypeOf(proto);
        }
        if (!byLevel) return null;

        var last = common.callGet(desc, 'get_lastLevel');
        var maxLv = typeof last === 'number' && last > 0 && last <= 200 ? last : 100;
        var rows = [];
        for (var lv = 1; lv <= maxLv; lv++) {
            var row = null; try { row = desc[byLevel](lv); } catch (e) { row = null; }
            if (row) rows.push({ lv: lv, row: row });
        }
        if (rows.length < 3) return null;

        var series = {};
        rows.forEach(function (it) {
            Object.keys(it.row).forEach(function (k) {
                if (k.indexOf(UND + UND) === 0 || k === 'level') return;
                if (typeof it.row[k] !== 'number') return;
                if (!series[k]) series[k] = [];
                series[k].push(it.row[k]);
            });
        });
        var cand = [];
        Object.keys(series).forEach(function (k) {
            var a = series[k];
            if (a.length !== rows.length) return;
            if (a.every(function (x) { return x === a[0]; })) return;           /* константа */
            if (a.every(function (x, i) { return i === 0 || x === a[i - 1] + 1; })) return; /* счётчик */
            cand.push({ key: k, max: Math.max.apply(null, a) });
        });
        if (cand.length < 2) return null;
        cand.sort(function (a, b) { return b.max - a.max; });

        this._prestigeKeysCache = {
            rows: rows,
            clanReq: cand[0].key,
            persReq: cand[1].key
        };
        return this._prestigeKeysCache;
    }

    /** Несобранные уровни: клановый порог достигнут, личный вклад достаточен,
     *  уровня нет в списке собранного. Порядок — по возрастанию. */
    _prestigeUnfarmed() {
        var data = this._prestigeData();
        if (!data) return [];
        var keys = this._prestigeKeys();
        if (!keys) return [];
        var common = this.common;

        var vals = [];
        Object.keys(data).forEach(function (k) {
            if (k.indexOf(UND + UND) === 0) return;
            var v; try { v = data[k]; } catch (e) { return; }
            if (v && typeof v === 'object' &&
                (common.classOf(v) || '').indexOf('IntProperty') !== -1) {
                var n = common.pv(v);
                if (typeof n === 'number') vals.push(n);
            }
        });
        if (vals.length < 2) return [];
        var personal = Math.min.apply(null, vals);
        var clan = Math.max.apply(null, vals);

        var farmed = this._prestigeFarmed();
        var out = [];
        keys.rows.forEach(function (it) {
            if (it.row[keys.clanReq] > clan) return;
            if (it.row[keys.persReq] > personal) return;
            if (farmed.indexOf(it.lv) !== -1) return;
            out.push(it.lv);
        });
        return out;
    }

    /** Ожидание engine.core.Deferred: then(onResolve, onReject).
     *  Уже завершённый Deferred вызывает колбэк сразу. */
    _prestigeAwait(deferred, ms) {
        return new Promise(function (resolve) {
            if (!deferred || typeof deferred.then !== 'function') {
                resolve({ ok: false, reason: 'нет Deferred' });
                return;
            }
            var done = false;
            var timer = setTimeout(function () {
                if (done) return;
                done = true;
                resolve({ ok: false, reason: 'таймаут' });
            }, ms || 8000);
            deferred.then(function (v) {
                if (done) return;
                done = true; clearTimeout(timer);
                resolve({ ok: true, value: v });
            }, function (e) {
                if (done) return;
                done = true; clearTimeout(timer);
                resolve({ ok: false, reason: e });
            });
        });
    }

    /** Свежее состояние с сервера (тот же запрос, что шлёт окно престижа).
     *  Локальная модель отстаёт — источник истины только этот ответ. */
    async _prestigeInfo() {
        var host = this.common.prestigeCL;
        var name = this._prestigeRpcMethod('clan_prestigeGetInfo');
        if (!host || !name || typeof host[name] !== 'function' || host[name].length !== 0) return null;
        var d;
        try { d = host[name](); } catch (e) {
            this.warn('престиж: синхронизация не отправилась — ' + e.message);
            return null;
        }
        var r = await this._prestigeAwait(d, 8000);
        if (!r.ok) {
            this.warn('престиж: синхронизация не подтвердилась — ' + String(r.reason));
            return null;
        }
        return r.value && typeof r.value === 'object' ? r.value : null;
    }

    /** Уровни к сбору по свежему ответу: клановый порог достигнут,
     *  личный вклад достаточен, уровня нет в farmedPrestigeLevels. */
    _prestigeClaimable(info) {
        var keys = this._prestigeKeys();
        if (!keys || !info) return [];
        var farmed = Array.isArray(info.farmedPrestigeLevels) ? info.farmedPrestigeLevels : [];
        var clan = info.prestigeCount, pers = info.userPrestigeCount;
        if (typeof clan !== 'number' || typeof pers !== 'number') return [];
        var out = [];
        keys.rows.forEach(function (it) {
            if (it.row[keys.clanReq] > clan) return;
            if (it.row[keys.persReq] > pers) return;
            if (farmed.indexOf(it.lv) !== -1) return;
            out.push(it.lv);
        });
        return out;
    }

    async _farmPrestigeLevel(level) {
        if (this._sent.prestige[level]) {
            this.warn('⛔ уровень престижа ' + level + ' уже отправлен в этой сессии — пропуск');
            return false;
        }
        var host = this.common.prestigeCL;
        var method = this._prestigeMethod();
        if (!host || !method || typeof host[method] !== 'function') {
            this.error('престиж: метод сбора не найден');
            return false;
        }
        this._sent.prestige[level] = true;
        var d;
        try { d = host[method](level, false); } catch (e) {
            this.error('престиж ' + level + ': ' + e.message);
            return false;
        }
        /* подтверждение — ответ сервера, а не локальный массив */
        var r = await this._prestigeAwait(d, 10000);
        if (r.ok) {
            this.success('уровень престижа ' + level + ' собран');
            return true;
        }
        this.warn('уровень престижа ' + level + ': сервер отклонил — ' + String(r.reason));
        return false;
    }

    async collectPrestige() {
        return this.guard('престиж', async () => {
            if (!this.flags.prestigeSend) {
                this.warn('престиж: отправка выключена флагом HWUI_PRESTIGE_SEND=false');
                return true;
            }
            if (this._sent.prestigeAll) {
                this.warn('престиж: сбор уже отклонён в этой сессии — повтор заблокирован');
                return true;
            }

            var info = await this._prestigeInfo();
            if (!info) {
                this.warn('престиж: свежее состояние не получено — сбор пропущен');
                return false;
            }
            var list = this._prestigeClaimable(info);
            var before = Array.isArray(info.farmedPrestigeLevels) ? info.farmedPrestigeLevels.length : 0;
            if (!list.length) {
                this.debug('престиж: нечего собирать (собрано ' + before + ')');
                return true;
            }
            this.action('=== ⭐ ПРЕСТИЖ: ' + list.length + ' уровней к сбору [' + list.join(',') + '] ===');
            if (this.stopped) { this.warn('⏹ престиж: остановлено'); return false; }

            var host = this.common.prestigeCL;
            var all = this._prestigeRpcMethod('clan_prestigeFarmAllRewards');
            var collected = 0;

            if (all && typeof host[all] === 'function' && host[all].length === 0) {
                /* один запрос — как кнопка «Собрать всё» */
                var d;
                try { d = host[all](); } catch (e) {
                    this.error('престиж: ' + e.message);
                    this._sent.prestigeAll = true;
                    return false;
                }
                var r = await this._prestigeAwait(d, 12000);
                if (!r.ok) {
                    this.error('⛔ престиж: сервер отклонил сбор — ' + String(r.reason));
                    this._sent.prestigeAll = true;
                    return false;
                }
                var after = r.value && Array.isArray(r.value.farmedPrestigeLevels)
                    ? r.value.farmedPrestigeLevels : null;
                if (after) {
                    collected = after.length - before;
                    this.success('престиж: собрано ' + collected + ' уровней (всего ' + after.length + ')');
                } else {
                    collected = list.length;
                    this.success('престиж: сбор подтверждён сервером');
                }
            } else {
                /* фолбэк: по одному уровню, с остановкой на первом отказе */
                for (var i = 0; i < list.length; i++) {
                    if (this.stopped) { this.warn('⏹ престиж: остановлено на ' + (i + 1) + '/' + list.length); break; }
                    this.info('[' + (i + 1) + '/' + list.length + '] уровень ' + list[i]);
                    if (await this._farmPrestigeLevel(list[i])) collected++;
                    else { this._sent.prestigeAll = true; break; }
                    if (i < list.length - 1) await this.wait(COM_WAIT);
                }
                this.success('престиж: собрано ' + collected + ' из ' + list.length);
            }

            var check = await this._prestigeInfo();
            if (check) {
                var total = Array.isArray(check.farmedPrestigeLevels) ? check.farmedPrestigeLevels.length : 0;
                this.info('престиж: всего собрано ' + total +
                    ' | осталось [' + this._prestigeClaimable(check).join(',') + ']');
            }
            if (this.common.errorPopup()) {
                this.error('⛔ престиж: игра показала окно ошибки — дальнейший сбор заблокирован');
                this._sent.prestigeAll = true;
                return false;
            }
            return true;
        });
    }

    /* ============================= АРТЕМИУМ ========================== */
    /* Ежедневная награда гачи. В старой сборке жила в модуле экспедиций
       по ошибке: к экспедициям она не относится, здесь ей и место. */

    /** Модель гачи игрока — в ней лежит запись ежедневного рефилла. */
    _gachaData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.mechanics.gacha.model.PlayerGachaData', player, 4);
    }

    /** Запись гачи с идентификатором heroGacha (без зашитых полей). */
    _artemiumEntry() {
        var data = this._gachaData();
        if (!data) return null;
        var keys = Object.keys(data);
        for (var i = 0; i < keys.length; i++) {
            var value = null;
            try { value = data[keys[i]]; } catch (e) { continue; }
            if (!value || typeof value !== 'object') continue;
            var items = this.common.unwrapArray(value);
            for (var j = 0; j < items.length; j++) {
                var ident = this.common.pv(this.common.callGet(items[j], 'get_ident'));
                if (ident === 'heroGacha') return items[j];
            }
        }
        return null;
    }

    /** Состояние: есть ли несобранная награда и когда следующий рефилл. */
    _artemiumState() {
        var entry = this._artemiumEntry();
        if (!entry) return null;
        var reward = this.common.pv(this.common.callGet(entry, 'get_refillReward'));
        return {
            entry: entry,
            available: !!reward && this.common.callGet(reward, 'get_isEmpty') === false,
            nextRefill: this.common.pv(this.common.callGet(entry, 'get_nextRefill'))
        };
    }

    /** Игровой метод сбора: ищется по тексту ответа сервера, не по имени. */
    _artemiumMethod() {
        var data = this._gachaData();
        if (!data) return null;
        var proto = Object.getPrototypeOf(data);
        var depth = 0;
        while (proto && proto !== Object.prototype && depth++ < 4) {
            var names = Object.keys(proto);
            for (var i = 0; i < names.length; i++) {
                var fn = proto[names[i]];
                if (typeof fn !== 'function' || fn.length !== 1) continue;
                var body = '';
                try { body = String(fn); } catch (e) { continue; }
                if (body.indexOf('No reward available') !== -1) return names[i];
            }
            proto = Object.getPrototypeOf(proto);
        }
        return null;
    }

    async collectArtemium() {
        return this.guard('артемиум', async () => {
            var state = this._artemiumState();
            if (!state) {
                this.debug('артемиум: модель не найдена — пропуск');
                return true;
            }
            if (!state.available) {
                var when = typeof state.nextRefill === 'number'
                    ? new Date(state.nextRefill * 1000).toLocaleString('ru-RU')
                    : 'неизвестно';
                this.debug('артемиум: награда ещё не накопилась (следующий рефилл: ' + when + ')');
                return true;
            }
            var data = this._gachaData();
            var method = this._artemiumMethod();
            if (!data || !method) {
                this.warn('артемиум: игровой метод сбора не найден — пропуск');
                return false;
            }
            this.action('=== 🌙 АРТЕМИУМ: сбор ===');
            var reward = null;
            try {
                reward = await data[method]('heroGacha');
            } catch (e) {
                this.warn('артемиум: сервер ответил отказом — ' + (e && e.message ? e.message : e));
                return false;
            }
            this.success('артемиум собран' + (reward ? '' : ' (без подробностей награды)'));
            await this.wait(COM_WAIT);
            return true;
        });
    }

    /* ======================= СЕЗОНЫ / ПРОПУСК ======================== */

    _battlePassData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.model.user.battlepass.PlayerBattlePassData', player, 4);
    }

    /** Карта сезонов (Map) внутри данных пропуска. */
    _entriesMap() {
        var data = this._battlePassData();
        if (!data) return null;
        var common = this.common;
        var nature = common.callGet(data, 'get_commonEntry');
        var fallback = null;
        var keys = Object.keys(data);
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key.indexOf(UND + UND) === 0) continue;
            var value;
            try { value = data[key]; } catch (e) { continue; }
            if (!value || typeof value.keys !== 'function') continue;
            var ids = common.mapKeys(value);
            if (!ids.length) continue;
            for (var j = 0; j < ids.length; j++) {
                if (common.mapGet(value, ids[j]) === nature) return value;
            }
            if (!fallback) fallback = value;
        }
        return fallback;
    }

    /** Имена полей сезона: слоты, опыт, уровни, отметки выдачи. */
    _discoverEntryKeys(entry) {
        if (this._entryKeysDone || !entry) return;
        var self = this;
        var common = this.common;
        Object.keys(entry).forEach(function (key) {
            if (key.indexOf(UND + UND) === 0) return;
            var value = entry[key];
            if (!self._entryKeys.seasonSlotIds && Array.isArray(value) && value.length === 8 &&
                value.every(function (x) { return typeof x === 'number'; })) {
                self._entryKeys.seasonSlotIds = key;
            }
            if (value && typeof value === 'object' && String(common.classOf(value) || '').indexOf('IntProperty') !== -1) {
                var numeric = common.pv(value);
                if (typeof numeric === 'number' && numeric > self._bpBest.value) {
                    self._bpBest.value = numeric;
                    self._bpBest.key = key;
                }
            }
            var isMap = value && typeof value === 'object' && !Array.isArray(value) &&
                typeof value.keys === 'function' && typeof value.get === 'function';
            if (!self._entryKeys.bpFreeFarmed && isMap) self._entryKeys.bpFreeFarmed = key;
            else if (!self._entryKeys.bpPaidFarmed && isMap && self._entryKeys.bpFreeFarmed && key !== self._entryKeys.bpFreeFarmed) {
                self._entryKeys.bpPaidFarmed = key;
            }
        });
        Object.keys(entry).forEach(function (key) {
            if (key.indexOf(UND + UND) === 0) return;
            var value = entry[key];
            if (!self._entryKeys.bpLevels && Array.isArray(value) && value.length > 50 && value[0] &&
                (common.classOf(value[0]) || '').indexOf('BattlePassLevel') !== -1) {
                self._entryKeys.bpLevels = key;
            }
        });
        if (!this._entryKeys.bpProgress && this._bpBest.key) this._entryKeys.bpProgress = this._bpBest.key;
        this._entryKeysDone = true;
    }

    _seasonSlotIds(entry) {
        this._discoverEntryKeys(entry);
        var key = this._entryKeys.seasonSlotIds;
        return key ? entry[key] || [] : [];
    }

    _bpProgress(entry) {
        this._discoverEntryKeys(entry);
        var key = this._entryKeys.bpProgress;
        return key ? this.common.pv(entry[key]) || 0 : 0;
    }

    _bpLevels(entry) {
        this._discoverEntryKeys(entry);
        var key = this._entryKeys.bpLevels;
        return key ? entry[key] || [] : [];
    }

    _bpFreeFarmed(entry) {
        this._discoverEntryKeys(entry);
        var key = this._entryKeys.bpFreeFarmed;
        return key ? entry[key] || null : null;
    }

    _bpPaidFarmed(entry) {
        this._discoverEntryKeys(entry);
        var key = this._entryKeys.bpPaidFarmed;
        return key ? entry[key] || null : null;
    }

    /** Лента боевого пропуска из хранилища (для порядка цепочек). */
    _chains() {
        var common = this.common;
        var storage = common.clsRef('game.data.storage.DataStorage');
        if (!storage) return [];
        if (!this._storage || !this._chainsKey) {
            var self = this;
            this._storage = null;
            this._chainsKey = null;
            var fallbackKey = null;
            var fallbackStore = null;
            Object.getOwnPropertyNames(storage).forEach(function (name) {
                if (name === 'prototype') return;
                var value;
                try { value = storage[name]; } catch (e) { return; }
                if (!value || common.classOf(value) !== 'game.data.storage.battlepass.BattlePassStorage') return;
                Object.keys(value).forEach(function (field) {
                    if (field.indexOf(UND + UND) === 0) return;
                    var list = common.unwrapArray(value[field]);
                    if (!list.length) return;
                    var className = common.classOf(list[0]) || '';
                    if (className.indexOf('Chain') !== -1) {
                        self._storage = value;
                        self._chainsKey = field;
                    } else if (!fallbackKey) {
                        fallbackKey = field;
                        fallbackStore = value;
                    }
                });
            });
            if (!this._chainsKey && fallbackKey) {
                this._storage = fallbackStore;
                this._chainsKey = fallbackKey;
            }
        }
        if (this._storage && this._chainsKey) return this.common.unwrapArray(this._storage[this._chainsKey]);
        return [];
    }

    _chainById(id) {
        var chains = this._chains();
        for (var i = 0; i < chains.length; i++) {
            if (chains[i] && chains[i].id === id) return chains[i];
        }
        return null;
    }

    _entryEndTime(entry) {
        var sems = ['get_endTime', 'get_finishTime', 'get_closeTime', 'get_endDate'];
        for (var i = 0; i < sems.length; i++) {
            var value = this.common.callGet(entry, sems[i]);
            if (typeof value === 'number' && value > 1e9) return value;
        }
        if (this._endTimeKey && typeof entry[this._endTimeKey] === 'number') return entry[this._endTimeKey];
        return null;
    }

    /** Поиск поля времени окончания по разбросу значений (прошлое/будущее). */
    _discoverEndTimeKey(list) {
        if (this._endTimeKey || list.length < 2) return;
        var now = Date.now() / 1000;
        var entry = list[0].entry;
        var keys = Object.keys(entry).filter(function (name) {
            return name.indexOf(UND + UND) !== 0 && typeof entry[name] === 'number';
        });
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            var future = 0, past = 0;
            list.forEach(function (season) {
                var value = season.entry[key];
                if (typeof value !== 'number') return;
                if (value > now + 86400) future++;
                else if (value < now && value > 1e9) past++;
            });
            if (future > 0 && past > 0) {
                this._endTimeKey = key;
                return;
            }
        }
    }

    _entryActive(entry) {
        var end = this._entryEndTime(entry);
        return end == null ? true : end > Date.now() / 1000;
    }

    _allEntries() {
        var data = this._battlePassData();
        if (!data) return [];
        var common = this.common;
        var map = this._entriesMap();
        var nature = common.callGet(data, 'get_commonEntry');
        var out = [];
        common.mapKeys(map).forEach(function (key) {
            var entry = common.mapGet(map, key);
            var name = common.callGet(entry, 'get_name');
            if (!name) name = (entry === nature) ? 'Общий' : ('Сезон #' + key);
            out.push({ entry: entry, key: Number(key), name: name, isCommon: entry === nature });
        });
        out.sort(function (a, b) { return (b.isCommon ? 1 : 0) - (a.isCommon ? 1 : 0); });
        this._discoverEndTimeKey(out);
        var self = this;
        out.forEach(function (season) { season.active = self._entryActive(season.entry); });
        return out;
    }

    /** Строки сезонов: по каждому слоту — состояние и причина блокировки. */
    _seasonRows() {
        var self = this;
        var common = this.common;
        var rows = [];
        var entries = this._allEntries();

        entries.forEach(function (season) {
            var entry = season.entry;
            var slots = self._seasonSlotIds(entry);
            self._discoverEntryKeys(entry);
            slots.forEach(function (id) {
                var quest = self._questById(id);
                if (!quest) {
                    rows.push({
                        season: season.name, key: season.key, id: id, q: null, state: 3, canFarm: false,
                        cur: null, target: null, text: '—', seasonActive: season.active,
                        chainBlocked: false, orphan: false, stateText: '✅ собран'
                    });
                    return;
                }
                self._pushSeasonRow(rows, season, id, quest, slots.indexOf(id) === -1, false);
            });
        });

        /* Квесты пропуска вне слотов сезона: показываем как «сироты». */
        var seen = {};
        rows.forEach(function (row) { seen[row.id] = 1; });
        this._questAll().forEach(function (quest) {
            var state = self._questState(quest);
            var canFarm = self._questCanFarm(quest);
            if (state !== 2 || !canFarm) return;
            var id = self._questId(quest);
            if (id == null || seen[id]) return;
            var desc = common.callGet(quest, 'get_desc');
            if ((common.classOf(desc) || '').indexOf('BattlePass') === -1) return;
            seen[id] = 1;
            var chain = desc ? common.pv(common.callGet(desc, 'get_chain')) : null;
            var seasonName = 'BP цепочка ' + chain;
            var seasonActive = false;
            var activeSeason = null;
            if (chain != null) {
                var chainObj = self._chainById(chain);
                if (chainObj && typeof chainObj.id === 'number') {
                    entries.forEach(function (season) {
                        if (season.key === chainObj.id && season.active !== false) {
                            seasonActive = true;
                            seasonName = season.name;
                            activeSeason = season;
                        }
                    });
                }
            }
            self._pushSeasonRow(rows, activeSeason || { name: seasonName, key: 0, active: seasonActive }, id, quest, true);
        });

        return rows;
    }

    _pushSeasonRow(rows, season, id, quest, orphan) {
        var common = this.common;
        var state = this._questState(quest);
        var canFarm = this._questCanFarm(quest);
        var desc = common.callGet(quest, 'get_desc');
        var condition = desc ? this._questCondition(desc) : null;
        var chainBlocked = this._questChainBlocked(quest);
        var stateText;
        if (state === 2) {
            stateText = !canFarm ? '⚠️ state=2, но сбор недоступен'
                : chainBlocked ? '⏳ ждёт порядка цепочки'
                    : orphan ? '🚫 сирота: вне слотов' : '🎁 ЗАБРАТЬ';
        } else if (state === 1) stateText = 'в процессе';
        else if (state === 3) stateText = '✅ собран';
        else stateText = '❓ state=' + state;

        rows.push({
            season: season.name, key: season.key, id: id, q: quest, state: state, canFarm: canFarm,
            seasonActive: season.active, chainBlocked: chainBlocked, orphan: orphan,
            cur: common.callGet(quest, 'get_progressCurrent'),
            target: condition ? common.callGet(condition, 'get_amount') : null,
            text: desc ? String(common.callGet(desc, 'get_localeTaskDescription') || '?').slice(0, 70) : '?',
            stateText: stateText
        });
    }

    _questCondition(desc) {
        for (var key in desc) {
            if (key.indexOf(UND + UND) === 0) continue;
            var value = desc[key];
            if (value && typeof value === 'object' && this.common.callGet(value, 'get_amount') !== undefined) return value;
        }
        return null;
    }

    _seasonsClaimable() {
        return this._seasonRows().filter(function (row) {
            return row.state === 2 && row.canFarm && row.seasonActive !== false &&
                row.chainBlocked !== true && row.orphan !== true;
        });
    }

    async _claimSeason(id) {
        var row = this._seasonRows().filter(function (item) { return item.id === id; })[0];
        if (!row) {
            this.warn('🚫 ' + id + ' не в слотах сезона');
            return false;
        }
        if (row.seasonActive === false) {
            this.warn('🚫 ' + id + ' — сезон в архиве');
            return false;
        }
        if (row.orphan === true) {
            this.warn('🚫 ' + id + ' — сирота вне слотов');
            return false;
        }
        if (row.chainBlocked === true) {
            this.warn('🚫 ' + id + ' — раньше по цепочке есть несобранный квест');
            return false;
        }
        var quest = this._questById(id);
        if (!quest) {
            this.warn('🚫 квест ' + id + ' не найден');
            return false;
        }
        var state = this._questState(quest);
        var canFarm = this._questCanFarm(quest);
        if (state !== 2 || !canFarm) {
            this.warn('⛔ ' + id + ': state=' + state + ' canFarm=' + canFarm);
            return false;
        }
        var host = this.common.questCL;
        var method = this._questFarmMethod();
        if (!host || !method || typeof host[method] !== 'function') {
            this.error('квест ' + id + ': в списке команд нет метода сбора');
            return false;
        }
        try {
            host[method](quest, true);
        } catch (e) {
            this.error('квест ' + id + ': ' + e.message);
            return false;
        }
        await this.wait(1000);
        var fresh = this._questById(id);
        var freshState = fresh ? this._questState(fresh) : 3;
        if (freshState === 3) {
            this.success('ID=' + id + ' — квест собран');
            var bpItems = this._bpFarmable().filter(function (item) { return item.season === row.season; });
            if (bpItems.length) {
                this.info('🔄 до-собираем награду пропуска за этот квест');
                await this._farmBpLevel(bpItems[0]);
            }
            return true;
        }
        this.warn('ID=' + id + ' не перешёл в состояние «собран»');
        return false;
    }

    async collectSeasons() {
        return this.guard('сезоны', async () => {
            var total = 0;
            for (var pass = 1; pass <= 3; pass++) {
                if (this.stopped) { this.warn('⏹ сезоны: остановлено на проходе ' + pass); return false; }
                var list = this._seasonsClaimable();
                this.action('=== 🗓 СЕЗОНЫ: проход ' + pass + ', ' + list.length + ' к сбору ===');
                if (!list.length) {
                    if (pass === 1) this._logSeasonBlocked();
                    break;
                }
                for (var i = 0; i < list.length; i++) {
                    if (this.stopped) { this.warn('⏹ сезоны: остановлено на ' + (i + 1) + '/' + list.length); return false; }
                    this.info('[' + (i + 1) + '/' + list.length + '] [' + list[i].season + '] ' + list[i].text);
                    if (await this._claimSeason(list[i].id)) total++;
                    if (i < list.length - 1) await this.wait(COM_WAIT);
                }
            }
            if (total) this.success('сезоны: собрано ' + total);
            else this.debug('сезоны: нечего собирать');
            return true;
        });
    }

    _logSeasonBlocked() {
        var blocked = this._seasonRows().filter(function (row) { return row.state === 2; });
        if (!blocked.length) return;
        var summary = {};
        blocked.forEach(function (row) {
            if (!summary[row.season]) summary[row.season] = { total: 0, archive: 0, orphan: 0, order: 0 };
            summary[row.season].total++;
            if (row.seasonActive === false) summary[row.season].archive++;
            else if (row.orphan === true) summary[row.season].orphan++;
            else if (row.chainBlocked === true) summary[row.season].order++;
        });
        this.warn('state=2, но не собраны:');
        var self = this;
        Object.keys(summary).forEach(function (name) {
            var item = summary[name];
            self.info('  [' + name + ']: ' + item.total + ' шт (архив ' + item.archive +
                ', сирот ' + item.orphan + ', порядок ' + item.order + ')');
        });
    }

    _bpState() {
        var self = this;
        var common = this.common;
        return this._allEntries().map(function (season) {
            var entry = season.entry;
            var exp = self._bpProgress(entry);
            var levels = self._bpLevels(entry);
            var level = 0;
            levels.forEach(function (item) {
                if (item && exp >= common.callGet(item, 'get_experience')) level = common.callGet(item, 'get_level');
            });
            if (levels.length > 0) {
                var last = levels[levels.length - 1];
                var lastLevel = common.callGet(last, 'get_level');
                var lastExp = common.callGet(last, 'get_experience');
                var perLevel = common.callGet(last, 'get_experienceByLevel') || 1000;
                if (exp > lastExp) level = lastLevel + Math.floor((exp - lastExp) / perLevel);
            }
            return { season: season.name, level: level, exp: exp, active: season.active };
        });
    }

    _bpFarmable() {
        var self = this;
        var common = this.common;
        var out = [];
        this._allEntries().forEach(function (season) {
            if (!season.active) return;
            var entry = season.entry;
            var exp = self._bpProgress(entry);
            var free = self._bpFreeFarmed(entry);
            var paid = self._bpPaidFarmed(entry);
            var levels = self._bpLevels(entry);
            levels.forEach(function (item) {
                if (!item) return;
                var level = common.callGet(item, 'get_level');
                if (exp >= common.callGet(item, 'get_experience') &&
                    common.mapGet(free, level) !== true && common.mapGet(paid, level) !== true) {
                    out.push({ season: season.name, entry: entry, level: level });
                }
            });
            if (levels.length > 0) {
                var last = levels[levels.length - 1];
                var lastLevel = common.callGet(last, 'get_level');
                var lastExp = common.callGet(last, 'get_experience');
                var perLevel = common.callGet(last, 'get_experienceByLevel') || 1000;
                if (exp > lastExp) {
                    var virtualCount = Math.floor((exp - lastExp) / perLevel);
                    for (var i = 1; i <= virtualCount; i++) {
                        var level = lastLevel + i;
                        if (common.mapGet(free, level) !== true && common.mapGet(paid, level) !== true) {
                            out.push({ season: season.name, entry: entry, level: level });
                        }
                    }
                }
            }
        });
        return out;
    }

    async _farmBpLevel(item) {
        var Ctor = this.common.clsRef('game.command.rpc.battlePass.CommandBattlePassFarmReward');
        if (!Ctor) {
            this.error('лента пропуска: команда сбора не найдена');
            return false;
        }
        try {
            this.common.send(new Ctor(item.entry, item.level, true, -1));
        } catch (e) {
            this.error('лента пропуска: ' + e.message);
            return false;
        }
        await this.wait(1000);
        var free = this._bpFreeFarmed(item.entry);
        var paid = this._bpPaidFarmed(item.entry);
        var ok = this.common.mapGet(free, item.level) === true || this.common.mapGet(paid, item.level) === true;
        if (ok) this.success('[' + item.season + '] уровень пропуска ' + item.level + ' получен');
        else this.warn('[' + item.season + '] уровень пропуска ' + item.level + ' не подтверждён');
        return ok;
    }

    async collectBattlePass() {
        return this.guard('лента пропуска', async () => {
            var list = this._bpFarmable();
            if (!list.length) {
                this.debug('лента пропуска: нечего собирать');
                return true;
            }
            this.action('=== 🎖 ЛЕНТА ПРОПУСКА: ' + list.length + ' наград ===');
            var collected = 0;
            for (var i = 0; i < list.length; i++) {
                if (this.stopped) { this.warn('⏹ лента пропуска: остановлено на ' + (i + 1) + '/' + list.length); break; }
                this.info('[' + (i + 1) + '/' + list.length + '] [' + list[i].season + '] уровень ' + list[i].level);
                if (await this._farmBpLevel(list[i])) collected++;
                if (i < list.length - 1) await this.wait(COM_WAIT);
            }
            this.success('лента пропуска: получено ' + collected + ' из ' + list.length);
            return true;
        });
    }

    /* ============================== ПОЧТА ============================ */

    _mailData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.model.user.mail.PlayerMailData', player, 4);
    }

    _mailList() {
        var data = this._mailData();
        if (!data) return [];
        var keys = Object.keys(data);
        for (var i = 0; i < keys.length; i++) {
            var value = data[keys[i]];
            if (!value || typeof value !== 'object') continue;
            var list = this.common.unwrapArray(value);
            if (list.length && this.common.classOf(list[0]) === 'game.model.user.mail.PlayerMailEntry') return list;
        }
        return [];
    }

    _mailHasReward(letter) {
        if (!letter) return false;
        var reward = this.common.callGet(letter, 'get_reward');
        if (!reward) return false;
        return this.common.callGet(reward, 'get_isEmpty') !== true;
    }

    _mailClaimable() {
        var self = this;
        return this._mailList().filter(function (letter) {
            return self.common.callGet(letter, 'get_read') !== true && self._mailHasReward(letter);
        });
    }

    _mailMethods() {
        var out = { single: null, list: null };
        var host = this.common.findInstance('game.command.rpc.mail.MailCommandList');
        if (!host) return out;
        var farmCtor = this.common.clsRef('game.command.rpc.mail.CommandMailFarm');
        if (!farmCtor) return out;
        var proto = Object.getPrototypeOf(host);
        while (proto && proto !== Object.prototype) {
            Object.keys(proto).forEach(function (name) {
                if (typeof proto[name] !== 'function' || name === UND + 'class' + UND) return;
                var source = proto[name].toString();
                if (source.indexOf('new ' + farmCtor.name + '([') !== -1) out.single = name;
                else if (source.indexOf('new ' + farmCtor.name + '(') !== -1) out.list = name;
            });
            proto = Object.getPrototypeOf(proto);
        }
        return out;
    }

    async _farmMail(letter) {
        var common = this.common;
        var id = common.callGet(letter, 'get_id');
        if (this._sent.offers['mail' + id]) return false;
        var host = common.findInstance('game.command.rpc.mail.MailCommandList');
        var methods = this._mailMethods();
        if (!host || (!methods.single && !methods.list)) {
            this.error('почта: метод сбора не найден');
            return false;
        }
        this._sent.offers['mail' + id] = true;
        try {
            if (methods.single) host[methods.single](letter);
            else host[methods.list]([letter]);
        } catch (e) {
            this.error('почта ' + id + ': ' + e.message);
            return false;
        }
        await this.wait(1000);
        var still = this._mailList().filter(function (item) { return common.callGet(item, 'get_id') === id; });
        var ok = still.length === 0 || common.callGet(still[0], 'get_read') === true;
        if (!ok) this.warn('письмо ' + id + ' не изменилось');
        return ok;
    }

    async collectMail() {
        return this.guard('почта', async () => {
            var list = this._mailClaimable();
            if (!list.length) {
                this.debug('почта: нечего собирать');
                return true;
            }
            this.action('=== ✉️ ПОЧТА: ' + list.length + ' писем к сбору ===');
            var common = this.common;
            var collected = 0;
            for (var i = 0; i < list.length; i++) {
                if (this.stopped) { this.warn('⏹ почта: остановлено на ' + (i + 1) + '/' + list.length); break; }
                this.info('[' + (i + 1) + '/' + list.length + '] id=' + common.callGet(list[i], 'get_id') +
                    ' тип=' + common.callGet(list[i], 'get_type'));
                if (await this._farmMail(list[i])) collected++;
                if (i < list.length - 1) await this.wait(COM_WAIT);
            }
            this.success('почта: собрано ' + collected + ' из ' + list.length);
            return true;
        });
    }

    /* ============================== КЛАН ============================= */

    _clanState() {
        var data = this._clanData();
        if (!data) return null;
        var common = this.common;
        var clan = common.callGet(data, 'get_clan');
        if (!clan) return null;
        var gifts = common.pv(common.callGet(clan, 'get_property_giftsCount'));
        var friends = common.callGet(clan, 'get_availableGiftsToClanFriends');
        var friendsCount = friends ? common.pv(common.callGet(friends, 'get_length')) : 0;
        return {
            hasClan: true,
            title: common.callGet(clan, 'get_title'),
            level: common.callGet(clan, 'get_level'),
            membersCount: common.callGet(clan, 'get_membersCount'),
            giftsCount: typeof gifts === 'number' ? gifts : 0,
            friendsCount: typeof friendsCount === 'number' ? friendsCount : 0
        };
    }

    async sendClanGifts() {
        return this.guard('подарки клану', async () => {
            var state = this._clanState();
            if (!state) {
                this.debug('клан: игрок без клана');
                return true;
            }
            if (!state.friendsCount) {
                this.debug('клан: нет друзей для подарков');
                return true;
            }
            var host = this.common.findInstance('game.command.rpc.clan.ClanCommandList');
            var Ctor = this.common.clsRef('game.command.rpc.clan.CommandClanSendDailyGifts') ||
                this.common.clsRef('game.command.rpc.clan.CommandClanSendGifts');
            var method = this.common.findMethodUsingCtor(host, Ctor);
            if (!host || !method) {
                this.error('клан: метод отправки подарков не найден');
                return false;
            }
            this.action('=== 🤝 ПОДАРКИ КЛАНУ: ' + state.friendsCount + ' получателей ===');
            try {
                host[method]();
            } catch (e) {
                this.error('клан: ' + e.message);
                return false;
            }
            await this.wait(1000);
            var after = this._clanState();
            var ok = !after || after.friendsCount === 0;
            if (ok) this.success('подарки клану отправлены');
            else this.warn('список получателей не сбросился (осталось ' + after.friendsCount + ')');
            return ok;
        });
    }

    /* ========================= ЕЖЕДНЕВНАЯ НАГРАДА =================== */

    _dailyBonusData() {
        var player = this.common.player();
        if (!player) return null;
        return this.common.findObjectByClass('game.model.user.dailybonus.PlayerDailyBonusData', player, 4);
    }

    _dbIsIdentChar(ch) {
        return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
            (ch >= '0' && ch <= '9') || ch === '_' || ch === '$';
    }

    _dbHasWord(source, word) {
        var from = 0, index;
        while ((index = source.indexOf(word, from)) !== -1) {
            if (!this._dbIsIdentChar(source.charAt(index + word.length))) return true;
            from = index + 1;
        }
        return false;
    }

    /** Есть ли в теле функции присваивание полю this.x = ... (значит, это не читатель). */
    _dbHasThisAssign(source) {
        var from = 0, index;
        while ((index = source.indexOf('this.', from)) !== -1) {
            var cursor = index + 5;
            var ch = source.charAt(cursor);
            from = index + 5;
            if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$')) continue;
            cursor++;
            while (cursor < source.length && this._dbIsIdentChar(source.charAt(cursor))) cursor++;
            while (cursor < source.length && (source.charAt(cursor) === ' ' || source.charAt(cursor) === '\t' ||
                source.charAt(cursor) === '\n' || source.charAt(cursor) === '\r')) cursor++;
            if (source.charAt(cursor) === '=' && (cursor + 1) < source.length && source.charAt(cursor + 1) !== '=') return true;
        }
        return false;
    }

    /** Чистый читатель: без записи в поля, без RPC, без вызовов менеджера боя. */
    _dbPureReader(fn) {
        var source = fn.toString();
        if (this._dbHasThisAssign(source)) return false;
        if (this.common.tbName && source.indexOf('.' + this.common.tbName + '(') !== -1) return false;
        if (source.indexOf('request(') !== -1) return false;
        return this._dbHasWord(source, 'return');
    }

    /** Описание ежедневной награды на сегодня. */
    _dbTodayDesc(data) {
        if (!data) return null;
        var common = this.common;
        var proto = Object.getPrototypeOf(data);
        var keys = [];
        while (proto) {
            keys = keys.concat(Object.keys(proto));
            proto = Object.getPrototypeOf(proto);
        }
        for (var i = 0; i < keys.length; i++) {
            var name = keys[i];
            if (name.indexOf(UND + UND) === 0 || typeof data[name] !== 'function' || data[name].length !== 0) continue;
            if (!this._dbPureReader(data[name])) continue;
            try {
                var result = data[name]();
                if (result && common.classOf(result) === 'game.data.storage.dailybonus.DailyBonusDescription') return result;
            } catch (e) { /* читатель может бросить — это нормально */ }
        }
        return null;
    }

    _vipLevel() {
        var value = this.common.callGet(this.common.player(), 'get_vipLevel');
        if (value && typeof value === 'object') {
            if (typeof value.level === 'number') return value.level;
            var unwrapped = this.common.pv(value);
            if (typeof unwrapped === 'number') return unwrapped;
        }
        return 0;
    }

    _dailyBonusVipNeed() {
        var data = this._dailyBonusData();
        if (!data) return 0;
        var desc = this._dbTodayDesc(data);
        if (!desc) return 0;
        var Ctor = this.common.clsRef('game.mediator.gui.popup.dailybonus.DailyBonusValueObject');
        if (!Ctor) return 0;
        var value = this.common.callSem(new Ctor(desc), 'get_vipLevelDouble');
        return (typeof value === 'number' && value > 0) ? value : 0;
    }

    _dailyBonusState() {
        var data = this._dailyBonusData();
        if (!data) return null;
        var common = this.common;
        return {
            day: common.callSem(data, 'get_day'),
            availableSingle: common.callSem(data, 'get_availableSingle') === true || common.callSem(data, 'get_mode') === 0,
            availableDouble: common.callSem(data, 'get_availableDouble') === true || common.callSem(data, 'get_mode') === 2,
            heroId: common.callSem(data, 'get_currentMonthHeroId')
        };
    }

    _dailyBonusCollectable() {
        var state = this._dailyBonusState();
        if (!state) return false;
        if (state.availableSingle === true) return true;
        var vip = this._vipLevel();
        var need = this._dailyBonusVipNeed();
        return state.availableDouble === true && (need <= 0 || vip >= need);
    }

    async collectDailyBonus() {
        return this.guard('ежедневная награда', async () => {
            if (!this.flags.dailyBonusSend) {
                this.warn('ежедневка: отправка выключена флагом HWUI_DAILY_SEND=false');
                return true;
            }
            var data = this._dailyBonusData();
            var Ctor = this.common.clsRef('game.command.rpc.dailybonus.CommandDailyBonusFarm');
            if (!data || !Ctor || !this.common.manager) {
                this.warn('ежедневка: объекты не найдены');
                return true;
            }
            var common = this.common;
            var player = common.player();
            var single = common.callSem(data, 'get_availableSingle') === true;
            var double_ = common.callSem(data, 'get_availableDouble') === true;
            var day = common.callSem(data, 'get_day');
            var vip = 0;
            var vipObj = common.callGet(player, 'get_vip');
            if (vipObj && typeof vipObj === 'object' && typeof vipObj.level === 'number') vip = vipObj.level;
            var need = this._dailyBonusVipNeed();
            this.action('=== 📅 ЕЖЕДНЕВНАЯ НАГРАДА: день ' + day + ', single=' + single +
                ', double=' + double_ + ', VIP=' + vip + ' (порог ' + need + ') ===');

            var mode = null;
            if (single && double_ && need > 0 && vip >= need) mode = 1;
            else if (single) mode = 0;
            else if (double_ && vip >= need) mode = 2;
            if (mode === null) {
                this.info('ежедневка: нечего собирать — пропуск');
                return true;
            }

            var command = new Ctor(mode, data);
            try {
                var playerSem = common.semMap(player);
                var validatorKey = playerSem['get_validator'] || playerSem['get_validator2'];
                var reqKey = common.semMap(command)['get_requirements'];
                if (reqKey && typeof command[reqKey] === 'function' && validatorKey && typeof player[validatorKey] === 'function') {
                    var request = command[reqKey](player);
                    var check = player[validatorKey](request);
                    var valid = common.callSem(check, 'get_valid') === true;
                    this.info('гейт: valid=' + common.callSem(check, 'get_valid') +
                        ' | ' + (common.callSem(check, 'get_debugMessage') || ''));
                    if (!valid) {
                        this.warn('⛔ гейт красный — не отправляем');
                        return false;
                    }
                } else {
                    this.debug('пре-проверка гейта недоступна — отправляем по флагам');
                }
            } catch (e) {
                this.warn('пре-проверка гейта упала (' + e.message + ') — отправляем по флагам');
            }

            common.send(command);
            this.success('ежедневка: команда отправлена (режим ' + mode + ')');
            await this.wait(1500);
            var singleAfter = common.callSem(data, 'get_availableSingle') === true;
            var doubleAfter = common.callSem(data, 'get_availableDouble') === true;
            var reset = (mode === 0) ? !singleAfter : (mode === 2) ? !doubleAfter : (!singleAfter && !doubleAfter);
            if (reset) this.success('ежедневка: флаги сброшены — награда собрана');
            else this.warn('ежедневка: флаги не сбросились');
            return reset;
        });
    }

    /* ======================= РАСПРОДАЖА ОБЛИКОВ ====================== */

    _offer() {
        var player = this.common.player();
        if (!player) return null;
        var data = this.common.findObjectByClass('game.model.user.specialoffer.PlayerSpecialOfferData', player, 2);
        if (!data) return null;
        var common = this.common;
        var out = null;
        Object.keys(data).forEach(function (field) {
            if (out) return;
            var value = data[field];
            if (!value || typeof value !== 'object') return;
            common.unwrapArray(value).forEach(function (item) {
                if (!out && common.classOf(item) === 'game.model.user.specialoffer.PlayerSpecialOfferDailyReward') out = item;
            });
        });
        return out;
    }

    _offerObtained(offer) {
        if (!offer) return null;
        var common = this.common;
        var keys = Object.keys(offer);
        for (var i = 0; i < keys.length; i++) {
            var value = offer[keys[i]];
            if (value && typeof value === 'object' && String(common.classOf(value) || '').indexOf('BooleanProperty') !== -1) {
                return common.pv(value) === true;
            }
        }
        return null;
    }

    _offerState() {
        var offer = this._offer();
        if (!offer) return null;
        return { id: this.common.callGet(offer, 'get_id'), obtained: this._offerObtained(offer) };
    }

    async collectDailyGift() {
        return this.guard('распродажа обликов', async () => {
            var common = this.common;
            var offer = this._offer();
            if (!offer) {
                this.debug('распродажа обликов: оффер не найден — пропуск');
                return true;
            }
            var state = this._offerState();
            if (state.obtained === true) {
                this.debug('распродажа обликов: уже получено');
                return true;
            }
            if (this._sent.offers[state.id]) {
                this.warn('распродажа обликов: отправка уже выполнена в этой сессии — пропуск');
                return true;
            }
            this._sent.offers[state.id] = true;

            var Ctor = common.clsRef('game.command.rpc.player.CommandOfferFarmReward');
            var host = common.findInstance('game.command.rpc.player.PlayerCommandList');
            var sendName = common.findMethodUsingCtor(host, Ctor);
            var method = sendName ? common.findMethodCalling(offer, sendName) : null;
            if (!method) {
                this.error('распродажа обликов: игровой метод сбора не найден');
                return false;
            }
            this.action('=== 🛍 РАСПРОДАЖА ОБЛИКОВ: id=' + state.id + ' ===');
            try {
                offer[method]();
            } catch (e) {
                this.error('распродажа обликов: ' + e.message);
                return false;
            }
            await this.wait(1500);
            var ok = this._offerObtained(offer) === true;
            if (ok) this.success('распродажа обликов: награда получена');
            else this.warn('распродажа обликов: флаг не встал');
            await this._closeSkinCoinsPopup();
            return ok;
        });
    }
    /** Косметический попап «Камни Обликов»: награда уже собрана, окно только мешает.
     *  Медиатора у него нет, поэтому закрываем штатным API вьюхи. */
    async _closeSkinCoinsPopup() {
        var common = this.common;
        var CLS = 'game.view.popup.skincoinsdailyreward.SkinCoinsDailyRewardPopup';
        var win = null;
        common.windows.stack().forEach(function (w) {
            if (common.classOf(w) === CLS) win = w;
        });
        if (!win) return false;
        var med = common.callGet(win, 'get_popupMediator');
        try {
            if (med && typeof med.close === 'function') med.close();
            else if (typeof win.close === 'function') win.close();
            else if (typeof win.removeFromParent === 'function') win.removeFromParent(true);
            else return false;
        } catch (e) {
            this.warn('попап камней обликов: не закрылся — ' + e.message);
            return false;
        }
        await this.wait(COM_WAIT);
        var still = false;
        common.windows.stack().forEach(function (w) {
            if (common.classOf(w) === CLS) still = true;
        });
        if (!still) this.debug('попап камней обликов закрыт');
        return !still;
    }
    /* ========================= ДАР ВАЛЬКИРИИ ========================= */

    _valkyrieVo() {
        var common = this.common;
        var player = common.player();
        if (!player) return null;
        var out = null;
        var seen = new WeakSet();
        (function walk(node, depth) {
            if (!node || typeof node !== 'object' || depth > 4 || seen.has(node) || out) return;
            seen.add(node);
            if (common.classOf(node) === 'game.model.user.subscription.PlayerSubscriptionZeppelinGiftValueObject') {
                out = node;
                return;
            }
            Object.keys(node).forEach(function (key) {
                var value;
                try { value = node[key]; } catch (e) { return; }
                if (value && typeof value === 'object') walk(value, depth + 1);
            });
        })(player, 0);
        return out;
    }

    _valkyrieCanFarm() {
        var vo = this._valkyrieVo();
        return vo ? this.common.pv(this.common.callGet(vo, 'get_canFarm')) === true : false;
    }

    async collectValkyrie() {
        return this.guard('дар Валькирии', async () => {
            var common = this.common;
            var vo = this._valkyrieVo();
            if (!vo) {
                this.debug('Валькирия: объект не найден — пропуск');
                return true;
            }
            if (!this._valkyrieCanFarm()) {
                this.debug('Валькирия: собирать нечего');
                return true;
            }
            var Ctor = common.clsRef('game.command.rpc.billing.CommandSubscriptionFarmGifts');
            var host = common.findInstance('game.command.rpc.player.PlayerCommandList');
            var method = common.findMethodUsingCtor(host, Ctor);
            if (!host || !method) {
                this.error('Валькирия: список команд или метод не найден');
                return false;
            }
            this.action('=== 🪽 ДАР ВАЛЬКИРИИ ===');
            try {
                host[method](null);
            } catch (e) {
                this.error('Валькирия: ' + e.message);
                return false;
            }
            await this.wait(1000);
            var ok = this._valkyrieCanFarm() === false;
            if (ok) this.success('Валькирия: подарок получен');
            else this.warn('Валькирия: canFarm всё ещё true');
            return ok;
        });
    }

    /* ============================== ОТЧЁТ ============================ */

    report() {
        var common = this.common;
        this.action('=== 📊 НАГРАДЫ: ОТЧЁТ (' + new Date().toLocaleTimeString() + ') ===');

        var quests = this._questClaimable();
        this.info('квесты к сбору: ' + quests.length);
        quests.slice(0, 10).forEach(function (quest, index) {
            this.log('  [' + (index + 1) + '] ' + this._questText(quest), 'muted');
        }, this);

        this.info('престиж: ' + this._prestigeUnfarmed().length + ' уровней');

        var rows = this._seasonRows();
        var season = null;
        rows.forEach(function (row, index) {
            if (row.season !== season) {
                season = row.season;
                this.log('  ── ' + season + (row.seasonActive === false ? ' (архив)' : '') + ' ──', 'action');
            }
            var progress = (row.cur !== null && row.target !== null) ? ' [' + row.cur + '/' + row.target + ']' : '';
            this.log('  [' + (index + 1) + '] ' + row.stateText + ' | ID=' + row.id + progress, 'muted');
        }, this);
        this.info('сезоны к сбору: ' + this._seasonsClaimable().length);

        this._bpState().forEach(function (item) {
            this.log('  пропуск [' + item.season + ']: уровень ' + item.level + ', опыт ' + item.exp +
                (item.active ? '' : ' (архив)'), 'muted');
        }, this);
        this.info('наград пропуска: ' + this._bpFarmable().length);
        this.info('писем к сбору: ' + this._mailClaimable().length);

        var clan = this._clanState();
        this.info('клан: ' + (clan ? (clan.title || '?') + ', подарков друзьям ' + clan.friendsCount : 'нет'));
        this.info('ежедневка: ' + (this._dailyBonusCollectable() ? 'готова' : 'нет'));
        this.info('Валькирия: ' + (this._valkyrieCanFarm() ? 'готова' : 'нет'));
        var art = this._artemiumState();
        this.info('Артемиум: ' + (!art ? 'модель не найдена' : (art.available ? 'готов' : 'ещё не накопился')));

        return {
            quests: quests.length,
            prestige: this._prestigeUnfarmed().length,
            seasons: this._seasonsClaimable().length,
            battlePass: this._bpFarmable().length,
            mail: this._mailClaimable().length,
            clan: clan ? clan.friendsCount : 0,
            dailyBonus: this._dailyBonusCollectable(),
            valkyrie: this._valkyrieCanFarm(),
            artemium: !!(art && art.available)
        };
    }
}

HWUI.define(RewardsModule);

})(typeof window !== 'undefined' ? window : globalThis);
