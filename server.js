#!/usr/bin/env node
'use strict';

/**
 * Tiny zero-dependency static server for the web build of 夏日狂想曲+.
 * Serves ./www on http://127.0.0.1:8080 by default.
 *
 *   node server.js --open            start and open the browser
 *   node server.js --lan --open      listen on the LAN for phones (port 8080)
 *   node server.js --port 8090       use another port (note: browser saves are per-origin)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

function readOption(name, fallback) {
    const index = process.argv.indexOf(name);
    if (index !== -1 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) {
        return process.argv[index + 1];
    }
    return fallback;
}

const ROOT = path.resolve(__dirname, 'www');
const PORT = Number(readOption('--port', process.env.PORT || 8080));
const HOST = readOption('--host', process.env.HOST || (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1'));
const AUTO_OPEN = process.argv.includes('--open');
const SERVER_ID = 'xrkxq-web';

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.bmp': 'image/bmp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.eot': 'application/vnd.ms-fontobject',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.wasm': 'application/wasm'
};

function contentTypeFor(filePath) {
    return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function isDynamicAsset(filePath) {
    return /\.(?:html?|css|js|json|md)$/i.test(filePath);
}

function safeResolve(requestPathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(requestPathname);
    } catch (err) {
        return { error: 400 };
    }
    if (decoded.includes('\0')) return { error: 400 };
    let relative = decoded.replace(/^\/+/, '');
    if (relative === '') relative = 'index.html';
    const normalized = path.normalize(relative);
    if (normalized === '..' || normalized.startsWith('..' + path.sep) || path.isAbsolute(normalized)) {
        return { error: 403 };
    }
    const full = path.resolve(ROOT, normalized);
    if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
        return { error: 403 };
    }
    return { full };
}

function isLanHost(host) {
    return host === '0.0.0.0' || host === '::';
}

function sendPlain(res, status, message, extraHeaders) {
    const body = Buffer.from(String(message), 'utf8');
    res.writeHead(status, Object.assign({
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-XRKXQ-Web': SERVER_ID,
        'X-XRKXQ-LAN': isLanHost(HOST) ? '1' : '0'
    }, extraHeaders || {}));
    if (res.req && res.req.method === 'HEAD') {
        res.end();
    } else {
        res.end(body);
    }
}

function parseRange(rangeHeader, size) {
    if (!rangeHeader || !/^bytes=/.test(rangeHeader)) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) return { invalid: true };
    let start;
    let end;
    if (match[1] === '' && match[2] === '') return { invalid: true };
    if (match[1] === '') {
        const suffix = Number(match[2]);
        if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] === '' ? size - 1 : Number(match[2]);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        return { invalid: true };
    }
    end = Math.min(end, size - 1);
    return { start, end };
}

function handleRequest(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendPlain(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
        return;
    }

    let parsed;
    try {
        parsed = new URL(req.url, 'http://localhost');
    } catch (err) {
        sendPlain(res, 400, 'Bad Request');
        return;
    }
    const pathname = parsed.pathname;

    // Keep local browser storage on one origin: localhost and 127.0.0.1 are different origins.
    const hostHeader = String(req.headers.host || '');
    if (/^localhost(?::\d+)?$/i.test(hostHeader)) {
        res.writeHead(302, {
            Location: 'http://127.0.0.1:' + PORT + pathname + parsed.search,
            'Cache-Control': 'no-store',
            'Content-Length': 0
        });
        res.end();
        return;
    }

    const resolved = safeResolve(pathname);
    if (resolved.error) {
        sendPlain(res, resolved.error, resolved.error === 400 ? 'Bad Request' : 'Forbidden');
        return;
    }

    fs.stat(resolved.full, (statErr, stat) => {
        if (statErr) {
            sendPlain(res, 404, 'Not Found');
            return;
        }
        if (!stat.isFile()) {
            sendPlain(res, 404, 'Not Found');
            return;
        }

        const etag = '"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
        const dynamic = isDynamicAsset(resolved.full);
        const baseHeaders = {
            'Content-Type': contentTypeFor(resolved.full),
            'Cache-Control': dynamic ? 'no-cache' : 'public, max-age=86400',
            'ETag': etag,
            'Last-Modified': stat.mtime.toUTCString(),
            'Accept-Ranges': 'bytes',
            'X-Content-Type-Options': 'nosniff',
            'X-XRKXQ-Web': SERVER_ID,
            'X-XRKXQ-LAN': isLanHost(HOST) ? '1' : '0',
            'Referrer-Policy': 'no-referrer'
        };

        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, baseHeaders);
            res.end();
            return;
        }

        const range = parseRange(req.headers.range, stat.size);
        if (range && range.invalid) {
            res.writeHead(416, Object.assign({}, baseHeaders, {
                'Content-Range': 'bytes */' + stat.size,
                'Content-Length': 0
            }));
            res.end();
            return;
        }

        let status = 200;
        let start = 0;
        let end = stat.size - 1;
        const headers = Object.assign({}, baseHeaders);
        if (range) {
            status = 206;
            start = range.start;
            end = range.end;
            headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size;
        }
        headers['Content-Length'] = stat.size === 0 ? 0 : end - start + 1;

        res.writeHead(status, headers);
        if (req.method === 'HEAD' || stat.size === 0) {
            res.end();
            return;
        }

        const stream = fs.createReadStream(resolved.full, { start, end });
        stream.on('error', () => {
            if (!res.headersSent) {
                sendPlain(res, 500, 'Internal Server Error');
            } else {
                res.destroy();
            }
        });
        res.on('close', () => {
            stream.destroy();
        });
        stream.pipe(res);
    });
}

