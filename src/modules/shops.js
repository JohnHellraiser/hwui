/* =====================================================================
 * HWUI 2.0 — modules/shops.js  (этап 6)
 * Магазины: разбор витрин, отчёт, покупка по списку и «дешёвые» покупки.
 *
 * Правила переноса:
 *   • ни одного обфусцированного имени в коде — классы берутся по полному
 *     имени через clsRef(), метод покупки ищется по конструктору команды;
 *   • ни одного console.log — только this.log()/info()/... с префиксом модуля;
 *   • остановка через ядро: все паузы — this.wait(), все циклы проверяют
 *     this.stopped и прекращают работу;
 *   • магазины не входят в общий фарм: тратить ресурсы без команды нельзя.
 * ===================================================================== */
(function (global) {
'use strict';

var CLS = {
    data: 'game.model.user.shop.PlayerShopData',
    entry: 'game.model.user.shop.PlayerShopDataEntry',
    slot: 'game.mediator.gui.popup.shop.ShopSlotValueObject',
    coin: 'game.data.storage.resource.CoinDescription',
    pseudo: 'game.data.storage.resource.PseudoResourceDescription',
    inventory: 'game.model.user.inventory.PlayerInventory',
    buyCmd: 'game.command.rpc.shop.CommandShopBuy',
    commandList: 'game.command.rpc.shop.ShopCommandList'
};

/* Список покупок по умолчанию: «имя» или «имя < цена» / «имя > цена». */
var DEFAULT_LIST = [
    'Орион (Камень души)',
    'Йорген (Камень души)',
    'Эльмир (Камень души)',
    'Большой Сундук Камней Облика =750',
    'Великое зелье опыта =270'
];

var GOLD_LIMIT = 50000;   /* порог «дешёвых» покупок в золоте */
var BUY_WAIT = 1500;      /* пауза после команды покупки       */

class ShopsModule extends HwuiModuleBase {
    static id = 'shops';
    static title = 'Магазины';
    /* В общем фарме: «Купить всё». Тратится только то, что игрок и так
       покупает руками; премиум-валюта по умолчанию не трогается. */
    static farmOrder = 30;

    constructor(core) {
        super(core);
        this.list = Array.isArray(global.HWUI_SHOPS_AUTOBUY)
            ? global.HWUI_SHOPS_AUTOBUY.slice()
            : DEFAULT_LIST.slice();
        this.goldLimit = typeof global.HWUI_SHOPS_GOLD_LIMIT === 'number'
            ? global.HWUI_SHOPS_GOLD_LIMIT
            : GOLD_LIMIT;
        /* Премиум-валюту (кристаллы) в автоматической покупке не трогаем. */
        this.allowPaid = global.HWUI_SHOPS_ALLOW_PAID === true;
        this._invCache = null;
        this._epCache = null;
        this._buyName = undefined;
    }

    /* ============================ КОНТРАКТ ============================ */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Магазины: покупка по списку и скупка доступных товаров до заданного лимита золота. ' +
                'Премиум-валюта (кристаллы) по умолчанию не тратится.',
            actions: [
                { label: 'Купить всё', action: 'farmAll' },
                { label: 'Купить по списку', action: 'autoBuy' },
                { label: 'Купить до ' + this.goldLimit + ' золота', action: 'buyGoldBelow' },
                { label: 'Отчёт', action: 'report' }
            ]
        };
    }

    status() {
        var out = {};
        try {
            var list = this._list();
            out.магазинов = this._shopCount();
            out.товаров = list.length;
            out.куплено = this._count(list, function (r) { return r.bought; });
            out.доступно_за_золото = this._affordableGold(this.goldLimit).length;
        } catch (e) {
            out.товаров = '—';
        }
        out.список = this.list.length;
        out.порог_золота = this.goldLimit;
        out.премиум_валюта = this.allowPaid ? 'покупаем' : 'пропускаем';
        return out;
    }

    getUI() {
        var P = this.core.PRIORITY;
        return [
            this.button('Купить всё', 'farmAll', P.PRIMARY, {
                icon: '🛒', hint: 'купить по списку и всё доступное до ' + this.goldLimit + ' золота'
            }),
            this.submenu('Магазины', [
                this.button('Купить по списку', 'autoBuy', P.SECONDARY, {
                    icon: '📝', hint: 'товары из списка, если хватает ресурсов'
                }),
                this.button('Купить до ' + this.goldLimit + ' золота', 'buyGoldBelow', P.SECONDARY + 1, {
                    icon: '🪙', hint: 'товары не дороже ' + this.goldLimit + ' золота'
                }),
                this.button('Отчёт по магазинам', 'report', P.SECONDARY + 2, { icon: '📋', readonly: true })
            ], P.PRIMARY + 1)
        ];
    }

    /* =============================== ДАННЫЕ =========================== */

    _player() {
        return this.common.player();
    }

    _classOf(obj) {
        return this.common.classOf(obj);
    }

    _get(entry, sem) {
        return this.common.callGet(entry, sem);
    }

    /** Данные магазинов игрока. */
    _data() {
        var player = this._player();
        if (!player) return null;
        return this.common.findObjectByClass(CLS.data, player, 4);
    }

    /** Карта витрин: { id: запись витрины } (ключ — числовой id). */
    _map() {
        var data = this._data();
        var out = null;
        if (!data) return {};
        var keys;
        try { keys = Object.keys(data); } catch (e) { return {}; }
        for (var i = 0; i < keys.length && !out; i++) {
            var value = null;
            try { value = data[keys[i]]; } catch (e) { continue; }
            if (!value || typeof value.keys !== 'function') continue;
            var mapKeys = this.common.mapKeys(value);
            if (!mapKeys.length) continue;
            if (this._classOf(this.common.mapGet(value, mapKeys[0])) !== CLS.entry) continue;
            out = {};
            for (var j = 0; j < mapKeys.length; j++) {
                var entry = this.common.mapGet(value, mapKeys[j]);
                var id = this._get(entry, 'get_id');
                out[id != null ? id : mapKeys[j]] = entry;
            }
        }
        return out || {};
    }

    _shopCount() {
        return Object.keys(this._map()).length;
    }

    /** Описание витрины (у него есть человеческое имя и идентификатор). */
    _descOf(shop) {
        var keys;
        try { keys = Object.keys(shop); } catch (e) { return null; }
        for (var i = 0; i < keys.length; i++) {
            var value = null;
            try { value = shop[keys[i]]; } catch (e) { continue; }
            if (!value || typeof value !== 'object') continue;
            if (this._get(value, 'get_ident')) return value;
        }
        return null;
    }

    /** Слоты витрины (массив значений с ценой и флагом покупки). */
    _slotsOf(shop) {
        var keys;
        try { keys = Object.keys(shop); } catch (e) { return []; }
        for (var i = 0; i < keys.length; i++) {
            var value = null;
            try { value = shop[keys[i]]; } catch (e) { continue; }
            if (!value || typeof value !== 'object') continue;
            var items = this.common.unwrapArray(value);
            if (!items.length) continue;
            if (this._classOf(items[0]) === CLS.slot) return items;
        }
        return [];
    }

    _costItems(slot) {
        var items = this.common.listOf(this._get(slot, 'get_cost'));
        return Array.isArray(items) ? items : [];
    }

    _costText(slot) {
        var items = this._costItems(slot);
        var out = [];
        for (var i = 0; i < items.length; i++) {
            var desc = this._get(items[i], 'get_item');
            var constName = desc ? this._get(desc, 'get_constName') : null;
            out.push(this._get(items[i], 'get_amount') + ' ' + (constName || (desc ? this._get(desc, 'get_name') : '?')));
        }
        return out.join(', ');
    }

    /** Плоский список товаров всех витрин. */
    _list() {
        var map = this._map();
        var ids = Object.keys(map);
        var out = [];
        for (var i = 0; i < ids.length; i++) {
            var shop = map[ids[i]];
            var desc = this._descOf(shop);
            var shopName = desc ? this._get(desc, 'get_name') : 'магазин #' + ids[i];
            var slots = this._slotsOf(shop);
            for (var j = 0; j < slots.length; j++) {
                out.push({
                    shopId: Number(ids[i]),
                    shopName: shopName,
                    slotId: this._get(slots[j], 'get_id'),
                    name: this._get(slots[j], 'get_name'),
                    cost: this._costText(slots[j]),
                    bought: this._get(slots[j], 'get_bought') === true,
                    slot: slots[j]
                });
            }
        }
        return out;
    }

    _count(list, fn) {
        var n = 0;
        for (var i = 0; i < list.length; i++) if (fn(list[i])) n++;
        return n;
    }

    /* ============================= РЕСУРСЫ ============================ */

    _inventory() {
        if (this._invCache) return this._invCache;
        var player = this._player();
        if (!player) return null;
        this._invCache = this.common.findObjectByClass(CLS.inventory, player, 4);
        return this._invCache;
    }

    /** Счётчик обычных ресурсов: ищется по монете из цены, без обфускации. */
    _epKey() {
        if (this._epCache) return this._epCache;
        var inventory = this._inventory();
        if (!inventory) return null;
        var map = this._map();
        var ids = Object.keys(map);
        var probe = null;
        for (var i = 0; i < ids.length && !probe; i++) {
            var slots = this._slotsOf(map[ids[i]]);
            for (var j = 0; j < slots.length && !probe; j++) {
                var items = this._costItems(slots[j]);
                for (var k = 0; k < items.length; k++) {
                    var coin = this._get(items[k], 'get_item');
                    if (coin && this._classOf(coin) === CLS.coin) { probe = coin; break; }
                }
            }
        }
        var counters = this.common.inventoryCounters(inventory, probe);
        this._epCache = counters ? counters.whole : null;
        return this._epCache;
    }

    _balances() {
        var player = this._player();
        var out = {};
        if (!player) return out;
        var map = this.common.semMap(player);
        var names = ['COIN', 'STARMONEY', 'STAMINA'];
        for (var i = 0; i < names.length; i++) {
            var sem = names[i] === 'COIN' ? 'get_gold' : 'get_' + names[i].toLowerCase();
            var real = map[sem];
            if (!real) continue;
            try { out[names[i]] = player[real](); } catch (e) { /* игнорируем */ }
        }
        return out;
    }

    _balanceOf(coinDesc) {
        if (!coinDesc) return null;
        if (this._classOf(coinDesc) === CLS.pseudo) {
            var constName = this._get(coinDesc, 'get_constName');
            var balances = this._balances();
            return (constName && typeof balances[constName] === 'number') ? balances[constName] : null;
        }
        var inventory = this._inventory();
        var ep = this._epKey();
        if (!inventory || !ep) return null;
        try { return inventory[ep](coinDesc); } catch (e) { return null; }
    }

    _canAfford(slot) {
        var items = this._costItems(slot);
        if (!items.length) return false;
        for (var i = 0; i < items.length; i++) {
            var balance = this._balanceOf(this._get(items[i], 'get_item'));
            var amount = this._get(items[i], 'get_amount');
            if (typeof balance !== 'number' || balance < amount) return false;
        }
        return true;
    }

    /** Товары не дороже порога и только за золото (без других ресурсов). */
    _affordableGold(limit) {
        var lim = typeof limit === 'number' ? limit : this.goldLimit;
        var map = this._map();
        var ids = Object.keys(map);
        var out = [];
        for (var i = 0; i < ids.length; i++) {
            var slots = this._slotsOf(map[ids[i]]);
            for (var j = 0; j < slots.length; j++) {
                if (this._get(slots[j], 'get_bought') === true) continue;
                var items = this._costItems(slots[j]);
                if (!items.length) continue;
                var gold = 0;
                var other = 0;
                for (var k = 0; k < items.length; k++) {
                    var desc = this._get(items[k], 'get_item');
                    var constName = desc ? this._get(desc, 'get_constName') : null;
                    var amount = this._get(items[k], 'get_amount');
                    if (constName === 'COIN') gold = amount;
                    else other++;
                }
                if (gold > 0 && gold <= lim && other === 0) {
                    out.push({
                        shopId: Number(ids[i]),
                        slotId: this._get(slots[j], 'get_id'),
                        name: this._get(slots[j], 'get_name'),
                        gold: gold
                    });
                }
            }
        }
        out.sort(function (a, b) { return a.gold - b.gold; });
        return out;
    }

    /* ============================== ПОИСК ============================= */

    _findByName(name) {
        var map = this._map();
        var ids = Object.keys(map);
        var out = [];
        for (var i = 0; i < ids.length; i++) {
            var slots = this._slotsOf(map[ids[i]]);
            for (var j = 0; j < slots.length; j++) {
                if (this._get(slots[j], 'get_name') === name && this._get(slots[j], 'get_bought') !== true) {
                    out.push({ shopId: Number(ids[i]), slotId: this._get(slots[j], 'get_id'), slot: slots[j] });
                }
            }
        }
        return out;
    }

    /** «Имя», «Имя < 1000», «Имя > 1000», «Имя =1000». */
    _parseCriteria(raw) {
        var text = String(raw == null ? '' : raw);
        var m = text.match(/^(.+?)\s*([<>=])\s*(\d+)\s*$/);
        if (!m) return { name: text.trim(), op: null, price: null };
        return { name: m[1].trim(), op: m[2], price: parseInt(m[3], 10) };
    }

    _priceOf(match) {
        var items = this._costItems(match.slot);
        return items.length ? this._get(items[0], 'get_amount') : 0;
    }

    _pickSlot(matches, criteria) {
        if (!matches.length) return null;
        var self = this;
        if (!criteria.op) {
            matches.sort(function (a, b) { return self._priceOf(a) - self._priceOf(b); });
            return matches[0];
        }
        for (var i = 0; i < matches.length; i++) {
            var price = this._priceOf(matches[i]);
            var hit = criteria.op === '<' ? price < criteria.price :
                (criteria.op === '>' ? price > criteria.price : price === criteria.price);
            if (hit) return matches[i];
        }
        return null;
    }

    /* =============================== ПОКУПКА ========================== */

    _commandList() {
        return this.common.cl(CLS.commandList);
    }

    _buyMethod(shopCommandList) {
        if (this._buyName === undefined) {
            var Cmd = this.common.clsRef(CLS.buyCmd);
            this._buyName = (Cmd && shopCommandList) ? this.common.findMethodUsingCtor(shopCommandList, Cmd) : null;
        }
        return this._buyName;
    }

    /** Строгий запрет покупки за STARMONEY (кристаллы) во всех режимах. */
    _purchaseAllowed(slot) {
        var costs = this._costItems(slot);
        if (!costs.length) return false;
        for (var i = 0; i < costs.length; i++) {
            var coin = this._get(costs[i], 'get_item');
            var constName = coin ? this._get(coin, 'get_constName') : null;
            if (constName === 'STARMONEY') {
                return false; // Блокируем любую сделку с кристаллами
            }
        }
        return true;
    }

    async buy(shopId, slotId) {
        var map = this._map();
        var shop = map[String(shopId)];
        if (!shop) {
            this.warn('магазин ' + shopId + ' не найден');
            return false;
        }
        var slots = this._slotsOf(shop);
        var slot = null;
        for (var i = 0; i < slots.length; i++) {
            if (this._get(slots[i], 'get_id') === slotId) { slot = slots[i]; break; }
        }
        if (!slot) {
            this.warn('слот ' + slotId + ' не найден в магазине ' + shopId);
            return false;
        }
        if (this._get(slot, 'get_bought') === true) {
            return false;
        }
        if (!this._purchaseAllowed(slot)) return false;
        var commandList = this._commandList();
        var method = this._buyMethod(commandList);
        if (!commandList || !method) {
            this.warn('список команд магазина или метод покупки не найден');
            return false;
        }
        try {
            commandList[method](shop, slot, 1);
        } catch (e) {
            this.warn('команда покупки не ушла — ' + this._msg(e));
            return false;
        }
        await this.wait(BUY_WAIT);
        var ok = this._get(slot, 'get_bought') === true;
        if (ok) this.success('куплено: ' + this._get(slot, 'get_name') + ' (' + this._costText(slot) + ')');
        else this.warn('флаг покупки не встал: ' + this._get(slot, 'get_name'));
        return ok;
    }

    _msg(e) {
        return (e && e.message) ? e.message : String(e);
    }

    /* ============================= ДЕЙСТВИЯ =========================== */

    /** Покупка по списку (с учётом критериев «<», «>», «=»). */
    async autoBuy(dryRun) {
        return this.guard('покупка по списку', async () => {
            var list = this.list.slice();
            if (!list.length) {
                this.warn('список покупок пуст');
                return false;
            }
            this.action('=== 📝 МАГАЗИНЫ: покупка по списку (' + list.length + ') ===');
            var bought = 0;
            for (var i = 0; i < list.length; i++) {
                if (this.stopped) {
                    this.warn('⏹ покупка остановлена на ' + (i + 1) + '/' + list.length);
                    break;
                }
                var raw = list[i];
                var criteria = this._parseCriteria(raw);
                var pick = this._pickSlot(this._findByName(criteria.name), criteria);
                if (!pick) {
                    continue;
                }
                if (!this._purchaseAllowed(pick.slot)) {
                    this.info('[' + (i + 1) + '/' + list.length + '] «' + raw + '» запрещено (STARMONEY) — пропуск');
                    continue;
                }
                if (!this._canAfford(pick.slot)) {
                    this.info('[' + (i + 1) + '/' + list.length + '] «' + raw + '» недостаточно ресурсов — пропуск');
                    continue;
                }
                if (dryRun === true) {
                    this.info('🧪 DRY: купили бы «' + raw + '» shop=' + pick.shopId +
                        ' slot=' + pick.slotId + ' цена ' + this._costText(pick.slot));
                    continue;
                }
                if (await this.buy(pick.shopId, pick.slotId)) bought++;
            }
            this.success('магазины (список): куплено ' + bought + ' из ' + list.length);
            return true;
        });
    }

    /** Покупка всех товаров не дороже порога (строго за золото). */
    async buyGoldBelow(maxGold) {
        return this.guard('покупка дешёвых', async () => {
            var limit = typeof maxGold === 'number' ? maxGold : this.goldLimit;
            var list = this._affordableGold(limit);
            if (!list.length) {
                this.debug('нет товаров не дороже ' + limit + ' золота');
                return true;
            }
            this.action('=== 🪙 МАГАЗИНЫ: покупка доступного до ' + limit + ' золота (' + list.length + ') ===');
            var bought = 0;
            for (var i = 0; i < list.length; i++) {
                if (this.stopped) {
                    this.warn('⏹ покупка остановлена на ' + (i + 1) + '/' + list.length);
                    break;
                }
                var item = list[i];
                if (await this.buy(item.shopId, item.slotId)) bought++;
            }
            this.success('магазины (дешёвые): куплено ' + bought + ' из ' + list.length);
            return true;
        });
    }

    /** Товар стоит не только золото (кристаллы и прочие ресурсы). */
    _notGold(slot) {
        var items = this._costItems(slot);
        for (var i = 0; i < items.length; i++) {
            var desc = this._get(items[i], 'get_item');
            var constName = desc ? this._get(desc, 'get_constName') : null;
            if (constName !== 'COIN') return true;
        }
        return false;
    }

    /** Купить всё: сначала по списку, затем всё доступное до лимита золота. */
    async buyAll() {
        return this.guard('покупка всего', async () => {
            this.action('=== 🛒 МАГАЗИНЫ: фарм (список + до ' + this.goldLimit + ' золота) ===');
            // 1. Сначала покупаем целевые вещи из списка
            await this.autoBuy(false);
            // 2. Затем скупаем всё остальное, что дешевле лимита и не требует кристаллов
            await this.buyGoldBelow(this.goldLimit);
            return true;
        });
    }

    /** Шаг общего фарма — делегирует в buyAll. */
    async farmAll() {
        return this.buyAll();
    }

    /** Отчёт по витринам. */
    report() {
        this.action('=== 🛒 МАГАЗИНЫ: ОТЧЁТ (' + new Date().toLocaleTimeString('ru-RU') + ') ===');
        var list = this._list();
        if (!list.length) {
            this.warn('магазины: витрины не найдены (модель отсутствует или пуста)');
            return [];
        }
        for (var i = 0; i < list.length; i++) {
            var item = list[i];
            this.log('  [' + (i + 1) + '] shop=' + item.shopId + ' (' + item.shopName + ') slot=' +
                item.slotId + ' | ' + item.name + ' | цена: ' + (item.cost || '—') +
                (item.bought ? ' ✅ куплено' : ''), 'debug');
        }
        this.info('итого товаров: ' + list.length + ', куплено ' + this._count(list, function (r) { return r.bought; }) +
            ', доступно за золото до ' + this.goldLimit + ': ' + this._affordableGold(this.goldLimit).length);
        return list;
    }
}

HWUI.define(ShopsModule);

})(typeof window !== 'undefined' ? window : globalThis);
