(function () {
    'use strict';

    function startPlugin() {
        window.leomus_plugin_ready = true;

        function add() {
            // Добавляем пункт в боковое меню
            Lampa.SettingsApi.addParam({
                component: 'leomus',
                param: {
                    name: 'leomus_open',
                    type: 'trigger', // Тип "кнопка"
                    default: false
                },
                field: {
                    name: 'Открыть Leomus',
                    description: 'Перейти на сайт leomus.fun'
                },
                onChange: function () {
                    // Действие при нажатии на кнопку
                    Lampa.Activity.push({
                        url: 'https://leomus.fun/',
                        title: 'Leomus',
                        component: 'iframe', // Используем встроенный компонент для внешних сайтов
                        page: 1
                    });
                }
            });
        }

        // Ждем полной загрузки приложения
        if (window.appready) {
            add();
        } else {
            Lampa.Listener.follow('app', function (e) {
                if (e.type === 'ready') {
                    add();
                }
            });
        }
    }

    if (!window.leomus_plugin_ready) {
        startPlugin();
    }
})();
