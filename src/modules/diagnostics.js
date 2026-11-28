/* =====================================================================
 * HWUI 2.0 — modules/diagnostics.js
 * Служебный модуль этапа 1: проверяет окружение, показывает статусы,
 * тестирует логгер и делает READ-ONLY пробу шапки игры.
 *
 * Это живой пример контракта: класс, help/status/getUI с priority,
 * только this.core.log() / this.log(), никаких правок в ядре.
 * ===================================================================== */
(function (global) {
'use strict';

class DiagnosticsModule extends HwuiModuleBase {
    static id = 'system';
    static title = 'Система';

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Проверка окружения и служебные действия. Ничего не меняет в игре.',
            actions: [
                { label: 'Проверить окружение', action: 'check' },
                { label: 'Статус модулей', action: 'statuses' },
                { label: 'Проверить шапку игры', action: 'probeHeader' },
                { label: 'Тест лога', action: 'logTest' },
                { label: 'Стоп', action: 'stopAll' }
            ]
        };
    }

    status() {
        var core = this.core;
        return {
            ядро: core.version,
            игра: core.isGameReady() ? 'готова' : 'не найдена',
            модулей: core.listModules().length,
            лог: core.logs.length,
            мост: core.bridge.started ? 'активен' : 'не запущен'
        };
    }

    getUI() {
        return [
            this.button('Проверить окружение', 'check', this.core.PRIORITY.SYSTEM, {
                icon: '🔎', hint: 'core + common + игровой рантайм', readonly: true
            }),
            this.button('Статус модулей', 'statuses', this.core.PRIORITY.SYSTEM + 10, {
                icon: '📊', readonly: true
            }),
            this.button('Проверить шапку игры', 'probeHeader', this.core.PRIORITY.SYSTEM + 20, {
                icon: '🧭', hint: 'read-only проба DOM для кнопки в шапке', readonly: true
            }),
            this.button('Тест лога', 'logTest', this.core.PRIORITY.SYSTEM + 30, {
                icon: '🧪', readonly: true
            }),
            this.button('Стоп', 'stopAll', this.core.PRIORITY.SYSTEM + 40, {
                icon: '⏹', hint: 'остановить все модули'
            })
        ];
    }

    /* --------------------------- действия --------------------------- */

    async check() {
        var core = this.core;
        var common = this.common;

        this.action('=== 🔎 ПРОВЕРКА ОКРУЖЕНИЯ ===');
        this.report('ядро', core.version);
        this.report('window.$haxe', !!global.$haxe);

        var GM = core.gameModelClass();
        this.report('класс GameModel', !!GM);

        var player = common ? common.player() : null;
        this.report('player()', !!player);
        if (player && common) {
            this.info('игрок: ' + (common.callGet(player, 'get_name') || '?') +
                ' | уровень ' + (common.callGet(player, 'get_level') || '?'));
        }

        this.report('common.js', !!common);
        if (common) {
            var required = ['classOf', 'clsRef', 'callGet', 'semMap', 'unwrapArray',
                'findObjectByClass', 'findInstance', 'seq', 'runBattle', 'windows'];
            var missing = required.filter(function (name) {
                return common[name] == null;
            });
            if (missing.length) this.warn('нет методов common: ' + missing.join(', '));
            else this.success('все базовые методы common на месте');
        }

        this.report('модулей активно', core.listModules().length);
        this.report('элементов UI', core.getUI().length);
        this.report('мост расширения', core.bridge.started);
        this.report('фаза ядра', core.state.phase);

        this.probeHeader();
        this.success('=== проверка завершена ===');
        return this.status();
    }

    statuses() {
        return this.core.printStatus();
    }

    logTest() {
        this.log('тест info', 'info');
        this.success('тест success');
        this.warn('тест warn');
        this.error('тест error');
        this.debug('тест debug');
        this.action('тест action');
        this.log('тест muted', 'muted');
    }

    stopAll() {
        return this.core.stop();
    }

    /**
     * READ-ONLY проба шапки игры (место под кнопку HWUI).
     * Ничего не вставляет и не меняет — только собирает пути и размеры.
     * Результат сохраняется в core.probe.header для этапа вёрстки.
     */
    probeHeader() {
        var common = this.common;
        var candidates = [];
        var nodes;
        try {
            nodes = document.querySelectorAll('button, a, div, span');
        } catch (e) {
            this.error('probeHeader: DOM недоступен');
            return null;
        }

        var limit = Math.min(nodes.length, 6000);
        for (var i = 0; i < limit; i++) {
            var node = nodes[i];
            if (node.children && node.children.length > 2) continue;
            var text = (node.textContent || '').trim().toLowerCase();
            if (text !== 'меню' && text !== 'menu') continue;
            var rect = node.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            candidates.push({ node: node, rect: rect });
        }

        if (!candidates.length) {
            this.warn('шапка не найдена: нет видимого элемента «Меню»');
            return null;
        }

        candidates.sort(function (a, b) { return b.rect.top - a.rect.top; });
        var best = candidates[0];
        var path = common ? common.pathOf(best.node, 5) : best.node.tagName;
        var parentPath = best.node.parentElement && common ? common.pathOf(best.node.parentElement, 4) : null;

        this.info('кандидатов «Меню»: ' + candidates.length);
        candidates.slice(0, 5).forEach(function (item, index) {
            this.log('[' + index + '] x=' + Math.round(item.rect.left) + ' y=' + Math.round(item.rect.top) +
                ' w=' + Math.round(item.rect.width) + ' h=' + Math.round(item.rect.height) +
                ' | ' + (common ? common.pathOf(item.node, 4) : '?'), 'debug');
        }, this);

        this.core.probe.header = {
            path: path,
            parentPath: parentPath,
            rect: {
                left: Math.round(best.rect.left),
                top: Math.round(best.rect.top),
                width: Math.round(best.rect.width),
                height: Math.round(best.rect.height)
            },
            text: (best.node.textContent || '').trim(),
            at: Date.now()
        };

        this.success('шапка: ' + path);
        this.info('родитель: ' + (parentPath || '—'));
        this.info('прямоугольник: ' + JSON.stringify(this.core.probe.header.rect));
        this.info('результат сохранён в HWUI.probe.header');
        return this.core.probe.header;
    }

    /* --------------------------- утилиты ---------------------------- */

    report(name, value) {
        var ok = value !== false && value != null && value !== 'не найдена';
        this.log((ok ? '✅ ' : '⚠ ') + name + ': ' + String(value), ok ? 'info' : 'warn');
        return ok;
    }
}

HWUI.define(DiagnosticsModule);

})(typeof window !== 'undefined' ? window : globalThis);
