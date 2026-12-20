/* Cheat tool: read the current browser save, search the item database, edit inventory. */
(function () {
    'use strict';

    var SLOT_COUNT = 6;
    var MAX_COUNT = 99;
    var HISTORY_LIMIT = 10;
    var HISTORY_KEY = 'XRKXQ_CHEAT_HISTORY_V1';
    var LAST_SLOT_KEY = 'XRKXQ_LAST_CHEAT_SLOT';

    var ITEM_TYPE_LABELS = {
        1: '道具',
        2: '重要物品',
        3: '隐藏物品A',
        4: '隐藏物品B'
    };

    var FILTER_DEFS = [
        { key: 'all', label: '全部' },
        { key: 'item1', label: '道具' },
        { key: 'item2', label: '重要物品' },
        { key: 'item3', label: '隐藏A' },
        { key: 'item4', label: '隐藏B' },
        { key: 'weapon', label: '武器' },
        { key: 'armor', label: '防具' }
    ];

    var CONTAINERS = [
        { kind: 'item', container: '_items', order: 0 },
        { kind: 'weapon', container: '_weapons', order: 1 },
        { kind: 'armor', container: '_armors', order: 2 }
    ];

    var state = {
        ready: false,
        items: [],
        weapons: [],
        armors: [],
        system: null,
        db: [],
        dbByKey: new Map(),
        slots: [],
        globalInfo: null,
        slot: null,
        raw: null,
        save: null,
        history: [],
        invSearch: '',
        search: '',
        filter: 'all'
    };

    var els = {};

    function getEl(id) {
        return document.getElementById(id);
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function makeEl(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function makeButton(label, className, attrs) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.textContent = label;
        Object.keys(attrs || {}).forEach(function (key) {
            if (key === 'disabled') button.disabled = !!attrs[key];
            else button.setAttribute(key, attrs[key]);
        });
        return button;
    }

    function storageWorks() {
        try {
            var probe = '__xrkxq_cheat_storage_test__';
            localStorage.setItem(probe, '1');
            localStorage.removeItem(probe);
            return true;
        } catch (err) {
            return false;
        }
    }

    function safeGet(key) {
        try {
            return localStorage.getItem(key);
        } catch (err) {
            return null;
        }
    }

    function showToast(message, isError) {
        var toast = els.toast;
        if (!toast) return;
        window.clearTimeout(showToast._timer);
        toast.textContent = message;
        toast.hidden = false;
        toast.classList.toggle('xr-toast--error', !!isError);
        showToast._timer = window.setTimeout(function () {
            toast.hidden = true;
        }, 6000);
    }

    function formatTimestamp(value) {
        var date = new Date(Number(value));
        if (isNaN(date.getTime())) return '';
        function pad(n) { return n < 10 ? '0' + n : String(n); }
        return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    function formatNumber(value) {
        var number = Number(value);
        if (!isFinite(number)) return String(value == null ? '' : value);
        return number.toLocaleString('zh-CN');
    }

    function cleanDescription(text) {
        return String(text == null ? '' : text)
            .replace(/\\+[Cc]\[[^\]]*\]/g, '')
            .replace(/\\+[Ii]\[[^\]]*\]/g, '')
            .replace(/\\+[Nn]\[[^\]]*\]/g, '')
            .replace(/\\+[Vv]\[[^\]]*\]/g, '')
            .replace(/\\+[Ff]s?\[[^\]]*\]/g, '')
            .replace(/\\+\$/g, '')
            .replace(/\\+\{/g, '')
            .replace(/\}+/g, '')
            .replace(/\\+[Nn]/g, ' ')
            .replace(/\\+[Cc]/g, '')
            .replace(/\r?\n/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function usableName(name) {
        if (!name) return false;
        var text = String(name).trim();
        if (!text) return false;
        if (/^[ー\-—―＝=\s]+$/.test(text)) return false;
        if (/^[ー\-—―＝=]{2,}/.test(text)) return false;
        return true;
    }

    function loadGlobalInfo() {
        try {
            var raw = safeGet('RPG Global');
            if (!raw || !window.LZString) return [];
            var info = JSON.parse(window.LZString.decompressFromBase64(raw));
            return info && typeof info === 'object' ? info : [];
        } catch (err) {
            return [];
        }
    }

    function getSlotInfo(slot) {
        if (!state.globalInfo) return null;
        return state.globalInfo[slot] && typeof state.globalInfo[slot] === 'object' ? state.globalInfo[slot] : null;
    }

    function loadDatabases() {
        function getJson(url) {
            return fetch(url, { cache: 'no-cache' }).then(function (response) {
                if (!response.ok) throw new Error(url + '（HTTP ' + response.status + '）');
                return response.json();
            });
        }
        return Promise.all([
            getJson('data/Items.json'),
            getJson('data/Weapons.json'),
            getJson('data/Armors.json'),
            getJson('data/System.json')
        ]).then(function (results) {
            state.items = results[0] || [];
            state.weapons = results[1] || [];
            state.armors = results[2] || [];
            state.system = results[3] || {};
            buildDatabase();
        });
    }

    function addDatabaseEntry(list, kind, container, badge, badgeClass, chip, source, typeName) {
        for (var i = 0; i < source.length; i++) {
            var raw = source[i];
            if (!raw || !raw.id || !usableName(raw.name)) continue;
            var id = Number(raw.id);
            if (!isFinite(id)) continue;
            var description = String(raw.description == null ? '' : raw.description);
            var clean = cleanDescription(description);
            var entry = {
                kind: kind,
                container: container,
                id: id,
                name: String(raw.name),
                description: description,
                typeName: typeName || '',
                badge: badge,
                badgeClass: badgeClass,
                chip: chip,
                search: ''
            };
            entry.search = [
                entry.name,
                description,
                clean,
                '#' + id,
                String(id),
                badge,
                entry.typeName
            ].join(' ').toLowerCase();
            list.push(entry);
        }
    }

    function buildDatabase() {
        var db = [];
        var weaponTypes = state.system && state.system.weaponTypes ? state.system.weaponTypes : [];
        var armorTypes = state.system && state.system.armorTypes ? state.system.armorTypes : [];

        var itemSource = state.items.slice(1);
        for (var i = 0; i < itemSource.length; i++) {
            var item = itemSource[i];
            if (!item || !item.id || !usableName(item.name)) continue;
            var itype = Number(item.itypeId) || 1;
            var label = ITEM_TYPE_LABELS[itype] || '物品';
            var description = String(item.description == null ? '' : item.description);
            var clean = cleanDescription(description);
            var entry = {
                kind: 'item',
                container: '_items',
                id: Number(item.id),
                name: String(item.name),
                description: description,
                typeName: label,
                badge: label,
                badgeClass: 'item' + (ITEM_TYPE_LABELS[itype] ? itype : 1),
                chip: 'item' + (ITEM_TYPE_LABELS[itype] ? itype : 1),
                search: ''
            };
            entry.search = [entry.name, description, clean, '#' + entry.id, String(entry.id), entry.badge, entry.typeName].join(' ').toLowerCase();
            db.push(entry);
        }

        for (var w = 1; w < state.weapons.length; w++) {
            var weapon = state.weapons[w];
            if (!weapon || !weapon.id || !usableName(weapon.name)) continue;
            var wType = weaponTypes[weapon.wtypeId] || '';
            var wDesc = String(weapon.description == null ? '' : weapon.description);
            var wClean = cleanDescription(wDesc);
            var wEntry = {
                kind: 'weapon',
                container: '_weapons',
                id: Number(weapon.id),
                name: String(weapon.name),
                description: wDesc,
                typeName: wType ? '武器 · ' + wType : '武器',
                badge: '武器',
                badgeClass: 'weapon',
                chip: 'weapon',
                search: ''
            };
            wEntry.search = [wEntry.name, wDesc, wClean, '#' + wEntry.id, String(wEntry.id), wEntry.badge, wEntry.typeName].join(' ').toLowerCase();
            db.push(wEntry);
        }

        for (var a = 1; a < state.armors.length; a++) {
            var armor = state.armors[a];
            if (!armor || !armor.id || !usableName(armor.name)) continue;
            var aType = armorTypes[armor.atypeId] || '';
            var aDesc = String(armor.description == null ? '' : armor.description);
            var aClean = cleanDescription(aDesc);
            var aEntry = {
                kind: 'armor',
                container: '_armors',
                id: Number(armor.id),
                name: String(armor.name),
                description: aDesc,
                typeName: aType ? '防具 · ' + aType : '防具',
                badge: '防具',
                badgeClass: 'armor',
                chip: 'armor',
                search: ''
            };
            aEntry.search = [aEntry.name, aDesc, aClean, '#' + aEntry.id, String(aEntry.id), aEntry.badge, aEntry.typeName].join(' ').toLowerCase();
            db.push(aEntry);
        }

        state.db = db;
        state.dbByKey = new Map();
        db.forEach(function (entry) {
            state.dbByKey.set(entry.kind + ':' + entry.id, entry);
        });
    }

    function fallbackEntry(kind, id) {
        var conf = CONTAINERS.filter(function (item) { return item.kind === kind; })[0] || CONTAINERS[0];
        return {
            kind: kind,
            container: conf.container,
            id: Number(id),
            name: '未知物品 #' + id,
            description: '',
            typeName: '',
            badge: kind === 'weapon' ? '武器' : (kind === 'armor' ? '防具' : '物品'),
            badgeClass: kind === 'weapon' ? 'weapon' : (kind === 'armor' ? 'armor' : 'item1'),
            chip: kind,
            search: ('未知物品 #' + id + ' ' + id).toLowerCase()
        };
    }

    function entryFor(kind, id) {
        return state.dbByKey.get(kind + ':' + id) || fallbackEntry(kind, id);
    }

    function getCount(entry) {
        if (!state.save || !state.save.party) return 0;
        var container = state.save.party[entry.container];
        if (!container || typeof container !== 'object') return 0;
        var value = Number(container[String(entry.id)]);
        return isFinite(value) && value > 0 ? value : 0;
    }

    function getInventoryEntries() {
        var list = [];
        if (!state.save || !state.save.party) return list;
        CONTAINERS.forEach(function (conf) {
            var container = state.save.party[conf.container];
            if (!container || typeof container !== 'object') return;
            Object.keys(container).forEach(function (key) {
                if (!/^\d+$/.test(key)) return;
                var count = Number(container[key]);
                if (!isFinite(count) || count <= 0) return;
                var id = Number(key);
                var entry = entryFor(conf.kind, id);
                var item = {
                    kind: conf.kind,
                    container: conf.container,
                    id: id,
                    count: count,
                    order: conf.order,
                    name: entry.name,
                    badge: entry.badge,
                    badgeClass: entry.badgeClass,
                    description: entry.description,
                    typeName: entry.typeName,
                    search: (entry.search + ' ' + entry.name + ' ' + id + ' ' + entry.badge + ' ' + count).toLowerCase()
                };
                list.push(item);
            });
        });
        list.sort(function (a, b) {
            if (a.order !== b.order) return a.order - b.order;
            return a.id - b.id;
        });
        return list;
    }

    function readHistory() {
        try {
            var value = safeGet(HISTORY_KEY);
            if (!value) return [];
            var list = JSON.parse(value);
            if (!Array.isArray(list)) return [];
            return list.filter(function (item) {
                return item && typeof item.raw === 'string' && Number(item.slot) >= 1 && Number(item.slot) <= SLOT_COUNT;
            }).slice(-HISTORY_LIMIT);
        } catch (err) {
            return [];
        }
    }

    function persistHistory(list) {
        var copy = list.slice(-HISTORY_LIMIT);
        while (copy.length) {
            try {
                localStorage.setItem(HISTORY_KEY, JSON.stringify(copy));
                return copy;
            } catch (err) {
                copy.shift();
            }
        }
        try { localStorage.removeItem(HISTORY_KEY); } catch (err) {}
        return [];
    }

    function buildChips() {
        var container = els.typeChips;
        container.textContent = '';
        FILTER_DEFS.forEach(function (def) {
            var chip = makeButton(def.label, 'xr-chip', {
                'data-filter': def.key,
                'aria-pressed': def.key === state.filter ? 'true' : 'false'
            });
            if (def.key === state.filter) chip.classList.add('is-active');
            container.appendChild(chip);
        });
    }

    function syncChips() {
        var chips = els.typeChips.querySelectorAll('.xr-chip');
        for (var i = 0; i < chips.length; i++) {
            var active = chips[i].getAttribute('data-filter') === state.filter;
            chips[i].classList.toggle('is-active', active);
            chips[i].setAttribute('aria-pressed', active ? 'true' : 'false');
        }
    }

    function setControlsEnabled(enabled) {
        els.itemSearch.disabled = !enabled;
        els.invSearch.disabled = !enabled;
        var chips = els.typeChips.querySelectorAll('.xr-chip');
        for (var i = 0; i < chips.length; i++) chips[i].disabled = !enabled;
    }

    function defaultSlot(slots) {
        var existing = slots.filter(function (item) { return item.exists; });
        if (!existing.length) return null;

        var param = Number(new URLSearchParams(window.location.search).get('slot'));
        if (param >= 1 && param <= SLOT_COUNT && existing.some(function (item) { return item.slot === param; })) return param;

        var last = Number(safeGet(LAST_SLOT_KEY));
        if (last >= 1 && last <= SLOT_COUNT && existing.some(function (item) { return item.slot === last; })) return last;

        var best = existing[0].slot;
        var bestTimestamp = -1;
        existing.forEach(function (item) {
            var timestamp = item.info && Number(item.info.timestamp) || 0;
            if (timestamp > bestTimestamp) {
                bestTimestamp = timestamp;
                best = item.slot;
            }
        });
        return best;
    }

    function renderSlotSelect() {
        els.slotSelect.textContent = '';
        state.slots.forEach(function (item) {
            var option = document.createElement('option');
            option.value = String(item.slot);
            var label = '绘画日记 ' + item.slot;
            if (item.info) {
                if (item.info.saveString) label += ' · 8月' + item.info.saveString + '日';
                if (item.info.playtime) label += ' · ' + item.info.playtime;
                if (item.info.timestamp) label += ' · ' + formatTimestamp(item.info.timestamp);
            }
            if (!item.exists) {
                label += '（空）';
                option.disabled = true;
            }
            option.textContent = label;
            if (item.slot === state.slot) option.selected = true;
            els.slotSelect.appendChild(option);
        });
        if (state.slot) els.slotSelect.value = String(state.slot);

        var used = state.slots.filter(function (item) { return item.exists; }).length;
        els.storageMeta.textContent = used ? '已使用 ' + used + ' / ' + SLOT_COUNT + ' 个存档位' : '还没有存档';
    }

    function renderSummary() {
        if (!state.save) {
            els.saveSummary.textContent = state.ready
                ? '还没有可读取的存档。请先在游戏里保存一次，再回来刷新本页。'
                : '正在读取存档…';
            return;
        }
        var info = getSlotInfo(state.slot) || {};
        var system = state.save.system || {};
        var totalCount = 0;
        getInventoryEntries().forEach(function (item) { totalCount += item.count; });

        var parts = [];
        if (system._saveCount) parts.push('第 ' + Number(system._saveCount) + ' 次保存');
        if (info.saveString) parts.push('8月' + info.saveString + '日');
        if (info.playtime) parts.push('游戏时间 ' + info.playtime);
        if (state.save.party && typeof state.save.party._gold === 'number') {
            parts.push('所持金 ' + formatNumber(state.save.party._gold));
        }
        parts.push('物品栏共 ' + totalCount + ' 件');

        els.saveSummary.innerHTML = '<strong>绘画日记 ' + Number(state.slot) + '</strong>' +
            '<span class="xr-sum-sep">·</span>' +
            parts.map(function (part) { return escapeHtml(part); }).join('<span class="xr-sum-sep">·</span>');
    }

    function emptyNode(message) {
        return makeEl('div', 'xr-empty', message);
    }

    function renderInventory() {
        els.inventoryList.textContent = '';
        if (!state.save) {
            els.invSummary.textContent = '—';
            els.inventoryList.appendChild(emptyNode(state.ready ? '还没有可读取的存档。' : '正在读取存档…'));
            return;
        }

        var all = getInventoryEntries();
        var counts = { item: 0, weapon: 0, armor: 0, total: 0 };
        all.forEach(function (item) {
            counts[item.kind] += 1;
            counts.total += item.count;
        });
        els.invSummary.textContent = '物品 ' + counts.item + ' 种 · 武器 ' + counts.weapon + ' 种 · 防具 ' + counts.armor + ' 种 · 合计 ' + counts.total + ' 件';

        if (!all.length) {
            els.inventoryList.appendChild(emptyNode('物品栏是空的。在右侧搜索物品后点击“加入物品栏”即可。'));
            return;
        }

        var query = state.invSearch.trim().toLowerCase();
        var tokens = query ? query.split(/\s+/).filter(Boolean) : [];
        var list = all.filter(function (item) {
            if (!tokens.length) return true;
            return tokens.every(function (token) { return item.search.indexOf(token) !== -1; });
        });

        if (!list.length) {
            els.inventoryList.appendChild(emptyNode('物品栏里没有匹配“' + state.invSearch.trim() + '”的物品。'));
            return;
        }

        var fragment = document.createDocumentFragment();
        list.forEach(function (item) {
            var row = makeEl('div', 'xr-inv-row');
            var main = makeEl('div', 'xr-inv-main');
            main.appendChild(makeEl('span', 'xr-item-name', item.name));
            main.appendChild(makeEl('span', 'xr-badge xr-badge--' + item.badgeClass, item.badge));
            main.appendChild(makeEl('span', 'xr-item-id', '#' + item.id));
            main.appendChild(makeEl('span', 'xr-count', '×' + item.count));

            var actions = makeEl('div', 'xr-row-actions');
            actions.appendChild(makeButton('−1', 'xr-mini-btn', {
                'data-action': 'inv-dec',
                'data-kind': item.kind,
                'data-id': String(item.id),
                'aria-label': '减少一个 ' + item.name,
                title: '减少 1 个'
            }));
            actions.appendChild(makeButton('+1', 'xr-mini-btn', {
                'data-action': 'inv-inc',
                'data-kind': item.kind,
                'data-id': String(item.id),
                'aria-label': '增加一个 ' + item.name,
                title: '增加 1 个',
                disabled: item.count >= MAX_COUNT
            }));
            actions.appendChild(makeButton('补满', 'xr-mini-btn', {
                'data-action': 'inv-fill',
                'data-kind': item.kind,
                'data-id': String(item.id),
                'aria-label': '把 ' + item.name + ' 补到 99',
                title: '补到 99',
                disabled: item.count >= MAX_COUNT
            }));

            row.appendChild(main);
            row.appendChild(actions);
            fragment.appendChild(row);
        });
        els.inventoryList.appendChild(fragment);
    }

    function filterLabel(key) {
        for (var i = 0; i < FILTER_DEFS.length; i++) {
            if (FILTER_DEFS[i].key === key) return FILTER_DEFS[i].label;
        }
        return key;
    }

    function renderResults() {
        els.resultList.textContent = '';

        if (!state.ready) {
            els.resultSummary.textContent = '正在加载物品数据库…';
            els.resultList.appendChild(emptyNode('正在加载物品数据库…'));
            return;
        }
        if (!state.save) {
            els.resultSummary.textContent = '没有可读取的存档';
            els.resultList.appendChild(emptyNode('先在上方选择或创建一个存档，才能添加物品。'));
            return;
        }

        var query = state.search.trim();
        var tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
        var hasFilter = state.filter !== 'all';

        if (!tokens.length && !hasFilter) {
            els.resultSummary.textContent = '输入关键词开始搜索';
            els.searchHint.textContent = '支持按名称、描述和 ID 搜索，多个关键词用空格分隔。也可以点上方分类查看全部。';
            els.resultList.appendChild(emptyNode('试试搜索：咖啡牛奶、结衣、内裤、回想、独角仙、金枪鱼；或者点上面的分类查看全部。'));
            return;
        }

        var matches = state.db.filter(function (entry) {
            if (hasFilter && entry.chip !== state.filter) return false;
            return tokens.every(function (token) { return entry.search.indexOf(token) !== -1; });
        });

        els.resultSummary.textContent = '找到 ' + matches.length + ' 项' + (hasFilter ? ' · ' + filterLabel(state.filter) : '');
        els.searchHint.textContent = '点击“加入物品栏”按输入数量增加，最多 99；也可以直接“补到 99”。';

        if (!matches.length) {
            els.resultList.appendChild(emptyNode('没有找到匹配“' + query + '”的物品。' + (hasFilter ? '可以换一个分类或关键词。' : '可以换一个关键词试试。')));
            return;
        }

        var fragment = document.createDocumentFragment();
        matches.forEach(function (entry) {
            var owned = getCount(entry);
            var full = owned >= MAX_COUNT;
            var card = makeEl('article', 'xr-result');

            var head = makeEl('div', 'xr-result-head');
            head.appendChild(makeEl('span', 'xr-item-name', entry.name));
            head.appendChild(makeEl('span', 'xr-badge xr-badge--' + entry.badgeClass, entry.badge));
            head.appendChild(makeEl('span', 'xr-item-id', '#' + entry.id));
            if (entry.typeName && entry.kind !== 'item') {
                head.appendChild(makeEl('span', 'xr-item-id', entry.typeName));
            }
            card.appendChild(head);

            var desc = cleanDescription(entry.description);
            if (desc) {
                if (desc.length > 220) desc = desc.slice(0, 220) + '…';
                card.appendChild(makeEl('p', 'xr-result-desc', desc));
            }

            var foot = makeEl('div', 'xr-result-foot');
            var meta = makeEl('span', 'xr-result-meta', '当前已有 ' + owned + ' / ' + MAX_COUNT + (full ? ' · 已满' : ''));
            foot.appendChild(meta);

            var actions = makeEl('div', 'xr-result-actions');
            var qty = document.createElement('input');
            qty.type = 'number';
            qty.className = 'xr-qty';
            qty.min = '1';
            qty.max = String(MAX_COUNT);
            qty.step = '1';
            qty.value = '1';
            qty.inputMode = 'numeric';
            qty.disabled = full;
            qty.setAttribute('aria-label', entry.name + ' 添加数量');
            actions.appendChild(qty);

            actions.appendChild(makeButton('加入物品栏', 'xr-btn xr-btn--primary xr-btn--small', {
                'data-action': 'add',
                'data-kind': entry.kind,
                'data-id': String(entry.id),
                disabled: full
            }));
            actions.appendChild(makeButton('补到 99', 'xr-btn xr-btn--ghost xr-btn--small', {
                'data-action': 'fill',
                'data-kind': entry.kind,
                'data-id': String(entry.id),
                disabled: full
            }));

            foot.appendChild(actions);
            card.appendChild(foot);
            fragment.appendChild(card);
        });
        els.resultList.appendChild(fragment);
    }

    function updateUndoButton() {
        var button = els.undoBtn;
        if (!state.history.length) {
            button.disabled = true;
            button.textContent = '撤销上一步';
            button.title = '没有可撤销的修改';
            return;
        }
        var last = state.history[state.history.length - 1];
        button.disabled = false;
        button.textContent = '撤销上一步（绘画日记 ' + Number(last.slot) + '）';
        button.title = '撤销：' + (last.label || '上次修改');
    }

    function renderAll() {
        renderSlotSelect();
        renderSummary();
        renderInventory();
        renderResults();
        updateUndoButton();
        setControlsEnabled(!!state.save);
    }

    function renderAfterChange() {
        var y = window.scrollY;
        var invTop = els.inventoryList.scrollTop;
        var resultTop = els.resultList.scrollTop;
        renderAll();
        window.scrollTo(0, y);
        els.inventoryList.scrollTop = invTop;
        els.resultList.scrollTop = resultTop;
    }

    function selectSlot(slot) {
        state.slot = Number(slot);
        try { localStorage.setItem(LAST_SLOT_KEY, String(state.slot)); } catch (err) {}
        var raw = safeGet('RPG File' + state.slot);
        state.raw = null;
        state.save = null;
        if (raw !== null) {
            try {
                if (!window.LZString) throw new Error('LZString 未加载');
                var json = window.LZString.decompressFromBase64(raw);
                var save = JSON.parse(json);
                if (!save || typeof save !== 'object' || !save.party || typeof save.party !== 'object') {
                    throw new Error('存档结构不正确');
                }
                state.raw = raw;
                state.save = save;
            } catch (err) {
                showToast('读取绘画日记 ' + state.slot + ' 失败：' + err.message, true);
            }
        }
        renderAll();
    }

    function refreshSlots(pickDefault) {
        state.globalInfo = loadGlobalInfo();
        var slots = [];
        for (var slot = 1; slot <= SLOT_COUNT; slot++) {
            var raw = safeGet('RPG File' + slot);
            var info = getSlotInfo(slot);
            slots.push({ slot: slot, exists: raw !== null, raw: raw, info: info });
        }
        state.slots = slots;

        var existing = slots.filter(function (item) { return item.exists; });
        if (!existing.length) {
            state.slot = null;
            state.raw = null;
            state.save = null;
            renderAll();
            return;
        }

        var desired = pickDefault ? defaultSlot(slots) : state.slot;
        if (!desired || !existing.some(function (item) { return item.slot === desired; })) {
            desired = existing[0].slot;
        }
        selectSlot(desired);
    }

    function updateGlobalTimestamp(slot) {
        var raw = safeGet('RPG Global');
        if (!raw || !window.LZString) return;
        try {
            var info = JSON.parse(window.LZString.decompressFromBase64(raw));
            if (!info || typeof info !== 'object' || !info[slot] || typeof info[slot] !== 'object') return;
            info[slot].timestamp = Date.now();
            localStorage.setItem('RPG Global', window.LZString.compressToBase64(JSON.stringify(info)));
        } catch (err) {
            /* Updating metadata is nice-to-have; the save itself is already written. */
        }
    }

    function pushHistory(snapshot) {
        var list = readHistory();
        list.push(snapshot);
        while (list.length > HISTORY_LIMIT) list.shift();
        state.history = persistHistory(list);
    }

    function applyDelta(entry, delta) {
        if (!state.save || !state.raw) {
            showToast('当前没有可修改的存档。', true);
            return false;
        }
        var current = getCount(entry);
        var target = Math.max(0, Math.min(MAX_COUNT, current + delta));
        if (target === current) {
            showToast(current >= MAX_COUNT ? entry.name + ' 已经达到上限 99 了。' : '数量没有变化。');
            return false;
        }
        var applied = target - current;
        var oldRaw = state.raw;
        var oldGlobalRaw = safeGet('RPG Global');

        if (!state.save.party) state.save.party = {};
        var container = state.save.party[entry.container];
        if (!container || typeof container !== 'object' || Array.isArray(container)) {
            container = {};
            state.save.party[entry.container] = container;
        }
        if (target === 0) delete container[String(entry.id)];
        else container[String(entry.id)] = target;

        var label = (applied > 0 ? '加入 ' : '减少 ') + entry.name + ' ×' + Math.abs(applied);

        var compressed;
        try {
            var json = JSON.stringify(state.save);
            compressed = window.LZString.compressToBase64(json);
            var verify = JSON.parse(window.LZString.decompressFromBase64(compressed));
            var verifyContainer = verify && verify.party ? verify.party[entry.container] : null;
            var verifyCount = verifyContainer ? Number(verifyContainer[String(entry.id)]) || 0 : 0;
            if (verifyCount !== target) throw new Error('写入后校验不一致');
        } catch (err) {
            showToast('修改失败（未写入）：' + err.message, true);
            return false;
        }

        try {
            localStorage.setItem('RPG File' + state.slot, compressed);
            updateGlobalTimestamp(state.slot);
            state.raw = compressed;
            state.globalInfo = loadGlobalInfo();
            state.slots.forEach(function (item) {
                if (item.slot === state.slot) {
                    item.raw = compressed;
                    item.exists = true;
                    item.info = getSlotInfo(state.slot) || item.info;
                }
            });
            try { localStorage.setItem(LAST_SLOT_KEY, String(state.slot)); } catch (err) {}
            pushHistory({
                slot: state.slot,
                raw: oldRaw,
                globalRaw: oldGlobalRaw,
                label: label,
                at: Date.now()
            });
            showToast('已' + label + '，写入绘画日记 ' + state.slot + '。回游戏刷新后读取该存档生效。');
            renderAfterChange();
            return true;
        } catch (err) {
            try {
                localStorage.setItem('RPG File' + state.slot, oldRaw);
                if (oldGlobalRaw !== null) localStorage.setItem('RPG Global', oldGlobalRaw);
            } catch (rollbackError) {}
            try {
                state.raw = oldRaw;
                state.save = JSON.parse(window.LZString.decompressFromBase64(oldRaw));
                state.globalInfo = loadGlobalInfo();
            } catch (reloadError) {}
            showToast('写入存档失败，已尝试恢复：' + err.message, true);
            renderAll();
            return false;
        }
    }

    function undoLast() {
        var history = readHistory();
        if (!history.length) {
            showToast('没有可撤销的修改。');
            return;
        }
        var snapshot = history[history.length - 1];
        var slot = Number(snapshot.slot);
        try {
            localStorage.setItem('RPG File' + slot, snapshot.raw);
            if (typeof snapshot.globalRaw === 'string') {
                localStorage.setItem('RPG Global', snapshot.globalRaw);
            }
            history.pop();
            state.history = persistHistory(history);
            state.slot = slot;
            try { localStorage.setItem(LAST_SLOT_KEY, String(slot)); } catch (err) {}
            refreshSlots(false);
            showToast('已撤销：' + (snapshot.label || '上次修改') + '。回游戏刷新后读取该存档生效。');
        } catch (err) {
            showToast('撤销失败：' + err.message, true);
        }
    }

    function handleInventoryClick(event) {
        var button = event.target && event.target.closest ? event.target.closest('button[data-action]') : null;
        if (!button || button.disabled || !state.save) return;
        var action = button.getAttribute('data-action');
        var kind = button.getAttribute('data-kind');
        var id = Number(button.getAttribute('data-id'));
        var entry = entryFor(kind, id);
        if (action === 'inv-inc') applyDelta(entry, 1);
        else if (action === 'inv-dec') applyDelta(entry, -1);
        else if (action === 'inv-fill') applyDelta(entry, MAX_COUNT - getCount(entry));
    }

    function handleResultClick(event) {
        var button = event.target && event.target.closest ? event.target.closest('button[data-action]') : null;
        if (!button || button.disabled || !state.save) return;
        var action = button.getAttribute('data-action');
        var kind = button.getAttribute('data-kind');
        var id = Number(button.getAttribute('data-id'));
        var entry = entryFor(kind, id);
        var current = getCount(entry);
        var card = button.closest('.xr-result');
        var qtyInput = card ? card.querySelector('.xr-qty') : null;

        if (action === 'fill') {
            if (current >= MAX_COUNT) {
                showToast(entry.name + ' 已经达到上限 99 了。');
                return;
            }
            applyDelta(entry, MAX_COUNT - current);
            return;
        }

        if (action === 'add') {
            var rawValue = qtyInput ? qtyInput.value.trim() : '1';
            var qty = Number(rawValue);
            if (!/^\d+$/.test(rawValue) || qty < 1 || qty > MAX_COUNT) {
                showToast('数量请输入 1–99 的整数。', true);
                if (qtyInput) qtyInput.focus();
                return;
            }
            if (current >= MAX_COUNT) {
                showToast(entry.name + ' 已经达到上限 99 了。');
                return;
            }
            var allowed = Math.min(qty, MAX_COUNT - current);
            if (allowed < qty) {
                showToast('物品栏上限为 99，本次实际加入 ' + allowed + ' 个。');
            }
            applyDelta(entry, allowed);
        }
    }

    function handleResultKeydown(event) {
        if (event.key !== 'Enter') return;
        var target = event.target;
        if (!target || !target.classList || !target.classList.contains('xr-qty')) return;
        event.preventDefault();
        var card = target.closest('.xr-result');
        if (!card) return;
        var addButton = card.querySelector('button[data-action="add"]');
        if (addButton && !addButton.disabled) addButton.click();
    }

    function bindEvents() {
        els.slotSelect.addEventListener('change', function () {
            state.invSearch = '';
            if (els.invSearch) els.invSearch.value = '';
            selectSlot(Number(els.slotSelect.value));
        });
        els.refreshBtn.addEventListener('click', function () {
            refreshSlots(false);
            showToast('已重新读取浏览器里的存档。');
        });
        els.undoBtn.addEventListener('click', undoLast);
        els.invSearch.addEventListener('input', function () {
            state.invSearch = els.invSearch.value;
            renderInventory();
            try { els.inventoryList.scrollTop = 0; } catch (err) {}
        });
        els.itemSearch.addEventListener('input', function () {
            state.search = els.itemSearch.value;
            renderResults();
            try { els.resultList.scrollTop = 0; } catch (err) {}
        });
        els.typeChips.addEventListener('click', function (event) {
            var chip = event.target && event.target.closest ? event.target.closest('.xr-chip') : null;
            if (!chip || chip.disabled) return;
            state.filter = chip.getAttribute('data-filter') || 'all';
            syncChips();
            renderResults();
            try { els.resultList.scrollTop = 0; } catch (err) {}
        });
        els.inventoryList.addEventListener('click', handleInventoryClick);
        els.resultList.addEventListener('click', handleResultClick);
        els.resultList.addEventListener('keydown', handleResultKeydown);
        window.addEventListener('storage', function (event) {
            if (event.key === null || /^RPG (?:File\d+|Global|Config|Common)(?:bak)?$/.test(event.key)) {
                refreshSlots(false);
            }
        });
    }

    function init() {
        els = {
            toast: getEl('toast'),
            storageMeta: getEl('storage-meta'),
            slotSelect: getEl('slot-select'),
            saveSummary: getEl('save-summary'),
            refreshBtn: getEl('refresh-btn'),
            undoBtn: getEl('undo-btn'),
            invSummary: getEl('inv-summary'),
            invSearch: getEl('inv-search'),
            inventoryList: getEl('inventory-list'),
            itemSearch: getEl('item-search'),
            resultSummary: getEl('result-summary'),
            typeChips: getEl('type-chips'),
            searchHint: getEl('search-hint'),
            resultList: getEl('result-list')
        };

        state.history = readHistory();
        buildChips();
        bindEvents();

        if (!storageWorks()) {
            els.storageMeta.textContent = '浏览器存储不可用';
            els.saveSummary.textContent = '浏览器禁用了本地存储，无法读取或修改存档。';
            state.ready = true;
            renderAll();
            showToast('浏览器禁用了本地存储。请关闭无痕模式或换一个浏览器后再试。', true);
            return;
        }

        loadDatabases().then(function () {
            state.ready = true;
            refreshSlots(true);
        }).catch(function (err) {
            state.ready = true;
            showToast('物品数据库加载失败：' + err.message, true);
            refreshSlots(true);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
