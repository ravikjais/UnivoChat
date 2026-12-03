<?php
/** The weather where the signed-in person is, by the city their address is in. */
require_once __DIR__ . '/../includes/api.php';
require_once __DIR__ . '/../includes/weather.php';
require_approved();

if (!FEATURE_WEATHER) {
    json_response(['weather' => null]);
}
// Two outside services may be asked; nothing else of this person's waits for them.
session_write_close();

json_response(['weather' => weather_now()]);
