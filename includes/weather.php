<?php
/**
 * The weather on the dashboard.
 *
 *   address → city      GeoJS, then ipwho.is   (free, no key)
 *   city    → weather   Open-Meteo             (free, no key; see below)
 *
 * Everything is asked from the server, so no browser is ever asked where it is
 * and no visitor's browser talks to either service. Only the network half of an
 * address is sent, never the whole of it, and the page is told only the city.
 *
 * Open-Meteo's free service is for non-commercial use. A company that needs the
 * paid one puts its key in config.local.php as WEATHER_API_KEY.
 *
 * Answers are kept in app_settings: a city for half a day, its weather for 15
 * minutes and shared by everybody there, a failure for 5 minutes.
 */

require_once __DIR__ . '/functions.php';

const WEATHER_TTL       = 900;
const WEATHER_PLACE_TTL = 43200;
const WEATHER_FAIL_TTL  = 300;
const WEATHER_TIMEOUT   = 4;

const WEATHER_COLD = 5;    // °C and below: snow falls and there is a snowman
const WEATHER_HOT  = 36;   // °C and above
const WEATHER_WIND = 29;   // km/h, a fresh breeze: branches move
const WEATHER_GUST = 50;

// ─── Where ────────────────────────────────────────────────────────────────────
/**
 * The part of the visitor's address that says which network they are on.
 * Empty for a private address (XAMPP, an office LAN): the lookup then answers
 * for the server's own connection, which is in the same place.
 */
function weather_network(?string $ip = null): string {
    $ip ??= (string)($_SERVER['REMOTE_ADDR'] ?? '');
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return '';

    $raw  = (string)inet_pton($ip);
    $keep = strlen($raw) === 4 ? 3 : 6;
    return (string)inet_ntop(substr($raw, 0, $keep) . str_repeat("\0", strlen($raw) - $keep));
}

/** @return array{city: string, lat: float, lon: float}|null */
function weather_place(string $network): ?array {
    $key = 'place:' . substr(hash_hmac('sha256', 'place:' . $network, app_key()), 0, 32);
    $had = weather_cached($key);
    if ($had !== null) return $had ?: null;

    $place = null;
    foreach ([
        'https://get.geojs.io/v1/ip/geo' . ($network !== '' ? '/' . rawurlencode($network) : '') . '.json',
        'https://ipwho.is/' . rawurlencode($network),
    ] as $url) {
        $d = weather_fetch($url);
        if (!$d || empty($d['city']) || !is_numeric($d['latitude'] ?? null) || !is_numeric($d['longitude'] ?? null)) continue;
        $place = [
            'city' => mb_substr(trim((string)$d['city']), 0, 60),
            'lat'  => round((float)$d['latitude'], 1),
            'lon'  => round((float)$d['longitude'], 1),
        ];
        break;
    }
    weather_keep($key, $place, $place ? WEATHER_PLACE_TTL : WEATHER_FAIL_TTL);
    return $place;
}

// ─── What ─────────────────────────────────────────────────────────────────────
/** @return array{temp: int, high: int, low: int, kind: string, night: bool, label: string}|null */
function weather_at(float $lat, float $lon): ?array {
    $key = sprintf('weather:%.1F,%.1F', $lat, $lon);
    $had = weather_cached($key);
    if ($had !== null) return $had ?: null;

    $paid = WEATHER_API_KEY !== '';
    $d = weather_fetch(($paid ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com') . '/v1/forecast?' . http_build_query([
        'latitude'      => $lat,
        'longitude'     => $lon,
        'current'       => 'temperature_2m,is_day,weather_code,wind_speed_10m,wind_gusts_10m',
        'daily'         => 'temperature_2m_max,temperature_2m_min',
        'timezone'      => 'auto',
        'forecast_days' => 1,
    ] + ($paid ? ['apikey' => WEATHER_API_KEY] : [])));

    $weather = $d ? weather_read($d) : null;
    weather_keep($key, $weather, $weather ? WEATHER_TTL : WEATHER_FAIL_TTL);
    return $weather;
}

function weather_read(array $d): ?array {
    $now = $d['current'] ?? null;
    if (!is_array($now) || !is_numeric($now['temperature_2m'] ?? null) || !is_numeric($now['weather_code'] ?? null)) return null;

    $temp  = (float)$now['temperature_2m'];
    $night = (int)($now['is_day'] ?? 1) === 0;
    [$kind, $label] = weather_kind((int)$now['weather_code'], $temp, (float)($now['wind_speed_10m'] ?? 0), (float)($now['wind_gusts_10m'] ?? 0), $night);

    return [
        'temp'  => (int)round($temp),
        'high'  => (int)round((float)($d['daily']['temperature_2m_max'][0] ?? $temp)),
        'low'   => (int)round((float)($d['daily']['temperature_2m_min'][0] ?? $temp)),
        'kind'  => $kind,
        'night' => $night,
        'label' => $label,
    ];
}

