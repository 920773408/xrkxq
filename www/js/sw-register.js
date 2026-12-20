/* Register the static-asset cache service worker when the browser allows it. */
(function () {
    'use strict';
    if (!('serviceWorker' in navigator)) return;
    var host = window.location.hostname;
    var allowed = window.location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
    if (!allowed) return;
    window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {
            /* A failed registration just means the page runs without the cache. */
        });
    });
})();
