/* =====================================================================
 * HWUI 2.0 — bridge.js
 * Мост между расширением (popup / log.html / background) и страницей игры.
 *
 * Зачем: содержимое страницы (core.js) живёт в MAIN world и не имеет
 * доступа к chrome.*, а popup не имеет доступа к объектам игры. Поэтому:
 *
 *   popup  --chrome.tabs.sendMessage-->  bridge.js (ISOLATED)
 *                                              |
 *                                       window.postMessage
 *                                              v
 *                                      core.js (MAIN world)
 *
 * Протокол:
 *   extension -> page : { __hwui, dir:'ext', command, payload, reqId, timeout? }
 *   page -> extension : { __hwui, dir:'page', type:'response', reqId, ok, data }
 *                       { __hwui, dir:'page', type:'ready'|'log'|'log-clear', ... }
 * ===================================================================== */
(function () {
'use strict';

if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) return;

var pending = Object.create(null);
var seq = 0;
var DEFAULT_TIMEOUT = 20000;

function notify(type, payload) {
    try {
        chrome.runtime.sendMessage({ __hwui: true, type: type, payload: payload }, function () {
            /* канал может быть никем не прослушан — ошибку глушим */
            void chrome.runtime.lastError;
        });
    } catch (e) { /* ignore */ }
}

function toPage(command, payload, timeout) {
    return new Promise(function (resolve) {
        var reqId = 'r' + (++seq) + '-' + Date.now();
        var limit = timeout === 0 ? 0 : (Number(timeout) || DEFAULT_TIMEOUT);
        var timer = null;

        pending[reqId] = function (response) {
            if (timer) clearTimeout(timer);
            resolve(response);
        };

        window.postMessage({
            __hwui: true,
            dir: 'ext',
            command: command,
            payload: payload || null,
            reqId: reqId
        }, '*');

        if (limit > 0) {
            timer = setTimeout(function () {
                if (!pending[reqId]) return;
                delete pending[reqId];
                resolve({ ok: false, data: null, error: 'timeout ' + limit + ' мс' });
            }, limit);
        }
    });
}

window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.__hwui !== true || data.dir !== 'page') return;

    if (data.type === 'response' && data.reqId && pending[data.reqId]) {
        var done = pending[data.reqId];
        delete pending[data.reqId];
        done({ ok: data.ok === true, data: data.data });
        return;
    }
    if (data.type === 'ready') { notify('hwui:ready', data.payload); return; }
    if (data.type === 'log') { notify('hwui:log', data.entries); return; }
    if (data.type === 'log-clear') { notify('hwui:log-clear', null); return; }
});

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.__hwui !== true || message.dir !== 'ext') return false;
    toPage(message.command, message.payload, message.timeout).then(function (response) {
        sendResponse(response);
    });
    return true;
});

})();
