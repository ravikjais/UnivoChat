<?php
/** Save the signed-in person's colour palette. */
require_once __DIR__ . '/../includes/api.php';
require_once __DIR__ . '/../includes/palettes.php';
require_approved();
api_require_post();
api_require_csrf();

$palette = api_str('palette');
if (!isset(PALETTES[$palette])) {
    json_response(['error' => 'Choose one of the palettes shown.'], 400);
}
if (palette_current() === null) {
    json_response(['error' => 'Colors cannot be saved yet. An admin needs to run setup/install.php once.'], 503);
}

query('UPDATE users SET palette = ? WHERE id = ?', [$palette, current_uid()]);
json_response(['success' => true, 'palette' => $palette]);
