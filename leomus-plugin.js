(function () {
  'use strict';

  if (window.leomus_library_ready) return;
  window.leomus_library_ready = true;

  var BASE = 'https://leomus.fun';
  var PROXIES = [
    'https://api.allorigins.win/raw?url=',
    'https://corsproxy.io/?url=',
    'https://cors.eu.org/'
  ];
  var TIMEOUT = 15000;
  var cache = {}; // href -> videoUrl

  // ---------- Сеть ----------
  function fetchTimeout(url, ms) {
    return new Promise(function (resolve, reject) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var t = setTimeout(function () {
        if (ctrl) ctrl.abort();
        reject(new Error('timeout'));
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

  function fetchProxied(url, idx) {
    idx = idx || 0;
    if (idx >= PROXIES.length) return Promise.reject(new Error('all proxies failed'));
    return fetchTimeout(PROXIES[idx] + encodeURIComponent(url), TIMEOUT)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .catch(function (e) {
        console.warn('[Leomus] proxy #' + idx + ' failed:', e.message);
        return fetchProxied(url, idx + 1);
      });
  }

  // ---------- Парсинг ----------
  function parseCategories(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var links = doc.querySelectorAll('.navbar-nav a.nav-link');
    var out = [];
    links.forEach(function (a) {
      var href = a.getAttribute('href');
      var title = (a.textContent || '').trim();
      if (href && title) out.push({ href: href, title: title });
    });
    return out;
  }

  function parseVideos(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var cards = doc.querySelectorAll('.video-preview');
    var out = [];
    cards.forEach(function (card) {
      var a = card.querySelector('a[href]');
      var img = card.querySelector('img');
      var dur = card.querySelector('.duration');
      if (!a || !img) return;
      var href = a.getAttribute('href');
      var poster = img.getAttribute('src');
      var title = img.getAttribute('alt') || '';
      var duration = dur ? (dur.textContent || '').trim() : '';
      if (href && poster) out.push({ href: href, poster: poster, title: title, duration: duration });
    });
    return out;
  }

  function extractVideoUrl(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var source = doc.querySelector('video source[itemprop="url"]')
              || doc.querySelector('video source[src]')
              || doc.querySelector('video[src]');
    if (source) return source.getAttribute('src') || source.getAttribute('data-src');
    // fallback: JSON-LD
    var scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      try {
        var data = JSON.parse(scripts[i].textContent);
        if (data && data.contentUrl) return data.contentUrl;
      } catch (e) {}
    }
    return null;
  }

  // ---------- Компонент: категории ----------
  function CategoriesComponent(object) {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var loaded = false;

    this.create = function () {
      if (loaded) return;
      loaded = true;
      this.activity.loader(true);

      fetchProxied(BASE + '/')
        .then(function (html) {
          var cats = parseCategories(html);
          cats.forEach(function (cat) {
            var el = $(
              '<div class="selector" style="padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.08);font-size:1.1em;">' +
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
          this.activity.loader(false);
        }.bind(this))
        .catch(function (e) {
          console.error('[Leomus] categories error:', e);
          Lampa.Noty.show('Не удалось загрузить категории Leomus');
          this.activity.loader(false);
        }.bind(this));
    };

    this.render = function () {
      return scroll.render();
    };

    this.destroy = function () {
      scroll.destroy();
    };
  }

  // ---------- Компонент: видео в категории ----------
  function VideosComponent(object) {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var loaded = false;

    this.create = function () {
      if (loaded) return;
      loaded = true;
      this.activity.loader(true);

      var url = BASE + '/' + (object.url || '');
      fetchProxied(url)
        .then(function (html) {
          var videos = parseVideos(html);
          videos.forEach(function (v) {
            var card = $(
              '<div class="selector" style="display:flex;gap:16px;padding:12px 20px;border-bottom:1px solid rgba(255,255,255,.06);align-items:center;">' +
                '<img src="' + v.poster + '" style="width:160px;height:90px;object-fit:cover;border-radius:8px;flex-shrink:0;" />' +
                '<div style="flex:1;min-width:0;">' +
                  '<div style="font-size:1.05em;font-weight:500;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + v.title + '</div>' +
                  '<div style="font-size:.85em;opacity:.6;">' + v.duration + '</div>' +
                '</div>' +
              '</div>'
            );

            card.on('hover:enter', function () {
              playVideo(v.href, v.title);
            });

            scroll.append(card);
          });
          this.activity.loader(false);
        }.bind(this))
        .catch(function (e) {
          console.error('[Leomus] videos error:', e);
          Lampa.Noty.show('Не удалось загрузить видео');
          this.activity.loader(false);
        }.bind(this));
    };

    this.render = function () {
      return scroll.render();
    };

    this.destroy = function () {
      scroll.destroy();
    };
  }

  // ---------- Воспроизведение ----------
  function playVideo(href, title) {
    if (cache[href]) {
      Lampa.Player.play({ url: cache[href], title: title });
      return;
    }

    Lampa.Noty.show('Загружаем видео…');
    var pageUrl = BASE + '/' + href;

    fetchProxied(pageUrl)
      .then(function (html) {
        var mp4 = extractVideoUrl(html);
        if (mp4) {
          cache[href] = mp4;
          Lampa.Player.play({ url: mp4, title: title });
        } else {
          Lampa.Noty.show('Не удалось найти ссылку на видео');
        }
      })
      .catch(function (e) {
        console.error('[Leomus] play error:', e);
        Lampa.Noty.show('Ошибка при загрузке видео');
      });
  }

  // ---------- Регистрация компонентов ----------
  Lampa.Component.add('leomus_categories', CategoriesComponent);
  Lampa.Component.add('leomus_videos', VideosComponent);

  // ---------- Пункт меню ----------
  function addMenu() {
    var btn = $('<li class="menu__item selector"><div class="menu__text">Leomus Fun</div></li>');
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
