/*
 * Offline / repeat-visit cache for static game assets.
 *
 * GitHub Pages sends Cache-Control: max-age=600 for everything, and RPG Maker loads
 * many encrypted images and audio files. Keeping successful asset responses in the
 * Cache API avoids re-downloading them and makes repeat scene transitions much faster.
 *
 * Bump CACHE_NAME when static asset files are replaced (not needed for HTML/JS/JSON,
 * which are deliberately not intercepted here).
 */
'use strict';

const CACHE_PREFIX = 'xrkxq-static-';
const CACHE_NAME = CACHE_PREFIX + 'v1';
const STATIC_ASSET_RE = /\.(?:rpgmvp|rpgmvo|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|mp3|ogg|m4a|wav|webm|mp4)$/i;

self.addEventListener('install', function () {
    self.skipWaiting();
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.filter(function (key) {
                return key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME;
            }).map(function (key) {
                return caches.delete(key);
            }));
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('fetch', function (event) {
    var request = event.request;
    if (request.method !== 'GET') return;

    var url;
    try {
        url = new URL(request.url);
    } catch (err) {
        return;
    }
    if (url.origin !== self.location.origin) return;
    if (!STATIC_ASSET_RE.test(url.pathname)) return;
    if (request.headers.has('range')) return;

    event.respondWith(
        caches.match(request).then(function (cached) {
            if (cached) return cached;
            return fetch(request).then(function (response) {
                if (response && response.ok && response.status === 200) {
                    var copy = response.clone();
                    caches.open(CACHE_NAME).then(function (cache) {
                        cache.put(request, copy).catch(function () {});
                    }).catch(function () {});
                }
                return response;
            });
        })
    );
});
