/* =====================================================================
 * HWUI 2.0 — modules/arena.js
 * Арена: разведка противников + живая панель поверх попапа арены
 * + пометка кнопок «Напасть» у членов своей гильдии
 * + ИИ-оценка шансов победы (Cloudflare Worker, URL задаётся в панели).
 *
 * Читает только модель (ни одной RPC-отправки):
 *   • противники: класс ArenaEnemy, команда BattleTeam, обёртки героев
 *     HeroEntryValueObject;
 *   • герой: уровень/звёзды, роль get_localizedExtendedRoleList,
 *     рамка узла зачарования get_color -> ident (red, orange++),
 *     снаряжение по слотам цепочки, get_skillTierAvailable, стейты BattleStats;
 *   • питомец: PetEntryValueObject -> get_color / get_starCount / get_level;
 *   • гильдия: get_clanInfo -> get_title; свои — ClanPrivateInfoValueObject.get_id;
 *   • ИИ: POST на worker из панели, ответ JSON [{nick, winChance, team}],
 *     шанс пишется на кнопку «Напасть» как ~NN% (приоритет «Свой» выше).
 *
 * Панель — DOM-оверлей поверх canvas. Кнопки «Экспорт» и «Закрыть» —
 * в правом верхнем углу шапки. URL воркера — поле ввода в панели.
 *
 * Правила переноса: ни одного обфусцированного имени, ни одного console.log,
 * ни одного regexp; остановка через ядро.
 * ===================================================================== */