function lanAddresses() {
    const addresses = [];
    const interfaces = os.networkInterfaces();
    Object.keys(interfaces).forEach((name) => {
        (interfaces[name] || []).forEach((info) => {
            if (info.family !== 'IPv4' || info.internal) return;
            const ip = info.address;
            if (/^169\.254\./.test(ip)) return;
            if (/^198\.(?:18|19)\./.test(ip)) return; // common virtual / benchmark range
            let score = 1;
            if (/^192\.168\./.test(ip)) score = 4;
            else if (/^10\./.test(ip)) score = 3;
            else if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(ip)) score = 3;
            addresses.push({ name, ip, score });
        });
    });
    addresses.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return addresses;
}

function openBrowser(url) {
    try {
        let child;
        if (process.platform === 'win32') {
            child = spawn('cmd.exe', ['/c', 'start', '', url], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
            });
        } else if (process.platform === 'darwin') {
            child = spawn('open', [url], { detached: true, stdio: 'ignore' });
        } else {
            child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
        }
        child.on('error', () => {});
        child.unref();
    } catch (err) {
        /* The URL is printed to the console either way. */
    }
}

function probeExistingServer(port, callback) {
    let settled = false;
    const done = (result) => {
        if (settled) return;
        settled = true;
        callback(result);
    };
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1500 }, (res) => {
        res.resume();
        done({
            ours: res.headers['x-xrkxq-web'] === SERVER_ID,
            lan: res.headers['x-xrkxq-lan'] === '1'
        });
    });
    req.on('timeout', () => { req.destroy(); done({ ours: false, lan: false }); });
    req.on('error', () => done({ ours: false, lan: false }));
}

