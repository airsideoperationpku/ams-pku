/* Jam WIB dan prakiraan Open-Meteo untuk header AMS PKU. */
(function () {
    'use strict';

    if (window.amsHeaderWeatherInitialized) return;
    window.amsHeaderWeatherInitialized = true;

    const TIME_ZONE = 'Asia/Jakarta';
    const API_URL = 'https://api.open-meteo.com/v1/forecast?latitude=0.4606&longitude=101.4406&hourly=temperature_2m%2Cprecipitation_probability%2Cweather_code%2Cis_day&timezone=Asia%2FJakarta&forecast_hours=6';
    const CACHE_KEY = 'ams_pku_header_weather_v1';
    const METAR_KEY = 'ams_pku_header_metar_v1';
    const REFRESH_MS = 10 * 60 * 1000;
    const METAR_REFRESH_MS = 30 * 60 * 1000;
    const CACHE_MAX_AGE = 60 * 60 * 1000;
    let forecasts = [];
    let metarText = '';
    let metarFetchedAt = 0;
    let fetchedAt = 0;
    let loadingPromise = null;

    const clockTimeFormatter = new Intl.DateTimeFormat('id-ID', {
        timeZone: TIME_ZONE,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    });
    const clockDateFormatter = new Intl.DateTimeFormat('id-ID', {
        timeZone: TIME_ZONE,
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
    const shortTimeFormatter = new Intl.DateTimeFormat('id-ID', {
        timeZone: TIME_ZONE,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });
    const jakartaDateFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    });

    function updateClock() {
        const now = new Date();
        document.querySelectorAll('[data-ams-clock-time]').forEach(el => {
            el.textContent = clockTimeFormatter.format(now).replace(/\./g, ':');
        });
        document.querySelectorAll('[data-ams-clock-date]').forEach(el => {
            el.textContent = clockDateFormatter.format(now);
        });
    }

    function weatherInfo(rawCode, isDay) {
        const code = Number(rawCode);
        const day = Number(isDay) !== 0;
        if (code === 0) return { label: 'Cerah', icon: day ? 'bi-sun-fill' : 'bi-moon-stars-fill', night: !day };
        if (code === 1) return { label: 'Cerah Berawan', icon: day ? 'bi-cloud-sun-fill' : 'bi-cloud-moon-fill', night: !day };
        if (code === 2) return { label: 'Berawan', icon: day ? 'bi-cloud-sun-fill' : 'bi-cloud-moon-fill', night: !day };
        if (code === 3) return { label: 'Mendung', icon: 'bi-clouds-fill' };
        if (code === 45 || code === 48) return { label: 'Berkabut', icon: 'bi-cloud-fog-fill' };
        if ([51, 53, 55, 56, 57].includes(code)) return { label: 'Gerimis', icon: 'bi-cloud-drizzle-fill' };
        if ([61, 63, 65, 66, 67].includes(code)) return { label: 'Hujan', icon: 'bi-cloud-rain-heavy-fill' };
        if ([71, 73, 75, 77].includes(code)) return { label: 'Salju', icon: 'bi-cloud-snow-fill' };
        if ([80, 81, 82].includes(code)) return { label: 'Hujan Lokal', icon: 'bi-cloud-rain-heavy-fill' };
        if ([85, 86].includes(code)) return { label: 'Hujan Salju', icon: 'bi-cloud-snow-fill' };
        if ([95, 96, 99].includes(code)) return { label: 'Badai Petir', icon: 'bi-cloud-lightning-rain-fill' };
        return { label: 'Berawan', icon: 'bi-cloud-fill' };
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[char]));
    }

    function renderShell(container) {
        container.innerHTML = `
            <section class="ams-hw-clock" aria-label="Jam dan cuaca PKU">
                <span class="ams-hw-clock-icon"><i class="bi bi-clock-fill" aria-hidden="true"></i></span>
                <div class="ams-hw-time" data-ams-clock-time>--:--:--</div>
                <span class="ams-hw-divider" aria-hidden="true"></span>
                <div class="ams-hw-weather" aria-label="Prakiraan cuaca PKU">
                    <span class="ams-hw-weather-icon" data-ams-weather-icon>☁️</span>
                    <span class="ams-hw-weather-temp" data-ams-weather-temp>--°C</span>
                    <span class="ams-hw-weather-rain" data-ams-weather-rain>--%</span>
                </div>
            </section>
            <div class="ams-hw-actions">
                <span class="ams-hw-status" data-ams-weather-status aria-live="polite">Memuat...</span>
                <button type="button" class="ams-hw-refresh" data-ams-weather-refresh title="Muat ulang cuaca" aria-label="Muat ulang cuaca">
                    <i class="bi bi-arrow-clockwise" aria-hidden="true"></i>
                </button>
            </div>
            <section class="ams-hw-popover" id="amsHwPopover" aria-label="Prediksi cuaca 5 jam ke depan">
                <div class="ams-hw-popover-head">
                    <div class="ams-hw-popover-title">
                        <i class="bi bi-cloud-sun-fill" aria-hidden="true"></i>
                        <span>Prediksi Cuaca 5 Jam</span>
                    </div>
                </div>
                <div class="ams-hw-popover-list" data-ams-weather-list></div>
                <div class="ams-hw-source">Sumber: <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> &bull; PKU</div>
                <div class="ams-hw-metar" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--ams-hw-border);">
                    <div class="ams-hw-popover-title" style="margin-bottom:6px;"><i class="bi bi-wind" aria-hidden="true"></i> <span>METAR / SPECI WIBB (PKU)</span></div>
                    <div class="ams-hw-metar-text" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.72rem;color:var(--ams-hw-muted);white-space:pre-wrap;word-break:break-all;">--</div>
                    <div class="ams-hw-metar-time" style="font-size:0.58rem;color:var(--ams-hw-muted);margin-top:3px;text-align:right;">--</div>
                </div>
            </section>`;
    }

    function setStatus(message) {
        document.querySelectorAll('[data-ams-weather-status]').forEach(el => { el.textContent = message; });
    }

    function setLoading(isLoading) {
        document.querySelectorAll('[data-ams-weather-refresh]').forEach(button => {
            button.disabled = isLoading;
            button.classList.toggle('is-loading', isLoading);
        });
    }

    function formatFetchedTime(timestamp) {
        return shortTimeFormatter.format(new Date(timestamp)).replace(/\./g, ':');
    }

    function forecastMarkup(item, index) {
        const info = weatherInfo(item.code, item.isDay);
        const temperature = Number.isFinite(item.temperature) ? `${Math.round(item.temperature)}°C` : '--';
        const rain = Number.isFinite(item.precipitation) ? `${Math.round(item.precipitation)}%` : '--';
        const time = String(item.time || '');
        const hour = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time) ? time.slice(11, 16) : '--:--';
        const dateLabel = time.slice(0, 10) === jakartaDateFormatter.format(new Date()) ? `+${index + 1} jam` : 'Besok';
        const title = `${time.replace('T', ' ')} WIB - ${info.label}, ${temperature}, peluang hujan ${rain}`;
        return `<article class="ams-hw-hour" title="${escapeHtml(title)}">
            <div class="ams-hw-hour-top"><time datetime="${escapeHtml(time)}">${escapeHtml(hour)}</time><span>${dateLabel}</span></div>
            <div class="ams-hw-hour-main"><i class="bi ${info.icon}${info.night ? ' ams-hw-night' : ''}" aria-hidden="true"></i><strong>${temperature}</strong></div>
            <div class="ams-hw-condition">${escapeHtml(info.label)}</div>
            <div class="ams-hw-rain"><i class="bi bi-umbrella-fill" aria-hidden="true"></i> ${rain}</div>
        </article>`;
    }

    function renderForecasts(items, isCache) {
        forecasts = items;
        document.querySelectorAll('[data-ams-weather-list]').forEach(list => {
            list.classList.remove('ams-hw-loading');
            list.innerHTML = items.map(forecastMarkup).join('');
        });
        setStatus(`${isCache ? 'Cache' : 'Diperbarui'} ${formatFetchedTime(fetchedAt)} WIB`);
        // Update badge cuaca dengan slot pertama (jam terdekat)
        const first = items[0];
        if (first) {
            const info = weatherInfo(first.code, first.isDay);
            const temp = Number.isFinite(first.temperature) ? `${Math.round(first.temperature)}°C` : '--°C';
            const rain = Number.isFinite(first.precipitation) ? `${Math.round(first.precipitation)}%` : '--%';
            document.querySelectorAll('[data-ams-weather-icon]').forEach(el => {
                el.className = `ams-hw-weather-icon bi ${info.icon}${info.night ? ' ams-hw-night' : ''}`;
            });
            document.querySelectorAll('[data-ams-weather-temp]').forEach(el => { el.textContent = temp; });
            document.querySelectorAll('[data-ams-weather-rain]').forEach(el => { el.textContent = rain; });
        }
    }

    function renderLoading(hasData) {
        setLoading(true);
        setStatus(hasData ? 'Memperbarui...' : 'Memuat cuaca...');
        if (hasData) return;
        document.querySelectorAll('[data-ams-weather-list]').forEach(list => {
            list.classList.add('ams-hw-loading');
            list.innerHTML = Array.from({ length: 5 }, (_, index) => `
                <div class="ams-hw-hour" aria-hidden="true">
                    <div class="ams-hw-hour-top"><time>--:--</time><span>+${index + 1} jam</span></div>
                    <div class="ams-hw-hour-main"><i class="bi bi-cloud-fill"></i><strong>--&deg;C</strong></div>
                    <div class="ams-hw-condition">Memuat</div><div class="ams-hw-rain">--%</div>
                </div>`).join('');
        });
    }

    function renderError() {
        setStatus('Gagal memuat');
        document.querySelectorAll('[data-ams-weather-list]').forEach(list => {
            list.classList.remove('ams-hw-loading');
            list.innerHTML = '<div class="ams-hw-message"><i class="bi bi-cloud-slash me-1" aria-hidden="true"></i>Cuaca tidak tersedia. Periksa koneksi internet lalu tekan tombol muat ulang.</div>';
        });
    }

    function finiteNumber(value) {
        if (value === null || value === undefined || value === '') return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function parseApiResponse(data) {
        const hourly = data && data.hourly;
        if (!hourly || !Array.isArray(hourly.time)) throw new Error('Format respons cuaca tidak valid.');
        const result = [];
        // Slot 0 adalah jam berjalan; tampilkan tepat lima jam berikutnya.
        for (let i = 1; i < hourly.time.length && result.length < 5; i++) {
            result.push({
                time: hourly.time[i],
                temperature: finiteNumber(hourly.temperature_2m && hourly.temperature_2m[i]),
                precipitation: finiteNumber(hourly.precipitation_probability && hourly.precipitation_probability[i]),
                code: finiteNumber(hourly.weather_code && hourly.weather_code[i]),
                isDay: Number(hourly.is_day && hourly.is_day[i]) !== 0
            });
        }
        if (result.length !== 5) throw new Error('Data prakiraan lima jam belum lengkap.');
        return result;
    }

    function readCache() {
        try {
            const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
            if (!cached || !Array.isArray(cached.items) || cached.items.length !== 5) return null;
            if (!Number.isFinite(cached.fetchedAt) || Date.now() - cached.fetchedAt > CACHE_MAX_AGE) return null;
            return cached;
        } catch (_) {
            return null;
        }
    }

    function writeCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt, items: forecasts }));
        } catch (_) {
            // Widget tetap berfungsi ketika penyimpanan browser dibatasi.
        }
    }

    async function loadWeather(force) {
        if (loadingPromise) return loadingPromise;
        const cached = readCache();
        if (cached) {
            fetchedAt = cached.fetchedAt;
            if (!forecasts.length || force !== true) renderForecasts(cached.items, true);
            if (!force && Date.now() - cached.fetchedAt < REFRESH_MS) {
                setLoading(false);
                return cached.items;
            }
        }

        renderLoading(forecasts.length > 0);
        loadingPromise = (async () => {
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            const timeout = controller ? setTimeout(() => controller.abort(), 12000) : null;
            try {
                const response = await fetch(API_URL, {
                    cache: 'no-store',
                    signal: controller ? controller.signal : undefined
                });
                if (!response.ok) throw new Error(`Open-Meteo HTTP ${response.status}`);
                const data = await response.json();
                forecasts = parseApiResponse(data);
                fetchedAt = Date.now();
                writeCache();
                renderForecasts(forecasts, false);
                return forecasts;
            } catch (error) {
                console.warn('Prakiraan cuaca PKU gagal dimuat:', error);
                if (forecasts.length === 5 && fetchedAt) renderForecasts(forecasts, true);
                else renderError();
                return null;
            } finally {
                if (timeout) clearTimeout(timeout);
                setLoading(false);
                loadingPromise = null;
            }
        })();
        return loadingPromise;
    }

    function loadMetar() {
        const now = Date.now();
        const cached = readMetarCache();
        if (cached && now - cached.fetchedAt < METAR_REFRESH_MS) {
            metarText = cached.text || '--';
            metarFetchedAt = cached.fetchedAt;
            renderMetar();
            return;
        }
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timeout = controller ? setTimeout(() => controller.abort(), 12000) : null;
        
        // Daftar source + proxy (dicoba berurutan)
        const sources = [
            // 1. NOAA text via allorigins
            { url: 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://tgftp.nws.noaa.gov/data/observations/metar/stations/WIBB.TXT'), parser: parseNoaaText },
            // 2. aviationweather.gov JSON via allorigins (lebih terstruktur)
            { url: 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://aviationweather.gov/api/data/metar?ids=WIBB&format=json&taf=false'), parser: parseJsonMetar },
            // 3. NOAA via corsproxy.io
            { url: 'https://corsproxy.io/?' + encodeURIComponent('https://tgftp.nws.noaa.gov/data/observations/metar/stations/WIBB.TXT'), parser: parseNoaaText },
            // 4. NOAA via r.jina.ai
            { url: 'https://r.jina.ai/http://tgftp.nws.noaa.gov/data/observations/metar/stations/WIBB.TXT', parser: parseNoaaText },
        ];
        
        function trySource(index) {
            if (index >= sources.length) {
                console.warn('[METAR] Semua source gagal');
                if (!metarText) metarText = '--';
                renderMetar();
                if (timeout) clearTimeout(timeout);
                return;
            }
            const { url, parser } = sources[index];
            console.log('[METAR] Trying source', index, url);
            fetch(url, { cache: 'no-store', signal: controller ? controller.signal : undefined })
                .then(r => {
                    console.log('[METAR] Response status:', r.status, 'from', index);
                    if (!r.ok) throw new Error('HTTP ' + r.status);
                    return r.text();
                })
                .then(text => {
                    console.log('[METAR] Raw response:', text.slice(0, 200));
                    const parsed = parser(text);
                    console.log('[METAR] Parsed:', parsed);
                    if (parsed && parsed !== '--') {
                        metarText = parsed;
                        metarFetchedAt = now;
                        writeMetarCache(metarText, now);
                        renderMetar();
                        if (timeout) clearTimeout(timeout);
                    } else {
                        trySource(index + 1);
                    }
                })
                .catch(err => {
                    console.warn('[METAR] Source', index, 'failed:', err.message);
                    trySource(index + 1);
                });
        }
        
        function parseNoaaText(text) {
            const lines = text.trim().split('\n');
            const metarLine = lines.find(l => l.startsWith('WIBB')) || lines[0] || '--';
            return metarLine.trim();
        }
        
        function parseJsonMetar(text) {
            try {
                const data = JSON.parse(text);
                if (Array.isArray(data) && data.length) {
                    return data[0].raw_text || data[0].observation || '--';
                } else if (data && data.raw_text) {
                    return data.raw_text;
                }
            } catch (_) {}
            return '--';
        }
        
        trySource(0);
    }
    function readMetarCache() {
        try {
            const c = JSON.parse(localStorage.getItem(METAR_KEY) || 'null');
            if (!c || typeof c.fetchedAt !== 'number') return null;
            if (Date.now() - c.fetchedAt > CACHE_MAX_AGE) return null;
            return c;
        } catch (_) { return null; }
    }
    function writeMetarCache(text, ts) {
        try { localStorage.setItem(METAR_KEY, JSON.stringify({ fetchedAt: ts, text })); } catch (_) {}
    }
    function renderMetar() {
        document.querySelectorAll('.ams-hw-metar-text').forEach(el => { el.textContent = metarText; });
        document.querySelectorAll('.ams-hw-metar-time').forEach(el => {
            el.textContent = metarFetchedAt ? shortTimeFormatter.format(new Date(metarFetchedAt)) + ' WIB' : '--';
        });
    }
    function initialize() {
        const containers = document.querySelectorAll('[data-ams-header-weather]');
        if (!containers.length) return;
        containers.forEach(renderShell);
        updateClock();
        setInterval(updateClock, 1000);
        loadWeather(false);
        loadMetar();
        setInterval(() => {
            if (document.visibilityState !== 'hidden') {
                loadWeather(false);
                loadMetar();
            }
        }, Math.max(REFRESH_MS, METAR_REFRESH_MS));
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                updateClock();
                loadWeather(false);
                loadMetar();
            }
        });
        document.addEventListener('click', event => {
            const button = event.target.closest && event.target.closest('[data-ams-weather-refresh]');
            if (button) loadWeather(true);
        });
        // Toggle popover pada hover badge
        containers.forEach(container => {
            const popover = container.querySelector('#amsHwPopover');
            if (!popover) return;
            container.addEventListener('mouseenter', () => popover.classList.add('show'));
            container.addEventListener('mouseleave', () => popover.classList.remove('show'));
            popover.addEventListener('mouseenter', () => popover.classList.add('show'));
            popover.addEventListener('mouseleave', () => popover.classList.remove('show'));
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
    else initialize();
})();