/**
 * The scene to draw (assets/js/scene.js) and the words beside it, from a WMO
 * weather code. What falls from the sky comes first, then cold, wind and heat,
 * then the sky itself.
 *
 * @return array{0: string, 1: string}
 */
function weather_kind(int $code, float $temp, float $wind, float $gust, bool $night): array {
    $sky = match (true) {
        $code === 0                => ['clear',  $night ? 'Clear night' : 'Sunny'],
        $code === 1                => ['clear',  $night ? 'Mostly clear' : 'Mostly sunny'],
        $code === 2                => ['partly', 'Partly cloudy'],
        $code === 3                => ['cloudy', 'Cloudy'],
        $code === 45, $code === 48 => ['fog',    'Foggy'],
        $code >= 51 && $code <= 57 => ['rain',   'Drizzle'],
        $code >= 61 && $code <= 67 => ['rain',   $code === 61 ? 'Light rain' : ($code === 65 ? 'Heavy rain' : 'Rain')],
        $code >= 71 && $code <= 77 => ['snow',   $code === 71 ? 'Light snow' : ($code === 75 ? 'Heavy snow' : 'Snow')],
        $code >= 80 && $code <= 82 => ['rain',   'Showers'],
        $code === 85, $code === 86 => ['snow',   'Snow showers'],
        $code >= 95                => ['storm',  'Thunderstorm'],
        default                    => ['cloudy', 'Cloudy'],
    };
    if (in_array($sky[0], ['storm', 'snow', 'rain'], true)) return $sky;
    if ($temp <= WEATHER_COLD) return ['cold', 'Cold, ' . mb_strtolower($sky[1])];
    if ($wind >= WEATHER_WIND || $gust >= WEATHER_GUST) return ['wind', 'Windy'];
    if ($sky[0] !== 'fog' && $temp >= WEATHER_HOT && !$night) return ['hot', 'Hot, ' . mb_strtolower($sky[1])];
    return $sky;
}

/** The weather for whoever is asking, or null when either service has no answer. */
function weather_now(): ?array {
    $place = weather_place(weather_network());
    $now   = $place ? weather_at($place['lat'], $place['lon']) : null;
    return $now ? ['city' => $place['city']] + $now : null;
}

// ─── Asking, and remembering ──────────────────────────────────────────────────
/** What was kept: an array, [] for a kept failure, null when there is nothing fresh. */
function weather_cached(string $key): ?array {
    $row = json_decode((string)setting_get($key), true);
    if (!is_array($row) || ($row['until'] ?? 0) < time()) return null;
    return is_array($row['data'] ?? null) ? $row['data'] : [];
}

function weather_keep(string $key, ?array $data, int $ttl): void {
    setting_set($key, (string)json_encode(['until' => time() + $ttl, 'data' => $data], JSON_UNESCAPED_UNICODE));
    if (random_int(1, 20) !== 1) return;
    try {
        query("DELETE FROM app_settings WHERE (name LIKE 'place:%' OR name LIKE 'weather:%') AND updated_at < NOW() - INTERVAL 2 DAY");
    } catch (PDOException $e) {
        // Tidying up can wait.
    }
}

/**
 * One JSON document over HTTPS. Uses cURL, or PHP's own streams on a server
 * without it. Says nothing about this site or the person asking.
 */
function weather_fetch(string $url): ?array {
    $agent = 'Mozilla/5.0 (compatible; weather-widget)';

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => WEATHER_TIMEOUT,
            CURLOPT_CONNECTTIMEOUT => WEATHER_TIMEOUT,
            CURLOPT_PROTOCOLS      => CURLPROTO_HTTPS,
            CURLOPT_HTTPHEADER     => ['Accept: application/json'],
            CURLOPT_USERAGENT      => $agent,
        ]);
        $body = curl_exec($ch);
        $ok   = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE) === 200;
    } else {
        $body = @file_get_contents($url, false, stream_context_create(['http' => [
            'timeout' => WEATHER_TIMEOUT, 'follow_location' => 0, 'user_agent' => $agent, 'header' => 'Accept: application/json',
        ]]));
        $ok = $body !== false;
    }

    $data = $ok ? json_decode((string)$body, true) : null;
    if (!is_array($data)) {
        error_log('[UnivoChat] No weather answer from ' . parse_url($url, PHP_URL_HOST));
        return null;
    }
    return $data;
}