(function (global) {
'use strict';

var CLS = {
    enemy: 'ArenaEnemy',
    team: 'BattleTeam',
    wrap: 'game.mediator.gui.popup.hero.HeroEntryValueObject',
    entry: 'game.model.user.hero.HeroEntry',
    petVo: 'game.mediator.gui.popup.pet.PetEntryValueObject',
    petEntry: 'game.model.user.hero.PetEntry',
    colorData: 'HeroColorData',
    popup: 'game.view.popup.arena.ArenaPopup',
    clip: 'game.view.popup.arena.ArenaPopupClip',
    button: 'game.view.gui.components.ClipButtonLabeled',
    label: 'game.view.gui.components.SpecialClipLabel',
    clanPrivate: 'game.model.user.clan.ClanPrivateInfoValueObject',
    clanEnemy: 'game.model.user.ClanUserInfoValueObject',
    arenaData: 'game.model.user.arena.PlayerArenaData',
    mediator: 'game.mediator.gui.popup.arena.ArenaPopupMediator'
};

/* Редактируется только поддомен (то, что вместо звёздочек). */
var AI_WORKER_PREFIX = 'https://hwui-ai-proxy.';
var AI_WORKER_SUFFIX = '.workers.dev';
var AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
var AI_STAT_MAP = [
    ['hp', 'hp'], ['str', 'strength'], ['int', 'intelligence'], ['agi', 'agility'],
    ['arm', 'armor'], ['mgpw', 'magicPower'], ['phya', 'physicalAttack'],
    ['mgrs', 'magicResist'], ['dod', 'dodge'], ['armp', 'armorPenetration'],
    ['phycc', 'physicalCritChance'], ['lifst', 'lifesteal'], ['mgpr', 'magicPenetration']
];

var THEMES = {
    gold:   { bg: '#171310', surface: '#241c14', line: '#5a4426', ink: '#f3e2c0', dim: '#b99b6b', a: '#e8b34b', b: '#c8871e', glow: 'rgba(232,179,75,.35)' },
    arcane: { bg: '#0e1420', surface: '#16203a', line: '#2c4a7a', ink: '#dceaff', dim: '#8fa8cc', a: '#4fc3f7', b: '#2f7fd6', glow: 'rgba(79,195,247,.35)' },
    ember:  { bg: '#1a0f0d', surface: '#2a1712', line: '#6b3226', ink: '#ffe3d6', dim: '#c99a86', a: '#ff5340', b: '#ff9a3d', glow: 'rgba(255,83,64,.35)' }
};

var CSS = [
    '.hwui-arena{position:fixed;z-index:99990;font:12px/1.45 "Segoe UI",system-ui,sans-serif;',
    '  color:var(--ink);background:linear-gradient(160deg,var(--bg),var(--surface) 60%,var(--bg));',
    '  border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.55),0 0 24px var(--glow);',
    '  backdrop-filter:blur(6px);overflow:hidden;animation:ha-rise .35s ease both}',
    '.hwui-arena::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.5;',
    '  background:radial-gradient(600px 200px at 20% -10%,var(--glow),transparent 60%),',
    '  repeating-linear-gradient(0deg,rgba(255,255,255,.02) 0 1px,transparent 1px 3px)}',
    '.hwui-arena *{box-sizing:border-box}',
    '.ha-head{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--line);',
    '  background:linear-gradient(90deg,var(--surface),transparent)}',
    '.ha-title{font-weight:700;letter-spacing:.12em;font-size:1.05em;color:var(--a);text-shadow:0 0 12px var(--glow)}',
    '.ha-sub{color:var(--dim);font-size:.85em;margin-left:auto;white-space:nowrap}',
    '.ha-win{display:flex;gap:4px;margin-left:8px}',
    '.ha-win button{background:transparent;border:1px solid var(--line);color:var(--dim);border-radius:6px;',
    '  width:22px;height:22px;padding:0;line-height:1;cursor:pointer;font:inherit;transition:border-color .15s,color .15s,box-shadow .15s}',
    '.ha-win button:hover{border-color:var(--a);color:var(--a);box-shadow:0 0 8px var(--glow)}',
    '.ha-win button.close:hover{border-color:#ff5340;color:#ff5340;box-shadow:0 0 8px rgba(255,83,64,.35)}',
    '.ha-ctl{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:7px 10px;border-bottom:1px solid var(--line);',
    '  background:rgba(0,0,0,.25)}',
    '.ha-ctl label{display:inline-flex;align-items:center;gap:4px;color:var(--dim);font-size:.85em;white-space:nowrap}',
    '.ha-ctl select,.ha-ctl button{background:var(--surface);color:var(--ink);border:1px solid var(--line);',
    '  border-radius:6px;padding:3px 7px;font:inherit;cursor:pointer;transition:border-color .15s,box-shadow .15s,transform .1s}',
    '.ha-ctl select:hover,.ha-ctl button:hover{border-color:var(--a);box-shadow:0 0 10px var(--glow)}',
    '.ha-ctl button:active{transform:scale(.94)}',
    '.ha-ctl input[type=range]{width:70px;accent-color:var(--a);cursor:pointer}',
    '.ha-ctl input[type=checkbox]{accent-color:var(--a);cursor:pointer}',
    '.ha-ctl input[type=text]{background:var(--surface);color:var(--ink);border:1px solid var(--line);',
    '  border-radius:6px;padding:3px 7px;font:inherit;width:230px}',
    '.ha-ctl input[type=text]:focus{outline:none;border-color:var(--a);box-shadow:0 0 8px var(--glow)}',
    '.ha-body{overflow-y:auto;padding:8px 10px;display:flex;flex-direction:column;gap:8px}',
    '.ha-body::-webkit-scrollbar{width:10px}',
    '.ha-body::-webkit-scrollbar-track{background:var(--bg);border-radius:8px}',
    '.ha-body::-webkit-scrollbar-thumb{background:linear-gradient(180deg,var(--a),var(--b));border-radius:8px;',
    '  border:2px solid var(--bg)}',
    '.ha-body::-webkit-scrollbar-thumb:hover{background:var(--a)}',
    '.ha-card{border:1px solid var(--line);border-radius:10px;padding:8px;background:rgba(0,0,0,.28);',
    '  animation:ha-rise .4s ease both;transition:border-color .15s,box-shadow .15s}',
    '.ha-card:hover{border-color:var(--a);box-shadow:0 0 16px var(--glow)}',
    '.ha-card:nth-child(2){animation-delay:.06s}.ha-card:nth-child(3){animation-delay:.12s}',
    '.ha-chead{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;margin-bottom:6px}',
    '.ha-rank{color:var(--a);font-weight:700}',
    '.ha-nick{font-weight:700;font-size:1.1em}',
    '.ha-guild{font-weight:700;color:var(--ink)}',
    '.ha-meta{color:var(--dim);font-size:.85em}',
    '.ha-table{width:100%;border-collapse:collapse;font-size:.92em}',
    '.ha-table th{color:var(--dim);text-align:left;font-weight:600;padding:2px 5px;border-bottom:1px solid var(--line);white-space:nowrap}',
    '.ha-table td{padding:3px 5px;border-bottom:1px solid rgba(255,255,255,.05);vertical-align:top}',
    '.ha-table tr:hover td{background:rgba(255,255,255,.05)}',
    '.ha-frame{color:var(--a);font-weight:600}',
    '.ha-gear{color:var(--dim);font-size:.85em}',
    '.ha-pet{margin-top:6px;padding:5px 7px;border-radius:8px;border:1px dashed var(--line);color:var(--ink);',
    '  background:linear-gradient(90deg,var(--glow),transparent 70%)}',
    '.ha-pet.missing{border-color:#ff5340;color:#ff8a7a;background:linear-gradient(90deg,rgba(255,83,64,.18),transparent 70%);font-weight:700}',
    '.ha-badge{display:inline-block;margin:2px 4px 0 0;padding:1px 6px;border-radius:9px;font-size:.78em;',
    '  border:1px solid var(--line);color:var(--dim)}',
    '.ha-badge.warn{border-color:#ff9a3d;color:#ff9a3d}',
    '.ha-empty{color:var(--dim);padding:14px;text-align:center}',
    '@keyframes ha-rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}',
    '.hwui-arena.compact .ha-gear,.hwui-arena.compact .ha-stats{display:none}',
    '.hwui-arena.compact .ha-table td,.hwui-arena.compact .ha-table th{padding:1px 4px}'
].join('\n');

class ArenaModule extends HwuiModuleBase {
    static id = 'arena';
    static title = 'Арена';

    constructor(core) {
        super(core);
        this.lastRun = null;
        this._intel = [];
        this._root = null;
        this._body = null;
        this._timer = null;
        this._enabled = false;
        this._sig = '';
        this._marked = [];
        this._aiCache = {};
        this._aiBusy = false;
        this._opt = {
            position: 'right', theme: 'gold', scale: 1, opacity: 0.96,
            compact: false, gear: true, stats: true, pet: true, markOwn: true,
            autoScout: true, autoMark: true, autoPanel: false
        };
        this._wasInArena = false;
        this._ensureWatch();
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Арена: разведка трёх противников, живая панель, пометка «Свой» ' +
                'и ИИ-оценка шансов победы (URL воркера задаётся в панели).',
            actions: [
                { label: 'Разведка арены', action: 'scout' },
                { label: 'Панель в арене', action: 'togglePanel' },
                { label: 'Пометить своих', action: 'markOwn' },
                { label: 'Снять пометку', action: 'unmarkOwn' },
                { label: 'Шансы победы (ИИ)', action: 'aiChances' }
            ]
        };
    }

    status() {
        var out = { режим: this._enabled ? 'панель включена' : 'ожидание' };
        try {
            out.противников = this._enemies().length;
            if (this._intel.length) out['обновлено'] = this.common.formatTime(this.lastRun);
            out['помечено своих'] = this._marked.length;
            out['ai worker'] = this._aiWorkerUrl() ? 'задан' : 'не задан';
            out['шансов в кэше'] = Object.keys(this._aiCache).length;
        } catch (e) { out.противников = '—'; }
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Разведка арены', 'scout', P.PRIMARY, { icon: '👁' }),
            this.button(this._enabled ? 'Скрыть панель' : 'Панель в арене', 'togglePanel', P.PRIMARY + 1, { icon: '🛡' }),
            this.button('Пометить своих', 'markOwn', P.PRIMARY + 2, { icon: '🎯' }),
            this.button('Снять пометку', 'unmarkOwn', P.PRIMARY + 3, { icon: '↺' }),
            this.button('Шансы победы (ИИ)', 'aiChances', P.PRIMARY + 4, { icon: '🤖' })
        ];
    }

    /* ============================ ДЕЙСТВИЯ ============================ */

    scout() {
        if (!this.requireGame()) return false;
        var list = this._read();
        this._intel = list;
        this.lastRun = Date.now();
        this.action('👁 РАЗВЕДКА АРЕНЫ: ' + list.length + ' противников');
        var self = this;
        list.forEach(function (o, i) {
            self.log('#' + (i + 1) + ' ' + o.nick + ' | место ' + o.place + ' | ур ' + o.level +
                ' | сила ' + o.power + (o.ratio ? ' (x' + o.ratio + ')' : '') +
                ' | гильдия ' + (o.guild || '—') + (o.isMine ? ' | СВОЙ' : ''));
            o.heroes.forEach(function (h) {
                self.log('   • ' + h.name + ' | ур ' + h.level + ' | зв ' + h.stars +
                    ' | ' + h.role + ' | рамка ' + h.frame +
                    (self._opt.gear ? ' | ' + h.gear : '') +
                    (self._opt.stats ? ' | hp ' + h.hp : ''), 'debug');
            });
            self.log('   питомец: ' + (o.pet ? o.pet.text : 'ОТСУТСТВУЕТ'), o.pet ? 'debug' : 'warn');
            if (o.hidden.length) self.log('   скрыто сервером: ' + o.hidden.join(', '), 'warn');
        });
        if (this._enabled) this._render();
        this._applyChances();
        return true;
    }

    togglePanel() {
        if (!this.requireGame()) return false;
        this._enabled = !this._enabled;
        if (this._enabled) {
            this._intel = this._read();
            this.lastRun = Date.now();
            this._mount();
            this._ensureWatch();
            this.success('🛡 панель разведки включена — открой арену');
        } else {
            this._unmount();
            this.info('панель разведки скрыта (пометка продолжает работать)');
        }
        return true;
    }

    markOwn() {
        if (!this.requireGame()) return false;
        return this.guard('пометка своих', async () => {
            var n = this._markOwnClanButtons();
            if (!n) {
                this.warn('⚠ своих среди противников не найдено или арена закрыта');
                return false;
            }
            this.success('🎯 помечено ' + n + ' «Свой»');
            this._applyChances();
            return true;
        });
    }

    unmarkOwn() {
        if (!this.requireGame()) return false;
        return this.guard('снятие пометки', async () => {
            var n = this._unmarkClanButtons();
            this.success('↺ восстановлено ' + n + ' кнопок');
            this._applyChances();
            return true;
        });
    }

    /* ============================ ЧТЕНИЕ ============================== */

    _enemies() {
        var pl = this.common.player();
        var out = [];
        if (!pl) return out;
        var self = this;
        (function walk(o, d, seen) {
            if (!o || typeof o !== 'object' || d > 6 || seen.has(o)) return;
            seen.add(o);
            if ((self.common.classOf(o) || '').indexOf(CLS.enemy) !== -1 && out.indexOf(o) === -1) out.push(o);
            if (d === 6) return;
            Object.keys(o).forEach(function (k) {
                if (k.indexOf('__') === 0) return;
                var v; try { v = o[k]; } catch (e) { return; }
                if (v && typeof v === 'object') walk(v, d + 1, seen);
            });
        })(pl, 0, new WeakSet());
        return out;
    }

    _arrayByElemClass(obj, frag) {
        var out = null;
        if (!obj) return out;
        var self = this;
        Object.keys(obj).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = obj[k]; } catch (e) { return; }
            if (!Array.isArray(v) || !v.length || v.length > 12) return;
            if ((self.common.classOf(v[0]) || '').indexOf(frag) !== -1) out = v;
        });
        return out;
    }

    _fieldByClass(obj, cls) {
        var out = null;
        if (!obj) return out;
        var self = this;
        Object.keys(obj).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = obj[k]; } catch (e) { return; }
            if (v && typeof v === 'object' && self.common.classOf(v) === cls) out = v;
        });
        return out;
    }

    _chainOf(eq) {
        var out = null;
        if (!eq) return out;
        Object.keys(eq).forEach(function (k) {
            if (out || k.indexOf('__') === 0) return;
            var v; try { v = eq[k]; } catch (e) { return; }
            if (!v || typeof v !== 'object') return;
            Object.keys(v).forEach(function (k2) {
                if (out) return;
                var a; try { a = v[k2]; } catch (e) { return; }
                if (Array.isArray(a) && a.length === 6 && a[0] && typeof a[0] === 'object') out = { node: v, arr: a };
            });
        });
        return out;
    }

    _ident(o) { return o ? this.common.pv(this.common.callGet(o, 'get_ident')) : null; }

    _frame(colorObj) {
        var id = this._ident(colorObj);
        if (id == null) return '—';
        id = String(id);
        var i = 0;
        while (i < id.length && (id.charAt(i) < '0' || id.charAt(i) > '9')) i++;
        var base = id.slice(0, i);
        var n = parseInt(id.slice(i), 10);
        if (!isFinite(n) || n <= 0) return base;
        var plus = '';
        for (var k = 0; k < n; k++) plus += '+';
        return base + plus;
    }

    _role(desc) {
        var role = desc ? this.common.callGet(desc, 'get_role') : null;
        if (!role) return '—';
        var list = this.common.unwrapArray(this.common.callGet(role, 'get_localizedExtendedRoleList'));
        if (!Array.isArray(list) || !list.length) {
            return this.common.callGet(role, 'get_localizedPrimaryRole') || '—';
        }
        var names = list.map(function (x) { return String(x); });
        return names.length > 1 ? names[0] + ' (' + names.slice(1).join(', ') + ')' : names[0];
    }

    _num(v) {
        var p = this.common.pv(v);
        if (typeof p === 'number') return p;
        if (p && typeof p === 'object') {
            var inner = this.common.callGet(p, 'get_level');
            if (typeof inner === 'number') return inner;
            var val = this.common.callGet(p, 'get_value');
            if (typeof val === 'number') return val;
        }
        return null;
    }

    _stat(stats, fieldName) {
        if (!stats || typeof stats !== 'object') return null;
        var v = stats[fieldName];
        return typeof v === 'number' ? v : null;
    }

    _read() {
        var self = this;
        var common = this.common;
        var pl = common.player();
        var myTeam = common.battleTeamByMechanic(pl, 'arena');
        var myPower = myTeam ? Number(common.callGet(myTeam, 'get_power')) : 0;
        var myId = this._myClanId();
        return this._enemies().slice(0, 3).map(function (en) {
            var clan = common.callGet(en, 'get_clanInfo');
            var clanId = clan ? common.callGet(clan, 'get_id') : null;
            var isMine = typeof clanId === 'number' && typeof myId === 'number' && clanId === myId;
            var teams = self._arrayByElemClass(en, CLS.team);
            var team = teams && teams[0];
            var power = team ? Number(common.callGet(team, 'get_power')) : 0;
            var wraps = team ? (self._arrayByElemClass(team, 'HeroEntryValueObject') || []) : [];
            var hidden = [];
            var heroes = wraps.map(function (w) {
                var entry = common.callGet(w, 'get_heroEntry');
                var desc = common.callGet(w, 'get_hero');
                var eq = entry ? common.callGet(entry, 'get_equipment') : null;
                var chain = self._chainOf(eq);
                var frame = chain ? self._frame(common.callGet(chain.node, 'get_color')) : '—';
                var tier = chain ? common.callGet(chain.node, 'get_skillTierAvailable') : null;
                var gear = '—';
                if (chain) {
                    gear = chain.arr.map(function (slot) {
                        var nm = common.callGet(slot, 'get_name');
                        if (!nm) return null;
                        var col = self._frame(common.callGet(slot, 'get_color'));
                        var lv = common.callGet(slot, 'get_heroLevel');
                        var mult = common.callGet(slot, 'get_enchantMultiplier');
                        return nm + (lv != null ? '@' + lv : '') + ' ' + col + (mult > 0 ? ' ×' + mult : '');
                    }).filter(Boolean).join(' | ') || '—';
                }
                if (entry && !common.semMap(entry).get_skillData) hidden.push('умения');
                if (entry && !common.semMap(entry).get_skinData) hidden.push('скины');
                var stats = entry ? common.callGet(entry, 'get_battleStats') : null;
                return {
                    name: common.callGet(w, 'get_name'),
                    level: common.callGet(w, 'get_level'),
                    stars: common.callGet(w, 'get_starCount'),
                    role: self._role(desc),
                    frame: frame,
                    tier: tier,
                    gear: gear,
                    hp: self._stat(stats, 'hp'),
                    str: self._stat(stats, 'strength'),
                    int: self._stat(stats, 'intelligence'),
                    agi: self._stat(stats, 'agility'),
                    arm: self._stat(stats, 'armor'),
                    mp: self._stat(stats, 'magicPower')
                };
            });
            var petVo = team ? self._fieldByClass(team, CLS.petVo) : null;
            var pet = null;
            if (petVo) {
                var level = self._num(common.callGet(petVo, 'get_level'));
                var stars = common.callGet(petVo, 'get_starCount');
                var color = common.callGet(petVo, 'get_color');
                pet = {
                    text: common.callGet(petVo, 'get_name') +
                        ' | ур ' + (level != null ? level : '—') +
                        ' | зв ' + (stars != null ? stars : '—') +
                        ' | рамка ' + self._frame(color)
                };
            }
            var uniq = hidden.filter(function (x, i) { return hidden.indexOf(x) === i; });
            return {
                nick: common.callGet(en, 'get_nickname'),
                place: common.callGet(en, 'get_place'),
                level: common.callGet(en, 'get_level'),
                guild: clan ? common.callGet(clan, 'get_title') : null,
                clanId: clanId,
                isMine: isMine,
                power: power,
                ratio: myPower ? (power / myPower).toFixed(2) : null,
                heroes: heroes,
                pet: pet,
                hidden: uniq
            };
        });
    }

    /* ============================ ПАНЕЛЬ ============================== */

    _mount() {
        if (this._root) return;
        this.common.injectStyle(CSS, document.head, 'hwui-arena');
        var self = this;
        var root = this.common.el('div', { class: 'hwui-arena' });
        this._root = root;
        this._applyTheme();

        /* оконные кнопки в правом верхнем углу */
        var bExport = this.common.el('button', { text: '⤓', title: 'Экспорт JSON' });
        bExport.addEventListener('click', function () { self._export(); });
        var bClose = this.common.el('button', { text: '✕', title: 'Закрыть панель', class: 'close' });
        bClose.addEventListener('click', function () { self.togglePanel(); });
        var win = this.common.el('div', { class: 'ha-win' }, [bExport, bClose]);

        var head = this.common.el('div', { class: 'ha-head' }, [
            this.common.el('span', { class: 'ha-title', text: 'РАЗВЕДКА АРЕНЫ' }),
            this.common.el('span', { class: 'ha-sub' }),
            win
        ]);
        this._sub = head.children[1];

        var ctl = this.common.el('div', { class: 'ha-ctl' });
        function btn(label, title, fn) {
            var b = self.common.el('button', { text: label, title: title });
            b.addEventListener('click', fn);
            return b;
        }
        function sel(opts, val, fn) {
            var s = self.common.el('select');
            opts.forEach(function (o) {
                var op = self.common.el('option', { value: o[0], text: o[1] });
                if (o[0] === val) op.selected = true;
                s.appendChild(op);
            });
            s.addEventListener('change', function () { fn(s.value); });
            return s;
        }
        function range(min, max, step, val, fn) {
            var r = self.common.el('input', { type: 'range', min: min, max: max, step: step, value: val });
            r.addEventListener('input', function () { fn(Number(r.value)); });
            return r;
        }
        function check(label, val, fn) {
            var c = self.common.el('input', { type: 'checkbox' });
            c.checked = val;
            c.addEventListener('change', function () { fn(c.checked); });
            return self.common.el('label', {}, [c, document.createTextNode(label)]);
        }
        ctl.appendChild(btn('⟳', 'Обновить разведку', function () { self._refresh(true); }));
        ctl.appendChild(sel([['right', 'справа'], ['left', 'слева'], ['over', 'поверх']], this._opt.position, function (v) { self._opt.position = v; self._place(); }));
        ctl.appendChild(sel([['gold', 'золото'], ['arcane', 'аркана'], ['ember', 'эмбер']], this._opt.theme, function (v) { self._opt.theme = v; self._applyTheme(); }));
        ctl.appendChild(this.common.el('label', {}, [document.createTextNode('масштаб'), range(0.8, 1.3, 0.05, this._opt.scale, function (v) { self._opt.scale = v; self._applyTheme(); })]));
        ctl.appendChild(check('компакт', this._opt.compact, function (v) { self._opt.compact = v; self._applyTheme(); }));
        ctl.appendChild(check('снаряжение', this._opt.gear, function (v) { self._opt.gear = v; self._render(); }));
        ctl.appendChild(check('стейты', this._opt.stats, function (v) { self._opt.stats = v; self._render(); }));
        ctl.appendChild(check('питомец', this._opt.pet, function (v) { self._opt.pet = v; self._render(); }));
        ctl.appendChild(check('авто-разведка', this._opt.autoScout, function (v) { self._opt.autoScout = v; }));
        ctl.appendChild(check('авто-пометка', this._opt.autoMark, function (v) { self._opt.autoMark = v; }));
        ctl.appendChild(check('авто-панель', this._opt.autoPanel, function (v) { self._opt.autoPanel = v; }));
        ctl.appendChild(check('авто-ИИ', this._opt.autoAi, function (v) { self._opt.autoAi = v; }));        
        ctl.appendChild(check('пометить своих', this._opt.markOwn, function (v) {
            self._opt.markOwn = v;
            if (!v) self._unmarkClanButtons();
            else self._markOwnClanButtons();
            self._applyChances();
        }));
        ctl.appendChild(btn('🤖', 'Шансы победы (ИИ)', function () { self.aiChances(); }));

        /* редактируется только поддомен */
        var subInput = this.common.el('input', {
            type: 'text', placeholder: '********', value: this._aiSub()
        });
        subInput.style.width = '120px';
        subInput.addEventListener('change', function () { self._setAiSub(subInput.value); });
        ctl.appendChild(this.common.el('label', {}, [
            document.createTextNode('worker: hwui-ai-proxy.'),
            subInput,
            document.createTextNode('.workers.dev')
        ]));

        this._body = this.common.el('div', { class: 'ha-body' });
        root.appendChild(head);
        root.appendChild(ctl);
        root.appendChild(this._body);
        document.body.appendChild(root);
        this._render();
        this._place();
        this._onResize = function () { self._place(); };
        global.addEventListener('resize', this._onResize);
    }

    _unmount() {
        if (this._onResize) global.removeEventListener('resize', this._onResize);
        if (this._root && this._root.parentNode) this._root.parentNode.removeChild(this._root);
        this._root = null;
        this._body = null;
    }

    _applyTheme() {
        if (!this._root) return;
        var t = THEMES[this._opt.theme];
        var s = this._root.style;
        s.setProperty('--bg', t.bg);
        s.setProperty('--surface', t.surface);
        s.setProperty('--line', t.line);
        s.setProperty('--ink', t.ink);
        s.setProperty('--dim', t.dim);
        s.setProperty('--a', t.a);
        s.setProperty('--b', t.b);
        s.setProperty('--glow', t.glow);
        s.fontSize = (12 * this._opt.scale) + 'px';
        s.opacity = this._opt.opacity;
        this._root.classList.toggle('compact', this._opt.compact);
    }

    _place() {
        if (!this._root) return;
        var canvas = document.querySelector('canvas');
        var r = canvas ? canvas.getBoundingClientRect() : { x: 0, y: 0, width: 800, height: 600, right: 800, bottom: 600 };
        var s = this._root.style;
        var vw = global.innerWidth, vh = global.innerHeight;
        var w = Math.min(400, Math.max(300, vw - r.right - 24));
        var pos = this._opt.position;
        if (pos === 'right' && vw - r.right < 320) pos = 'over';
        if (pos === 'left' && r.x < 320) pos = 'over';
        if (pos === 'right') {
            s.left = (r.right + 10) + 'px'; s.top = Math.max(8, r.y) + 'px';
            s.width = w + 'px'; s.maxHeight = (vh - Math.max(8, r.y) - 16) + 'px';
        } else if (pos === 'left') {
            s.left = Math.max(8, r.x - w - 10) + 'px'; s.top = Math.max(8, r.y) + 'px';
            s.width = w + 'px'; s.maxHeight = (vh - Math.max(8, r.y) - 16) + 'px';
        } else {
            s.left = (r.x + 8) + 'px'; s.top = (r.y + 8) + 'px';
            s.width = (r.width - 16) + 'px'; s.maxHeight = (r.height - 16) + 'px';
        }
        s.display = 'flex';
        s.flexDirection = 'column';
        if (this._body) this._body.style.maxHeight = 'calc(' + s.maxHeight + ' - 92px)';
    }

    _refresh(force) {
        var list = this._read();
        var sig = list.map(function (o) { return o.nick + ':' + o.power; }).join('|');
        var changed = force || sig !== this._sig;
        if (changed) {
            this._sig = sig;
            this._intel = list;
            this.lastRun = Date.now();
            if (this._enabled) this._render();
        }
        this._applyChances();
        if (changed && this._opt.autoAi && !this._aiBusy && this._aiWorkerUrl()) {
            var self = this;
            var miss = list.some(function (o) { return !o.isMine && !self._aiCache[o.nick]; });
            if (miss) this.aiChances();
        }
    }

    _render() {
        if (!this._body) return;
        var self = this;
        var common = this.common;
        this._body.textContent = '';
        if (this._sub) {
            this._sub.textContent = this._intel.length + ' противников · ' +
                (this.lastRun ? common.formatTime(this.lastRun) : '—');
        }
        if (!this._intel.length) {
            this._body.appendChild(this.common.el('div', { class: 'ha-empty', text: 'Противники не загружены — открой арену и нажми ⟳' }));
            return;
        }
        this._intel.forEach(function (o, i) {
            var head = self.common.el('div', { class: 'ha-chead' }, [
                self.common.el('span', { class: 'ha-rank', text: '#' + (i + 1) }),
                self.common.el('span', { class: 'ha-nick', text: o.nick }),
                o.guild ? self.common.el('span', { class: 'ha-guild', text: o.guild }) : self.common.el('span', { class: 'ha-meta', text: 'без гильдии' }),
                o.isMine ? self.common.el('span', { class: 'ha-badge warn', text: 'СВОЙ' }) : null,
                self._aiCache[o.nick] ? self.common.el('span', { class: 'ha-badge', text: '🤖 ' + self._aiCache[o.nick].chance + '%' }) : null,
                self.common.el('span', { class: 'ha-meta', text: 'место ' + o.place + ' · ур ' + o.level + ' · сила ' + common.formatNumber(o.power) + (o.ratio ? ' · x' + o.ratio : '') })
            ].filter(Boolean));
            var table = self.common.el('table', { class: 'ha-table' });
            var thead = self.common.el('tr');
            ['Герой', 'Ур', 'Зв', 'Роль', 'Рамка', 'Тир'].forEach(function (h) {
                thead.appendChild(self.common.el('th', { text: h }));
            });
            if (self._opt.stats) thead.appendChild(self.common.el('th', { text: 'Стейты' }));
            table.appendChild(thead);
            o.heroes.forEach(function (h) {
                var tr = self.common.el('tr');
                tr.appendChild(self.common.el('td', { text: h.name }));
                tr.appendChild(self.common.el('td', { text: h.level }));
                tr.appendChild(self.common.el('td', { text: h.stars }));
                tr.appendChild(self.common.el('td', { text: h.role }));
                tr.appendChild(self.common.el('td', { class: 'ha-frame', text: h.frame }));
                tr.appendChild(self.common.el('td', { text: h.tier == null ? '—' : h.tier }));
                if (self._opt.stats) {
                    tr.appendChild(self.common.el('td', {
                        class: 'ha-stats',
                        text: 'hp ' + common.formatNumber(h.hp) + ' · сил ' + h.str + ' · инт ' + h.int + ' · лов ' + h.agi + ' · брон ' + h.arm + ' · маг ' + h.mp
                    }));
                }
                table.appendChild(tr);
                if (self._opt.gear && h.gear !== '—') {
                    var gr = self.common.el('tr');
                    var gd = self.common.el('td', { class: 'ha-gear', text: h.gear });
                    gd.colSpan = self._opt.stats ? 7 : 6;
                    gr.appendChild(gd);
                    table.appendChild(gr);
                }
            });
            var card = self.common.el('div', { class: 'ha-card' }, [head, table]);
            if (self._opt.pet) {
                card.appendChild(self.common.el('div', {
                    class: 'ha-pet' + (o.pet ? '' : ' missing'),
                    text: o.pet ? '🐾 ' + o.pet.text : '⚠ ПИТОМЕЦ ОТСУТСТВУЕТ'
                }));
            }
            if (self._aiCache[o.nick]) {
                card.appendChild(self.common.el('div', {
                    class: 'ha-meta', text: '🤖 сборка: ' + self._aiCache[o.nick].team.join(', ')
                }));
            }
            if (o.hidden.length) {
                var badges = self.common.el('div');
                o.hidden.forEach(function (h) {
                    badges.appendChild(self.common.el('span', { class: 'ha-badge warn', text: 'скрыто: ' + h }));
                });
                card.appendChild(badges);
            }
            self._body.appendChild(card);
        });
    }

    _export() {
        var data = JSON.stringify({ time: this.lastRun, opponents: this._intel, ai: this._aiCache }, null, 2);
        var blob = new Blob([data], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = this.common.el('a', { href: url, download: 'arena-intel.json' });
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        this.success('⤓ разведка экспортирована в arena-intel.json');
    }

    /** Наблюдатель живёт с активации модуля и не зависит от панели. */
    _ensureWatch() {
        if (!this._timer) this._startWatch();
    }

    _startWatch() {
        this._stopWatch();
        var self = this;
        this._timer = setInterval(function () {
            if (!self.common.player()) return;
            var top = self.common.classOf(self.common.windows.top()) || '';
            var inArena = top.indexOf('ArenaPopup') !== -1;
            if (self._root) self._root.style.visibility = inArena ? 'visible' : 'hidden';
            if (inArena && !self._wasInArena) {
                self._wasInArena = true;
                self._onArenaOpened();
            } else if (!inArena && self._wasInArena) {
                self._wasInArena = false;
                self._unmarkClanButtons();
            }
            if (inArena && !self.core.stopped) self._refresh(false);
        }, 1200);
    }

    _onArenaOpened() {
        var opts = this._opt;
        if (opts.autoPanel && !this._enabled) {
            this._enabled = true;
            this._mount();
            this._intel = this._read();
            this.lastRun = Date.now();
            this._render();
            this.info('🛡 панель включена автоматически');
        }
        if (opts.autoScout) {
            this.action('👁 авто-разведка');
            var list = this._read();
            this._intel = list;
            this.lastRun = Date.now();
            this._render();
            this.log('авто-разведка: ' + list.length + ' противников', 'success');
        }
        if (opts.autoMark) {
            var n = this._markOwnClanButtons();
            if (n) this.success('🎯 авто-помечено «Свой»: ' + n);
        }
        this._applyChances();
    }

    _stopWatch() {
        if (this._timer) clearInterval(this._timer);
        this._timer = null;
    }

    /* ============================ ПОМЕТКА «СВОЙ» ============================ */

    _myClanId() {
        var pl = this.common.player();
        if (!pl) return null;
        var self = this;
        var out = null, seen = new WeakSet(), q = [{ o: pl, d: 0 }];
        while (q.length && !out && q.length < 1500) {
            var it = q.shift(), o = it.o;
            if (!o || typeof o !== 'object' || seen.has(o) || it.d > 3) continue;
            seen.add(o);
            if (self.common.classOf(o) === CLS.clanPrivate) {
                var id = self.common.callGet(o, 'get_id');
                if (typeof id === 'number') out = id;
                continue;
            }
            Object.keys(o).forEach(function (k) {
                if (k.indexOf('__') === 0) return;
                var v; try { v = o[k]; } catch (e) { return; }
                if (v && typeof v === 'object') q.push({ o: v, d: it.d + 1 });
            });
        }
        return out;
    }

    _arenaClip() {
        var arena = null;
        this.common.windows.stack().forEach(function (w) {
            if (arena) return;
            if (this.common.classOf(w) === CLS.popup) arena = w;
        }.bind(this));
        if (!arena) return null;
        var clip = null;
        Object.keys(arena).forEach(function (k) {
            if (clip) return;
            var v; try { v = arena[k]; } catch (e) { return; }
            if (v && this.common.classOf(v) === CLS.clip) clip = v;
        }.bind(this));
        return clip;
    }

    _childrenOf(o) {
        if (!o || typeof o !== 'object') return null;
        var num = this.common.callGet(o, 'get_numChildren');
        var keys = Object.keys(o), fb = null;
        for (var i = 0; i < keys.length; i++) {
            var v; try { v = o[keys[i]]; } catch (e) { continue; }
            if (!Array.isArray(v) || !v.length) continue;
            var ok = true;
            for (var j = 0; j < v.length && j < 3; j++) {
                if (!v[j] || typeof v[j] !== 'object' || !this.common.classOf(v[j])) { ok = false; break; }
            }
            if (!ok) continue;
            if (typeof num === 'number' && v.length === num) return v;
            if (!fb) fb = v;
        }
        return fb;
    }

    _tree(root, cap) {
        var out = [], seen = new WeakSet(), q = [{ o: root, d: 0 }];
        while (q.length && out.length < (cap || 4000)) {
            var it = q.shift(), o = it.o;
            if (!o || typeof o !== 'object' || seen.has(o) || it.d > 12) continue;
            seen.add(o); out.push(o);
            var kids = this._childrenOf(o);
            if (kids) for (var i = 0; i < kids.length; i++) q.push({ o: kids[i], d: it.d + 1 });
        }
        return out;
    }

    _clipNameField(nodes) {
        for (var i = 0; i < nodes.length; i++) {
            var nm = this.common.callGet(nodes[i], 'get_name');
            if (typeof nm !== 'string' || !nm) continue;
            var keys = Object.keys(nodes[i]);
            for (var k = 0; k < keys.length; k++) {
                if (keys[k].indexOf('__') === 0) continue;
                var v; try { v = nodes[i][keys[k]]; } catch (e) { continue; }
                if (typeof v === 'string' && v === nm) return keys[k];
            }
        }
        return null;
    }

    _attackButtons(arena) {
        var self = this;
        var wraps = [], seen = new WeakSet(), q = [{ o: arena, d: 0 }], n = 0;
        while (q.length && n < 12000) {
            var it = q.shift(), o = it.o;
            if (!o || typeof o !== 'object' || seen.has(o) || it.d > 8) continue;
            seen.add(o); n++;
            if (self.common.classOf(o) === CLS.button) wraps.push(o);
            Object.keys(o).forEach(function (k) {
                if (k.indexOf('__') === 0) return;
                var v; try { v = o[k]; } catch (e) { return; }
                if (Array.isArray(v)) {
                    for (var i = 0; i < v.length; i++) {
                        if (v[i] && typeof v[i] === 'object') q.push({ o: v[i], d: it.d + 1 });
                    }
                } else if (v && typeof v === 'object') q.push({ o: v, d: it.d + 1 });
            });
        }
        return wraps;
    }

    _labelText(node) {
        if (!node) return null;
        var d = this.common.callGet(node, 'get_data');
        if (typeof d === 'string' && d) return d;
        var list = this._tree(node, 400);
        for (var i = 1; i < list.length; i++) {
            var v = this.common.callGet(list[i], 'get_data');
            if (typeof v === 'string' && v) return v;
        }
        return null;
    }

    _attackRecordFor(cardNode, wraps, nameField) {
        var self = this;
        var nodes = self._tree(cardNode);
        var btn = null, nickNode = null;
        for (var i = 1; i < nodes.length; i++) {
            var nm = nodes[i][nameField];
            if (nm === 'button_attack' && !btn) btn = nodes[i];
            if (nm === 'tf_nickname' && !nickNode) nickNode = nodes[i];
        }
        if (!btn || !nickNode) return null;
        var wrap = null;
        for (var j = 0; j < wraps.length; j++) {
            if (self.common.callGet(wraps[j], 'get_container') === btn) { wrap = wraps[j]; break; }
        }
        if (!wrap) return null;
        var nick = self._labelText(nickNode);
        if (typeof nick !== 'string') return null;
        return { btn: btn, wrap: wrap, nick: nick };
    }

    _markOwnClanButtons() {
        this._unmarkClanButtons();
        if (!this._intel.length) this._intel = this._read();
        var clip = this._arenaClip();
        if (!clip) return 0;
        var myId = this._myClanId();
        if (typeof myId !== 'number') return 0;
        var container = this.common.callGet(clip, 'get_container');
        if (!container) return 0;
        var nodes = this._tree(container);
        var nameField = this._clipNameField(nodes);
        if (!nameField) return 0;

        var cards = [];
        for (var i = 0; i < nodes.length; i++) {
            var nm = nodes[i][nameField];
            if (typeof nm === 'string' && nm.indexOf('enemy$') === 0) cards.push(nodes[i]);
        }

        var wraps = this._attackButtons(this.common.windows.stack().filter(function (w) {
            return this.common.classOf(w) === CLS.popup;
        }.bind(this))[0]);

        var enemyMap = {};
        this._intel.forEach(function (o) { enemyMap[o.nick] = o; });

        var self = this;
        var count = 0;
        var nicks = [];
        cards.forEach(function (card) {
            var rec = self._attackRecordFor(card, wraps, nameField);
            if (!rec) return;
            nicks.push(rec.nick);
            var info = enemyMap[rec.nick];
            if (!info || !info.isMine) return;
            var wasLabel = self.common.callGet(rec.wrap, 'get_label');
            var wasEnabled = self.common.callGet(rec.wrap, 'get_isEnabled');
            if (typeof wasLabel !== 'string' || typeof wasEnabled !== 'boolean') return;
            var sm = self._semantics(rec.wrap);
            var labelSet = sm['set_label'], enabledSet = sm['set_isEnabled'];
            if (!labelSet || !enabledSet) return;
            try {
                rec.wrap[labelSet]('Свой');
                rec.wrap[enabledSet](false);
                self._marked.push({ wrap: rec.wrap, nick: rec.nick, label: wasLabel, enabled: wasEnabled });
                count++;
                self.log('🎯 помечен: ' + rec.nick + ' («Свой»)', 'success');
            } catch (e) { /* ignore */ }
        });
        if (!count && cards.length) {
            this.log('пометка: myId=' + myId +
                ' | карточек=' + cards.length +
                ' | ники экрана=' + nicks.join(',') +
                ' | ники разведки=' + this._intel.map(function (o) { return o.nick; }).join(',') +
                ' | своих в разведке=' + this._intel.filter(function (o) { return o.isMine; }).length, 'warn');
        }
        return count;
    }

    _unmarkClanButtons() {
        var self = this;
        var count = 0;
        this._marked.forEach(function (rec) {
            var sm = self._semantics(rec.wrap);
            var labelSet = sm['set_label'], enabledSet = sm['set_isEnabled'];
            if (!labelSet || !enabledSet) return;
            try {
                rec.wrap[labelSet](rec.label);
                rec.wrap[enabledSet](rec.enabled);
                count++;
            } catch (e) { /* ignore */ }
        });
        this._marked = [];
        return count;
    }

    _semantics(obj) {
        var out = {}, p = Object.getPrototypeOf(obj);
        while (p) {
            var m = p['__properties__'];
            if (m) { for (var k in m) { var s = String(m[k]); if (!(s in out)) out[s] = k; } }
            p = Object.getPrototypeOf(p);
        }
        return out;
    }

    /* ============================ ИИ-ШАНСЫ ============================ */

    /** Поддомен воркера: только то, что между префиксом и суффиксом. */
    _aiSub() {
        var v = this.common.storage.get('arena.aiSub', '');
        if (typeof v !== 'string' || !v) {
            /* совместимость: раньше сохранялся полный URL */
            v = this.common.storage.get('arena.aiWorker', '');
        }
        v = String(v || '').trim();
        if (!v) return '';
        var i = v.indexOf(AI_WORKER_SUFFIX);
        if (i !== -1) v = v.slice(0, i);
        var p = v.indexOf('://');
        if (p !== -1) v = v.slice(p + 3);
        var h = v.indexOf('hwui-ai-proxy.');
        if (h !== -1) v = v.slice(h + 'hwui-ai-proxy.'.length);
        var slash = v.indexOf('/');
        if (slash !== -1) v = v.slice(0, slash);
        return v;
    }

    _setAiSub(v) {
        var sub = String(v || '').trim();
        this.common.storage.set('arena.aiSub', sub);
        this.info('AI worker: ' + (sub ? this._aiWorkerUrl() : 'не задан'));
    }

    _aiWorkerUrl() {
        var sub = this._aiSub();
        return sub ? AI_WORKER_PREFIX + sub + AI_WORKER_SUFFIX : '';
    }

    _aiStats(obj) {
        var out = {};
        AI_STAT_MAP.forEach(function (p) {
            var v = obj ? obj[p[1]] : null;
            out[p[0]] = typeof v === 'number' ? v : null;
        });
        return out;
    }

    _aiFrame(entry) {
        var eq = this.common.callGet(entry, 'get_equipment');
        var chain = this._chainOf(eq);
        return chain ? this._frame(this.common.callGet(chain.node, 'get_color')) : '—';
    }

    _aiMyHeroes() {
        var hm = this.core.module('heroes');
        if (!hm) return [];
        var self = this;
        return hm._heroes().slice(0, 13).map(function (h) {
            var e = h.entry;
            var lv = self.common.callGet(e, 'get_level');
            var level = lv && typeof lv.level === 'number' ? lv.level : null;
            var stars = null;
            var so = self.common.callGet(e, 'get_star');
            if (so) Object.keys(so).forEach(function (k) {
                if (stars !== null || k.indexOf('__') === 0) return;
                var v; try { v = so[k]; } catch (x) { return; }
                if (v && typeof v === 'object' && (self.common.classOf(v) || '').indexOf('EvolutionStar') !== -1) {
                    var id = self.common.callGet(v, 'get_id');
                    if (typeof id === 'number') stars = id;
                }
            });
            return {
                name: h.name, power: h.power, level: level, stars: stars,
                role: self._role(self.common.callGet(e, 'get_hero')),
                frame: self._aiFrame(e),
                stats: self._aiStats(self.common.callGet(e, 'get_battleStats'))
            };
        });
    }

    _aiEnemies() {
        var self = this;
        return this._enemies().slice(0, 3).map(function (en) {
            var teams = self._arrayByElemClass(en, 'BattleTeam');
            var team = teams && teams[0];
            var wraps = team ? (self._arrayByElemClass(team, 'HeroEntryValueObject') || []) : [];
            var hs = wraps.map(function (w) {
                var entry = self.common.callGet(w, 'get_heroEntry');
                return {
                    name: self.common.callGet(w, 'get_name'),
                    level: self.common.callGet(w, 'get_level'),
                    stars: self.common.callGet(w, 'get_starCount'),
                    role: self._role(self.common.callGet(w, 'get_hero')),
                    frame: self._aiFrame(entry),
                    stats: self._aiStats(self.common.callGet(w, 'get_battleStats'))
                };
            });
            var petVo = team ? self._fieldByClass(team, 'game.mediator.gui.popup.pet.PetEntryValueObject') : null;
            var pet = null;
            if (petVo) pet = {
                name: self.common.callGet(petVo, 'get_name'),
                level: self.common.callGet(petVo, 'get_level'),
                stars: self.common.callGet(petVo, 'get_starCount'),
                frame: self._frame(self.common.callGet(petVo, 'get_color'))
            };
            return {
                nick: self.common.callGet(en, 'get_nickname'),
                teamPower: team ? self.common.callGet(team, 'get_power') : null,
                heroes: hs, pet: pet
            };
        });
    }

    _aiPrompt() {
        return {
            game: 'Hero Wars (браузерная онлайн RPG), режим Арена',
            statsLegend: {
                hp: 'здоровье', str: 'сила', int: 'интеллект', agi: 'ловкость', arm: 'броня',
                mgpw: 'магическая сила', phya: 'физическая атака', mgrs: 'магическое сопротивление',
                dod: 'уклонение', armp: 'пробитие брони', phycc: 'шанс критического удара',
                lifst: 'вампиризм', mgpr: 'пробитие магии'
            },
            myHeroes: this._aiMyHeroes(),
            enemies: this._aiEnemies(),
            task: 'Для каждого противника из enemies выбери лучшую пятёрку из myHeroes (контр-состав под его роли) и оцени вероятность моей победы. ' +
                'Калибровка: сравни суммарную power выбранной пятёрки с teamPower противника. При равной мощи база 50%; каждые +10% мощи моей пятёрки дают约 +5 п.п., каждые -10% —约 -5 п.п.; контр-состав корректирует не более чем на 15 п.п. Итог строго 0-100. ' +
                'В team только имена из myHeroes[].name, ровно 5, без повторов. В nick — nick противника. Ответ строго JSON в формате responseFormat, без пояснений.',
            responseFormat: {
                type: 'array',
                description: '3 объекта, по одному на противника',
                items: { nick: 'string', winChance: 'number 0-100', team: 'array из 5 имён' }
            },
            example: [{ nick: 'ТестовыйПротивник', winChance: 50, team: ['ГеройА', 'ГеройБ', 'ГеройВ', 'ГеройГ', 'ГеройД'] }]
        };
    }

    _extractJson(text) {
        var s = text.indexOf('{'), a = text.indexOf('[');
        var start = (a !== -1 && (s === -1 || a < s)) ? a : s;
        if (start === -1) return null;
        var open = text.charAt(start), close = open === '{' ? '}' : ']';
        var depth = 0, inStr = false, esc = false;
        for (var i = start; i < text.length; i++) {
            var c = text.charAt(i);
            if (inStr) {
                if (esc) esc = false;
                else if (c === '\\') esc = true;
                else if (c === '"') inStr = false;
                continue;
            }
            if (c === '"') { inStr = true; continue; }
            if (c === open) depth++;
            else if (c === close) { depth--; if (depth === 0) return text.slice(start, i + 1); }
        }
        return null;
    }

    _aiList(resp) {
        var parsed = null;
        if (resp && typeof resp === 'object') parsed = resp;
        else if (typeof resp === 'string') {
            var slice = this._extractJson(resp);
            if (slice) { try { parsed = JSON.parse(slice); } catch (e) { return null; } }
        }
        if (!parsed) return null;
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed.result)) return parsed.result;
        return null;
    }

    async aiChances() {
        if (!this.requireGame()) return false;
        var self = this;
        return this.guard('шансы ИИ', async () => {
            var url = self._aiWorkerUrl();
            if (!url) { self.warn('⚠ задай URL воркера в панели «Разведка арены»'); return false; }
            if (self._aiBusy) { self.warn('ИИ уже считает'); return false; }
            self._aiBusy = true;
            try {
                var prompt = self._aiPrompt();
                if (!prompt.myHeroes.length || !prompt.enemies.length) {
                    self.warn('⛔ нет данных для ИИ'); return false;
                }
                self.action('🤖 запрос шансов…');
                var t0 = Date.now();
                var r = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: AI_MODEL,
                        messages: [
                            { role: 'system', content: 'Ты аналитик по игре Hero Wars. Отвечай строго JSON без markdown.' },
                            { role: 'user', content: JSON.stringify(prompt) }
                        ]
                    })
                });
                if (r.status !== 200) { self.error('⛔ Worker status=' + r.status); return false; }
                var j = await r.json();
                var list = self._aiList(j && j.result && j.result.response);
                if (!Array.isArray(list) || list.length !== prompt.enemies.length) {
                    self.error('⛔ ответ ИИ не разобран'); return false;
                }
                var myNames = prompt.myHeroes.map(function (h) { return h.name; });
                var ok = 0;
                list.forEach(function (it) {
                    var nick = it && it.nick, ch = it && it.winChance, team = it && it.team;
                    if (typeof nick !== 'string' || typeof ch !== 'number' || ch < 0 || ch > 100) return;
                    if (!Array.isArray(team) || team.length !== 5) return;
                    if (!team.every(function (n) { return myNames.indexOf(n) !== -1; })) return;
                    self._aiCache[nick] = { chance: ch, team: team };
                    ok++;
                    self.log('🤖 ' + nick + ' → ' + ch + '% | ' + team.join(', '), 'success');
                });
                self.log('🤖 время=' + ((Date.now() - t0) / 1000).toFixed(1) + 'с | валидных=' + ok + '/' + list.length,
                    ok === list.length ? 'success' : 'warn');
                self._applyChances();
                if (self._enabled) self._render();
                return ok > 0;
            } finally { self._aiBusy = false; }
        });
    }

    _applyChances() {
        var clip = this._arenaClip();
        if (!clip) return 0;
        var container = this.common.callGet(clip, 'get_container');
        if (!container) return 0;
        var nodes = this._tree(container);
        var nameField = this._clipNameField(nodes);
        if (!nameField) return 0;

        var current = {};
        this._intel.forEach(function (o) { current[o.nick] = o; });
        var self = this;
        Object.keys(this._aiCache).forEach(function (k) {
            if (!current[k]) delete self._aiCache[k];
        });

        var cards = nodes.filter(function (o) {
            var nm = o[nameField];
            return typeof nm === 'string' && nm.indexOf('enemy$') === 0;
        });
        var btns = [];
        cards.forEach(function (c) {
            var sub = self._tree(c);
            for (var i = 1; i < sub.length; i++) {
                if (sub[i][nameField] === 'button_attack') { btns.push(sub[i]); break; }
            }
        });
        var same = this._btnNodes && this._btnNodes.length === btns.length &&
            btns.every(function (b, i) { return b === self._btnNodes[i]; });
        if (!same || !this._wrapsCache) {
            var arena = this.common.windows.stack().filter(function (w) {
                return this.common.classOf(w) === CLS.popup;
            }.bind(this))[0];
            this._wrapsCache = this._attackButtons(arena);
            this._btnNodes = btns;
        }
        var wraps = this._wrapsCache;

        var count = 0;
        cards.forEach(function (card) {
            var rec = self._attackRecordFor(card, wraps, nameField);
            if (!rec) return;
            var info = current[rec.nick];
            var own = !!(info && info.isMine);
            var c = self._aiCache[rec.nick];
            var want = own ? 'Свой' : (c ? '~' + c.chance + '%' : 'Напасть');
            var wantEn = !own;
            var cur = self.common.callGet(rec.wrap, 'get_label');
            var curEn = self.common.callGet(rec.wrap, 'get_isEnabled');
            if (cur === want && curEn === wantEn) return;
            var sm = self._semantics(rec.wrap);
            var setL = sm['set_label'], setE = sm['set_isEnabled'];
            if (!setL || !setE) return;
            try {
                rec.wrap[setL](want);
                rec.wrap[setE](wantEn);
                count++;
                if (own) self.log('🎯 помечен: ' + rec.nick + ' («Свой»)', 'success');
            } catch (e) { /* ignore */ }
        });
        this._marked = cards.length ? this._intel.filter(function (o) {
            return o.isMine;
        }).map(function (o) { return { nick: o.nick }; }) : [];
        return count;
    }
}

HWUI.define(ArenaModule);

})(typeof window !== 'undefined' ? window : globalThis);