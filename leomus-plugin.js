(function () {
  'use strict';

  if (window.leomus_library_ready) return;
  window.leomus_library_ready = true;

  var BASE = 'https://leomus.fun';
  var PROXIES = [
    'https://api.cors.lol/?url=',
    'https://api.allorigins.win/raw?url=',
    'https://corsproxy.io/?url='
  ];
  var TIMEOUT = 15000;
  var cache = {};

  // ================= НАСТРОЙКИ СЕЛЕКТОРОВ =================
  // Порядок важен: плагин берёт первый селектор, который нашёл элементы.
  // Если на вашей версии сайта карточки не находятся — добавьте свой селектор
  // в начало массива (как найти — см. инструкцию выше).

  var CARD_SELECTORS = [
    '.video-preview',      // старый вариант
    '.video-item',         // частый вариант
    '.movie-item',
    '.card',               // общий вариант
    'article',             // семантический вариант
    '.shortstory',         // иногда используется на таких сайтах
    '.th-item'             // ещё один типичный класс
  ];

  var POSTER_SELECTORS = ['img']; // почти всегда постер — это img внутри карточки

  var TITLE_SELECTORS = [
    '[alt]',               // alt картинки
    '.title',
    '.name',
    '.video-title',
    'a[title]'
  ];

  var DURATION_SELECTORS = [
    '.duration',
    '.time',
    '.video-duration',
    '.length',
    '.timer'
  ];

  // =======================================================

  // ---------- Сеть ----------
  function fetchTimeout(url, ms) {
    return new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var t = setTimeout(function () {
        if (ctrl) ctrl.abort();
        reject(new Error('timeout ' + ms + 'ms'));
      }, ms);
      var opts = ctrl ? { signal: ctrl.signal } : {};
      fetch(url, opts).then(function (r) {
        clearTimeout(t);
        resolve(r);
      }).catch(function (e) {
        clearTimeout(t);
        reject(e);
      });
    });
  }

  function loadUrl(url, proxyIdx) {
    proxyIdx = proxyIdx === undefined ? -1 : proxyIdx;

    var target, label;
    if (proxyIdx === -1) {
      target = url;
      label = 'direct';
    } else if (proxyIdx < PROXIES.length) {
      target = PROXIES[proxyIdx] + encodeURIComponent(url);
      label = 'proxy #' + proxyIdx;
    } else {
      return Promise.reject(new Error('all sources failed for ' + url));
    }

    console.log('[Leomus] loading via ' + label + ': ' + url);

    return fetchTimeout(target, TIMEOUT)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' via ' + label);
        return r.text();
      })
      .then(function (text) {
        if (!text || text.length < 100) {
          throw new Error('empty response via ' + label);
        }
        console.log('[Leomus] OK via ' + label + ' (' + text.length + ' bytes)');
        return text;
      })
      .catch(function (e) {
        console.warn('[Leomus] ' + label + ' failed: ' + e.message);
        return loadUrl(url, proxyIdx + 1);
      });
  }

  // ---------- Парсинг: категории ----------
  function parseCategories(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];

    // 1) Пытаемся найти навигационное меню по типичным контейнерам
    var navSelectors = [
      '.navbar-nav a.nav-link',
      '.navbar a.nav-link',
      'nav a',
      '.menu a',
      '.navigation a'
    ];

    for (var i = 0; i < navSelectors.length && !out.length; i++) {
      doc.querySelectorAll(navSelectors[i]).forEach(function (a) {
        var href = a.getAttribute('href');
        var title = (a.textContent || '').trim();
        if (!href || !title) return;
        if (/^(https?:|javascript:|#|mailto:)/i.test(href)) return;
        if (out.some(function (c) { return c.href === href; })) return;
        out.push({ href: href, title: title });
      });
    }

    // 2) Фолбэк: если меню не нашли — используем известные разделы
    if (!out.length) {
      console.warn('[Leomus] navigation not found, using fallback categories');
      out = [
        { href: '/retro',  title: 'Ретро' },
        { href: '/mature', title: 'Зрелые' },
        { href: '/lesbi',  title: 'Лесби' }
      ];
    }

    return out;
  }

  // ---------- Парсинг: видео в категории ----------
  function parseVideos(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];

    // Ищем карточки по массиву селекторов, пока не найдём непустой список
    var cards = [];
    for (var i = 0; i < CARD_SELECTORS.length; i++) {
      cards = doc.querySelectorAll(CARD_SELECTORS[i]);
      if (cards.length) {
        console.log('[Leomus] cards found by selector:', CARD_SELECTORS[i], '->', cards.length);
        break;
      }
    }

    if (!cards.length) {
      console.warn('[Leomus] no card elements found. Проверьте CARD_SELECTORS.');
      return out;
    }

    cards.forEach(function (card) {
      // --- ссылка ---
      var a = card.querySelector('a[href]');
      if (!a) return;
      var href = a.getAttribute('href');
      if (!href || /^(https?:|javascript:|#|mailto:)/i.test(href)) return;

      // --- постер ---
      var img = null;
      for (var p = 0; p < POSTER_SELECTORS.length; p++) {
        img = card.querySelector(POSTER_SELECTORS[p]);
        if (img) break;
      }
      if (!img) return;
      var poster = img.getAttribute('src') || img.getAttribute('data-src');
      if (!poster) return;

      // --- название ---
      var title = '';
      for (var t = 0; t < TITLE_SELECTORS.length; t++) {
        var el = card.querySelector(TITLE_SELECTORS[t]);
        if (el) {
          title = el.getAttribute('alt') || el.getAttribute('title') || (el.textContent || '').trim();
          if (title) break;
        }
      }

      // --- длительность ---
      var duration = '';
      for (var d = 0; d < DURATION_SELECTORS.length; d++) {
        var durEl = card.querySelector(DURATION_SELECTORS[d]);
        if (durEl) {
          duration = (durEl.textContent || '').trim();
          break;
        }
      }

      out.push({
        href: href,
        poster: poster,
        title: title || 'Без названия',
        duration: duration
      });
    });

    return out;
  }

  // ---------- Извлечение ссылки на видео со страницы ----------
  function extractVideoUrl(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');

    var source = doc.querySelector('video source[itemprop="url"]')
              || doc.querySelector('video source[src]')
              || doc.querySelector('video[src]');
    if (source) return source.getAttribute('src') || source.getAttribute('data-src');

    // JSON-LD
    var scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      try {
        var data = JSON.parse(scripts[i].textContent);
        if (data && data.contentUrl) return data.contentUrl;
      } catch (e) {}
    }

    // Любой .mp4 в скриптах
    var mp4Scripts = doc.querySelectorAll('script');
    for (var k = 0; k < mp4Scripts.length; k++) {
      var m = mp4Scripts[k].textContent.match(/["'](https?:\/\/[^"']+\.mp4[^"']*)["']/);
      if (m) return m[1];
    }

    return null;
  }

  // ================= КОМПОНЕНТЫ LAMPA =================

  function CategoriesComponent(object) {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var self = this;

    self.create = function () {
      self.activity = Lampa.Activity.active();
      self.activity.loader(true);

      loadUrl(BASE + '/')
        .then(function (html) {
          var cats = parseCategories(html);
          console.log('[Leomus] categories found:', cats.length);

          if (!cats.length) throw new Error('categories list is empty');

          cats.forEach(function (cat) {
            var el = $(
              '<div class="selector" style="padding:16px 20px;' +
              'border-bottom:1px solid rgba(255,255,255,.08);font-size:1.1em;">' +
                cat.title +
              '</div>'
            );
            el.on('hover:enter', function () {
              Lampa.Activity.push({
                title: cat.title,
                component: 'leomus_videos',
                url: cat.href,
                page: 1
              });
            });
            scroll.append(el);
          });

          self.activity.loader(false);
        })
        .catch(function (e) {
          console.error('[Leomus] categories error:', e);
          Lampa.Noty.show('Leomus: не удалось загрузить категории (' + e.message + ')');
          self.activity.loader(false);
        });
    };

    self.render = function () { return scroll.render(); };
    self.destroy = function () { scroll.destroy(); };
  }

  function VideosComponent(object) {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var self = this;

    self.create = function () {
      self.activity = Lampa.Activity.active();
      self.activity.loader(true);

      var url = object.url.charAt(0) === '/'
        ? BASE + object.url
        : BASE + '/' + object.url;

      loadUrl(url)
        .then(function (html) {
          var videos = parseVideos(html);
          console.log('[Leomus] videos found:', videos.length);

          if (!videos.length) {
            Lampa.Noty.show('Leomus: в этой категории не найдено видео');
          }

          videos.forEach(function (v) {
            var card = $(
              '<div class="selector" style="display:flex;gap:16px;padding:12px 20px;' +
              'border-bottom:1px solid rgba(255,255,255,.06);align-items:center;">' +
                '<img src="' + v.poster + '" ' +
                     'style="width:160px;height:90px;object-fit:cover;' +
                     'border-radius:8px;flex-shrink:0;" />' +
                '<div style="flex:1;min-width:0;">' +
                  '<div style="font-size:1.05em;font-weight:500;margin-bottom:4px;' +
                  'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
                    v.title +
                  '</div>' +
                  '<div style="font-size:.85em;opacity:.6;">' + (v.duration || '') + '</div>' +
                '</div>' +
              '</div>'
            );

            card.on('hover:enter', function () {
              playVideo(v.href, v.title);
            });

            scroll.append(card);
          });

          self.activity.loader(false);
        })
        .catch(function (e) {
          console.error('[Leomus] videos error:', e);
          Lampa.Noty.show('Leomus: не удалось загрузить видео (' + e.message + ')');
          self.activity.loader(false);
        });
    };

    self.render = function () { return scroll.render(); };
    self.destroy = function () { scroll.destroy(); };
  }

  // ---------- Воспроизведение ----------
  function playVideo(href, title) {
    if (cache[href]) {
      Lampa.Player.play({ url: cache[href], title: title });
      return;
    }

    Lampa.Noty.show('Загружаем видео…');
    var pageUrl = href.charAt(0) === '/' ? BASE + href : BASE + '/' + href;

    loadUrl(pageUrl)
      .then(function (html) {
        var mp4 = extractVideoUrl(html);
        if (mp4) {
          cache[href] = mp4;
          Lampa.Player.play({ url: mp4, title: title });
        } else {
          Lampa.Noty.show('Leomus: ссылка на видео не найдена');
        }
      })
      .catch(function (e) {
        console.error('[Leomus] play error:', e);
        Lampa.Noty.show('Leomus: ошибка загрузки видео');
      });
  }

  // ---------- Регистрация ----------
  Lampa.Component.add('leomus_categories', CategoriesComponent);
  Lampa.Component.add('leomus_videos', VideosComponent);

  function addMenu() {
    if ($('.menu .menu__list').find('[data-leomus]').length) return;

    var btn = $(
      '<li class="menu__item selector" data-leomus="1">' +
        '<div class="menu__text">Leomus Fun</div>' +
      '</li>'
    );

    btn.on('hover:enter', function () {
      Lampa.Activity.push({
        title: 'Leomus Fun',
        component: 'leomus_categories',
        page: 1
      });
    });

    $('.menu .menu__list').eq(0).append(btn);
  }

  if (window.appready) {
    addMenu();
  } else {
    Lampa.Listener.follow('app', function (e) {
      if (e.type === 'ready') addMenu();
    });
  }
})();
