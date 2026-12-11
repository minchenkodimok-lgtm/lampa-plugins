(function () {
  'use strict';

  if (window.leomus_library_ready) return;
  window.leomus_library_ready = true;

  var BASE = 'https://leomus.fun';
  var PROXIES = [
    'https://api.cors.lol/?url=',        // основной рабочий
    'https://api.allorigins.win/raw?url=', // резервный
    'https://corsproxy.io/?url='         // последний шанс (может требовать ключ)
  ];
  var TIMEOUT = 15000;
  var cache = {};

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

  // Пытаемся напрямую, потом через прокси по очереди
  function loadUrl(url, proxyIdx) {
    proxyIdx = proxyIdx === undefined ? -1 : proxyIdx;

    var target;
    var label;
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

  // ---------- Парсинг ----------
  function parseCategories(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];

    // Основной вариант: навигационное меню
    doc.querySelectorAll('.navbar-nav a.nav-link, .navbar a.nav-link, nav a').forEach(function (a) {
      var href = a.getAttribute('href');
      var title = (a.textContent || '').trim();
      if (!href || !title) return;
      if (/^(https?:|javascript:|#|mailto:)/i.test(href)) return;
      if (out.some(function (c) { return c.href === href; })) return;
      out.push({ href: href, title: title });
    });

    // Фолбэк: известные разделы (если парсинг меню не дал результата)
    if (!out.length) {
      out = [
        { href: '/retro',  title: 'Ретро' },
        { href: '/mature', title: 'Зрелые' },
        { href: '/lesbi',  title: 'Лесби' }
      ];
    }

    return out;
  }

  function parseVideos(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];

    var cards = doc.querySelectorAll('.video-preview, .card, .video-item, article');
    cards.forEach(function (card) {
      var a = card.querySelector('a[href]');
      var img = card.querySelector('img');
      if (!a || !img) return;
      var href = a.getAttribute('href');
      var poster = img.getAttribute('src') || img.getAttribute('data-src');
      var title = img.getAttribute('alt') || a.getAttribute('title') || '';
      var dur = card.querySelector('.duration, .time, .video-duration');
      if (!href || !poster) return;
      out.push({
        href: href,
        poster: poster,
        title: title.trim(),
        duration: dur ? (dur.textContent || '').trim() : ''
      });
    });

    return out;
  }

  function extractVideoUrl(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');

    var source = doc.querySelector('video source[itemprop="url"]')
              || doc.querySelector('video source[src]')
              || doc.querySelector('video[src]');
    if (source) return source.getAttribute('src') || source.getAttribute('data-src');

    var scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      try {
        var data = JSON.parse(scripts[i].textContent);
        if (data && data.contentUrl) return data.contentUrl;
      } catch (e) {}
    }

    var mp4Scripts = doc.querySelectorAll('script');
    for (var k = 0; k < mp4Scripts.length; k++) {
      var m = mp4Scripts[k].textContent.match(/["'](https?:\/\/[^"']+\.mp4[^"']*)["']/);
      if (m) return m[1];
    }
    return null;
  }

  // ---------- Компонент: категории ----------
  function CategoriesComponent(object) {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var self = this;
    self.activity = {};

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

  // ---------- Компонент: видео в категории ----------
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
                    (v.title || 'Без названия') +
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

  // ---------- Регистрация компонентов ----------
  Lampa.Component.add('leomus_categories', CategoriesComponent);
  Lampa.Component.add('leomus_videos', VideosComponent);

  // ---------- Пункт меню ----------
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
