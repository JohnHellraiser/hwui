
/* Одноразовая покупка: нашёл товар → смог купить → купил; не смог → написал почему. */
(async function () {
'use strict';

/* ======================= КУПИТЬ ЭТО ======================= */
var BUY_NAME = 'Задорная мышка - Аватар игрока';

    //'Деловой кролик - Аватар игрока'
    //'Довольный кролик - Аватар игрока'
    //'Стильный кролик - Аватар игрока'
    //'Храбрый кролик - Аватар игрока'
    //'Ироничный кролик - Аватар игрока'
    //'Радужный кролик - Аватар игрока'
    //'Счастливая мышка - Аватар игрока'
    //'Мышка-милашка - Аватар игрока'
    //'Мышка джентльмен - Аватар игрока'
    //'Задорная мышка - Аватар игрока'
    //'Коварная мышка - Аватар игрока'
    //'Боевая мышка - Аватар игрока'
    //'Новогодняя мышка - Аватар игрока'

/* ========================================================== */

function say(text) { console.log('[buy] ' + text); }
function fail(text) { console.warn('[buy] НЕ МОГУ: ' + text); }

function classOf(o) { try { return (o && o.__class__ && o.__class__.j) || null; } catch (e) { return null; } }

function clsRef(name) {
    var haxe = window.$haxe;
    if (!haxe) return null;
    var keys = Object.keys(haxe);
    for (var i = 0; i < keys.length; i++) {
        if (haxe[keys[i]] && haxe[keys[i]].j === name) return haxe[keys[i]];
    }
    return null;
}

function semMap(o) {
    var out = {};
    if (!o || typeof o !== 'object') return out;
    var p = Object.getPrototypeOf(o);
    while (p) {
        var props = p.__properties__;
        if (props) for (var k in props) {
            var s = String(props[k]);
            if (s.indexOf('get_') === 0 && typeof o[k] === 'function' && !(s in out)) out[s] = k;
        }
        p = Object.getPrototypeOf(p);
    }
    return out;
}

function callGet(o, sem) {
    var real = semMap(o)[sem];
    if (!real) return null;
    try { return o[real](); } catch (e) { return null; }
}

function findByClass(name, root, depth) {
    if (!root || typeof root !== 'object' || depth <= 0) return null;
    if (classOf(root) === name) return root;
    var keys; try { keys = Object.keys(root); } catch (e) { return null; }
    for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('__') === 0) continue;
        var v; try { v = root[keys[i]]; } catch (e) { continue; }
        if (v && typeof v === 'object') {
            var found = findByClass(name, v, depth - 1);
            if (found) return found;
        }
    }
    return null;
}

function findInstance(name) {
    var Model = clsRef('game.model.GameModel');
    var pl = Model && Model.F ? Model.F().player : null;
    if (!pl) return null;
    var seen = new WeakSet(), queue = [{ n: pl, d: 0 }], count = 0;
    while (queue.length && count < 12000) {
        var it = queue.shift(), o = it.n;
        if (!o || typeof o !== 'object' || seen.has(o) || it.d > 7) continue;
        seen.add(o); count++;
        if (classOf(o) === name) return o;
        var keys; try { keys = Object.keys(o); } catch (e) { continue; }
        for (var i = 0; i < keys.length; i++) {
            if (keys[i].indexOf('__') === 0) continue;
            var v; try { v = o[keys[i]]; } catch (e) { continue; }
            if (Array.isArray(v)) { for (var j = 0; j < v.length; j++) if (v[j] && typeof v[j] === 'object') queue.push({ n: v[j], d: it.d + 1 }); }
            else if (v && typeof v === 'object') queue.push({ n: v, d: it.d + 1 });
        }
    }
    return null;
}

function toArray(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return [];
    if (typeof value.iterator === 'function') {
        var out = [], it;
        try { it = value.iterator(); } catch (e) { it = null; }
        if (it && typeof it.next === 'function') {
            for (var i = 0; i < 500; i++) {
                var v; try { v = it.next(); } catch (e) { break; }
                if (v === undefined || v === null) break;
                out.push(v);
            }
            if (out.length) return out;
        }
    }
    var keys; try { keys = Object.keys(value); } catch (e) { return []; }
    for (var j = 0; j < keys.length; j++) {
        if (keys[j].indexOf('__') === 0) continue;
        var f; try { f = value[keys[j]]; } catch (e) { continue; }
        if (Array.isArray(f)) return f;
    }
    return [];
}

function listOf(rec) {
    var names = ['get_itemCollection', 'get_outputDisplay', 'get_list'];
    for (var i = 0; i < names.length; i++) {
        var l = callGet(rec, names[i]);
        if (Array.isArray(l) && l.length) return l;
    }
    return [];
}

function methodUsingCtor(host, Ctor) {
    if (!host || !Ctor || !Ctor.name) return null;
    var needle = 'new ' + Ctor.name, found = null, seen = {};
    var p = Object.getPrototypeOf(host);
    while (p && p !== Object.prototype) {
        var names = Object.keys(p);
        for (var i = 0; i < names.length; i++) {
            var m = names[i];
            if (seen[m] || typeof p[m] !== 'function') continue;
            seen[m] = true;
            var src; try { src = p[m].toString(); } catch (e) { continue; }
            var at = src.indexOf(needle);
            if (at === -1) continue;
            var c = src.charAt(at + needle.length);
            if (c === '(' || c === ';' || c === ' ' || c === '\n' || c === '\t' || c === '') found = m;
        }
        p = Object.getPrototypeOf(p);
    }
    return found;
}

