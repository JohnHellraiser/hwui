/* =====================================================================
 * HWUI 2.0 — modules/arena.js
 * Арена: разведка противников + живая панель поверх попапа арены.
 *
 * Читает только модель (ни одной RPC-отправки):
 *   • противники: класс ArenaEnemy, команда BattleTeam, обёртки героев
 *     HeroEntryValueObject;
 *   • герой: уровень/звёзды обёртки, роль get_localizedExtendedRoleList
 *     («Целитель (Поддержка)»), рамка узла зачарования get_color -> ident
 *     в английском виде (red, orange++), снаряжение по слотам цепочки
 *     (get_name / get_color / get_heroLevel / get_enchantMultiplier),
 *     get_skillTierAvailable, стейты именованными методами BattleStats;
 *   • питомец: PetEntryValueObject -> get_color (рамка), get_starCount,
 *     get_level; отсутствие подсвечивается явно;
 *   • гильдия: get_clanInfo -> get_title (жирным в панели);
 *   • скрытое сервером помечается бейджами (слоты cf=-1, умения/скины).
 *
 * Панель — DOM-оверлей, привязанный к прямоугольнику canvas: не трогает
 * Starling display list, переживает обновления интерфейса. Постоянная
 * панель управления: обновление, позиция, тема, масштаб, прозрачность,
 * компактность, колонки снаряжения/стейтов/питомца, экспорт JSON, закрытие.
 *
 * Правила переноса: ни одного обфусцированного имени (поиск по классам и
 * форме), ни одного console.log (только лог ядра), остановка через ядро.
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
    popup: 'game.view.popup.arena.ArenaPopup'
};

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
    '.ha-ctl{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:7px 10px;border-bottom:1px solid var(--line);',
    '  background:rgba(0,0,0,.25)}',
    '.ha-ctl label{display:inline-flex;align-items:center;gap:4px;color:var(--dim);font-size:.85em;white-space:nowrap}',
    '.ha-ctl select,.ha-ctl button{background:var(--surface);color:var(--ink);border:1px solid var(--line);',
    '  border-radius:6px;padding:3px 7px;font:inherit;cursor:pointer;transition:border-color .15s,box-shadow .15s,transform .1s}',
    '.ha-ctl select:hover,.ha-ctl button:hover{border-color:var(--a);box-shadow:0 0 10px var(--glow)}',
    '.ha-ctl button:active{transform:scale(.94)}',
    '.ha-ctl input[type=range]{width:70px;accent-color:var(--a);cursor:pointer}',
    '.ha-ctl input[type=checkbox]{accent-color:var(--a);cursor:pointer}',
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
        this._opt = {
            position: 'right', theme: 'gold', scale: 1, opacity: 0.96,
            compact: false, gear: true, stats: true, pet: true
        };
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Арена: разведка трёх противников (роль, рамка, снаряжение по слотам, ' +
                'зачарование, тир умений, стейты, питомец с рамкой, гильдия) и живая ' +
                'панель поверх попапа арены. Только чтение модели.',
            actions: [
                { label: 'Разведка арены', action: 'scout' },
                { label: 'Панель в арене', action: 'togglePanel' }
            ]
        };
    }

    status() {
        var out = { режим: this._enabled ? 'панель включена' : 'ожидание' };
        try {
            out.противников = this._enemies().length;
            if (this._intel.length) out['обновлено'] = this.common.formatTime(this.lastRun);
        } catch (e) { out.противников = '—'; }
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Разведка арены', 'scout', P.PRIMARY, { icon: '👁' }),
            this.button(this._enabled ? 'Скрыть панель' : 'Панель в арене', 'togglePanel', P.PRIMARY + 1, { icon: '🛡' })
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
                ' | гильдия ' + (o.guild || '—'));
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
        return true;
    }

    togglePanel() {
        if (!this.requireGame()) return false;
        this._enabled = !this._enabled;
        if (this._enabled) {
            this._intel = this._read();
            this.lastRun = Date.now();
            this._mount();
            this._startWatch();
            this.success('🛡 панель разведки включена — открой арену');
        } else {
            this._stopWatch();
            this._unmount();
            this.info('панель разведки скрыта');
        }
        return true;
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

    /* узел цепочки зачарования: объект-поле с массивом из 6 объектов */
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

    _stat(stats, name) {
        if (!stats || typeof stats[name] !== 'function') return null;
        try { var v = stats[name](); return typeof v === 'number' ? v : null; } catch (e) { return null; }
    }

    _read() {
        var self = this;
        var common = this.common;
        var pl = common.player();
        var myTeam = common.battleTeamByMechanic(pl, 'arena');
        var myPower = myTeam ? Number(common.callGet(myTeam, 'get_power')) : 0;
        return this._enemies().slice(0, 3).map(function (en) {
            var clan = common.callGet(en, 'get_clanInfo');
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
                var slotsHidden = false;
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
                if (eq) {
                    var cf = null;
                    Object.keys(eq).forEach(function (k) {
                        var v; try { v = eq[k]; } catch (e) { return; }
                        if (Array.isArray(v) && v.length === 6 && v.every(function (x) { return typeof x === 'number'; })) cf = v;
                    });
                    if (cf && cf.every(function (x) { return x === -1; })) slotsHidden = true;
                }
                if (entry && !common.semMap(entry).get_skillData) hidden.push('умения');
                if (entry && !common.semMap(entry).get_skinData) hidden.push('скины');
                if (slotsHidden) hidden.push('слоты снаряжения');
                var stats = entry ? common.callGet(entry, 'get_battleStats') : null;
                return {
                    name: common.callGet(w, 'get_name'),
                    level: common.callGet(w, 'get_level'),
                    stars: common.callGet(w, 'get_starCount'),
                    role: self._role(desc),
                    frame: frame,
                    tier: tier,
                    gear: gear,
                    hp: self._stat(stats, 'get_hp'),
                    str: self._stat(stats, 'get_strength'),
                    int: self._stat(stats, 'get_intelligence'),
                    agi: self._stat(stats, 'get_agility'),
                    arm: self._stat(stats, 'get_armor'),
                    mp: self._stat(stats, 'get_magicPower')
                };
            });
            var petVo = team ? self._fieldByClass(team, CLS.petVo) : null;
            var pet = null;
            if (petVo) {
                var pe = self._fieldByClass(petVo, CLS.petEntry) || petVo;
                pet = {
                    text: common.callGet(petVo, 'get_name') +
                        ' | ур ' + self._num(common.callGet(pe, 'get_level')) +
                        ' | зв ' + common.callGet(petVo, 'get_starCount') +
                        ' | рамка ' + self._frame(common.callGet(pe, 'get_color') || common.callGet(petVo, 'get_color'))
                };
            }
            var uniq = hidden.filter(function (x, i) { return hidden.indexOf(x) === i; });
            return {
                nick: common.callGet(en, 'get_nickname'),
                place: common.callGet(en, 'get_place'),
                level: common.callGet(en, 'get_level'),
                guild: clan ? common.callGet(clan, 'get_title') : null,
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
        var t = THEMES[this._opt.theme];
        var root = this.common.el('div', { class: 'hwui-arena' });
        this._root = root;
        this._applyTheme();

        var head = this.common.el('div', { class: 'ha-head' }, [
            this.common.el('span', { class: 'ha-title', text: 'РАЗВЕДКА АРЕНЫ' }),
            this.common.el('span', { class: 'ha-sub' })
        ]);
        this._sub = head.lastChild;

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
        ctl.appendChild(this.common.el('label', {}, [document.createTextNode('фон'), range(0.5, 1, 0.02, this._opt.opacity, function (v) { self._opt.opacity = v; self._applyTheme(); })]));
        ctl.appendChild(check('компакт', this._opt.compact, function (v) { self._opt.compact = v; self._applyTheme(); }));
        ctl.appendChild(check('снаряжение', this._opt.gear, function (v) { self._opt.gear = v; self._render(); }));
        ctl.appendChild(check('стейты', this._opt.stats, function (v) { self._opt.stats = v; self._render(); }));
        ctl.appendChild(check('питомец', this._opt.pet, function (v) { self._opt.pet = v; self._render(); }));
        ctl.appendChild(btn('⤓', 'Экспорт JSON', function () { self._export(); }));
        ctl.appendChild(btn('✕', 'Закрыть панель', function () { self.togglePanel(); }));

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
        if (!force && sig === this._sig) return;
        this._sig = sig;
        this._intel = list;
        this.lastRun = Date.now();
        this._render();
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
                self.common.el('span', { class: 'ha-meta', text: 'место ' + o.place + ' · ур ' + o.level + ' · сила ' + common.formatNumber(o.power) + (o.ratio ? ' · x' + o.ratio : '') })
            ]);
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
        var data = JSON.stringify({ time: this.lastRun, opponents: this._intel }, null, 2);
        var blob = new Blob([data], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = this.common.el('a', { href: url, download: 'arena-intel.json' });
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        this.success('⤓ разведка экспортирована в arena-intel.json');
    }

    _startWatch() {
        this._stopWatch();
        var self = this;
        this._timer = setInterval(function () {
            if (!self._root) return;
            var top = self.common.classOf(self.common.windows.top()) || '';
            var inArena = top.indexOf('ArenaPopup') !== -1;
            self._root.style.visibility = inArena ? 'visible' : 'hidden';
            if (inArena && !self.core.stopped) self._refresh(false);
        }, 1200);
    }

    _stopWatch() {
        if (this._timer) clearInterval(this._timer);
        this._timer = null;
    }
}

HWUI.define(ArenaModule);

})(typeof window !== 'undefined' ? window : globalThis);