/* =====================================================================
 * HWUI 2.0 — ШАБЛОН МОДУЛЯ (не подключается в manifest)
 *
 * Как добавить новый модуль:
 *   1. скопировать файл в src/modules/<имя>.js и переименовать класс;
 *   2. заполнить static id / static title, help(), status(), getUI();
 *   3. добавить файл в массив content_scripts в manifest.json (одно место);
 *   4. если модуль участвует в общем фарме — задать static farmOrder = число
 *      (меньше число — раньше шаг). Ядро при этом не правится.
 *
 * Ядро НЕ правится. console.log ЗАПРЕЩЁН — только this.log()/this.core.log().
 * ===================================================================== */
(function (global) {
'use strict';

class ExampleModule extends HwuiModuleBase {
    static id = 'example';        /* уникальный id, он же ключ в UI и логах */
    static title = 'Пример';      /* человекочитаемое имя для UI и логов    */

    /* Раскомментировать, чтобы модуль попал в общий фарм.
       Число = порядок шага, меньше — раньше. */
    /* static farmOrder = 50; */

    /* ---------------------------- справка --------------------------- */

    help() {
        return {
            id: this.id,
            title: this.title,
            text: 'Одна строка о том, что делает модуль.',
            actions: [
                { label: 'Сделать раз', action: 'doOnce' },
                { label: 'Собрать отчёт', action: 'report' }
            ]
        };
    }

    /* --------------------------- состояние -------------------------- */

    status() {
        return {
            режим: 'ожидание',
            последний_запуск: this.lastRun ? this.common.formatTime(this.lastRun) : '—'
        };
    }

    /* ------------------------------ UI ------------------------------ */

    getUI() {
        return [
            this.button('Сделать раз', 'doOnce', this.core.PRIORITY.PRIMARY, { icon: '▶' }),
            this.button('Собрать отчёт', 'report', this.core.PRIORITY.SECONDARY, { icon: '📋', readonly: true })
        ];
    }

    /* --------------------------- действия --------------------------- */

    async doOnce() {
        if (!this.requireGame()) return false;
        return this.guard('doOnce', async () => {
            var player = this.common.player();
            this.info('игрок: ' + (this.common.callGet(player, 'get_name') || '?'));
            this.lastRun = Date.now();
            return true;
        });
    }

    report() {
        var rows = this.common.windows.list();
        this.info('окон в стеке: ' + rows.length);
        return rows;
    }

    /* --------------------- общий цикл фарма ------------------------- */

    /* Раскомментировать, если модуль должен участвовать в общем фарме.
    async farmAll() {
        return this.guard('farmAll', async () => {
            await this.doOnce();
            if (this.stopped) return false;
            await this.wait(500);
            this.success('цикл завершён');
            return true;
        });
    }
    */
}

HWUI.define(ExampleModule);

})(typeof window !== 'undefined' ? window : globalThis);