/* ---------------- поиск товара ---------------- */

var Model = clsRef('game.model.GameModel');
var player = Model && typeof Model.F === 'function' ? Model.F().player : null;
if (!player) return fail('игровой рантайм не готов');

var data = findByClass('game.model.user.shop.PlayerShopData', player, 4);
if (!data) return fail('данные магазинов не найдены');

var shopMap = null;
var dataKeys = Object.keys(data);
for (var i = 0; i < dataKeys.length && !shopMap; i++) {
    if (dataKeys[i].indexOf('__') === 0) continue;
    var m; try { m = data[dataKeys[i]]; } catch (e) { continue; }
    if (!m || typeof m.keys !== 'function' || typeof m.get !== 'function') continue;
    var it, keys = [];
    try { it = m.keys(); } catch (e) { continue; }
    for (var k = 0; k < 500; k++) {
        var key; try { key = it.next(); } catch (e) { break; }
        if (key === undefined || key === null) break;
        keys.push(key);
    }
    if (!keys.length) continue;
    if (classOf(m.get(keys[0])) !== 'game.model.user.shop.PlayerShopDataEntry') continue;
    shopMap = { map: m, keys: keys };
}
if (!shopMap) return fail('витрины не найдены');

var pick = null, pickPrice = Infinity, foundButBought = false;
shopMap.keys.forEach(function (key) {
    var shop = shopMap.map.get(key);
    var fields = Object.keys(shop);
    for (var f = 0; f < fields.length; f++) {
        if (fields[f].indexOf('__') === 0) continue;
        var value; try { value = shop[fields[f]]; } catch (e) { continue; }
        var slots = toArray(value);
        if (!slots.length || classOf(slots[0]) !== 'game.mediator.gui.popup.shop.ShopSlotValueObject') continue;
        slots.forEach(function (slot) {
            if (callGet(slot, 'get_name') !== BUY_NAME) return;
            if (callGet(slot, 'get_bought') === true) { foundButBought = true; return; }
            var costs = listOf(callGet(slot, 'get_cost'));
            var price = costs.length ? callGet(costs[0], 'get_amount') : 0;
            if (typeof price === 'number' && price < pickPrice) { pickPrice = price; pick = { shop: shop, slot: slot }; }
        });
    }
});

if (!pick) return fail(foundButBought ? '«' + BUY_NAME + '» уже куплен' : 'товар «' + BUY_NAME + '» не найден в витринах');

/* ---------------- проверка ресурсов ---------------- */

var costs = listOf(callGet(pick.slot, 'get_cost'));
if (!costs.length) return fail('цена товара не прочитана');

var plSem = semMap(player);
for (var c = 0; c < costs.length; c++) {
    var desc = callGet(costs[c], 'get_item');
    var need = callGet(costs[c], 'get_amount');
    var constName = desc ? callGet(desc, 'get_constName') : null;
    if (!constName) return fail('цена не валютой: ' + (desc ? callGet(desc, 'get_name') : '?'));

    var sem = constName === 'COIN' ? 'get_gold' : 'get_' + (function () {
        var parts = constName.toLowerCase().split('_'), s = parts[0];
        for (var q = 1; q < parts.length; q++) if (parts[q]) s += parts[q].charAt(0).toUpperCase() + parts[q].slice(1);
        return s;
    })();
    var real = plSem[sem];
    if (!real) return fail('баланс ' + constName + ' не читается');
    var have; try { have = player[real](); } catch (e) { have = null; }
    if (have && typeof have === 'object') have = callGet(have, 'get_value');
    if (typeof have !== 'number') return fail('баланс ' + constName + ' не число');
    if (have < need) return fail('мало ' + constName + ': есть ' + have + ', нужно ' + need);
}

var priceText = costs.map(function (x) {
    var d = callGet(x, 'get_item');
    return callGet(x, 'get_amount') + ' ' + (callGet(d, 'get_constName') || callGet(d, 'get_name'));
}).join(', ');

/* ---------------- покупка ---------------- */

var host = findInstance('game.command.rpc.shop.ShopCommandList');
if (!host) return fail('список команд магазина не найден');
var method = methodUsingCtor(host, clsRef('game.command.rpc.shop.CommandShopBuy'));
if (!method) return fail('метод покупки не найден');

var returned;
try { returned = host[method](pick.shop, pick.slot, 1); }
catch (e) { return fail('команда не ушла — ' + (e && e.message ? e.message : e)); }

var serverOk = false, serverFail = false;
if (returned && typeof returned.then === 'function') {
    try { returned.then(function () { serverOk = true; }, function () { serverFail = true; }); } catch (e) { }
}

var deadline = Date.now() + 6000;
while (Date.now() < deadline) {
    if (serverFail) return fail('сервер отклонил покупку «' + BUY_NAME + '»');
    if (callGet(pick.slot, 'get_bought') === true || serverOk) {
        return say('КУПЛЕНО: ' + BUY_NAME + ' за ' + priceText);
    }
    await new Promise(function (r) { setTimeout(r, 250); });
}
fail('покупка «' + BUY_NAME + '» не подтвердилась за 6 с');

})();