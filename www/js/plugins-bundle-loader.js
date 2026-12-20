/*
 * Plugin sources are pre-concatenated in js/plugins-bundle.js (see tools/build-plugins.js).
 * Keep PluginManager.setup() so parameters and _scripts are still registered, but do not
 * append 46 individual <script> tags over the network.
 */
(function () {
    'use strict';
    if (window.PluginManager) {
        PluginManager.loadScript = function () {};
    }
})();