const server = http.createServer((req, res) => {
    try {
        handleRequest(req, res);
    } catch (err) {
        if (!res.headersSent) sendPlain(res, 500, 'Internal Server Error');
        else res.destroy();
    }
});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        probeExistingServer(PORT, (existing) => {
            const wantLan = isLanHost(HOST);
            if (existing.ours) {
                if (wantLan && !existing.lan) {
                    console.error('端口 ' + PORT + ' 上已经运行着“仅本机”的网页版服务。');
                    console.error('要切换到手机/局域网模式，请先关闭那个服务窗口（或结束占用 ' + PORT + ' 端口的 Node 进程），再重新双击“手机游玩（局域网）.bat”。');
                    process.exit(1);
                }
                const url = 'http://127.0.0.1:' + PORT + '/';
                console.log('网页版服务已经在本机运行' + (existing.lan ? '（局域网模式）' : '') + '。');
                console.log('本机地址：' + url);
                if (AUTO_OPEN) openBrowser(url);
                process.exit(0);
            }
            console.error('端口 ' + PORT + ' 已被占用。请关闭占用该端口的程序后重试，或使用 --port 指定其他端口。');
            console.error('提示：更换端口会改变浏览器存档所在的地址（origin），旧进度不会自动出现。');
            process.exit(1);
        });
    } else {
        console.error('启动失败：' + err.message);
        process.exit(1);
    }
});

function onListening() {
    const localUrl = 'http://127.0.0.1:' + PORT + '/';
    const lanMode = isLanHost(HOST);
    console.log('');
    console.log('  夏日狂想曲+ 网页版已启动');
    console.log('  ----------------------------------------');
    console.log('  本机地址： ' + localUrl);
    if (lanMode) {
        const list = lanAddresses();
        if (list.length) {
            list.forEach((item, index) => {
                console.log('  局域网地址' + (index === 0 ? '：' : '：') + ' http://' + item.ip + ':' + PORT + '/  (' + item.name + ')');
            });
            console.log('  手机请连接同一个 Wi-Fi，用浏览器打开上面的局域网地址。');
        } else {
            console.log('  未检测到可用的局域网 IPv4 地址，请检查网络连接。');
        }
        console.log('  首次使用若手机打不开，请在 Windows 防火墙提示中允许 Node.js 的“专用网络”访问。');
    } else {
        console.log('  当前仅本机可访问。要手机游玩，请关闭本窗口后双击“手机游玩（局域网）.bat”。');
    }
    console.log('  ----------------------------------------');
    console.log('  进度保存在浏览器 localStorage 中；请固定使用同一个地址（127.0.0.1:' + PORT + '）。');
    console.log('  浏览器存档按地址隔离，更换端口或访问地址会看不到原进度。');
    console.log('  按 Ctrl+C 或关闭本窗口即可停止服务。');
    console.log('');
    if (AUTO_OPEN) openBrowser(localUrl);
}

function printLanUrls() {
    const list = lanAddresses();
    if (list.length) {
        list.forEach((item) => {
            console.log('  局域网地址： http://' + item.ip + ':' + PORT + '/  (' + item.name + ')');
        });
    } else {
        console.log('  未检测到可用的局域网 IPv4 地址，请检查网络连接。');
    }
}

// Probe before listening. On Windows a wildcard 0.0.0.0 bind can succeed even while
// 127.0.0.1:PORT is already taken, so relying on EADDRINUSE alone is not enough.
probeExistingServer(PORT, (existing) => {
    if (existing.ours) {
        const wantLan = isLanHost(HOST);
        if (wantLan && !existing.lan) {
            console.error('端口 ' + PORT + ' 上已经运行着“仅本机”的网页版服务。');
            console.error('要切换到手机/局域网模式，请先关闭那个服务窗口（或结束占用 ' + PORT + ' 端口的 Node 进程），再重新双击“手机游玩（局域网）.bat”。');
            process.exit(1);
        }
        console.log('网页版服务已经在本机运行' + (existing.lan ? '（局域网模式）' : '') + '。');
        console.log('本机地址： http://127.0.0.1:' + PORT + '/');
        if (existing.lan) printLanUrls();
        if (AUTO_OPEN) openBrowser('http://127.0.0.1:' + PORT + '/');
        process.exit(0);
    }
    server.listen(PORT, HOST, onListening);
});

function shutdown() {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
